import { describe, it, expect } from 'vitest';
import { estimateSpinFromSamples, magnusVertical, spinWindow } from '../../src/core/ballPhysics';
import { idealSamples, realisticCalibration, type Vec3 } from '../support/syntheticBall';

const TOP: Vec3 = [0, 0, -1];
const BACK: Vec3 = [0, 0, 1];
const SIDE: Vec3 = [0, 1, 0];

describe('spin solver', () => {
  it.each([20, 30, 45, 60, 75])('recovers %i rps sidespin within 5%', (rps) => {
    const r = estimateSpinFromSamples(idealSamples({ rps, axis: SIDE, fps: 240 }), 240);
    expect(Math.abs(r.spinRps - rps) / rps).toBeLessThan(0.05);
    expect(r.spinType).toBe('sidespin');
  });

  it.each([90, 100, 110])('flags %i rps sidespin as uncertain: too few dots stay in view', (rps) => {
    const r = estimateSpinFromSamples(idealSamples({ rps, axis: SIDE, fps: 240 }), 240);
    expect(r.confidence).toBeLessThanOrEqual(0.5);
  });

  it('recovers a tilted axis', () => {
    const axis: Vec3 = [0, Math.SQRT1_2, -Math.SQRT1_2];
    const r = estimateSpinFromSamples(idealSamples({ rps: 70, axis, fps: 240 }), 240);
    expect(r.spinRps).toBeCloseTo(70, 0);
    expect(r.spinAxisDeg).toBeCloseTo(45, 0);
    expect(r.spinType).toBe('mixed');
  });

  it('is confident about an unambiguous spin', () => {
    const r = estimateSpinFromSamples(idealSamples({ rps: 60, axis: TOP, fps: 240 }), 240);
    expect(r.confidence).toBeGreaterThan(0.7);
  });

  it('reports low confidence when a faster opposite spin would look identical', () => {
    // 130 rps at 240 fps turns more than half a revolution per frame.
    const r = estimateSpinFromSamples(idealSamples({ rps: 130, axis: TOP, fps: 240 }), 240);
    expect(r.confidence).toBeLessThanOrEqual(0.5);
  });

  it('uses the Magnus curve to resolve spin faster than half a turn per frame', () => {
    const cal = realisticCalibration();
    const top = estimateSpinFromSamples(
      idealSamples({ rps: 130, axis: TOP, fps: 240, frames: 16, ayMs2: -9.81 - 33 }), 240, cal);
    expect(top.spinRps).toBeCloseTo(130, 0);
    expect(top.spinType).toBe('topspin');
    expect(top.confidence).toBeGreaterThan(0.7);

    const back = estimateSpinFromSamples(
      idealSamples({ rps: 70, axis: BACK, fps: 120, frames: 16, speedMs: 15, ayMs2: -9.81 + 19 }), 120, cal);
    expect(back.spinRps).toBeCloseTo(70, 0);
    expect(back.spinType).toBe('backspin');
  });

  it('searches only the clearest stretch of a long flight, so live readings stay quick', () => {
    const long = idealSamples({ rps: 60, axis: TOP, fps: 240, frames: 48, speedMs: 12 });
    const blurred = long.map((s, i) => (i < 20 ? { ...s, dots: s.dots.slice(0, 1) } : s));
    const window = spinWindow(blurred);
    expect(window).toHaveLength(18);
    expect(blurred.indexOf(window[0])).toBeGreaterThanOrEqual(20);
    expect(blurred.indexOf(window[17]) - blurred.indexOf(window[0])).toBe(17);
    expect(spinWindow(long.slice(0, 10))).toHaveLength(10);
  });

  it.each([65, 100, 130])('measures %i rps topspin over a full 48-frame crossing', (rps) => {
    const cal = realisticCalibration();
    const ayMs2 = -9.81 + magnusVertical([0, 0, -2 * Math.PI * rps], 1, 12);
    const r = estimateSpinFromSamples(
      idealSamples({ rps, axis: TOP, fps: 240, frames: 48, speedMs: 12, ayMs2 }), 240, cal);
    expect(r.spinRps).toBeCloseTo(rps, 0);
    expect(r.spinType).toBe('topspin');
    expect(r.confidence).toBeGreaterThan(0.7);
  });

  it('gives near-zero confidence when dots are random noise', () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const samples = idealSamples({ rps: 60, axis: TOP, fps: 240 }).map((s) => ({
      ...s,
      dots: s.dots.map(() => {
        const a = rnd() * 2 * Math.PI;
        const r = Math.sqrt(rnd()) * 0.9 * s.radiusPx;
        return { x: s.xPx + r * Math.cos(a), y: s.yPx + r * Math.sin(a) };
      }),
    }));
    expect(estimateSpinFromSamples(samples, 240).confidence).toBeLessThan(0.5);
  });

  it('refuses to guess spin for plain balls and for 60 fps capture', () => {
    const plain = idealSamples({ rps: 60, axis: TOP, fps: 240 }).map((s) => ({ ...s, dots: [] }));
    expect(estimateSpinFromSamples(plain, 240).confidence).toBe(0);
    expect(estimateSpinFromSamples(idealSamples({ rps: 10, axis: TOP, fps: 60 }), 60).confidence).toBe(0);
  });
});
