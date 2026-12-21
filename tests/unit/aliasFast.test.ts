import { describe, expect, it } from 'vitest';
import { tally } from '../support/aliasShots';

describe('spin too fast for the frame rate (AKS-16)', () => {
  it.each([150, 160, 170, 180])('never shows %i rps topspin as something else', (spinRps) => {
    expect(tally({ speedMs: 15, spinRps }).wrong).toBe(0);
  }, 60_000);

  it('is unsure of 165 rps over four frames', () => {
    expect(tally({ speedMs: 15, spinRps: 165, maxFrames: 4 })).toEqual({ right: 0, wrong: 0 });
  }, 60_000);
});
