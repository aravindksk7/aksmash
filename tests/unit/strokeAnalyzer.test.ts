import { describe, it, expect } from 'vitest';
import { computeCalibration, scaleCalibration } from '../../src/core/calibration';
import { analyzeNativeStroke } from '../../src/core/strokeAnalyzer';
import { defaultIntrinsics } from '../../src/core/cameraGeometry';
import { idealSamples, realisticCalibration } from '../support/syntheticBall';

// The same framing as realisticCalibration(), placed on the 640x360 calibration canvas.
const canvasCal = computeCalibration({
  leftEdge: { x: 154 / 3, y: 280 },
  netTop: { x: 320, y: 250 },
  rightEdge: { x: 1766 / 3, y: 280 },
  frameWidth: 640,
  frameHeight: 360,
});

describe('native stroke analysis', () => {
  it('scales a canvas calibration to the camera frame', () => {
    const scaled = scaleCalibration(canvasCal, 1920, 1080);
    const real = realisticCalibration();
    expect(scaled.pixelsPerMeter).toBeCloseTo(real.pixelsPerMeter, 6);
    expect(scaled.tableYpx).toBeCloseTo(840, 6);
    expect(scaled.netXpx).toBeCloseTo(960, 6);
    expect(scaled.netTopYpx).toBeCloseTo(750, 6);
    expect(scaled.ballRadiusPx).toBeCloseTo(real.ballRadiusPx, 6);
    expect([scaled.frameWidth, scaled.frameHeight]).toEqual([1920, 1080]);
  });

  it('marks a calibration invalid when the frame shape differs', () => {
    expect(scaleCalibration(canvasCal, 1080, 1920).isValid).toBe(false);
  });

  const stroke = (speedMs: number) => ({
    samples: idealSamples({ rps: 60, axis: [0, 0, -1], fps: 240, speedMs, lens: defaultIntrinsics(1920, 1080) }),
    frameWidth: 1920,
    frameHeight: 1080,
    fps: 240,
  });

  it('measures true speed from 1080p samples and a 640x360 calibration', () => {
    const shot = analyzeNativeStroke(stroke(20), canvasCal)!;
    expect(shot.speedKmh).toBeCloseTo(72, 0);
    expect(shot.spinRps).toBeCloseTo(60, 0);
    expect(shot.source).toBe('native-camera');
  });

  it('keeps hard smashes but rejects implausible speeds', () => {
    expect(analyzeNativeStroke(stroke(32), canvasCal)).not.toBeNull();
    expect(analyzeNativeStroke(stroke(1), canvasCal)).toBeNull();
    expect(analyzeNativeStroke(stroke(60), canvasCal)).toBeNull();
  });

  it('stamps shots with epoch time, not device uptime', () => {
    const before = Date.now();
    expect(analyzeNativeStroke(stroke(20), canvasCal)!.timestampMs).toBeGreaterThanOrEqual(before);
  });

  it('takes its scale from the 40 mm ball when the ball is not in the plane of the table', () => {
    // Twice as close: everything, ball included, looks twice as big.
    const near = stroke(10);
    const cx = near.samples[0].xPx;
    near.samples = near.samples.map((s) => ({
      ...s,
      xPx: cx + (s.xPx - cx) * 2,
      radiusPx: s.radiusPx * 2,
      dots: s.dots.map((d) => ({ x: cx + (s.xPx - cx) * 2 + (d.x - s.xPx) * 2, y: s.yPx + (d.y - s.yPx) * 2 })),
    }));
    const shot = analyzeNativeStroke(near, canvasCal)!;
    expect(shot.speedKmh).toBeCloseTo(36, 0);
    expect(shot.spinRps).toBeCloseTo(60, 0);
  });
});
