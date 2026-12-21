import { aeroAcceleration, maxMagnusAcceleration } from './aerodynamics';
import { ITTF_BALL_RADIUS_M, ITTF_NET_HEIGHT_M } from './calibration';
import type { Vec3 } from './cameraGeometry';
import type { BallFrameSample, CalibrationProfile, CameraModel, SpeedQuality } from './types';

/**
 * Fits a flight in three dimensions to where the ball was seen and how big it looked, with gravity, drag and
 * lift. Axes are the camera's: +X right, +Y up, +Z towards the camera.
 */

export type Flight3DResult = {
  speedMs: number;
  /** When in the flight the speed was taken. */
  timestampMs: number;
  /** Whether that was as the ball crossed the net. Close-ups are set up there, so they always are. */
  speedAtNet: boolean;
  launchAngleDeg: number;
  /** Null when the crossing was not seen. */
  netClearanceCm: number | null;
  velocity: Vec3;
  rmsPx: number;
  speedConfidence: number;
  speedQuality: SpeedQuality;
};

const GRAVITY_MS2 = 9.81;
const MIN_FRAMES = 4;
/** Most flights settle in under ten; steep ones going away can take over forty. */
const MAX_ROUNDS = 200;
/** Fewest frames whose curve says anything about spin. */
const MIN_CURVE_FRAMES = 6;
const MAX_CURVE_ERROR_MS2 = 6;
/** Error expected in the ball's centre, in pixels, and in its size, as a share. */
const CENTER_NOISE_PX = 0.5;
const RADIUS_NOISE = 0.02;
/** How much worse a frame is where the edge of the ball was unclear. */
const UNCLEAR = 5;
/** Lift, in m/s², that a free vertical curve may show before it counts as unlikely. */
const USUAL_LIFT = 30;

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const clamp = (v: number) => Math.min(1, Math.max(0, v));
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

/**
 * The ball's radius in each frame, free of motion blur. Where its edge was unclear, the frames that are sure
 * know better, if there are enough of them.
 */
export function crossRadius(samples: BallFrameSample[]): (s: BallFrameSample) => number {
  const own = (s: BallFrameSample) => s.minorRadiusPx ?? s.radiusPx;
  const sure = samples.filter((s) => s.sharp).map(own).sort((a, b) => a - b);
  return (s) => (s.sharp === false && sure.length >= 3 ? sure[Math.floor(sure.length / 2)] : own(s));
}

/** Which way is down for a camera that looks down by `pitch` and is held level. */
export function gravityFromPitch(pitch: number): Vec3 {
  return [0, -Math.cos(pitch), -Math.sin(pitch)];
}

type State = { p: Vec3; v: Vec3 };

function step({ p, v }: State, dt: number, force: (v: Vec3) => Vec3): State {
  // Half-way first: over a frame the ball's push changes little, but not nothing.
  const middle = add(v, force(v), dt / 2);
  return { p: add(p, middle, dt), v: add(v, force(middle), dt) };
}

type Fit = { state: State; vertical: number; stdErr: number; rmsPx: number; radiusError: number; states: State[]; middleMs: number };

/**
 * Least squares from the middle of the flight outwards. With `spin` null, the vertical acceleration is left
 * free instead: only that can say something about the spin.
 */
function fit(samples: BallFrameSample[], camera: CameraModel, down: Vec3, spin: Vec3 | null): Fit | null {
  const n = samples.length;
  const middleMs = (samples[0].timestampMs + samples[n - 1].timestampMs) / 2;
  const times = samples.map((s) => (s.timestampMs - middleMs) / 1000);
  const span = times[n - 1] - times[0];
  const radii = samples.map(crossRadius(samples));
  if (span < 1e-3 || radii.some((r) => !(r > 0))) return null;
  const { fx, fy, cx, cy } = camera.intrinsics;
  const size = spin ? 6 : 7;
  const still: Vec3 = [0, 0, 0];

  const fly = (q: number[]): State[] => {
    const push = spin ? scale(down, GRAVITY_MS2) : scale(down, -q[6]);
    const force = (v: Vec3) => add(aeroAcceleration(v, spin ?? still), push);
    const states: State[] = new Array(n);
    const firstLater = times.findIndex((t) => t >= 0);
    const start: State = { p: [q[0], q[1], q[2]], v: [q[3], q[4], q[5]] };
    for (const [from, to, dir] of [[firstLater, n, 1], [firstLater - 1, -1, -1]]) {
      let s = start;
      let t = 0;
      for (let i = from; i !== to; i += dir) {
        // Gaps are bridged in steps no longer than a frame.
        const parts = Math.max(1, Math.ceil(Math.abs(times[i] - t) * 200));
        const dt = (times[i] - t) / parts;
        for (let k = 0; k < parts; k++) s = step(s, dt, force);
        t = times[i];
        states[i] = s;
      }
    }
    return states;
  };

  // The size wavers together with the blur, so trust it as far as it holds still.
  const steps = radii.slice(1).map((r, i) => Math.abs(r - radii[i]) / r);
  const radiusNoise = Math.max(RADIUS_NOISE / 2, median(steps));
  const doubt = samples.map((s) => (s.sharp === false ? UNCLEAR : 1));
  const residuals = (states: State[], q: number[]): number[] => [
    ...states.flatMap(({ p }, i) => {
      const depth = Math.max(0.05, -p[2]);
      return [
        (cx + (fx * p[0]) / depth - samples[i].xPx) / CENTER_NOISE_PX / doubt[i],
        (cy - (fy * p[1]) / depth - samples[i].yPx) / CENTER_NOISE_PX / doubt[i],
        ((fy * ITTF_BALL_RADIUS_M) / depth / radii[i] - 1) / radiusNoise / doubt[i],
      ];
    }),
    ...(spin ? [] : [(q[6] + GRAVITY_MS2) / USUAL_LIFT]),
  ];
  // A frame far off counts for little: something was in the way.
  const weights = (r: number[]) => r.map((e) => 1 / (1 + (e / 4) ** 2));
  const cost = (r: number[]) => r.reduce((sum, e) => sum + 16 * Math.log(1 + (e / 4) ** 2), 0);

  const at = (s: BallFrameSample): Vec3 => {
    const depth = (fy * ITTF_BALL_RADIUS_M) / median(radii);
    return [((s.xPx - cx) / fx) * depth, ((cy - s.yPx) / fy) * depth, -depth];
  };
  const first = at(samples[0]);
  const last = at(samples[n - 1]);
  let q = [...at(samples[Math.floor(n / 2)]), ...scale(add(last, first, -1), 1 / span)];
  if (!spin) q.push(-GRAVITY_MS2);
  let states = fly(q);
  let r = residuals(states, q);
  let damping = 1e-3;
  let normal: number[][] = [];
  let settled = false;
  for (let round = 0; round < MAX_ROUNDS && !settled; round++) {
    const w = weights(r);
    const slopes = q.map((value, j) => {
      const h = 1e-4;
      const near = q.map((v, k) => (k === j ? value + h : v));
      const moved = residuals(fly(near), near);
      return moved.map((e, i) => (e - r[i]) / h);
    });
    normal = slopes.map((a) => slopes.map((b) => a.reduce((sum, e, i) => sum + e * b[i] * w[i], 0)));
    const pull = slopes.map((a) => -a.reduce((sum, e, i) => sum + e * r[i] * w[i], 0));
    let better = false;
    for (let tries = 0; tries < 8 && !better; tries++) {
      const change = solve(normal.map((row, i) => row.map((v, j) => (i === j ? v * (1 + damping) + 1e-12 : v))), pull);
      if (!change) return null;
      const next = q.map((v, i) => v + change[i]);
      const nextStates = fly(next);
      const nextR = residuals(nextStates, next);
      const [before, after] = [cost(r), cost(nextR)];
      if (after <= before) {
        settled = before - after < 1e-5 * (1 + before);
        [q, states, r] = [next, nextStates, nextR];
        damping = Math.max(1e-9, damping / 10);
        better = true;
      } else damping *= 10;
    }
    if (!better) settled = true;
  }
  if (!settled || q.some((v) => !Number.isFinite(v)) || q[2] > -0.05) return null;

  const off = samples.map((_, i) => CENTER_NOISE_PX * doubt[i] * Math.hypot(r[3 * i], r[3 * i + 1]));
  const spread = weights(r).reduce((sum, w, i) => sum + w * r[i] * r[i], 0) / Math.max(1, 3 * n - size);
  const free = Array.from({ length: size }, (_, i) => (i === 6 ? 1 : 0));
  const variance = spin ? null : solve(normal, free);
  const middle: State = { p: [q[0], q[1], q[2]], v: [q[3], q[4], q[5]] };
  return {
    state: middle,
    states,
    middleMs,
    vertical: spin ? -GRAVITY_MS2 : q[6],
    stdErr: variance ? Math.sqrt(Math.max(0, variance[6]) * Math.max(0.25, spread)) : Infinity,
    rmsPx: Math.sqrt(off.reduce((sum, e) => sum + e * e, 0) / n),
    radiusError: Math.sqrt(r.reduce((sum, e, i) => sum + (i % 3 === 2 && i < 3 * n ? (e * radiusNoise * doubt[(i - 2) / 3]) ** 2 : 0), 0) / n),
  };
}

function solve(a: number[][], b: number[]): number[] | null {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]]);
  for (let i = 0; i < n; i++) {
    let top = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(m[r][i]) > Math.abs(m[top][i])) top = r;
    if (!(Math.abs(m[top][i]) > 1e-14)) return null;
    [m[i], m[top]] = [m[top], m[i]];
    for (let r = i + 1; r < n; r++) {
      const k = m[r][i] / m[i][i];
      for (let c = i; c <= n; c++) m[r][c] -= k * m[i][c];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    x[i] = (m[i][n] - m[i].reduce((sum, v, c) => (c > i && c < n ? sum + v * x[c] : sum), 0)) / m[i][i];
  }
  return x;
}

const downFor = (camera: CameraModel, cal?: CalibrationProfile): Vec3 => camera.gravity ?? gravityFromPitch(cal?.pitchRad ?? 0);

function qualityOf(confidence: number): SpeedQuality {
  return confidence >= 0.75 ? 'high' : confidence >= 0.45 ? 'medium' : 'low';
}

/**
 * Speed at the net if the ball was seen crossing it, else half-way along what was seen. `omega` is the spin in
 * camera axes, in rad/s, when it is known. Null with too few frames or no sensible flight.
 */
export function fitFlight3D(samples: BallFrameSample[], cal: CalibrationProfile, camera: CameraModel, omega?: Vec3): Flight3DResult | null {
  if (samples.length < MIN_FRAMES) return null;
  const down = downFor(camera, cal);
  // Spin that could not be read still bends the flight, so let the curve be whatever it was.
  const flight = fit(samples, camera, down, omega ?? (samples.length < MIN_CURVE_FRAMES ? [0, 0, 0] : null));
  if (!flight) return null;

  let { state, middleMs: timestampMs } = flight;
  let netClearanceCm: number | null = null;
  let speedAtNet = Boolean(cal.scaleFromBall);
  if (!speedAtNet) {
    const i = samples.findIndex((s, k) => k > 0 && (samples[k - 1].xPx - cal.netXpx) * (s.xPx - cal.netXpx) <= 0);
    if (i > 0) {
      const [a, b] = [samples[i - 1], samples[i]];
      const part = a.xPx === b.xPx ? 0 : (cal.netXpx - a.xPx) / (b.xPx - a.xPx);
      const between = (u: Vec3, v: Vec3) => add(scale(u, 1 - part), v, part);
      state = { p: between(flight.states[i - 1].p, flight.states[i].p), v: between(flight.states[i - 1].v, flight.states[i].v) };
      timestampMs = a.timestampMs + part * (b.timestampMs - a.timestampMs);
      speedAtNet = true;
      // The markers stand on the table at the depth where a metre covers pixelsPerMeter.
      const { fx, fy, cx, cy } = camera.intrinsics;
      const depth = fx / (cal.tablePixelsPerMeter ?? cal.pixelsPerMeter);
      const table: Vec3 = [((cal.netXpx - cx) / fx) * depth, ((cy - cal.tableYpx) / fy) * depth, -depth];
      netClearanceCm = (-dot(add(state.p, table, -1), down) - ITTF_NET_HEIGHT_M) * 100;
    }
  }

  const speedMs = Math.hypot(...state.v);
  const climb = -dot(state.v, down);
  // Being a few pixels out matters less the bigger the ball, up to a point.
  const misfit = flight.rmsPx / Math.min(20, median(samples.map(crossRadius(samples))));
  const sharpShare = samples.filter((s) => s.sharp !== false).length / samples.length;
  const speedConfidence =
    clamp((samples.length - 2) / 8) *
    clamp((0.35 - misfit) / 0.2) *
    clamp((0.14 - flight.radiusError) / 0.08) *
    clamp(sharpShare / 0.5);
  return {
    speedMs,
    timestampMs,
    speedAtNet,
    launchAngleDeg: (Math.atan2(climb, Math.sqrt(Math.max(0, speedMs * speedMs - climb * climb)) || 1e-6) * 180) / Math.PI,
    netClearanceCm,
    velocity: state.v,
    rmsPx: flight.rmsPx,
    speedConfidence,
    speedQuality: qualityOf(speedConfidence),
  };
}

/** Speed from the fitted flight, without knowing its spin; null when no flight could be fitted. */
export function speedOf(samples: BallFrameSample[], camera: CameraModel, cal?: CalibrationProfile): number | null {
  if (samples.length < MIN_FRAMES) return null;
  const flight = fit(samples, camera, downFor(camera, cal), samples.length < MIN_CURVE_FRAMES ? [0, 0, 0] : null);
  return flight && Math.hypot(...flight.state.v);
}

/**
 * Vertical acceleration in m/s², up positive, gravity and lift together but not drag. Assumes no spin, so that
 * it can be used to judge one. Null when the flight is too short to tell.
 */
export function measureVerticalAcceleration(
  samples: BallFrameSample[],
  camera: CameraModel,
  cal?: CalibrationProfile
): { value: number; stdErr: number; velocity: Vec3 } | null {
  if (samples.length < MIN_CURVE_FRAMES) return null;
  const flight = fit(samples, camera, downFor(camera, cal), null);
  if (!flight || flight.stdErr > MAX_CURVE_ERROR_MS2) return null;
  return { value: flight.vertical, stdErr: flight.stdErr, velocity: flight.state.v };
}

/** How far off a real flight's vertical acceleration may be, on top of what the air can do. */
const FALL_MARGIN_MS2 = 3;

/**
 * Whether the path is one a ball in the air could take: gravity pulls it down, and spin can only change that
 * so much. A hand or racquet goes where it is moved. True when the flight is too short to tell.
 */
export function fallsLikeABall(samples: BallFrameSample[], camera: CameraModel, cal?: CalibrationProfile): boolean {
  const curve = measureVerticalAcceleration(samples, camera, cal);
  if (!curve) return true;
  const lift = Math.abs(curve.value + GRAVITY_MS2);
  return lift <= maxMagnusAcceleration(Math.hypot(...curve.velocity)) + FALL_MARGIN_MS2 + 3 * curve.stdErr;
}

/** Friction of a ball on a table, and the speed it keeps going up. */
const TABLE_FRICTION = 0.25;
const TABLE_RESTITUTION = 0.9;
/** Share of the slip a hollow ball loses before it rolls. */
const ROLLING_SHARE = 0.4;

/**
 * Which of two spins, given in camera axes, explains how a bounce changed the forward speed: topspin that
 * outruns the ball pushes it on, backspin holds it back.
 */
export function checkBounceImpulse(
  pre: BallFrameSample[],
  post: BallFrameSample[],
  camera: CameraModel,
  direct: Vec3,
  alias: Vec3,
  cal?: CalibrationProfile
): 'direct' | 'alias' | 'inconclusive' {
  if (pre.length < MIN_CURVE_FRAMES || post.length < MIN_CURVE_FRAMES) return 'inconclusive';
  const down = downFor(camera, cal);
  const before = fit(pre, camera, down, [0, 0, 0]);
  const after = fit(post, camera, down, [0, 0, 0]);
  if (!before || !after) return 'inconclusive';
  const level = (v: Vec3) => add(v, down, -dot(v, down));
  const v0 = before.states[pre.length - 1].v;
  const flat = level(v0);
  const speed = Math.hypot(...flat);
  if (speed < 1) return 'inconclusive';
  const forward = scale(flat, 1 / speed);
  const side = cross(forward, down);
  if (Math.abs(dot(direct, side)) < Math.cos((35 * Math.PI) / 180) * Math.hypot(...direct)) return 'inconclusive';

  const change = dot(after.states[0].v, forward) - speed;
  const landing = Math.max(0, dot(v0, down));
  const expected = (omega: Vec3) => {
    // How fast the lowest point of the ball slides over the table.
    const slip = speed + dot(cross(omega, down), forward) * ITTF_BALL_RADIUS_M;
    return -Math.sign(slip) * Math.min(ROLLING_SHARE * Math.abs(slip), TABLE_FRICTION * (1 + TABLE_RESTITUTION) * landing);
  };
  const [ifDirect, ifAlias] = [expected(direct), expected(alias)];
  const [offDirect, offAlias] = [Math.abs(change - ifDirect), Math.abs(change - ifAlias)];
  if (Math.abs(ifDirect - ifAlias) < 1 || Math.max(offDirect, offAlias) < 2.5 * Math.min(offDirect, offAlias)) return 'inconclusive';
  return offDirect < offAlias ? 'direct' : 'alias';
}
