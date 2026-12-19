import { describe, it, expect } from 'vitest';
import {
  ITTF_TABLE_LENGTH_M,
  ITTF_TABLE_WIDTH_M,
  ITTF_NET_HEIGHT_M,
  ITTF_BALL_DIAMETER_M,
  ITTF_BALL_RADIUS_M,
  ITTF_BALL_MASS_KG,
  computeCalibration,
  pixelToTableMeters,
  createDefaultCalibration,
} from '../../src/core/calibration';

describe('ITTF table calibration (AKS-1)', () => {
  it('exposes exact ITTF table and ball constants', () => {
    expect(ITTF_TABLE_LENGTH_M).toBeCloseTo(2.74, 4);
    expect(ITTF_TABLE_WIDTH_M).toBeCloseTo(1.525, 4);
    expect(ITTF_NET_HEIGHT_M).toBeCloseTo(0.1525, 4);
    expect(ITTF_BALL_DIAMETER_M).toBeCloseTo(0.04, 4);
    expect(ITTF_BALL_RADIUS_M).toBeCloseTo(0.02, 4);
    expect(ITTF_BALL_MASS_KG).toBeCloseTo(0.0027, 5);
  });

  it('computes accurate pixelsPerMeter and ballRadiusPx for a level side-on frame', () => {
    const cal = computeCalibration({
      leftEdge: { x: 100, y: 600 },
      netTop: { x: 648, y: 539 },
      rightEdge: { x: 1196, y: 600 },
      frameWidth: 1280,
      frameHeight: 720,
    });

    // Span = 1096 px over 2.74 m => exactly 400 px/m
    expect(cal.isValid).toBe(true);
    expect(cal.warnings).toHaveLength(0);
    expect(cal.pixelsPerMeter).toBeCloseTo(400, 2);
    expect(cal.tableYpx).toBeCloseTo(600, 2);
    expect(cal.netXpx).toBeCloseTo(648, 2);
    expect(cal.tiltAngleRad).toBeCloseTo(0, 5);
    expect(cal.ballRadiusPx).toBeCloseTo(400 * 0.02, 2);
  });

  it('handles a tilted camera horizon accurately when transforming coordinates', () => {
    const leftEdge = { x: 200, y: 580 };
    const rightEdge = { x: 1022, y: 630 };
    const span = Math.hypot(rightEdge.x - leftEdge.x, rightEdge.y - leftEdge.y);
    const cal = computeCalibration({
      leftEdge,
      netTop: { x: 611, y: 544 },
      rightEdge,
      frameWidth: 1280,
      frameHeight: 720,
    });

    expect(cal.isValid).toBe(true);
    expect(cal.pixelsPerMeter).toBeCloseTo(span / ITTF_TABLE_LENGTH_M, 2);
    expect(cal.tiltAngleRad).toBeGreaterThan(0);

    // Left edge should map to xM = -1.37 m, yM = 0 m
    const leftMeters = pixelToTableMeters(leftEdge, cal);
    expect(leftMeters.xM).toBeCloseTo(-ITTF_TABLE_LENGTH_M / 2, 2);
    expect(leftMeters.yM).toBeCloseTo(0, 2);

    // Right edge should map to xM = +1.37 m, yM = 0 m
    const rightMeters = pixelToTableMeters(rightEdge, cal);
    expect(rightMeters.xM).toBeCloseTo(ITTF_TABLE_LENGTH_M / 2, 2);
    expect(rightMeters.yM).toBeCloseTo(0, 2);
  });

  it('computes net clearance upward as positive meters', () => {
    const cal = computeCalibration({
      leftEdge: { x: 100, y: 600 },
      netTop: { x: 648, y: 539 },
      rightEdge: { x: 1196, y: 600 },
      frameWidth: 1280,
      frameHeight: 720,
    });

    const ballAboveNet = pixelToTableMeters({ x: 648, y: 500 }, cal);
    expect(ballAboveNet.xM).toBeCloseTo(0, 3);
    expect(ballAboveNet.yM).toBeCloseTo(0.25, 3);
  });

  it('rejects degenerate overlapping table edges with isValid=false and warning', () => {
    const cal = computeCalibration({
      leftEdge: { x: 500, y: 500 },
      netTop: { x: 500, y: 450 },
      rightEdge: { x: 510, y: 500 },
      frameWidth: 1280,
      frameHeight: 720,
    });

    expect(cal.isValid).toBe(false);
    expect(cal.warnings.length).toBeGreaterThan(0);
  });

  it('warns when camera tilt is excessive or netTop is below table surface', () => {
    const cal = computeCalibration({
      leftEdge: { x: 100, y: 400 },
      netTop: { x: 648, y: 650 },
      rightEdge: { x: 1196, y: 620 },
      frameWidth: 1280,
      frameHeight: 720,
    });

    expect(cal.warnings.length).toBeGreaterThanOrEqual(2);
  });

  it('creates a valid default calibration profile for 1080p and custom sizes', () => {
    const cal = createDefaultCalibration(1920, 1080);
    expect(cal.isValid).toBe(true);
    expect(cal.pixelsPerMeter).toBeGreaterThan(300);
    expect(cal.ballRadiusPx).toBeGreaterThan(5);
  });
});
