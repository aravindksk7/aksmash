import { describe, expect, it } from 'vitest';
import { tally } from '../support/aliasShots';

describe('sidespin, which neither curves down nor grips the table (AKS-16)', () => {
  it.each([60, 80])('is unsure of %i rps at 14 m/s', (spinRps) => {
    expect(tally({ speedMs: 14, spinRps, spinAxisDeg: 90 })).toEqual({ right: 0, wrong: 0 });
  }, 60_000);

  it('reads 40 rps at 14 m/s', () => {
    expect(tally({ speedMs: 14, spinRps: 40, spinAxisDeg: 90 }).right).toBeGreaterThanOrEqual(32);
  }, 60_000);
});
