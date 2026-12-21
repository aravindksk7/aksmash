import { describe, expect, it } from 'vitest';
import { findDots, measureEdge, type LumaImage } from '../../src/core/ballMeasure';
import { crossRadius } from '../../src/core/ballPhysics';
import { scaleToBall } from '../../src/core/strokeAnalyzer';
import type { BallFrameSample } from '../../src/core/types';
import { realisticCalibration } from '../support/syntheticBall';
import crops from '../fixtures/real-ball-crops.json';
import swift from '../fixtures/swift-ball-crops.json';

const FLIGHT = { x: 1, y: 0 };

function imageOf(luma: string): LumaImage {
  const bytes = Buffer.from(luma, 'base64');
  return { width: crops.size, height: crops.size, at: (x, y) => bytes[y * crops.size + x] };
}

const near = (p: { x: number; y: number }, list: number[][], reach: number) =>
  list.some(([x, y]) => Math.hypot(p.x - x, p.y - y) < reach);

describe('Measuring a real ball', () => {
  const measured = crops.frames.map((frame) => {
    const image = imageOf(frame.luma);
    const edge = measureEdge(image, { x: 32, y: 32, radius: 15 }, FLIGHT);
    return edge && { edge, dots: findDots(image, edge, edge.blurLength, FLIGHT) };
  });

  it('finds the edge in all but one of the frames', () => {
    expect(measured.filter((m) => !m).length).toBeLessThanOrEqual(1);
  });

  it.each(crops.frames.map((_, i) => i))('finds the dots marked by eye in frame %i', (i) => {
    const m = measured[i];
    if (!m) return;
    const { dots, rimDots } = crops.frames[i];
    expect(dots.filter(([x, y]) => !near({ x, y }, m.dots.map((d) => [d.x, d.y]), 1.8))).toEqual([]);
    expect(m.dots.filter((d) => !near(d, [...dots, ...rimDots], 3)).length).toBeLessThanOrEqual(1);
  });

  it('measures the same as the Swift tracker', () => {
    expect(swift).toHaveLength(crops.frames.length);
    swift.forEach((s, i) => {
      const m = measured[i];
      expect(Boolean(m)).toBe('radius' in s);
      if (!m || !('radius' in s)) return;
      expect(Math.hypot(m.edge.x - s.x!, m.edge.y - s.y!)).toBeLessThan(0.01);
      expect(Math.abs(m.edge.radius - s.radius!)).toBeLessThan(0.01);
      expect(m.dots).toHaveLength(s.dots!.length);
      expect(m.dots.every((d) => near(d, s.dots!, 0.01))).toBe(true);
    });
  });
});

describe('Frames whose ball size is unsure', () => {
  const frame = (minorRadiusPx: number, sharp?: boolean): BallFrameSample => ({
    timestampMs: 0, xPx: 0, yPx: 0, radiusPx: minorRadiusPx, minorRadiusPx, sharp, dots: [],
  });

  it('take the size the sure frames agree on', () => {
    const samples = [frame(20, true), frame(28, false), frame(21, true), frame(28, false), frame(22, true)];
    expect(crossRadius(samples)(samples[1])).toBe(21);
    expect(crossRadius(samples)(samples[0])).toBe(20);
  });

  it('keep their own size when no frame says how sure it is', () => {
    const samples = [frame(20), frame(28), frame(21)];
    expect(crossRadius(samples)(samples[1])).toBe(28);
  });

  it('do not set the scale of a close-up shot', () => {
    const cal = { ...realisticCalibration(), scaleFromBall: true };
    const samples = [frame(20, true), frame(28, false), frame(21, true), frame(28, false), frame(28, false), frame(28, false), frame(22, true)];
    expect(scaleToBall(samples, cal).ballRadiusPx).toBe(21);
  });
});
