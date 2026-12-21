import { describe, expect, it } from 'vitest';
import { tally } from '../support/aliasShots';

describe('topspin whose alias must not cost a good reading (AKS-16)', () => {
  // Counts from the solver as it was before the alias rule (e9d63af), on these same shots.
  it.each([
    [90, 5, 26],
    [90, 7, 16],
  ])('is no less sure of %i rps at %i m/s than before', (spinRps, speedMs, before) => {
    expect(tally({ speedMs, spinRps }).right).toBeGreaterThanOrEqual(before);
  }, 60_000);
});
