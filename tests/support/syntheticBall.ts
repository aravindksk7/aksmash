import { aeroAcceleration } from '../../src/core/aerodynamics';
import { computeCalibration } from '../../src/core/calibration';
import type { BallFrameSample, CalibrationProfile, CameraIntrinsics, Point2D } from '../../src/core/types';

export type Vec3 = [number, number, number];

/** 1080p side-on framing as the iPhone sees it: ~588 px/m, ball radius ~11.8 px. */
export function realisticCalibration(): CalibrationProfile {
  return computeCalibration({
    leftEdge: { x: 154, y: 840 },
    netTop: { x: 960, y: 750 },
    rightEdge: { x: 1766, y: 840 },
    frameWidth: 1920,
    frameHeight: 1080,
  });
}

export function rotate(v: Vec3, axis: Vec3, angle: number): Vec3 {
  const len = Math.hypot(...axis) || 1;
  const k = axis.map((a) => a / len) as Vec3;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const d = k[0] * v[0] + k[1] * v[1] + k[2] * v[2];
  return [
    v[0] * c + (k[1] * v[2] - k[2] * v[1]) * s + k[0] * d * (1 - c),
    v[1] * c + (k[2] * v[0] - k[0] * v[2]) * s + k[1] * d * (1 - c),
    v[2] * c + (k[0] * v[1] - k[1] * v[0]) * s + k[2] * d * (1 - c),
  ];
}

/**
 * Ideal dot observations of a 16-dot ball, falling and curving as its spin makes it unless `ayMs2` says otherwise. Seen straight on,
 * or through `lens` as a camera sees it.
 */
export function idealSamples(opts: {
  rps: number;
  axis: Vec3;
  fps: number;
  frames?: number;
  speedMs?: number;
  ayMs2?: number;
  lens?: CameraIntrinsics;
}): BallFrameSample[] {
  const cal = realisticCalibration();
  const golden = Math.PI * (3 - Math.sqrt(5));
  const dots = Array.from({ length: 16 }, (_, i): Vec3 => {
    const y = 1 - (i / 15) * 2;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    // Tilted so the spin axis is not the spiral's own axis, which would alias at 137.5° per frame.
    return rotate([Math.cos(golden * i) * r, y, Math.sin(golden * i) * r], [1, 0.4, 0.2], 1.1);
  });
  const R = cal.ballRadiusPx;
  // It slows down in the air; the speed is the one half-way.
  const speedMs = opts.speedMs ?? 20;
  const half = ((opts.frames ?? 14) - 1) / opts.fps / 2;
  const length = Math.hypot(...opts.axis);
  const [drag, lift] = aeroAcceleration([speedMs, 0, 0], opts.axis.map((a) => (a * 2 * Math.PI * opts.rps) / length) as Vec3);
  return Array.from({ length: opts.frames ?? 14 }, (_, f) => {
    const t = f / opts.fps;
    const xPx = 300 + (speedMs * t + 0.5 * drag * (t - half) ** 2) * cal.pixelsPerMeter;
    const yPx = 500 - 0.5 * (opts.ayMs2 ?? lift - 9.81) * (t - half) ** 2 * cal.pixelsPerMeter;
    const visible: Point2D[] = dots
      .map((d) => rotate(d, opts.axis, 2 * Math.PI * opts.rps * t))
      .flatMap((d) => {
        if (!opts.lens) return d[2] > 0.28 ? [{ x: xPx + d[0] * R, y: yPx - d[1] * R }] : [];
        // In ball radii: where the ball stands, then the dot on it.
        const { fx, fy, cx, cy } = opts.lens;
        const z = -fy / R;
        const c: Vec3 = [((xPx - cx) / fx) * -z, ((yPx - cy) / fy) * z, z];
        if (-(d[0] * c[0] + d[1] * c[1] + d[2] * c[2]) / Math.hypot(...c) < 0.28) return [];
        const p = [c[0] + d[0], c[1] + d[1], c[2] + d[2]];
        return [{ x: cx - (fx * p[0]) / p[2], y: cy + (fy * p[1]) / p[2] }];
      });
    return { timestampMs: t * 1000, xPx, yPx, radiusPx: R, dots: visible };
  });
}
