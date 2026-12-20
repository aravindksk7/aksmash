import { describe, expect, it } from 'vitest';
import { longestFlight } from '../../src/core/strokeAnalyzer';
import type { BallFrameSample } from '../../src/core/types';

const at = (frame: number, xPx: number): BallFrameSample => ({
  timestampMs: (frame * 1000) / 240, xPx, yPx: 400, radiusPx: 12, dots: [],
});

describe('longestFlight', () => {
  it('splits on gaps and on direction changes and returns the longest part', () => {
    const before = Array.from({ length: 7 }, (_, i) => at(i, i * 20));
    const forth = Array.from({ length: 12 }, (_, i) => at(30 + i, 100 + i * 20));
    const back = Array.from({ length: 9 }, (_, i) => at(42 + i, 300 - i * 20));
    expect(longestFlight([...before, ...forth, ...back], 240)).toEqual(forth);
  });

  it('returns nothing for too few samples', () => {
    expect(longestFlight([at(0, 0), at(1, 20)], 240)).toEqual([]);
  });
});
