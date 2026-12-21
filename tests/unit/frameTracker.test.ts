import { describe, it, expect } from 'vitest';
import { renderSyntheticBallSequence, generateSimulatedShot, type SyntheticFrame } from '../../src/core/ballSimulator';
import { detectBallAndDotsInRgba, processFrameSequence } from '../../src/core/frameTracker';
import { realisticCalibration } from '../support/syntheticBall';

const cal = realisticCalibration();
const W = 1920;
const H = 1080;

function render(spinRps: number, spinAxisDeg: number) {
  return renderSyntheticBallSequence({
    width: W, height: H, speedKmh: 50, spinRps, spinAxisDeg, fps: 240, frameCount: 10,
    ballRadiusPx: cal.ballRadiusPx, cal,
  }).frames;
}

function paintWhite(frames: SyntheticFrame[], x0: number, y0: number, x1: number, y1: number) {
  for (const f of frames)
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) f.rgba.set([240, 240, 240, 255], (y * W + x) * 4);
}

describe('Synthetic ball simulator & RGBA pixel frame tracker (AKS-5)', () => {
  it('finds the ball center, radius and interior dots at realistic size', () => {
    const f = render(60, 0)[0];
    const d = detectBallAndDotsInRgba(f.rgba, W, H, { expectedRadiusPx: cal.ballRadiusPx });
    expect(d.found).toBe(true);
    expect(Math.hypot(d.xPx - f.centerX, d.yPx - f.centerY)).toBeLessThan(1);
    expect(Math.abs(d.minorRadiusPx! / cal.ballRadiusPx - 1)).toBeLessThan(0.03);
    expect(d.sharp).toBe(true);
    expect(d.dots.length).toBeGreaterThanOrEqual(3);
  });

  it('returns found=false for an empty dark arena frame', () => {
    const dark = new Uint8ClampedArray(320 * 180 * 4);
    for (let i = 3; i < dark.length; i += 4) dark[i] = 255;
    const detected = detectBallAndDotsInRgba(dark, 320, 180);
    expect(detected.found).toBe(false);
    expect(detected.dots).toHaveLength(0);
  });

  it.each([
    ['topspin', 65, 0],
    ['topspin', 100, 0],
    ['backspin', 65, 180],
    ['sidespin', 20, 90],
    ['sidespin', 65, 90],
  ])('recovers speed and %s at %i rps from pixels within 10%', (type, rps, axis) => {
    const { shot } = processFrameSequence(render(rps, axis), cal, 240);
    expect(Math.abs(shot!.speedKmh / 50 - 1)).toBeLessThan(0.02);
    expect(Math.abs(shot!.spinRps - rps) / rps).toBeLessThan(0.1);
    expect(shot!.spinType).toBe(type);
  });

  it('ignores the white table edge and net tape', () => {
    const frames = render(65, 0);
    paintWhite(frames, 154, 838, 1766, 850);
    paintWhite(frames, 956, 750, 965, 759);
    const { samples, shot } = processFrameSequence(frames, cal, 240);
    expect(samples).toHaveLength(10);
    expect(Math.abs(shot!.speedKmh / 50 - 1)).toBeLessThan(0.02);
    expect(shot!.spinRps).toBeCloseTo(65, -1);
  });

  it('tracks the ball while it crosses a static white line', () => {
    const frames = render(65, 0);
    const y = Math.round(frames[0].centerY);
    for (const f of frames) {
      // Line sits behind the ball, so only paint pixels that are still backdrop.
      for (let yy = y - 2; yy < y + 2; yy++)
        for (let x = 0; x < W; x++) {
          const i = (yy * W + x) * 4;
          if (f.rgba[i] === 13) f.rgba.set([240, 240, 240, 255], i);
        }
    }
    const { samples, shot } = processFrameSequence(frames, cal, 240);
    expect(Math.abs(shot!.speedKmh / 50 - 1)).toBeLessThan(0.05);
    const sure = samples.filter((s) => s.sharp);
    // The line splits the ball in two, so the frames before it falls clear only see part of it, and say so.
    expect(sure.length).toBeGreaterThanOrEqual(4);
    for (const s of sure) expect(Math.abs(s.minorRadiusPx! / cal.ballRadiusPx - 1)).toBeLessThan(0.03);
  });

  it('generates realistic preset simulated shots', () => {
    expect(generateSimulatedShot('topspin-loop').spinType).toBe('topspin');
    expect(generateSimulatedShot('heavy-backspin').spinType).toBe('backspin');
    expect(generateSimulatedShot('sidespin-serve').spinType).toBe('sidespin');
    expect(generateSimulatedShot('flat-smash').speedKmh).toBeGreaterThan(80);
  });
});
