import type { CalibrationPoints, CalibrationProfile, Point2D } from './types';

export const ITTF_TABLE_LENGTH_M = 2.74;
export const ITTF_TABLE_WIDTH_M = 1.525;
export const ITTF_NET_HEIGHT_M = 0.1525;
export const ITTF_BALL_DIAMETER_M = 0.04;
export const ITTF_BALL_RADIUS_M = 0.02;
export const ITTF_BALL_MASS_KG = 0.0027;

const MIN_TABLE_SPAN_PX = 80;
const MAX_RECOMMENDED_TILT_DEG = 8;

export function computeCalibration(points: CalibrationPoints): CalibrationProfile {
  const warnings: string[] = [];
  const dx = points.rightEdge.x - points.leftEdge.x;
  const dy = points.rightEdge.y - points.leftEdge.y;
  const spanPx = Math.hypot(dx, dy);

  const midX = (points.leftEdge.x + points.rightEdge.x) / 2;
  const midY = (points.leftEdge.y + points.rightEdge.y) / 2;

  if (!Number.isFinite(spanPx) || spanPx < MIN_TABLE_SPAN_PX) {
    warnings.push('Table edges are too close or invalid; place left and right edges across the full 2.74 m table.');
    return {
      pixelsPerMeter: 0,
      tableYpx: midY,
      netXpx: points.netTop.x,
      netTopYpx: points.netTop.y,
      tiltAngleRad: 0,
      ballRadiusPx: 0,
      frameWidth: points.frameWidth,
      frameHeight: points.frameHeight,
      isValid: false,
      warnings,
    };
  }

  if (dx <= 0) {
    warnings.push('Right edge should be placed to the right of the left edge.');
  }

  const tiltAngleRad = Math.atan2(dy, dx);
  const tiltDeg = Math.abs((tiltAngleRad * 180) / Math.PI);
  if (tiltDeg > MAX_RECOMMENDED_TILT_DEG) {
    warnings.push(`Camera horizon tilt is ${tiltDeg.toFixed(1)}°; level the phone within ±${MAX_RECOMMENDED_TILT_DEG}° for best accuracy.`);
  }

  const pixelsPerMeter = spanPx / ITTF_TABLE_LENGTH_M;
  const netSurfaceY = midY + Math.tan(tiltAngleRad) * (points.netTop.x - midX);
  if (points.netTop.y >= netSurfaceY) {
    warnings.push('Net top marker must be above the table surface line.');
  }

  const ballRadiusPx = pixelsPerMeter * ITTF_BALL_RADIUS_M;
  const isValid = dx > 0 && spanPx >= MIN_TABLE_SPAN_PX && pixelsPerMeter > 0;

  return {
    pixelsPerMeter,
    tableYpx: midY,
    netXpx: points.netTop.x,
    netTopYpx: points.netTop.y,
    tiltAngleRad,
    ballRadiusPx,
    frameWidth: points.frameWidth,
    frameHeight: points.frameHeight,
    isValid,
    warnings,
  };
}

/** Re-expresses a calibration in the pixels of another image of the same scene and shape. */
export function scaleCalibration(
  cal: CalibrationProfile,
  frameWidth: number,
  frameHeight: number
): CalibrationProfile {
  const scale = frameWidth / cal.frameWidth;
  const sameShape = Math.abs(frameHeight / cal.frameHeight / scale - 1) < 0.02;
  return {
    ...cal,
    pixelsPerMeter: cal.pixelsPerMeter * scale,
    tableYpx: cal.tableYpx * scale,
    netXpx: cal.netXpx * scale,
    netTopYpx: cal.netTopYpx * scale,
    ballRadiusPx: cal.ballRadiusPx * scale,
    frameWidth,
    frameHeight,
    isValid: cal.isValid && sameShape,
  };
}

export function pixelToTableMeters(point: Point2D, cal: CalibrationProfile): { xM: number; yM: number } {
  if (!cal.isValid || cal.pixelsPerMeter <= 0) {
    return { xM: 0, yM: 0 };
  }

  const dx = point.x - cal.netXpx;
  const dy = point.y - cal.tableYpx;
  const cos = Math.cos(-cal.tiltAngleRad);
  const sin = Math.sin(-cal.tiltAngleRad);

  const rx = dx * cos - dy * sin;
  const ry = dx * sin + dy * cos;

  return {
    xM: rx / cal.pixelsPerMeter,
    yM: -ry / cal.pixelsPerMeter,
  };
}

export function createDefaultCalibration(width = 1280, height = 720): CalibrationProfile {
  const leftX = width * 0.08;
  const rightX = width * 0.92;
  const tableY = height * 0.78;
  const spanPx = rightX - leftX;
  const ppm = spanPx / ITTF_TABLE_LENGTH_M;
  const netTopY = tableY - ppm * ITTF_NET_HEIGHT_M;

  return computeCalibration({
    leftEdge: { x: leftX, y: tableY },
    netTop: { x: (leftX + rightX) / 2, y: netTopY },
    rightEdge: { x: rightX, y: tableY },
    frameWidth: width,
    frameHeight: height,
  });
}
