import { describe, expect, it } from 'vitest';
import { aeroAcceleration, dragCoeff, magnusCoeff } from '../../src/core/aerodynamics';
import { computePowerMetrics, magnusVertical } from '../../src/core/ballPhysics';

const TURN = 2 * Math.PI;

describe('aerodynamics (AKS-16)', () => {
  it.each([
    [6, 20, 2.6],
    [10, 60, 6.8],
    [14, 60, 13.9],
    [17, 120, 15.1],
  ])('lifts a ball at %i m/s and %i rps by %f m/s²', (speed, rps, lift) => {
    const spinning = aeroAcceleration([speed, 0, 0], [0, 0, TURN * rps]);
    expect(Math.abs(spinning[1] / lift - 1)).toBeLessThan(0.02);
    expect(magnusVertical([0, 0, TURN * rps], 1, speed)).toBeCloseTo(spinning[1], 6);
  });

  it.each([1, -1])('pushes topspin down and backspin up, flying towards %i', (dir) => {
    const top = aeroAcceleration([dir * 12, 0, 0], [0, 0, -dir * TURN * 60]);
    const back = aeroAcceleration([dir * 12, 0, 0], [0, 0, dir * TURN * 60]);
    expect(top[1]).toBeLessThan(-5);
    expect(back[1]).toBeGreaterThan(5);
    expect(Math.sign(top[0])).toBe(-dir);
  });

  it('never has negative lift, and holds the end rows outside the tables', () => {
    for (let v = 0; v <= 40; v += 0.5) {
      for (let rps = 0; rps <= 250; rps += 5) expect(magnusCoeff(v, TURN * rps)).toBeGreaterThanOrEqual(0);
    }
    expect(magnusCoeff(1, 300)).toBe(magnusCoeff(2, 300));
    expect(magnusCoeff(40, 700)).toBe(magnusCoeff(17, 700));
    expect(dragCoeff(1, 0.5)).toBe(0.55);
    expect(dragCoeff(40, 0.84)).toBeCloseTo(0.37, 9);
    expect(dragCoeff(12.5, 9)).toBeCloseTo(0.48, 9);
  });

  it('interpolates drag between speeds', () => {
    expect(dragCoeff(10, 0)).toBeCloseTo(0.48, 9);
    expect(dragCoeff(7.5, 0.575)).toBeCloseTo(0.52, 9);
  });

  it('gives power as movement plus rotation in km/h', () => {
    expect(computePowerMetrics(14, 60).powerKmh).toBeCloseTo(77.5, 0);
    expect(computePowerMetrics(14, null).powerKmh).toBeCloseTo(50.4, 1);
  });
});
