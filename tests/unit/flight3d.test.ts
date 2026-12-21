import { describe, expect, it } from 'vitest';
import { analyzeTrajectory } from '../../src/core/ballPhysics';
import { renderPinholeBallSamples, type PinholeShotOptions } from '../../src/core/ballSimulator';
import { checkBounceImpulse, fitFlight3D, measureVerticalAcceleration } from '../../src/core/flight3d';
import { calibrationOf, DEFAULT_CAMERA_CONFIG } from '../../src/core/cameraConfig';
import { scaleCalibration } from '../../src/core/calibration';
import { scaleToBall } from '../../src/core/strokeAnalyzer';
import type { BallFrameSample, CalibrationProfile } from '../../src/core/types';

const table = scaleCalibration(calibrationOf(DEFAULT_CAMERA_CONFIG), 1920, 1080);
const netCam: CalibrationProfile = { ...table, scaleFromBall: true };
const SEEDS = 40;
const median = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];

/** Median errors over many flights whose air pushes 15% harder or softer than the solver believes. */
function errors(shot: Omit<PinholeShotOptions, 'seed'>, change: (s: BallFrameSample[]) => BallFrameSample[] = (s) => s) {
  const speed: number[] = [];
  const angle: number[] = [];
  for (let seed = 1; seed <= SEEDS; seed++) {
    const flight = renderPinholeBallSamples({ ...shot, seed, airScale: seed % 2 ? 1.15 : 0.85 });
    const samples = change(flight.samples);
    expect(samples.length).toBeGreaterThanOrEqual(10);
    const fit = fitFlight3D(samples, netCam, flight, flight.omega)!;
    const truth = flight.at(fit.timestampMs);
    speed.push(fit.speedMs / truth.speedMs - 1);
    angle.push(fit.launchAngleDeg - truth.climbDeg);
  }
  return { bias: Math.abs(median(speed)), speed: median(speed.map(Math.abs)), angle: median(angle.map(Math.abs)) };
}

const loop = { speedMs: 14, spinRps: 60, maxFrames: 24 };

describe('3D flight fit (AKS-16)', () => {
  it.each([-0.6, -0.3, 0, 0.4, 0.76])('measures speed within 3% when the ball passes %f m from the markers', (offset) => {
    expect(errors({ ...loop, distanceM: 2.4 - offset }).speed).toBeLessThan(0.03);
  });

  it.each([0, 15, 25, 30])('measures speed within 3% on a shot %i degrees cross-court', (crossCourtDeg) => {
    expect(errors({ ...loop, distanceM: 2.4, crossCourtDeg }).speed).toBeLessThan(0.03);
  });

  it('measures speed and launch angle when the camera looks down', () => {
    const e = errors({ ...loop, distanceM: 0.75, pitchDeg: 20, climbDeg: 6 });
    expect(e.speed).toBeLessThan(0.03);
    expect(e.angle).toBeLessThan(2);
  });

  // Each of these needs more than 40 rounds to settle.
  it.each([
    { speedMs: 21.05, spinRps: 93.6, spinAxisDeg: -81.3, distanceM: 2.716, crossCourtDeg: 28.2, climbDeg: 11.3, pitchDeg: 5.3, seed: 100155 },
    { speedMs: 21.14, spinRps: 49.1, spinAxisDeg: 114.4, distanceM: 2.65, crossCourtDeg: 29.7, climbDeg: 9.5, pitchDeg: 13.6, seed: 200193 },
  ])('fits a steep cross-court shot at $speedMs m/s, $crossCourtDeg degrees', (shot) => {
    const flight = renderPinholeBallSamples(shot);
    const fit = fitFlight3D(flight.samples, netCam, flight)!;
    expect(fit).not.toBeNull();
    expect(Math.abs(fit.speedMs / flight.at(fit.timestampMs).speedMs - 1)).toBeLessThan(0.05);
  });

  it('is off by about as much as the ball is misread, and no more', () => {
    const larger = (s: BallFrameSample[]) => s.map((b) => ({ ...b, radiusPx: b.radiusPx * 1.05, minorRadiusPx: b.minorRadiusPx! * 1.05 }));
    const e = errors({ ...loop, distanceM: 2.4 }, larger);
    expect(e.speed).toBeLessThan(0.06);
    expect(e.bias).toBeGreaterThan(0.03);
  });

  it('gives the speed at the net only when the ball was seen crossing it', () => {
    const flight = renderPinholeBallSamples({ ...loop, maxFrames: 60, distanceM: 2.4, seed: 3 });
    const across = fitFlight3D(flight.samples, table, flight, flight.omega)!;
    expect(across.speedAtNet).toBe(true);
    const crossing = flight.samples.find((s) => s.xPx >= table.netXpx)!;
    expect(Math.abs(across.timestampMs - crossing.timestampMs)).toBeLessThan(5);

    // A serve bounces before the net: only the part up to the bounce is measured.
    const before = flight.samples.filter((s) => s.xPx < table.netXpx - 100);
    const serve = fitFlight3D(before, table, flight, flight.omega)!;
    expect(serve.speedAtNet).toBe(false);
    expect(serve.timestampMs).toBeLessThanOrEqual(before[before.length - 1].timestampMs);
    expect(serve.timestampMs).toBeGreaterThanOrEqual(before[0].timestampMs);
  });

  it('rates a clean flight high, and a short noisy one not', () => {
    const clean = renderPinholeBallSamples({ ...loop, distanceM: 0.75, maxFrames: 12, seed: 5 });
    expect(fitFlight3D(clean.samples, netCam, clean)!.speedQuality).toBe('high');
    const noise = { dotPx: 1, centerPx: 2, radiusFrac: 0.08 };
    for (let seed = 1; seed <= 10; seed++) {
      const poor = renderPinholeBallSamples({ ...loop, distanceM: 0.75, maxFrames: 4, seed, noise });
      expect(fitFlight3D(poor.samples, netCam, poor)?.speedQuality).not.toBe('high');
    }
  });

  it('falls back to the flat measurement, at low confidence, when there are too few frames', () => {
    const flight = renderPinholeBallSamples({ ...loop, distanceM: 2.4, maxFrames: 3, seed: 2 });
    expect(fitFlight3D(flight.samples, table, flight)).toBeNull();
    const shot = analyzeTrajectory(flight.samples, table, 240, 'native-camera', flight)!;
    expect(shot.speedKmh).toBeGreaterThan(40);
    expect(shot.speedQuality).toBe('low');
    expect(shot.speedAtNet).toBe(false);
  });

  it('is what a shot is measured by', () => {
    const flight = renderPinholeBallSamples({ ...loop, distanceM: 1.9, crossCourtDeg: 25, seed: 4 });
    const shot = analyzeTrajectory(flight.samples, table, 240, 'native-camera', flight)!;
    expect(Math.abs(shot.speedKmh / 3.6 / 14 - 1)).toBeLessThan(0.05);
    expect(shot.speedQuality).toBe('high');
    expect(shot.powerKmh).toBeGreaterThan(shot.speedKmh + 20);
  });

  it('measures the height over the net from the table, not from the ball, when the ball flies nearer', () => {
    // Table 0.3 m under the lens at the markers, 2.4 m away; the ball crosses 0.05 m under it.
    const flight = renderPinholeBallSamples({ ...loop, spinRps: 0, climbDeg: 0, distanceM: 1.7, heightM: -0.05, maxFrames: 40, seed: 1 });
    const { fx, cy } = flight.intrinsics;
    const markers = { ...table, netXpx: 960, pixelsPerMeter: fx / 2.4, tableYpx: cy + (0.3 / 2.4) * fx, pitchRad: 0 };
    const near = scaleToBall(flight.samples, markers);
    expect(near.pixelsPerMeter).toBeGreaterThan(1.3 * markers.pixelsPerMeter);
    expect(fitFlight3D(flight.samples, near, flight)!.netClearanceCm).toBeCloseTo(25 - 15.25, 0);
  });

  it('does not take a thing that changes size where it stands for a fast ball', () => {
    const lens = renderPinholeBallSamples({ ...loop, distanceM: 2.4, seed: 1 });
    const growing = Array.from({ length: 8 }, (_, i): BallFrameSample => ({
      timestampMs: (i * 1000) / 240, xPx: 700 + i, yPx: 500, radiusPx: 14 + i, minorRadiusPx: 14 + i, dots: [],
    }));
    expect(fitFlight3D(growing, table, lens)!.speedMs).toBeGreaterThan(10);
    expect(analyzeTrajectory(growing, table, 240, 'native-camera', lens)!.speedKmh).toBeLessThan(5);
  });

  it('survives a ball that lies still or is seen at one instant', () => {
    const [s] = renderPinholeBallSamples({ ...loop, distanceM: 2.4, seed: 1 }).samples;
    const lens = renderPinholeBallSamples({ ...loop, distanceM: 2.4, seed: 1 });
    const still = Array.from({ length: 12 }, (_, i) => ({ ...s, timestampMs: (i * 1000) / 240 }));
    const fit = fitFlight3D(still, table, lens);
    if (fit) expect(fit.speedMs).toBeLessThan(1);
    expect(fitFlight3D(Array.from({ length: 12 }, () => s), table, lens)).toBeNull();
  });
});

describe('vertical curve', () => {
  it.each([
    [0, 0],
    [60, 0],
    [60, 180],
    [160, 0],
  ])('measures the acceleration of %i rps at axis %i without being told the spin', (spinRps, spinAxisDeg) => {
    const off: number[] = [];
    for (let seed = 1; seed <= SEEDS; seed++) {
      const flight = renderPinholeBallSamples({ speedMs: 14, spinRps, spinAxisDeg, distanceM: 0.75, pitchDeg: 15, seed });
      const curve = measureVerticalAcceleration(flight.samples, flight)!;
      off.push(curve.value - flight.verticalAcceleration);
    }
    expect(Math.abs(median(off))).toBeLessThan(1.5);
    expect(median(off.map(Math.abs))).toBeLessThan(3);
  });

  it('is unknown for a flight too short to curve', () => {
    const flight = renderPinholeBallSamples({ ...loop, distanceM: 0.75, maxFrames: 4, seed: 1 });
    expect(measureVerticalAcceleration(flight.samples, flight)).toBeNull();
  });
});

describe('bounce impulse', () => {
  const TURN = 2 * Math.PI;
  /** Down onto the table and up again, with the forward speed changed by friction against the spin. */
  function bounce(speedMs: number, change: number, seed: number) {
    const shot = { spinRps: 0, distanceM: 2.4, seed };
    const pre = renderPinholeBallSamples({ ...shot, speedMs, climbDeg: -18, maxFrames: 10 });
    const post = renderPinholeBallSamples({ ...shot, speedMs: speedMs + change, climbDeg: 14, maxFrames: 10, seed: seed + 100 });
    const shift = pre.samples[9].timestampMs - post.samples[0].timestampMs + 1000 / 240;
    return { pre: pre.samples, post: post.samples.map((s) => ({ ...s, timestampMs: s.timestampMs + shift })), camera: pre };
  }
  const top = (rps: number): [number, number, number] => [0, 0, -TURN * rps];

  it('tells 160 rps topspin from 80 rps backspin by whether the table speeds the ball up', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const faster = bounce(10, 1.5, seed);
      expect(checkBounceImpulse(faster.pre, faster.post, faster.camera, top(-80), top(160))).toBe('alias');
      const slower = bounce(10, -2.2, seed);
      expect(checkBounceImpulse(slower.pre, slower.post, slower.camera, top(-80), top(160))).toBe('direct');
    }
  });

  it('says nothing about sidespin', () => {
    const { pre, post, camera } = bounce(10, 1.5, 1);
    expect(checkBounceImpulse(pre, post, camera, [0, TURN * 80, 0], [0, -TURN * 160, 0])).toBe('inconclusive');
  });
});
