import { describe, expect, it } from 'vitest';
import { tally } from '../support/aliasShots';

/** A phone too busy to look at every frame hands over every other one, which halves the spin that is certain. */
describe('spin when every other frame is skipped (AKS-16)', () => {
  it.each([[23, 0, 5.1], [22, 180, 6], [25, 90, 6]])('reads %i rps at axis %i on a slow ball', (spinRps, spinAxisDeg, speedMs) => {
    const { right, wrong } = tally({ speedMs, spinRps, spinAxisDeg, fps: 120 });
    expect(wrong).toBe(0);
    expect(right).toBeGreaterThanOrEqual(36);
  }, 60_000);

  it.each([[65, 0, 6], [60, 180, 7], [80, 0, 8]])('never shows %i rps at axis %i and %i m/s backwards', (spinRps, spinAxisDeg, speedMs) => {
    expect(tally({ speedMs, spinRps, spinAxisDeg, fps: 120 }).wrong).toBe(0);
  }, 60_000);
});
