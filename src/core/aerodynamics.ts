import { ITTF_BALL_MASS_KG, ITTF_BALL_RADIUS_M } from './calibration';
import type { Vec3 } from './cameraGeometry';

/**
 * Drag and lift of a table tennis ball, measured by Sony AI (https://arxiv.org/html/2606.28805v2, Tables I-III).
 * Between the speeds in the tables the coefficients are interpolated; outside them the end rows hold.
 */

const AIR_DENSITY = 1.2;
const AREA_M2 = Math.PI * ITTF_BALL_RADIUS_M ** 2;
const VOLUME_M3 = (4 / 3) * Math.PI * ITTF_BALL_RADIUS_M ** 3;

/** Speed, then a straight line (slope, start) up to a spin in rad/s, and a parabola beyond it. */
const LIFT_ROWS = [
  { v: 2.0, slope: 0, start: 0.08, upTo: 150, a: -1.852e-7, b: -1.296e-4, c: 0.0983 },
  { v: 3.5, slope: -1.1e-3, start: 0.31, upTo: 200, a: -1.667e-7, b: -3.333e-5, c: 0.1 },
  { v: 7.5, slope: -8.0e-4, start: 0.37, upTo: 350, a: -2.0e-7, b: 1.7e-4, c: 0.0587 },
  { v: 10.5, slope: -6.58e-4, start: 0.375, upTo: 440, a: -2.604e-7, b: 3.646e-4, c: -0.0225 },
  { v: 13.5, slope: -5.6e-4, start: 0.383, upTo: 550, a: -3.571e-7, b: 5.357e-4, c: -0.0893 },
  { v: 17.0, slope: -4.48e-4, start: 0.371, upTo: 650, a: -1.0e-7, b: 2.3e-4, c: -0.0375 },
];

/** Speed, then drag at each ratio of surface speed to ball speed. */
const DRAG_ROWS: Array<{ v: number; points: Array<[ratio: number, drag: number]> }> = [
  { v: 2.5, points: [[0, 0.55]] },
  { v: 7.5, points: [[0, 0.49], [0.4, 0.49], [0.75, 0.55], [1.1, 0.48], [1.3, 0.53], [2, 0.53]] },
  { v: 12.5, points: [[0, 0.47], [0.4, 0.47], [0.62, 0.53], [0.95, 0.41], [1.3, 0.48], [2, 0.48]] },
  { v: 17.5, points: [[0, 0.47], [0.4, 0.47], [0.5, 0.51], [0.84, 0.37], [1.2, 0.45], [2, 0.45]] },
];

/** The value at x between known points in order, held at both ends. */
function interpolate(x: number, points: Array<[number, number]>): number {
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1];
    const [x1, y1] = points[i];
    if (x <= x1) return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
  }
  return points[points.length - 1][1];
}

export function dragCoeff(speedMs: number, spinRatio: number): number {
  return interpolate(speedMs, DRAG_ROWS.map(({ v, points }) => [v, interpolate(spinRatio, points)]));
}

/** Lift against the ball's volume, not its area, as Sony defines it. */
export function magnusCoeff(speedMs: number, omegaRadS: number): number {
  const w = omegaRadS;
  return interpolate(
    speedMs,
    LIFT_ROWS.map(({ v, slope, start, upTo, a, b, c }) => [
      v,
      Math.max(0, w <= upTo ? slope * w + start : a * w * w + b * w + c),
    ])
  );
}

/** The most the air can push a ball sideways at this speed, whatever its spin, in m/s². */
export function maxMagnusAcceleration(speedMs: number): number {
  let most = 0;
  for (let rps = 10; rps <= 150; rps += 10) most = Math.max(most, Math.hypot(...magnusAcceleration([speedMs, 0, 0], [0, 0, 2 * Math.PI * rps])));
  return most;
}

/** Sideways push of the spin, in m/s². */
export function magnusAcceleration(v: Vec3, omega: Vec3): Vec3 {
  const k = (AIR_DENSITY * VOLUME_M3 * magnusCoeff(Math.hypot(...v), Math.hypot(...omega))) / ITTF_BALL_MASS_KG;
  return [
    k * (omega[1] * v[2] - omega[2] * v[1]),
    k * (omega[2] * v[0] - omega[0] * v[2]),
    k * (omega[0] * v[1] - omega[1] * v[0]),
  ];
}

/** Drag and lift together, without gravity, in m/s². */
export function aeroAcceleration(v: Vec3, omega: Vec3): Vec3 {
  const speed = Math.hypot(...v);
  if (speed < 1e-6) return [0, 0, 0];
  const ratio = (Math.hypot(...omega) * ITTF_BALL_RADIUS_M) / speed;
  const drag = (-AIR_DENSITY * AREA_M2 * dragCoeff(speed, ratio) * speed) / (2 * ITTF_BALL_MASS_KG);
  const lift = magnusAcceleration(v, omega);
  return [drag * v[0] + lift[0], drag * v[1] + lift[1], drag * v[2] + lift[2]];
}
