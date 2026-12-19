import { describe, it, expect } from 'vitest';
import {
  computeSpeedMetrics,
  projectDotToHemisphere,
  estimateSpinFromSamples,
  computePowerMetrics,
  analyzeTrajectory,
} from '../../src/core/ballPhysics';
import { computeCalibration, ITTF_BALL_MASS_KG, ITTF_BALL_RADIUS_M } from '../../src/core/calibration';
import type { BallFrameSample, Point2D } from '../../src/core/types';

function makeLevelCal() {
  // 400 px/m at 1280x720
  return computeCalibration({
    leftEdge: { x: 100, y: 600 },
    netTop: { x: 648, y: 539 },
    rightEdge: { x: 1196, y: 600 },
    frameWidth: 1280,
    frameHeight: 720,
  });
}

type Vec3 = [number, number, number];

function rotateVecAroundAxis(v: Vec3, axis: Vec3, angleRad: number): Vec3 {
  const len = Math.hypot(axis[0], axis[1], axis[2]) || 1;
  const kx = axis[0] / len;
  const ky = axis[1] / len;
  const kz = axis[2] / len;
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  const dot = kx * v[0] + ky * v[1] + kz * v[2];
  const cx = ky * v[2] - kz * v[1];
  const cy = kz * v[0] - kx * v[2];
  const cz = kx * v[1] - ky * v[0];
  return [
    v[0] * cos + cx * sin + kx * dot * (1 - cos),
    v[1] * cos + cy * sin + ky * dot * (1 - cos),
    v[2] * cos + cz * sin + kz * dot * (1 - cos),
  ];
}

function generateRotatingBallSamples(opts: {
  speedKmh: number;
  spinRps: number;
  axis: Vec3;
  fps: number;
  frames: number;
  launchAngleDeg?: number;
  radiusPx?: number;
}): BallFrameSample[] {
  const cal = makeLevelCal();
  const radiusPx = opts.radiusPx ?? 42;
  const dtSec = 1 / opts.fps;
  const speedMs = opts.speedKmh / 3.6;
  const launchRad = ((opts.launchAngleDeg ?? 0) * Math.PI) / 180;
  const vxPx = speedMs * Math.cos(launchRad) * cal.pixelsPerMeter;
  const vyPx = -speedMs * Math.sin(launchRad) * cal.pixelsPerMeter;

  // Golden-spiral distributed dots (like Spinsight 12-16 dot pattern)
  const baseDots: Vec3[] = [];
  const N = 16;
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < N; i++) {
    const y = 1 - (i / (N - 1)) * 2;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = golden * i;
    baseDots.push([Math.cos(theta) * r, y, Math.sin(theta) * r]);
  }

  const samples: BallFrameSample[] = [];
  for (let f = 0; f < opts.frames; f++) {
    const tSec = f * dtSec;
    const cx = 300 + vxPx * tSec;
    const cy = 420 + vyPx * tSec;
    const totalAngle = 2 * Math.PI * opts.spinRps * tSec;

    const visibleDots: Point2D[] = [];
    for (const d of baseDots) {
      const rot = rotateVecAroundAxis(d, opts.axis, totalAngle);
      // Keep dots safely on front hemisphere (avoiding edge distortion)
      if (rot[2] > 0.28) {
        visibleDots.push({
          x: cx + rot[0] * radiusPx,
          y: cy - rot[1] * radiusPx,
        });
      }
    }

    samples.push({
      timestampMs: tSec * 1000,
      xPx: cx,
      yPx: cy,
      radiusPx,
      dots: visibleDots,
    });
  }
  return samples;
}

describe('Ball physics, 3D dot-pattern spin solver & power (AKS-2, AKS-3)', () => {
  it('computes accurate speed at 50 km/h and 95 km/h', () => {
    const cal = makeLevelCal();
    const s50 = generateRotatingBallSamples({ speedKmh: 50, spinRps: 0, axis: [0, 0, -1], fps: 240, frames: 12 });
    const m50 = computeSpeedMetrics(s50, cal);
    expect(m50.speedKmh).toBeCloseTo(50, 1);
    expect(m50.speedMph).toBeCloseTo(50 * 0.621371, 1);

    const s95 = generateRotatingBallSamples({ speedKmh: 95, spinRps: 0, axis: [0, 0, -1], fps: 240, frames: 10, launchAngleDeg: 8 });
    const m95 = computeSpeedMetrics(s95, cal);
    expect(m95.speedKmh).toBeCloseTo(95, 1);
    expect(m95.launchAngleDeg).toBeCloseTo(8, 1);
  });

  it('returns zeros gracefully when fewer than 2 samples exist', () => {
    const cal = makeLevelCal();
    const m = computeSpeedMetrics([], cal);
    expect(m.speedKmh).toBe(0);
    expect(m.speedMs).toBe(0);
    expect(m.speedMph).toBe(0);
  });

  it('projects front-hemisphere dots and rejects edge dots outside 0.96 radius²', () => {
    const center = { x: 100, y: 100 };
    const pCenter = projectDotToHemisphere({ x: 100, y: 100 }, center, 40);
    expect(pCenter).toEqual({ x: 0, y: 0, z: 1 });

    const pUp = projectDotToHemisphere({ x: 100, y: 80 }, center, 40);
    expect(pUp!.x).toBeCloseTo(0, 4);
    expect(pUp!.y).toBeCloseTo(0.5, 4); // math +Y is up
    expect(pUp!.z).toBeCloseTo(Math.sqrt(0.75), 4);

    const pEdge = projectDotToHemisphere({ x: 140, y: 100 }, center, 40);
    expect(pEdge).toBeNull();
  });

  it('recovers 0 rps no-spin flat ball accurately', () => {
    const samples = generateRotatingBallSamples({ speedKmh: 65, spinRps: 0, axis: [0, 0, -1], fps: 240, frames: 12 });
    const res = estimateSpinFromSamples(samples, 240);
    expect(res.spinRps).toBeLessThan(2);
    expect(res.spinType).toBe('no-spin');
  });

  it('recovers 60 rps and 110 rps topspin traveling left-to-right within ±5%', () => {
    // Traveling +X (left to right): topspin rotates top forward (+X) => omega = (0, 0, -1)
    const s60 = generateRotatingBallSamples({ speedKmh: 55, spinRps: 60, axis: [0, 0, -1], fps: 240, frames: 14 });
    const r60 = estimateSpinFromSamples(s60, 240);
    expect(r60.spinRps).toBeGreaterThan(57);
    expect(r60.spinRps).toBeLessThan(63);
    expect(r60.spinType).toBe('topspin');
    expect(r60.confidence).toBeGreaterThan(0.7);

    const s110 = generateRotatingBallSamples({ speedKmh: 72, spinRps: 110, axis: [0, 0, -1], fps: 240, frames: 14 });
    const r110 = estimateSpinFromSamples(s110, 240);
    expect(r110.spinRps).toBeGreaterThan(104.5);
    expect(r110.spinRps).toBeLessThan(115.5);
    expect(r110.spinType).toBe('topspin');
  });

  it('recovers 75 rps backspin accurately within ±5%', () => {
    // Traveling +X: backspin => omega = (0, 0, +1)
    const s75 = generateRotatingBallSamples({ speedKmh: 40, spinRps: 75, axis: [0, 0, 1], fps: 240, frames: 14 });
    const r75 = estimateSpinFromSamples(s75, 240);
    expect(r75.spinRps).toBeGreaterThan(71.25);
    expect(r75.spinRps).toBeLessThan(78.75);
    expect(r75.spinType).toBe('backspin');
  });

  it('recovers 45 rps sidespin accurately within ±5%', () => {
    // Sidespin around vertical Y axis => omega = (0, 1, 0)
    const s45 = generateRotatingBallSamples({ speedKmh: 38, spinRps: 45, axis: [0, 1, 0], fps: 240, frames: 14 });
    const r45 = estimateSpinFromSamples(s45, 240);
    expect(r45.spinRps).toBeGreaterThan(42.75);
    expect(r45.spinRps).toBeLessThan(47.25);
    expect(r45.spinType).toBe('sidespin');
  });

  it('computes kinetic energy (mJ), spinEffect, and composite powerScore accurately', () => {
    const speedMs = 20; // 72 km/h
    const spinRps = 100;
    const p = computePowerMetrics(speedMs, spinRps);

    const et = 0.5 * ITTF_BALL_MASS_KG * speedMs * speedMs;
    const inertia = (2 / 3) * ITTF_BALL_MASS_KG * ITTF_BALL_RADIUS_M * ITTF_BALL_RADIUS_M;
    const omega = 2 * Math.PI * spinRps;
    const er = 0.5 * inertia * omega * omega;
    expect(p.energyMj).toBeCloseTo((et + er) * 1000, 1);
    expect(p.powerScore).toBeGreaterThan(50);
    expect(p.powerScore).toBeLessThanOrEqual(120);
    expect(p.spinEffect).toBeGreaterThan(40);
  });

  it('analyzeTrajectory rejects trajectories with fewer than 2 frames', () => {
    const cal = makeLevelCal();
    expect(analyzeTrajectory([], cal, 240, 'video-lab')).toBeNull();
    const one = generateRotatingBallSamples({ speedKmh: 60, spinRps: 80, axis: [0, 0, -1], fps: 240, frames: 1 });
    expect(analyzeTrajectory(one, cal, 240, 'video-lab')).toBeNull();
  });

  it('analyzeTrajectory returns complete ShotTelemetry from rotating dotted ball', () => {
    const cal = makeLevelCal();
    const samples = generateRotatingBallSamples({ speedKmh: 68, spinRps: 90, axis: [0, 0, -1], fps: 240, frames: 12, launchAngleDeg: 5 });
    const shot = analyzeTrajectory(samples, cal, 240, 'video-lab');

    expect(shot).not.toBeNull();
    expect(shot!.speedKmh).toBeCloseTo(68, 1);
    expect(shot!.spinRps).toBeGreaterThan(85);
    expect(shot!.spinRps).toBeLessThan(95);
    expect(shot!.spinType).toBe('topspin');
    expect(shot!.source).toBe('video-lab');
    expect(shot!.fps).toBe(240);
  });
});
