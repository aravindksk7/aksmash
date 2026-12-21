import { describe, expect, it } from 'vitest';
import { renderPinholeBallSamples } from '../../src/core/ballSimulator';
import { fallsLikeABall } from '../../src/core/flight3d';
import { analyzeNativeStroke } from '../../src/core/strokeAnalyzer';
import type { BallFrameSample, CalibrationProfile, NativeStroke } from '../../src/core/types';

const closeUp: CalibrationProfile = {
  pixelsPerMeter: 1350, tableYpx: 800, netXpx: 960, netTopYpx: 0, tiltAngleRad: 0, ballRadiusPx: 27,
  frameWidth: 1920, frameHeight: 1080, isValid: true, warnings: [], scaleFromBall: true,
};
const lens = { fx: 1400, fy: 1400, cx: 960, cy: 540, source: 'calibrated' as const };

/** Something round, 1 m from a level camera, at `at(seconds)` metres across and up. */
function moving(frames: number, at: (t: number) => [number, number]): NativeStroke {
  const samples: BallFrameSample[] = Array.from({ length: frames }, (_, i) => {
    const [x, y] = at(i / 240);
    return { timestampMs: (i * 1000) / 240, xPx: 960 + 1400 * x, yPx: 540 - 1400 * y, radiusPx: 28, minorRadiusPx: 28, sharp: true, dots: [{ x: 960 + 1400 * x, y: 540 - 1400 * y }] };
  });
  return { samples, frameWidth: 1920, frameHeight: 1080, fps: 240, intrinsics: lens, gravity: [0, -1, 0] };
}

describe('things that move but do not fly (AKS-16)', () => {
  it('ignores something carried across the picture', () => {
    expect(analyzeNativeStroke(moving(60, (t) => [-0.5 + 4 * t, 0.1]), closeUp)).toBeNull();
  });

  it('ignores a racquet swung upwards in an arc', () => {
    const arc = (t: number): [number, number] => [0.6 * Math.sin(7 * t - 0.8), 0.3 - 0.6 * Math.cos(7 * t - 0.8)];
    expect(analyzeNativeStroke(moving(50, arc), closeUp)).toBeNull();
  });

  it.each([
    [5, 23, 0], [6, 22, 180], [6, 25, 90], [10, 60, 180], [14, 90, 0], [20, 80, 180],
  ])('keeps a ball at %i m/s with %i rps, axis %i', (speedMs, spinRps, spinAxisDeg) => {
    for (let seed = 1; seed <= 5; seed++) {
      const { samples, intrinsics, gravity } = renderPinholeBallSamples({ speedMs, spinRps, spinAxisDeg, distanceM: 1, seed });
      expect(fallsLikeABall(samples, { intrinsics, gravity })).toBe(true);
    }
  });
});
