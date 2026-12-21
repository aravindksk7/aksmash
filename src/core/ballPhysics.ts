import { magnusAcceleration } from './aerodynamics';
import {
  ITTF_BALL_MASS_KG,
  ITTF_BALL_RADIUS_M,
  ITTF_NET_HEIGHT_M,
  pixelToTableMeters,
} from './calibration';
import { directionToCamera, projectDotToWorldSphere, type Vec3 } from './cameraGeometry';
import { checkBounceImpulse, crossRadius, fitFlight3D, gravityFromPitch, measureVerticalAcceleration, speedOf } from './flight3d';
import type { BallFrameSample, CalibrationProfile, CameraModel, Point2D, ShotSource, ShotTelemetry, SpinType } from './types';

const KMH_TO_MPH = 0.621371192;
const PRO_SPEED_BENCHMARK_KMH = 110;
const PRO_SPIN_BENCHMARK_RPS = 140;
const PRO_POWER_SPIN_REF_RPS = 130;
const MAX_HEMISPHERE_R2 = 0.96;
/** Fastest spin worth considering when deciding whether a reading could be an alias, for any ball and for a fast one. */
const MAX_PLAUSIBLE_SPIN_RPS = 150;
const MAX_FAST_BALL_SPIN_RPS = 190;
const FAST_BALL_MS = 10;
/** Below this speed a ball's surface cannot go round much faster than the ball flies. */
const SLOW_BALL_MS = 8;
const MAX_SLOW_SPIN_RATIO = 1.8;
/** Two spins must curve the ball this differently, and one fit this many times better, to tell them apart. */
const MIN_CURVE_DIFFERENCE_MS2 = 10;
const MIN_CURVE_RATIO = 2.5;
/** Fewest standard errors between the two, so that noise alone cannot pick the wrong one. */
const MIN_CURVE_SIGMAS = 4;
const MIN_SPIN_FPS = 100;
const AMBIGUOUS_CONFIDENCE = 0.5;
const GRAVITY_MS2 = 9.81;
const NO_SPIN_THRESHOLD_RPS = 8;

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function norm3(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}

function sub3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function scale3(a: Vec3, k: number): Vec3 {
  return [a[0] * k, a[1] * k, a[2] * k];
}

function rotateAroundAxis(v: Vec3, omegaDt: Vec3): Vec3 {
  const angle = norm3(omegaDt);
  if (angle < 1e-8) return v;
  const k: Vec3 = [omegaDt[0] / angle, omegaDt[1] / angle, omegaDt[2] / angle];
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const kDotV = dot3(k, v);
  const kCrossV = cross3(k, v);
  return [
    v[0] * cos + kCrossV[0] * sin + k[0] * kDotV * (1 - cos),
    v[1] * cos + kCrossV[1] * sin + k[1] * kDotV * (1 - cos),
    v[2] * cos + kCrossV[2] * sin + k[2] * kDotV * (1 - cos),
  ];
}

/**
 * Solves a 3x3 linear system A * x = b using Gaussian elimination with partial pivoting.
 */
function solve3x3(A: number[][], b: Vec3): Vec3 | null {
  const M = [
    [A[0][0], A[0][1], A[0][2], b[0]],
    [A[1][0], A[1][1], A[1][2], b[1]],
    [A[2][0], A[2][1], A[2][2], b[2]],
  ];

  for (let col = 0; col < 3; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(M[col][col]);
    for (let r = col + 1; r < 3; r++) {
      if (Math.abs(M[r][col]) > maxVal) {
        maxVal = Math.abs(M[r][col]);
        pivotRow = r;
      }
    }
    if (maxVal < 1e-9) return null;
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }

    const pivot = M[col][col];
    for (let r = col + 1; r < 3; r++) {
      const factor = M[r][col] / pivot;
      for (let c = col; c < 4; c++) {
        M[r][c] -= factor * M[col][c];
      }
    }
  }

  const x: Vec3 = [0, 0, 0];
  for (let r = 2; r >= 0; r--) {
    let sum = M[r][3];
    for (let c = r + 1; c < 3; c++) {
      sum -= M[r][c] * x[c];
    }
    x[r] = sum / M[r][r];
  }
  return x;
}

type DotPair = [from: Vec3, to: Vec3, lag: number];

/**
 * Refines the incremental rotation vector w = omega * dt between matched 3D unit vectors (p1 -> p2)
 * using Gauss-Newton iterations over Rodrigues rotation.
 */
function solveRotationVector(pairs: DotPair[], initial: Vec3): Vec3 | null {
  if (pairs.length < 2) return null;
  let w: Vec3 = [...initial];
  const eps = 1e-4;

  for (let iter = 0; iter < 6; iter++) {
    const JTJ = [
      [1e-6, 0, 0],
      [0, 1e-6, 0],
      [0, 0, 1e-6],
    ];
    const JTr: Vec3 = [0, 0, 0];

    for (const [p1, p2, lag] of pairs) {
      const pred = rotateAroundAxis(p1, scale3(w, lag));
      const err = sub3(pred, p2);
      const Jcols: Vec3[] = [];
      for (let k = 0; k < 3; k++) {
        const wp: Vec3 = [w[0], w[1], w[2]];
        wp[k] += eps;
        const predP = rotateAroundAxis(p1, scale3(wp, lag));
        Jcols.push([
          (predP[0] - pred[0]) / eps,
          (predP[1] - pred[1]) / eps,
          (predP[2] - pred[2]) / eps,
        ]);
      }

      for (let i = 0; i < 3; i++) {
        JTr[i] += dot3(Jcols[i], err);
        for (let j = 0; j < 3; j++) {
          JTJ[i][j] += dot3(Jcols[i], Jcols[j]);
        }
      }
    }

    const step = solve3x3(JTJ, [-JTr[0], -JTr[1], -JTr[2]]);
    if (!step) break;
    w = [w[0] + step[0], w[1] + step[1], w[2] + step[2]];
    if (norm3(step) < 1e-6) break;
  }

  return norm3(w) <= 3.5 ? w : null;
}

export function projectDotToHemisphere(
  dot: Point2D,
  ballCenter: Point2D,
  radiusPx: number
): { x: number; y: number; z: number } | null {
  if (radiusPx <= 0) return null;
  const u = (dot.x - ballCenter.x) / radiusPx;
  const vRaw = -(dot.y - ballCenter.y) / radiusPx;
  const v = vRaw === 0 ? 0 : vRaw;
  const r2 = u * u + v * v;
  if (r2 > MAX_HEMISPHERE_R2) return null;
  return { x: u === 0 ? 0 : u, y: v, z: Math.sqrt(Math.max(0, 1 - r2)) };
}

export function computeSpeedMetrics(
  samples: BallFrameSample[],
  cal: CalibrationProfile
): {
  speedMs: number;
  speedKmh: number;
  speedMph: number;
  launchAngleDeg: number;
  netClearanceCm: number;
} {
  if (samples.length < 2 || !cal.isValid || cal.pixelsPerMeter <= 0) {
    return {
      speedMs: 0,
      speedKmh: 0,
      speedMph: 0,
      launchAngleDeg: 0,
      netClearanceCm: 0,
    };
  }

  const vxList: number[] = [];
  const vyList: number[] = [];
  const netHeightsM: number[] = [];

  for (let i = 0; i < samples.length; i++) {
    const pos = pixelToTableMeters({ x: samples[i].xPx, y: samples[i].yPx }, cal);
    if (Math.abs(pos.xM) < 0.35) {
      netHeightsM.push(pos.yM - ITTF_NET_HEIGHT_M);
    }

    if (i > 0) {
      const dtSec = (samples[i].timestampMs - samples[i - 1].timestampMs) / 1000;
      if (dtSec > 1e-5) {
        const prev = pixelToTableMeters({ x: samples[i - 1].xPx, y: samples[i - 1].yPx }, cal);
        vxList.push((pos.xM - prev.xM) / dtSec);
        vyList.push((pos.yM - prev.yM) / dtSec);
      }
    }
  }

  if (vxList.length === 0) {
    return { speedMs: 0, speedKmh: 0, speedMph: 0, launchAngleDeg: 0, netClearanceCm: 0 };
  }

  const vx = median(vxList);
  // Looking down at the ball foreshortens its rise and fall.
  const vy = median(vyList) / Math.cos(cal.pitchRad ?? 0);
  const speedMs = Math.hypot(vx, vy);
  const speedKmh = speedMs * 3.6;
  const speedMph = speedKmh * KMH_TO_MPH;
  const launchAngleDeg = (Math.atan2(vy, Math.abs(vx) || 1e-6) * 180) / Math.PI;

  let netClearanceCm = 0;
  if (cal.scaleFromBall) {
    // A close-up has no view of the net to compare with.
  } else if (netHeightsM.length > 0) {
    netClearanceCm = median(netHeightsM) * 100;
  } else {
    // Interpolate y at x=0 using median trajectory
    const midSample = samples[Math.floor(samples.length / 2)];
    const midPos = pixelToTableMeters({ x: midSample.xPx, y: midSample.yPx }, cal);
    const tToNet = Math.abs(vx) > 0.1 ? -midPos.xM / vx : 0;
    const yAtNet = midPos.yM + vy * tToNet - 0.5 * 9.81 * tToNet * tToNet;
    netClearanceCm = (yAtNet - ITTF_NET_HEIGHT_M) * 100;
  }

  return {
    speedMs,
    speedKmh,
    speedMph,
    launchAngleDeg,
    netClearanceCm,
  };
}

function classifySpin(spinRps: number, axisVector: Vec3, flightDirX: number): { spinAxisDeg: number; spinType: SpinType } {
  if (spinRps < NO_SPIN_THRESHOLD_RPS) {
    return { spinAxisDeg: 0, spinType: 'no-spin' };
  }

  // Flip sign if ball travels right-to-left so 0 deg always means topspin in flight direction
  const dirSign = flightDirX >= 0 ? 1 : -1;
  // For +X travel: topspin has omega = (0, 0, -1), backspin = (0, 0, +1), sidespin = (0, ±1, 0)
  const topComponent = -axisVector[2] * dirSign;
  const sideComponent = axisVector[1];
  const spinAxisDeg = (Math.atan2(sideComponent, topComponent) * 180) / Math.PI;
  const absDeg = Math.abs(spinAxisDeg);

  let spinType: SpinType = 'mixed';
  if (absDeg <= 35) {
    spinType = 'topspin';
  } else if (absDeg >= 145) {
    spinType = 'backspin';
  } else if (absDeg >= 55 && absDeg <= 125) {
    spinType = 'sidespin';
  }

  return { spinAxisDeg, spinType };
}

/** The dots one frame shows, and the direction from the ball to the camera. */
type DotView = { dots: Vec3[]; facing: Vec3 };

/** Two frames and how many frame intervals apart they are. */
type FramePair = { a: DotView; b: DotView; lag: number };

const MAX_LAG = 6;
const COARSE_CANDIDATES = 200;
const HALF_TURN_CANDIDATES = 60;

/** Dots turned further from the camera than this are not expected to be found. */
const VISIBLE_Z = 0.35;

/** Matches A rotated by w against B. `expected` counts dots that should still face the camera. */
function matchDots(a: DotView, b: DotView, w: Vec3, gate: number): { pairs: Array<[Vec3, Vec3]>; score: number; expected: number } {
  const pairs: Array<[Vec3, Vec3]> = [];
  let score = 0;
  let expected = 0;
  for (const dot of a.dots) {
    const p = rotateAroundAxis(dot, w);
    if (dot3(p, b.facing) < VISIBLE_Z) continue;
    expected++;
    let best: Vec3 | null = null;
    let bestD2 = gate * gate;
    for (const q of b.dots) {
      const dx = p[0] - q[0];
      const dy = p[1] - q[1];
      const dz = p[2] - q[2];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = q;
      }
    }
    if (best) {
      pairs.push([dot, best]);
      score += 1 - bestD2 / (gate * gate);
    }
  }
  return { pairs, score, expected };
}

/** Share of dots, over all frame pairs and both time directions, that land where w predicts. */
function scoreRotation(frames: FramePair[], w: Vec3, gate: number): { score: number; matched: number } {
  let score = 0;
  let expected = 0;
  let matched = 0;
  for (const { a, b, lag } of frames) {
    for (const m of [matchDots(a, b, scale3(w, lag), gate), matchDots(b, a, scale3(w, -lag), gate)]) {
      score += m.score;
      expected += m.expected;
      matched += m.pairs.length;
    }
  }
  // The constant keeps rotations that predict almost no visible dots from winning by default.
  return { score: score / (expected + 4), matched };
}

const ROTATION_GRID: Vec3[] = (() => {
  const step = 0.22;
  const n = Math.ceil(Math.PI / step);
  const grid: Vec3[] = [];
  for (let i = -n; i <= n; i++)
    for (let j = -n; j <= n; j++)
      for (let k = -n; k <= n; k++) {
        const w: Vec3 = [i * step, j * step, k * step];
        if (norm3(w) <= Math.PI + step / 2) grid.push(w);
      }
  return grid;
})();

/** Maps a rotation vector to the equivalent one of at most half a turn. */
function wrapRotation(w: Vec3): Vec3 {
  const angle = norm3(w);
  if (angle <= Math.PI) return w;
  const k = (angle - 2 * Math.PI) / angle;
  return [w[0] * k, w[1] * k, w[2] * k];
}

/** Every rotation of the grid, those that explain these pairs best first. */
function rankRotations(pairs: FramePair[]): Vec3[] {
  // Eight pairs spread over the flight are enough to rank the coarse grid.
  const stride = Math.max(1, Math.floor(pairs.length / 8));
  const subset = pairs.filter((_, i) => i % stride === 0).slice(0, 8);
  return ROTATION_GRID.map((w) => {
    let score = 0;
    let expected = 0;
    for (const { a, b } of subset) {
      const m = matchDots(a, b, w, 0.35);
      score += m.score;
      expected += m.expected;
    }
    return { w, score: score / (expected + 2) };
  })
    .sort((p, q) => q.score - p.score)
    .map(({ w }) => w);
}

/**
 * Finds the single per-frame rotation that best explains every frame pair at once. Spin is constant
 * over a flight this short, so pooling all pairs works even when few dots stay visible per pair.
 */
function findConsensusRotation(frames: FramePair[]): { w: Vec3; score: number; margin: number; matched: number } | null {
  const seeds = [
    ...rankRotations(frames.filter((f) => f.lag < 1.5)).slice(0, COARSE_CANDIDATES),
    // Near half a turn a frame, no dot stays in view for two frames running, but it is back after another.
    // The turn over two frames is then a small one, and each frame turns half of it and half a revolution.
    ...rankRotations(frames.filter((f) => f.lag >= 1.5 && f.lag < 2.5))
      .slice(0, HALF_TURN_CANDIDATES)
      .map((u) => scale3(u, norm3(u) > 1e-6 ? 0.5 - Math.PI / norm3(u) : 0)),
  ];

  const refined: Array<{ w: Vec3; score: number; matched: number }> = [];
  for (const seed of seeds) {
    let w = seed;
    // Lock on with neighbouring frames, then extend to wider gaps as the estimate sharpens.
    for (const [gate, maxLag] of [[0.35, 1.5], [0.25, 1.5], [0.2, 2.5], [0.2, MAX_LAG + 0.5]]) {
      const pairs = frames.flatMap(({ a, b, lag }): DotPair[] =>
        lag > maxLag ? [] : matchDots(a, b, scale3(w, lag), gate).pairs.map(([p, q]) => [p, q, lag])
      );
      w = solveRotationVector(pairs, w) ?? w;
    }
    w = wrapRotation(w);
    refined.push({ w, ...scoreRotation(frames, w, 0.2) });
  }
  refined.sort((p, q) => q.score - p.score);
  const best = refined[0];
  if (!best || best.matched < 4) return null;

  // A rotation of +pi and -pi about one axis is the same, so compare wrapped differences too.
  const rival = refined.find((c) => {
    const direct = norm3(sub3(c.w, best.w));
    const angle = norm3(c.w);
    const other: Vec3 = angle > 1e-6 ? (c.w.map((v) => v * (1 - (2 * Math.PI) / angle)) as Vec3) : c.w;
    return Math.min(direct, norm3(sub3(other, best.w))) > 0.35;
  });
  return { ...best, margin: best.score - (rival?.score ?? 0) };
}

/** Least-squares vertical acceleration in m/s², or null when the path is too short, noisy or bounces. */
function fitVerticalAcceleration(samples: BallFrameSample[], cal: CalibrationProfile): { value: number; stdErr: number } | null {
  if (samples.length < 8) return null;
  const t0 = samples[0].timestampMs;
  const span = (samples[samples.length - 1].timestampMs - t0) / 1000;
  if (span <= 0) return null;
  const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const rhs: Vec3 = [0, 0, 0];
  const pts = samples.map((s) => ({
    u: (s.timestampMs - t0) / 1000 / span,
    y: pixelToTableMeters({ x: s.xPx, y: s.yPx }, cal).yM,
  }));
  for (const { u, y } of pts) {
    const basis = [1, u, u * u];
    for (let i = 0; i < 3; i++) {
      rhs[i] += basis[i] * y;
      for (let j = 0; j < 3; j++) A[i][j] += basis[i] * basis[j];
    }
  }
  const c = solve3x3(A, rhs);
  if (!c) return null;
  const rms = Math.sqrt(
    pts.reduce((sum, { u, y }) => sum + (y - c[0] - c[1] * u - c[2] * u * u) ** 2, 0) / (pts.length - 3)
  );
  if (rms * cal.pixelsPerMeter > 1.5) return null;
  // Standard error of the second derivative of a quadratic fit over n even samples.
  const stdErr = (rms * Math.sqrt(720 / pts.length)) / (span * span);
  return stdErr < 8 ? { value: (2 * c[2]) / (span * span) / Math.cos(cal.pitchRad ?? 0), stdErr } : null;
}

type Spins = { direct: Vec3; alias: Vec3 };

/** Which of two spins, in camera axes, bends the flight as it was seen to bend; null when that cannot be told. */
function settleByCurve(samples: BallFrameSample[], spins: Spins, gravity: Vec3, cal?: CalibrationProfile, camera?: CameraModel): keyof Spins | null {
  const curve = camera ? measureVerticalAcceleration(samples, camera, cal) : cal ? fitVerticalAcceleration(samples, cal) : null;
  if (!curve) return null;
  let velocity: Vec3;
  if ('velocity' in curve) velocity = curve.velocity as Vec3;
  else {
    const speedMs = computeSpeedMetrics(samples, cal!).speedMs;
    velocity = [Math.sign(samples[samples.length - 1].xPx - samples[0].xPx) * speedMs, 0, 0];
  }
  const [direct, alias] = [spins.direct, spins.alias].map((w) => -dot3(magnusAcceleration(velocity, w), gravity));
  const lift = curve.value + GRAVITY_MS2;
  const [offDirect, offAlias] = [Math.abs(lift - direct), Math.abs(lift - alias)];
  const difference = Math.abs(direct - alias);
  if (difference <= MIN_CURVE_DIFFERENCE_MS2 || difference < MIN_CURVE_SIGMAS * curve.stdErr) return null;
  if (Math.max(offDirect, offAlias) <= MIN_CURVE_RATIO * Math.min(offDirect, offAlias)) return null;
  return offDirect < offAlias ? 'direct' : 'alias';
}

/** Turns a rotation seen by the camera into level axes: across the picture, up, and towards the camera. */
function levelAxis(v: Vec3, gravity: Vec3): Vec3 {
  const up = scale3(gravity, -1);
  const across = cross3(up, [0, 0, 1]);
  const width = norm3(across);
  if (width < 1e-3) return v; // Straight up or down: nothing is level.
  const right = scale3(across, 1 / width);
  return [dot3(v, right), dot3(v, up), dot3(v, cross3(right, up))];
}

/** Vertical Magnus acceleration (m/s², up positive) for a given spin. */
export function magnusVertical(omega: Vec3, flightDirX: number, speedMs: number): number {
  return magnusAcceleration([flightDirX >= 0 ? speedMs : -speedMs, 0, 0], omega)[1];
}

/** Frames given to the rotation search. Its cost grows with every frame, its accuracy barely does. */
const SPIN_WINDOW_FRAMES = 18;

/** The consecutive samples showing the most dots. */
export function spinWindow(samples: BallFrameSample[]): BallFrameSample[] {
  let start = 0;
  let mostDots = -1;
  for (let i = 0; i + SPIN_WINDOW_FRAMES <= samples.length; i++) {
    const dots = samples.slice(i, i + SPIN_WINDOW_FRAMES).reduce((n, s) => n + s.dots.length, 0);
    if (dots > mostDots) {
      mostDots = dots;
      start = i;
    }
  }
  return samples.slice(start, start + SPIN_WINDOW_FRAMES);
}

/** Without a camera model every ball is taken as seen straight on. */
function dotView(s: BallFrameSample, radiusPx: number, camera?: CameraModel): DotView {
  const center = { x: s.xPx, y: s.yPx };
  if (camera) {
    return {
      dots: s.dots.flatMap((d): Vec3[] => {
        const p = projectDotToWorldSphere(d, center, radiusPx, camera.intrinsics);
        return p ? [p] : [];
      }),
      facing: directionToCamera(center, camera.intrinsics),
    };
  }
  return {
    dots: s.dots.flatMap((d): Vec3[] => {
      const p = projectDotToHemisphere(d, center, s.radiusPx);
      return p ? [[p.x, p.y, p.z]] : [];
    }),
    facing: [0, 0, 1],
  };
}

export function estimateSpinFromSamples(
  samples: BallFrameSample[],
  fps: number,
  cal?: CalibrationProfile,
  camera?: CameraModel,
  /** The flight that followed, when a bounce ended this one. */
  afterBounce: BallFrameSample[] = []
): {
  spinRps: number;
  spinAxisDeg: number;
  spinType: SpinType;
  confidence: number;
  axisVector: Vec3;
  /** Spin in camera axes, in rad/s. */
  omega: Vec3;
} {
  const unknown = {
    spinRps: 0,
    spinAxisDeg: 0,
    spinType: 'no-spin' as SpinType,
    confidence: 0,
    axisVector: [0, 0, -1] as Vec3,
    omega: [0, 0, 0] as Vec3,
  };
  if (samples.length < 2 || fps < MIN_SPIN_FPS) return unknown;

  const gaps = samples.slice(1).map((s, i) => (s.timestampMs - samples[i].timestampMs) / 1000);
  const dtSec = median(gaps.filter((g) => g > 1e-5));
  if (dtSec <= 0) return unknown;

  const window = spinWindow(samples);
  const radiusOf = crossRadius(samples);
  const views = window.map((s) => dotView(s, radiusOf(s), camera));
  const frames: FramePair[] = [];
  for (let i = 0; i < window.length; i++) {
    for (let j = i + 1; j < window.length; j++) {
      const lag = (window[j].timestampMs - window[i].timestampMs) / 1000 / dtSec;
      if (lag > MAX_LAG + 0.5) break;
      if (views[i].dots.length < 2 || views[j].dots.length < 2) continue;
      frames.push({ a: views[i], b: views[j], lag });
    }
  }
  if (!frames.some((f) => f.lag < 1.5)) return unknown;

  const fit = findConsensusRotation(frames);
  if (!fit) return unknown;

  let confidence =
    clamp(fit.score / 0.8, 0, 1) * clamp(fit.margin / 0.2, 0, 1) * clamp(fit.matched / 20, 0, 1);

  // Frames only show rotation modulo one turn: w and its long-way-round twin look identical.
  const gravity = camera?.gravity ?? gravityFromPitch(cal?.pitchRad ?? 0);
  let omega = scale3(fit.w, 1 / dtSec);
  const flightDirX = samples[samples.length - 1].xPx - samples[0].xPx;
  const angle = norm3(fit.w);
  const aliasRps = (2 * Math.PI - angle) / dtSec / (2 * Math.PI);
  if (angle > 1e-3 && aliasRps <= MAX_FAST_BALL_SPIN_RPS) {
    const spins = { direct: omega, alias: scale3(omega, 1 - (2 * Math.PI) / angle) };
    let settled = settleByCurve(samples, spins, gravity, cal, camera);
    const plausible = () => {
      if (!camera && !cal) return aliasRps <= MAX_PLAUSIBLE_SPIN_RPS;
      const speedMs = camera ? speedOf(samples, camera, cal) : computeSpeedMetrics(samples, cal!).speedMs;
      // A ball whose speed is unknown may be a fast one.
      if (speedMs === null || speedMs >= FAST_BALL_MS) return true;
      const ratio = (rps: number) => (2 * Math.PI * rps * ITTF_BALL_RADIUS_M) / speedMs;
      if (speedMs < SLOW_BALL_MS && ratio(aliasRps) > MAX_SLOW_SPIN_RATIO && ratio(angle / dtSec / (2 * Math.PI)) <= MAX_SLOW_SPIN_RATIO) return false;
      return aliasRps <= MAX_PLAUSIBLE_SPIN_RPS;
    };
    if (plausible()) {
      if (!settled && camera && afterBounce.length > 0) {
        const byBounce = checkBounceImpulse(samples, afterBounce, camera, spins.direct, spins.alias, cal);
        if (byBounce !== 'inconclusive') settled = byBounce;
      }
      if (settled) omega = spins[settled];
      else confidence = Math.min(confidence, AMBIGUOUS_CONFIDENCE);
    } else if (settled === 'alias') {
      // Too much spin for so slow a ball, yet its curve says so: the speed may be misread, so show neither.
      confidence = Math.min(confidence, AMBIGUOUS_CONFIDENCE);
    }
  }

  const cameraOmega = omega;
  omega = levelAxis(omega, gravity);
  const mag = norm3(omega);
  const spinRps = mag / (2 * Math.PI);
  const axisVector: Vec3 = mag > 1e-6 ? [omega[0] / mag, omega[1] / mag, omega[2] / mag] : [0, 0, -1];
  const { spinAxisDeg, spinType } = classifySpin(spinRps, axisVector, flightDirX);

  return {
    spinRps: Number(spinRps.toFixed(2)),
    spinAxisDeg: Number(spinAxisDeg.toFixed(1)),
    spinType,
    confidence: Number(confidence.toFixed(2)),
    axisVector,
    omega: cameraOmega,
  };
}

/**
 * Whether a spin estimate can be shown. The solver caps an ambiguous or poorly supported reading at
 * AMBIGUOUS_CONFIDENCE; a plain ball or a low frame rate gives 0.
 */
export function spinIsReadable(confidence: number): boolean {
  return confidence > AMBIGUOUS_CONFIDENCE;
}

/**
 * Pass null for the spin when it could not be read: the score then counts only what the speed is worth in
 * any score. It is the least the shot can have scored, so it never outranks a measured shot by default.
 */
export function computePowerMetrics(
  speedMs: number,
  spinRps: number | null
): { powerScore: number; spinEffect: number; energyMj: number; powerKmh: number } {
  const safeSpeed = Math.max(0, speedMs);
  const safeSpin = Math.max(0, spinRps ?? 0);
  const speedKmh = safeSpeed * 3.6;

  const translationalJ = 0.5 * ITTF_BALL_MASS_KG * safeSpeed * safeSpeed;
  const inertia = (2 / 3) * ITTF_BALL_MASS_KG * ITTF_BALL_RADIUS_M * ITTF_BALL_RADIUS_M;
  const omega = 2 * Math.PI * safeSpin;
  const rotationalJ = 0.5 * inertia * omega * omega;
  const energyMj = (translationalJ + rotationalJ) * 1000;

  const vTan = omega * ITTF_BALL_RADIUS_M;
  const spinRatio = safeSpeed > 0.5 ? vTan / safeSpeed : 0;
  const spinEffect = clamp(
    0.65 * (safeSpin / PRO_SPIN_BENCHMARK_RPS) * 100 + 0.35 * clamp(spinRatio * 100, 0, 120),
    0,
    120
  );

  const speedPart = (speedKmh / PRO_SPEED_BENCHMARK_KMH) * 100;
  const powerScore = clamp(
    0.58 * speedPart + 0.42 * (safeSpin / PRO_POWER_SPIN_REF_RPS) * 100,
    0,
    120
  );

  return {
    powerScore: Number(powerScore.toFixed(1)),
    spinEffect: Number(spinEffect.toFixed(1)),
    energyMj: Number(energyMj.toFixed(1)),
    powerKmh: Number((3.6 * (safeSpeed + vTan)).toFixed(1)),
  };
}

/** Trust in a speed measured flat across the picture, when no flight could be fitted. */
const FLAT_SPEED_CONFIDENCE = 0.4;
/** How much faster than it crosses the picture a ball can be: more than any stroke across the table needs. */
const MAX_SPEED_OVER_FLAT = 2.5;

export function analyzeTrajectory(
  samples: BallFrameSample[],
  cal: CalibrationProfile,
  fps: number,
  source: ShotSource,
  camera?: CameraModel,
  afterBounce: BallFrameSample[] = []
): ShotTelemetry | null {
  if (samples.length < 2 || !cal.isValid) return null;

  const flat = computeSpeedMetrics(samples, cal);
  if (flat.speedMs <= 0.1) return null;

  const spin = estimateSpinFromSamples(samples, fps, cal, camera, afterBounce);
  const readable = spinIsReadable(spin.confidence);
  const fitted = camera ? fitFlight3D(samples, cal, camera, readable ? spin.omega : undefined) : null;
  // Speed that is nearly all towards or away from the camera comes from a wavering size, not from a shot.
  const flight = fitted && fitted.speedMs < MAX_SPEED_OVER_FLAT * flat.speedMs ? fitted : null;
  const speed = flight
    ? { ...flight, netClearanceCm: flight.netClearanceCm ?? flat.netClearanceCm }
    : {
        ...flat,
        speedConfidence: FLAT_SPEED_CONFIDENCE,
        speedQuality: 'low' as const,
        speedAtNet: Boolean(cal.scaleFromBall),
      };
  const power = computePowerMetrics(speed.speedMs, readable ? spin.spinRps : null);

  return {
    id: `shot-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestampMs: Date.now(),
    speedKmh: Number((speed.speedMs * 3.6).toFixed(1)),
    speedMph: Number((speed.speedMs * 3.6 * KMH_TO_MPH).toFixed(1)),
    spinRps: Number(spin.spinRps.toFixed(1)),
    spinAxisDeg: Number(spin.spinAxisDeg.toFixed(1)),
    spinType: spin.spinType,
    powerScore: power.powerScore,
    spinEffect: power.spinEffect,
    energyMj: power.energyMj,
    launchAngleDeg: Number(speed.launchAngleDeg.toFixed(1)),
    netClearanceCm: Number(speed.netClearanceCm.toFixed(1)),
    confidence: spin.confidence,
    speedConfidence: Number(speed.speedConfidence.toFixed(2)),
    speedQuality: speed.speedQuality,
    speedAtNet: speed.speedAtNet,
    powerKmh: power.powerKmh,
    fps,
    source,
  };
}
