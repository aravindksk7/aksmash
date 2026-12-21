import { analyzeTrajectory } from './ballPhysics';
import { ITTF_BALL_RADIUS_M, scaleCalibration } from './calibration';
import { defaultIntrinsics } from './cameraGeometry';
import { crossRadius, fallsLikeABall } from './flight3d';
import type { BallFrameSample, CalibrationProfile, CameraModel, NativeStroke, ShotKind, ShotTelemetry } from './types';

const MIN_SAMPLES = 6;
/** A close-up ball crosses the picture in fewer frames, but is unmistakable in each. */
const MIN_CLOSE_UP_SAMPLES = 4;
const MIN_SPEED_KMH = 7;
const MAX_SPEED_KMH = 162;

const MAX_GAP_FRAMES = 5;

/** The longest run of samples that is one flight: no long gaps and no change of direction. */
export function longestFlight(samples: BallFrameSample[], fps: number): BallFrameSample[] {
  let best: BallFrameSample[] = [];
  let run: BallFrameSample[] = [];
  for (const s of samples) {
    const last = run[run.length - 1];
    if (last) {
      const gap = ((s.timestampMs - last.timestampMs) * fps) / 1000;
      const turned = run.length > 1 && (last.xPx - run[0].xPx) * (s.xPx - last.xPx) < 0;
      if (gap > MAX_GAP_FRAMES + 0.5 || turned) run = [];
    }
    run.push(s);
    if (run.length > best.length) best = run;
  }
  return best.length >= MIN_SAMPLES ? best : [];
}

/**
 * The table only gives the scale for balls flying above it. One that looks clearly bigger or smaller is
 * nearer or farther, so its own 40 mm size is the better ruler.
 */
export function scaleToBall(samples: BallFrameSample[], cal: CalibrationProfile): CalibrationProfile {
  if (samples.length === 0 || !cal.isValid) return cal;
  const radii = samples.map(crossRadius(samples)).sort((a, b) => a - b);
  const radiusPx = radii[Math.floor(radii.length / 2)];
  const ratio = radiusPx / cal.ballRadiusPx;
  if (!cal.scaleFromBall && ratio > 0.75 && ratio < 1.35) return cal;
  return {
    ...cal,
    pixelsPerMeter: radiusPx / ITTF_BALL_RADIUS_M,
    ballRadiusPx: radiusPx,
    tablePixelsPerMeter: cal.scaleFromBall ? undefined : cal.pixelsPerMeter,
  };
}

/** Samples either side of a bounce that must show the ball coming down, then going up. */
const BOUNCE_SPAN = 4;

/**
 * Where the ball hit the table: the lowest point in the picture, with the ball clearly falling before and
 * rising after. In flight gravity only ever bends the path downward, so a turn upward is a bounce.
 */
export function findBounces(samples: BallFrameSample[]): number[] {
  const bounces: number[] = [];
  for (let i = BOUNCE_SPAN; i + BOUNCE_SPAN < samples.length; i++) {
    const s = samples[i];
    let lowest = true;
    for (let j = i - BOUNCE_SPAN; j <= i + BOUNCE_SPAN; j++) {
      if (samples[j].yPx > s.yPx) lowest = false;
    }
    const fell = s.yPx - samples[i - BOUNCE_SPAN].yPx;
    const rose = s.yPx - samples[i + BOUNCE_SPAN].yPx;
    // Seen from above, the ball can rise only a few pixels a frame after it bounces.
    const clear = Math.max(2, 0.25 * s.radiusPx);
    if (lowest && fell > clear && rose > clear) {
      bounces.push(i);
      i += BOUNCE_SPAN;
    }
  }
  return bounces;
}

/**
 * A serve bounces once on each side of the net; a rally shot lands straight on one side. A close-up camera
 * sees only the net, so it cannot tell.
 */
export function classifyShot(samples: BallFrameSample[], bounces: number[], cal: CalibrationProfile): ShotKind {
  if (cal.scaleFromBall || bounces.length === 0) return 'unknown';
  const side = (i: number) => Math.sign(samples[i].xPx - cal.netXpx);
  if (bounces.length >= 2 && side(bounces[0]) !== 0 && side(bounces[0]) === -side(bounces[1])) return 'serve';
  return 'rally';
}

/**
 * The part of the flight to measure: up to the first bounce, or the next part if that one is too short to
 * measure. A bounce changes both speed and spin, so one measurement must not span it.
 */
export function measuredSegment(samples: BallFrameSample[], bounces: number[], minSamples: number): BallFrameSample[] {
  let start = 0;
  for (const end of [...bounces, samples.length - 1]) {
    const part = samples.slice(start, end + 1);
    if (part.length >= minSamples) return part;
    start = end + 1;
  }
  return samples;
}

/** The flight after the bounce that ended `flight`, up to the next one; empty if no bounce ended it. */
function flightAfterBounce(samples: BallFrameSample[], bounces: number[], flight: BallFrameSample[]): BallFrameSample[] {
  const end = bounces.findIndex((i) => samples[i] === flight[flight.length - 1]);
  return end < 0 ? [] : samples.slice(bounces[end] + 1, bounces[end + 1]);
}

/** Turns a ball flight tracked by the native camera into a shot, or null if it was not one. */
export function analyzeNativeStroke(stroke: NativeStroke, calibration: CalibrationProfile): ShotTelemetry | null {
  const minSamples = calibration.scaleFromBall ? MIN_CLOSE_UP_SAMPLES : MIN_SAMPLES;
  if (stroke.samples.length < minSamples) return null;
  const bounces = findBounces(stroke.samples);
  const flight = measuredSegment(stroke.samples, bounces, minSamples);
  const scaled = scaleCalibration(calibration, stroke.frameWidth, stroke.frameHeight);
  const cal = scaleToBall(flight, scaled);
  const camera: CameraModel = {
    intrinsics: stroke.intrinsics ?? defaultIntrinsics(stroke.frameWidth, stroke.frameHeight),
    gravity: stroke.gravity,
  };
  if (!fallsLikeABall(flight, camera, cal)) return null;
  const after = cal.scaleFromBall ? [] : flightAfterBounce(stroke.samples, bounces, flight);
  const shot = analyzeTrajectory(flight, cal, stroke.fps, 'native-camera', camera, after);
  if (!shot || shot.speedKmh < MIN_SPEED_KMH || shot.speedKmh > MAX_SPEED_KMH) return null;
  return { ...shot, shotKind: classifyShot(stroke.samples, bounces, scaled) };
}

/** Longest gap a flight is followed across, such as the ball passing behind the net. As maxJoinGapMs in BallTracker.swift. */
const MAX_JOIN_GAP_MS = 150;

/** Whether `next` is the same ball as `prev`: picked up again after a gap, or tracked twice at once. */
export function continuesFlight(prev: NativeStroke, next: NativeStroke): boolean {
  const a = prev.samples;
  const b = next.samples;
  if (a.length < 2 || b.length === 0) return false;
  const last = a[a.length - 1];
  const first = b[0];
  const ratio = first.radiusPx / last.radiusPx;
  if (ratio < 0.6 || ratio > 1.7) return false;

  if (first.timestampMs <= last.timestampMs) {
    // Overlapping in time: the same ball only if it is in the same place in every shared frame.
    const at = new Map(a.map((s) => [s.timestampMs, s]));
    const shared = b.filter((s) => at.has(s.timestampMs));
    return (
      shared.length > 0 &&
      shared.every((s) => {
        const o = at.get(s.timestampMs)!;
        return Math.hypot(s.xPx - o.xPx, s.yPx - o.yPx) <= 2 * o.radiusPx;
      })
    );
  }

  const gapMs = first.timestampMs - last.timestampMs;
  if (gapMs > MAX_JOIN_GAP_MS) return false;
  const ref = a[Math.max(0, a.length - 4)];
  const dt = last.timestampMs - ref.timestampMs;
  if (dt <= 0) return false;
  const vx = (last.xPx - ref.xPx) / dt;
  const vy = (last.yPx - ref.yPx) / dt;
  if (b.length >= 2) {
    const dx = b[Math.min(b.length - 1, 3)].xPx - first.xPx;
    if (dx * vx < 0 && Math.abs(dx) > last.radiusPx) return false;
  }
  const expectedX = last.xPx + vx * gapMs;
  if (Math.abs(first.xPx - expectedX) > 4 * last.radiusPx + 0.5 * Math.abs(vx) * gapMs) return false;
  // A bounce in the gap sends the ball back up, so allow its vertical motion either way.
  return Math.abs(first.yPx - last.yPx) <= Math.abs(vy) * gapMs + 4 * last.radiusPx;
}

/**
 * One flight from two pieces of it, each frame once. Where both saw a frame the longer piece is kept: a
 * short duplicate can end, and so arrive, before the whole flight it is part of.
 */
export function joinStrokes(prev: NativeStroke, next: NativeStroke): NativeStroke {
  const [main, extra] = next.samples.length > prev.samples.length ? [next, prev] : [prev, next];
  const seen = new Set(main.samples.map((s) => s.timestampMs));
  const samples = [...main.samples, ...extra.samples.filter((s) => !seen.has(s.timestampMs))];
  return { ...main, samples: samples.sort((a, b) => a.timestampMs - b.timestampMs) };
}

/**
 * Makes one shot of each ball. The camera can report a flight in pieces, when it loses the ball behind
 * the net or on a white line. A piece is held briefly in case the rest follows; a piece of a flight that
 * was already reported is dropped rather than counted as another shot.
 */
export class StrokeJoiner {
  private pending: NativeStroke | null = null;
  private reported: NativeStroke | null = null;

  /** Returns the strokes now known to be complete. */
  push(stroke: NativeStroke): NativeStroke[] {
    if (this.pending && continuesFlight(this.pending, stroke)) {
      this.pending = joinStrokes(this.pending, stroke);
      return [];
    }
    if (this.reported && continuesFlight(this.reported, stroke)) {
      this.reported = joinStrokes(this.reported, stroke);
      return [];
    }
    const done = this.flush();
    this.pending = stroke;
    return done;
  }

  /** Gives up waiting for more of the held stroke. */
  flush(): NativeStroke[] {
    if (!this.pending) return [];
    const done = this.pending;
    this.reported = done;
    this.pending = null;
    return [done];
  }

  reset(): void {
    this.pending = null;
    this.reported = null;
  }
}
