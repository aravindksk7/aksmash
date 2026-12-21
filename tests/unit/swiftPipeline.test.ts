import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { computeCalibration } from '../../src/core/calibration';
import { analyzeNativeStroke } from '../../src/core/strokeAnalyzer';
import type { NativeStroke } from '../../src/core/types';

type Case = { name: string; speedKmh: number; spinRps: number; spinAxisDeg: number; stroke: NativeStroke };

/** Strokes tracked by the real Swift BallTracker; regenerate with `npm run test:swift`. */
const cases: Case[] = JSON.parse(readFileSync('tests/fixtures/swift-strokes.json', 'utf8'));

const calibration = computeCalibration({
  leftEdge: { x: 154 / 3, y: 280 },
  netTop: { x: 320, y: 250 },
  rightEdge: { x: 1766 / 3, y: 280 },
  frameWidth: 640,
  frameHeight: 360,
});

describe('Swift capture to shot telemetry', () => {
  it.each(cases)('measures $name at $spinRps rps and $speedKmh km/h', (c) => {
    const shot = analyzeNativeStroke(c.stroke, calibration)!;
    expect(Math.abs(shot.speedKmh - c.speedKmh) / c.speedKmh).toBeLessThan(0.03);
    expect(Math.abs(shot.spinRps - c.spinRps) / c.spinRps).toBeLessThan(0.05);
    expect(shot.spinType).toBe(c.name);
    if (c.spinRps > 10) expect(Math.abs(((shot.spinAxisDeg - c.spinAxisDeg + 540) % 360) - 180)).toBeLessThan(10);
  });
});
