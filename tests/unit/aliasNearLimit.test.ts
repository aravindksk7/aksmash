import { describe, expect, it } from 'vitest';
import { tally } from '../support/aliasShots';

describe('fast spin where the speed limit of the alias rule lies (AKS-16)', () => {
  // A ball read too large looks slower than 10 m/s, where so much spin counts as implausible.
  it.each([
    [165, 0, 10.4, 1.05],
    [165, 0, 10.4, 1.03],
    [165, 180, 10.4, 1.05],
    [165, 0, 9.5, 1],
  ])('never shows %i rps at axis %i and %f m/s backwards, ball read %f times its size', (spinRps, spinAxisDeg, speedMs, bias) => {
    expect(tally({ speedMs, spinRps, spinAxisDeg }, bias).wrong).toBe(0);
  }, 60_000);
});
