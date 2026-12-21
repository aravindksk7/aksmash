import type { CameraIntrinsics, Point2D } from './types';

export type Vec3 = [number, number, number];

/** Horizontal field of view assumed when the camera does not report its lens. */
const DEFAULT_FOV_DEG = 68;
/** Dots seen at a flatter angle than this sit on the rim, where a pixel of error moves them a long way. */
const MIN_FACING = 0.2;

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function normalize(v: Vec3): Vec3 {
  const n = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / n, v[1] / n, v[2] / n];
}

/** A camera for footage that carries no lens data. The field of view spans the picture's long side. */
export function defaultIntrinsics(width: number, height: number, fovDeg = DEFAULT_FOV_DEG): CameraIntrinsics {
  const f = Math.max(width, height) / 2 / Math.tan((fovDeg * Math.PI) / 360);
  return { fx: f, fy: f, cx: width / 2, cy: height / 2, source: 'fov' };
}

/** Direction from the ball back to the camera. Axes: +X right, +Y up, +Z towards the camera. */
export function directionToCamera(ballCenter: Point2D, k: CameraIntrinsics): Vec3 {
  return normalize([-(ballCenter.x - k.cx) / k.fx, (ballCenter.y - k.cy) / k.fy, 1]);
}

/** Axes of the ball's face as the camera sees it: ez points at the camera, ex stays level. */
export function viewingBasis(ballCenter: Point2D, k: CameraIntrinsics): { ex: Vec3; ey: Vec3; ez: Vec3 } {
  const ez = directionToCamera(ballCenter, k);
  const ex = normalize(cross([0, 1, 0], ez));
  return { ex, ey: cross(ez, ex), ez };
}

/**
 * The point of the ball seen at a pixel, as a unit vector in camera axes: where the line of sight first meets
 * the ball. `radiusPx` is the ball's radius free of motion blur. Null off the ball.
 */
export function surfacePoint(pixel: Point2D, ballCenter: Point2D, radiusPx: number, k: CameraIntrinsics): Vec3 | null {
  if (!(radiusPx > 0)) return null;
  const ray = (p: Point2D): Vec3 => [(p.x - k.cx) / k.fx, -(p.y - k.cy) / k.fy, -1];
  // Lengths in ball radii, so the ball's real size does not matter.
  const depth = k.fy / radiusPx;
  const c = ray(ballCenter).map((v) => v * depth) as Vec3;
  const d = normalize(ray(pixel));
  const along = d[0] * c[0] + d[1] * c[1] + d[2] * c[2];
  const inside = along * along - (c[0] * c[0] + c[1] * c[1] + c[2] * c[2]) + 1;
  if (inside < 0) return null;
  const t = along - Math.sqrt(inside);
  return [t * d[0] - c[0], t * d[1] - c[1], t * d[2] - c[2]];
}

/** Where on the ball a dot sits, or null off the ball or on its rim, where a pixel of error matters too much. */
export function projectDotToWorldSphere(dot: Point2D, ballCenter: Point2D, radiusPx: number, k: CameraIntrinsics): Vec3 | null {
  const p = surfacePoint(dot, ballCenter, radiusPx, k);
  if (!p) return null;
  const facing = directionToCamera(ballCenter, k);
  return p[0] * facing[0] + p[1] * facing[1] + p[2] * facing[2] >= MIN_FACING ? p : null;
}
