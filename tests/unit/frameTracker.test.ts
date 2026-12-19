import { describe, it, expect } from 'vitest';
import { computeCalibration } from '../../src/core/calibration';
import { renderSyntheticBallSequence, generateSimulatedShot } from '../../src/core/ballSimulator';
import { detectBallAndDotsInRgba, processFrameSequence } from '../../src/core/frameTracker';

describe('Synthetic ball simulator & RGBA pixel frame tracker (AKS-5)', () => {
  const cal = computeCalibration({
    leftEdge: { x: 40, y: 280 },
    netTop: { x: 320, y: 248 },
    rightEdge: { x: 600, y: 280 },
    frameWidth: 640,
    frameHeight: 320,
  });

  it('detects the white ball centroid, radius, and interior black dots in a single frame', () => {
    const seq = renderSyntheticBallSequence({
      width: 640,
      height: 320,
      speedKmh: 50,
      spinRps: 60,
      spinAxisDeg: 0,
      fps: 240,
      frameCount: 3,
      ballRadiusPx: 30,
      cal,
    });

    const detected = detectBallAndDotsInRgba(seq.frames[0].rgba, 640, 320);
    expect(detected.found).toBe(true);
    expect(detected.radiusPx).toBeGreaterThan(24);
    expect(detected.radiusPx).toBeLessThan(36);
    expect(detected.dots.length).toBeGreaterThanOrEqual(3);
  });

  it('returns found=false for an empty dark arena frame', () => {
    const dark = new Uint8ClampedArray(320 * 180 * 4);
    for (let i = 3; i < dark.length; i += 4) dark[i] = 255;
    const detected = detectBallAndDotsInRgba(dark, 320, 180);
    expect(detected.found).toBe(false);
    expect(detected.dots).toHaveLength(0);
  });

  it('recovers speed and topspin from rendered RGBA pixel frames within ±10%', () => {
    const seq = renderSyntheticBallSequence({
      width: 640,
      height: 320,
      speedKmh: 48,
      spinRps: 65,
      spinAxisDeg: 0,
      fps: 240,
      frameCount: 10,
      ballRadiusPx: 30,
      cal,
    });

    const { samples, shot } = processFrameSequence(seq.frames, cal, 240, 'video-lab');
    expect(samples.length).toBeGreaterThanOrEqual(8);
    expect(shot).not.toBeNull();
    expect(shot!.speedKmh).toBeGreaterThan(43);
    expect(shot!.speedKmh).toBeLessThan(53);
    expect(shot!.spinRps).toBeGreaterThan(58.5);
    expect(shot!.spinRps).toBeLessThan(71.5);
    expect(shot!.spinType).toBe('topspin');
  });

  it('generates realistic preset simulated shots', () => {
    const topspin = generateSimulatedShot('topspin-loop');
    expect(topspin.spinType).toBe('topspin');
    expect(topspin.spinRps).toBeGreaterThan(60);

    const backspin = generateSimulatedShot('heavy-backspin');
    expect(backspin.spinType).toBe('backspin');

    const sidespin = generateSimulatedShot('sidespin-serve');
    expect(sidespin.spinType).toBe('sidespin');

    const smash = generateSimulatedShot('flat-smash');
    expect(smash.speedKmh).toBeGreaterThan(80);
  });
});
