import { describe, expect, it } from 'vitest';
import { tally } from '../support/aliasShots';

describe('topspin whose alias must not cost a good reading (AKS-16)', () => {
  it.each([12, 14, 17])('reads 60 rps at %i m/s', (speedMs) => {
    const { right, wrong } = tally({ speedMs, spinRps: 60 });
    expect(wrong).toBe(0);
    expect(right).toBeGreaterThanOrEqual(32);
  }, 60_000);
});
