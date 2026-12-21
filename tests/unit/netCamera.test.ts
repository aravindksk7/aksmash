import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { calibrationOf, completeCameraConfig, DEFAULT_CAMERA_CONFIG, type CameraConfig } from '../../src/core/cameraConfig';
import { analyzeNativeStroke } from '../../src/core/strokeAnalyzer';
import type { NativeStroke } from '../../src/core/types';

type Case = { name: string; speedKmh: number; spinRps: number; spinAxisDeg: number; stroke: NativeStroke };
type Fixture = { setup: { xPx: number; yPx: number; radiusPx: number; pitchRad: number }; strokes: Case[] };

/** Close-ups with blur and shading, tracked by the real Swift BallTracker; from `npm run test:swift`. */
const { setup, strokes }: Fixture = JSON.parse(readFileSync('tests/fixtures/swift-net-strokes.json', 'utf8'));
const config: CameraConfig = {
  ...DEFAULT_CAMERA_CONFIG,
  placement: 'net',
  ballSetup: { ...setup, lensPosition: 0.6, dotsSeen: 5 },
};

describe('net camera', () => {
  it.each(strokes)('measures $name at $spinRps rps and $speedKmh km/h, looking down at the ball', (c) => {
    const shot = analyzeNativeStroke(c.stroke, calibrationOf(config))!;
    expect(Math.abs(shot.speedKmh / c.speedKmh - 1)).toBeLessThan(0.05);
    expect(Math.abs(shot.spinRps - c.spinRps)).toBeLessThan(Math.max(2, c.spinRps * 0.05));
    expect(shot.spinType).toBe(c.name);
    if (c.spinRps > 10) expect(Math.abs(((shot.spinAxisDeg - c.spinAxisDeg + 540) % 360) - 180)).toBeLessThan(10);
    // A flat smash is too quick to be sure about; it may be marked uncertain.
    if (c.spinRps > 10) expect(shot.confidence).toBeGreaterThan(0.7);
  });

  it('measures by the ball, so passing nearer or farther than the setup ball does not matter', () => {
    const [c] = strokes;
    const farther = { ...config, ballSetup: { ...config.ballSetup!, radiusPx: setup.radiusPx * 1.2 } };
    expect(Math.abs(analyzeNativeStroke(c.stroke, calibrationOf(farther))!.speedKmh / c.speedKmh - 1)).toBeLessThan(0.05);
  });

  it('cannot measure until a ball has been set up', () => {
    expect(calibrationOf({ ...config, ballSetup: null }).isValid).toBe(false);
  });

  it('opens settings saved before this mode existed', () => {
    const { placement: _p, ballSetup: _b, ...old } = DEFAULT_CAMERA_CONFIG;
    expect(completeCameraConfig(old as CameraConfig)).toEqual(DEFAULT_CAMERA_CONFIG);
  });
});
