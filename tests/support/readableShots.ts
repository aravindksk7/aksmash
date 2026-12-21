import { expect, it } from 'vitest';
import { estimateSpinFromSamples } from '../../src/core/ballPhysics';
import { renderPinholeBallSamples, type DotPatternName, type PinholeShotOptions } from '../../src/core/ballSimulator';

const SEEDS = 40;
const axisGap = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

/** How many of the seeded shots read within 5% of the spin and 10° of the axis. */
export function readable(shot: Omit<PinholeShotOptions, 'seed'>, focalError = 1): number {
  let good = 0;
  for (let seed = 1; seed <= SEEDS; seed++) {
    const { samples, intrinsics } = renderPinholeBallSamples({ ...shot, seed });
    const guess = { ...intrinsics, fx: intrinsics.fx * focalError, fy: intrinsics.fy * focalError };
    const spin = estimateSpinFromSamples(samples, 240, undefined, { intrinsics: guess });
    if (Math.abs(spin.spinRps / shot.spinRps - 1) < 0.05 && axisGap(spin.spinAxisDeg, shot.spinAxisDeg ?? 0) < 10) good++;
  }
  return good;
}

const SHOTS = [
  { speedMs: 8, spinRps: 40, spinAxisDeg: 0 },
  { speedMs: 14, spinRps: 60, spinAxisDeg: 0 },
  { speedMs: 14, spinRps: 90, spinAxisDeg: 0 },
  { speedMs: 17, spinRps: 100, spinAxisDeg: 0 },
  { speedMs: 14, spinRps: 60, spinAxisDeg: 180 },
  { speedMs: 14, spinRps: 40, spinAxisDeg: 90 },
];

/** One test file per pattern: the solver is slow, and Vitest runs files side by side. */
export function testCloseUpShots(pattern: DotPatternName): void {
  it.each(SHOTS)('reads $spinRps rps at $speedMs m/s, axis $spinAxisDeg', (shot) => {
    expect(readable({ ...shot, pattern, distanceM: 0.75 })).toBeGreaterThanOrEqual(38);
  }, 60_000);
}
