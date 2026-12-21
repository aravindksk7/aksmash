import { describe, expect, it } from 'vitest';
import { renderPinholeBallSamples } from '../../src/core/ballSimulator';
import { calibrationOf, DEFAULT_CAMERA_CONFIG, hasDots } from '../../src/core/cameraConfig';
import { analyzeNativeStroke } from '../../src/core/strokeAnalyzer';
import type { NativeStroke } from '../../src/core/types';

/** Measured on the 640-wide calibration canvas, while strokes are 1920 wide. */
const calibration = calibrationOf(DEFAULT_CAMERA_CONFIG);
const lens = { fx: 1700, fy: 1700, cx: 960, cy: 540, source: 'calibrated' as const };

function strokeOf(shot: Partial<Parameters<typeof renderPinholeBallSamples>[0]>, withCamera = true): NativeStroke {
  const { samples, intrinsics, gravity } = renderPinholeBallSamples({
    speedMs: 14, spinRps: 60, distanceM: 0.8, seed: 3, intrinsics: lens, ...shot,
  });
  return { samples, frameWidth: 1920, frameHeight: 1080, fps: 240, ...(withCamera && { intrinsics, gravity }) };
}

describe('the camera behind a stroke (AKS-13)', () => {
  it("reads spin through the stroke's own lens, in the stroke's own pixels", () => {
    const shot = analyzeNativeStroke(strokeOf({}), calibration)!;
    expect(Math.abs(shot.spinRps / 60 - 1)).toBeLessThan(0.05);
    expect(Math.abs(shot.spinAxisDeg)).toBeLessThan(10);
  });

  it('assumes an ordinary phone lens when the stroke does not say', () => {
    const shot = analyzeNativeStroke(strokeOf({}, false), calibration)!;
    expect(Math.abs(shot.spinRps / 60 - 1)).toBeLessThan(0.05);
    expect(Number.isFinite(shot.spinAxisDeg)).toBe(true);
  });

  it.each([1, 2, 3, 4])('measures the spin axis against gravity when the camera looks down (seed %i)', (seed) => {
    const shot = analyzeNativeStroke(strokeOf({ pitchDeg: 30, spinRps: 40, spinAxisDeg: 45, speedMs: 9, seed }), calibration)!;
    expect(Math.abs(shot.spinAxisDeg - 45)).toBeLessThan(10);
  });
});

describe('ball modes', () => {
  it('knows which balls have dots to read', () => {
    expect(hasDots('spinsight-dotted')).toBe(true);
    expect(hasDots('standard-plain')).toBe(false);
  });
});
