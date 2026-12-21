import { describe, expect, it } from 'vitest';
import { renderPinholeFrames } from '../../src/core/ballSimulator';
import { processFrameSequence } from '../../src/core/frameTracker';

describe('Lab flights drawn through a real lens (AKS-18)', () => {
  it.each(['irregular', 'spiral'] as const)('reads a close-up shot from its pixels, %s dots', (pattern) => {
    const { frames, calibration } = renderPinholeFrames({ placement: 'net', speedMs: 14, spinRps: 60, spinAxisDeg: 0, pattern });
    const { shot } = processFrameSequence(frames, calibration, 240);
    expect(Math.abs(shot!.speedKmh / 50.4 - 1)).toBeLessThan(0.05);
    expect(Math.abs(shot!.spinRps / 60 - 1)).toBeLessThan(0.05);
    expect(Math.abs(shot!.spinAxisDeg)).toBeLessThan(10);
  });

  it.each([
    [30, 0.5],
    [0, -0.6],
    [15, 0.75],
  ])('reads the speed over the table, %i degrees cross-court and %f m nearer', (crossCourtDeg, depthOffsetM) => {
    const { frames, calibration } = renderPinholeFrames({ placement: 'table', speedMs: 14, spinRps: 60, spinAxisDeg: 0, crossCourtDeg, depthOffsetM });
    const { shot } = processFrameSequence(frames, calibration, 240);
    expect(Math.abs(shot!.speedKmh / 50.4 - 1)).toBeLessThan(0.05);
    expect(shot!.speedAtNet).toBe(true);
  });
});
