import { analyzeTrajectory } from './ballPhysics';
import { ITTF_BALL_RADIUS_M, scaleCalibration } from './calibration';
import type { BallFrameSample, CalibrationProfile, NativeStroke, ShotTelemetry } from './types';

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
  const radii = samples.map((s) => s.minorRadiusPx ?? s.radiusPx).sort((a, b) => a - b);
  const radiusPx = radii[Math.floor(radii.length / 2)];
  const ratio = radiusPx / cal.ballRadiusPx;
  if (!cal.scaleFromBall && ratio > 0.75 && ratio < 1.35) return cal;
  return { ...cal, pixelsPerMeter: radiusPx / ITTF_BALL_RADIUS_M, ballRadiusPx: radiusPx };
}

/** Turns a ball flight tracked by the native camera into a shot, or null if it was not one. */
export function analyzeNativeStroke(stroke: NativeStroke, calibration: CalibrationProfile): ShotTelemetry | null {
  if (stroke.samples.length < (calibration.scaleFromBall ? MIN_CLOSE_UP_SAMPLES : MIN_SAMPLES)) return null;
  const cal = scaleToBall(stroke.samples, scaleCalibration(calibration, stroke.frameWidth, stroke.frameHeight));
  const shot = analyzeTrajectory(stroke.samples, cal, stroke.fps, 'native-camera');
  if (!shot || shot.speedKmh < MIN_SPEED_KMH || shot.speedKmh > MAX_SPEED_KMH) return null;
  return shot;
}
