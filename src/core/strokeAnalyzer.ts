import { analyzeTrajectory } from './ballPhysics';
import { scaleCalibration } from './calibration';
import type { BallFrameSample, CalibrationProfile, NativeStroke, ShotTelemetry } from './types';

const MIN_SAMPLES = 6;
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

/** Turns a ball flight tracked by the native camera into a shot, or null if it was not one. */
export function analyzeNativeStroke(stroke: NativeStroke, calibration: CalibrationProfile): ShotTelemetry | null {
  if (stroke.samples.length < MIN_SAMPLES) return null;
  const cal = scaleCalibration(calibration, stroke.frameWidth, stroke.frameHeight);
  const shot = analyzeTrajectory(stroke.samples, cal, stroke.fps, 'native-camera');
  if (!shot || shot.speedKmh < MIN_SPEED_KMH || shot.speedKmh > MAX_SPEED_KMH) return null;
  return shot;
}
