import { aeroAcceleration, magnusAcceleration } from './aerodynamics';
import { computePowerMetrics } from './ballPhysics';
import { ITTF_BALL_RADIUS_M, ITTF_NET_HEIGHT_M } from './calibration';
import { defaultIntrinsics, directionToCamera, surfacePoint } from './cameraGeometry';
import type { BallFrameSample, CalibrationProfile, CameraIntrinsics, Point2D, ShotTelemetry, SpinType } from './types';

type Vec3 = [number, number, number];

export type SyntheticSequenceParams = {
  width: number;
  height: number;
  speedKmh: number;
  spinRps: number;
  spinAxisDeg: number; // 0 = topspin, 180 = backspin, +/-90 = sidespin
  fps: number;
  frameCount: number;
  ballRadiusPx: number;
  cal: CalibrationProfile;
  launchAngleDeg?: number;
  /** How the dot pattern is turned when the flight starts; defaults to an arbitrary tilt. */
  ballOrientation?: { axis: [number, number, number]; angleRad: number };
};

/**
 * Spinning exactly about the spiral's own axis makes turns of +137.5° look nearly identical, which a
 * real ball landing at a random orientation almost never does.
 */
const DEFAULT_ORIENTATION = { axis: [1, 0.4, 0.2] as [number, number, number], angleRad: 1.1 };

export type SyntheticFrame = {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  timestampMs: number;
  centerX: number;
  centerY: number;
};

function rotateVec(v: Vec3, axis: Vec3, angle: number): Vec3 {
  const len = Math.hypot(axis[0], axis[1], axis[2]) || 1;
  const kx = axis[0] / len;
  const ky = axis[1] / len;
  const kz = axis[2] / len;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const d = kx * v[0] + ky * v[1] + kz * v[2];
  const cx = ky * v[2] - kz * v[1];
  const cy = kz * v[0] - kx * v[2];
  const cz = kx * v[1] - ky * v[0];
  return [
    v[0] * c + cx * s + kx * d * (1 - c),
    v[1] * c + cy * s + ky * d * (1 - c),
    v[2] * c + cz * s + kz * d * (1 - c),
  ];
}

function spiralDots(): Vec3[] {
  // 16 evenly-spaced golden-spiral markings, the layout of the 3D-printed marking jig
  const dots: Vec3[] = [];
  const count = 16;
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) {
    const y = 1 - (i / (count - 1)) * 2;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = golden * i;
    dots.push([Math.cos(theta) * r, y, Math.sin(theta) * r]);
  }
  return dots;
}

/** One frame: a dotted white ball on a dark backdrop, `dots` turned as they are now, seen through `lens`. */
function drawBall(width: number, height: number, center: Point2D, ballRadiusPx: number, dots: Vec3[], lens: CameraIntrinsics): Uint8ClampedArray<ArrayBuffer> {
  const dotCos = Math.cos(Math.max(2.6 / ballRadiusPx, 0.125));
  const rgba = new Uint8ClampedArray(width * height * 4);
  // Dark club arena backdrop (#0D1322)
  for (let i = 0; i < width * height; i++) {
    const idx = i * 4;
    rgba[idx] = 13;
    rgba[idx + 1] = 19;
    rgba[idx + 2] = 34;
    rgba[idx + 3] = 255;
  }

  // Rasterize ball disc + interior dots
  // Towards the edge of the picture a lens stretches the ball outwards.
  const reach = ballRadiusPx * 1.25 + 2;
  const minX = Math.max(0, Math.floor(center.x - reach));
  const maxX = Math.min(width - 1, Math.ceil(center.x + reach));
  const minY = Math.max(0, Math.floor(center.y - reach));
  const maxY = Math.min(height - 1, Math.ceil(center.y + reach));

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const p = surfacePoint({ x, y }, center, ballRadiusPx, lens);
      if (p) {
        // Crisp bright white table tennis ball with subtle sphere shading
        const shade = Math.round(215 + 40 * Math.max(0, p[2]));
        let r = shade;
        let g = shade;
        let b = shade;

        // Check dark Spinsight dot occlusion
        for (const d of dots) {
          if (p[0] * d[0] + p[1] * d[1] + p[2] * d[2] >= dotCos) {
            r = 14;
            g = 18;
            b = 26;
            break;
          }
        }

        const idx = (y * width + x) * 4;
        rgba[idx] = r;
        rgba[idx + 1] = g;
        rgba[idx + 2] = b;
        rgba[idx + 3] = 255;
      }
    }
  }
  return rgba;
}

export function renderSyntheticBallSequence(params: SyntheticSequenceParams): {
  frames: SyntheticFrame[];
  groundTruth: { speedKmh: number; spinRps: number; spinAxisDeg: number; fps: number };
} {
  const { width, height, speedKmh, spinRps, spinAxisDeg, fps, frameCount, ballRadiusPx, cal } = params;
  const launchRad = ((params.launchAngleDeg ?? 3) * Math.PI) / 180;
  const axisRad = (spinAxisDeg * Math.PI) / 180;

  // For left-to-right (+X) flight: 0° topspin -> (0,0,-1), 180° backspin -> (0,0,+1), ±90° -> (0,±1,0)
  const spinAxis: Vec3 = [0, Math.sin(axisRad), -Math.cos(axisRad)];
  const orientation = params.ballOrientation ?? DEFAULT_ORIENTATION;
  const dots3D = spiralDots().map((d) => rotateVec(d, orientation.axis, orientation.angleRad));

  const speedMs = speedKmh / 3.6;
  const vxPx = speedMs * Math.cos(launchRad) * cal.pixelsPerMeter;
  const vyPx = -speedMs * Math.sin(launchRad) * cal.pixelsPerMeter;

  // Real flights slow down and curve: drag, gravity and the lift produced by the spin. The speed is the one half-way.
  const omega = spinAxis.map((a) => a * 2 * Math.PI * spinRps) as Vec3;
  const air = aeroAcceleration([speedMs * Math.cos(launchRad), speedMs * Math.sin(launchRad), 0], omega);
  const axPx = air[0] * cal.pixelsPerMeter;
  const ayPx = (9.81 - air[1]) * cal.pixelsPerMeter;
  const halfSec = (frameCount - 1) / fps / 2;

  const totalDx = vxPx * ((frameCount - 1) / fps);
  const startX = Math.max(ballRadiusPx + 20, width * 0.5 - totalDx * 0.5);
  const startY = Math.min(cal.tableYpx - ballRadiusPx - 20, height * 0.52);

  const frames: SyntheticFrame[] = [];
  const lens = defaultIntrinsics(width, height);

  for (let f = 0; f < frameCount; f++) {
    const tSec = f / fps;
    const fromHalf = tSec - halfSec;
    const cx = startX + vxPx * tSec + 0.5 * axPx * fromHalf * fromHalf;
    const cy = startY + vyPx * tSec + 0.5 * ayPx * tSec * tSec;
    const angle = 2 * Math.PI * spinRps * tSec;

    const turned = dots3D.map((d) => rotateVec(d, spinAxis, angle));
    const rgba = drawBall(width, height, { x: cx, y: cy }, ballRadiusPx, turned, lens);

    frames.push({
      rgba,
      width,
      height,
      timestampMs: Number((tSec * 1000).toFixed(4)),
      centerX: cx,
      centerY: cy,
    });
  }

  return {
    frames,
    groundTruth: { speedKmh, spinRps, spinAxisDeg, fps },
  };
}

/** Repeatable random numbers in [0, 1). */
function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A random direction, spread evenly over the sphere. */
function randomDirection(random: () => number): Vec3 {
  const z = 2 * random() - 1;
  const t = 2 * Math.PI * random();
  const r = Math.sqrt(1 - z * z);
  return [r * Math.cos(t), r * Math.sin(t), z];
}

/** Hand-placed markings: 16 dots in no order, no two closer than 30 degrees. */
const IRREGULAR_DOTS: Vec3[] = (() => {
  const random = seededRandom(7);
  for (;;) {
    const dots: Vec3[] = [];
    for (let tries = 0; tries < 2000 && dots.length < 16; tries++) {
      const d = randomDirection(random);
      if (dots.every((o) => o[0] * d[0] + o[1] * d[1] + o[2] * d[2] < Math.cos(Math.PI / 6))) dots.push(d);
    }
    if (dots.length === 16) return dots;
  }
})();

export type DotPatternName = 'spiral' | 'irregular';

export function dotPattern(name: DotPatternName): Vec3[] {
  return name === 'spiral' ? spiralDots() : IRREGULAR_DOTS;
}

export type PinholeShotOptions = {
  speedMs: number;
  spinRps: number;
  /** 0 topspin, 90 sidespin, 180 backspin, relative to the direction of flight. */
  spinAxisDeg?: number;
  /** Camera to the middle of the flight. */
  distanceM: number;
  /** How far the flight passes above the middle of the picture. */
  heightM?: number;
  /** Direction of flight, turned from straight across the picture towards the camera. */
  crossCourtDeg?: number;
  climbDeg?: number;
  /** How far the camera looks down. */
  pitchDeg?: number;
  pattern?: DotPatternName;
  seed: number;
  noise?: { dotPx: number; centerPx: number; radiusFrac: number };
  intrinsics?: CameraIntrinsics;
  width?: number;
  height?: number;
  fps?: number;
  maxFrames?: number;
  /** Drag and lift compared with what the solver believes. */
  airScale?: number;
};

const DEFAULT_NOISE = { dotPx: 0.3, centerPx: 0.2, radiusFrac: 0.01 };

/** What a perfect tracker would report for a ball flying past a real lens, plus measurement noise. */
export function renderPinholeBallSamples(options: PinholeShotOptions): {
  samples: BallFrameSample[];
  intrinsics: CameraIntrinsics;
  gravity: Vec3;
  /** The flight starts or ends where the picture does; speed is at the middle of the flight. */
  groundTruth: { speedMs: number; spinRps: number; spinAxisDeg: number };
  /** Speed and climb at a moment of the flight. */
  at: (timestampMs: number) => { speedMs: number; climbDeg: number };
  /** Where every dot points, in camera axes, whether or not it can be seen. */
  dotsAt: (timestampMs: number) => Vec3[];
  /** Spin in camera axes, in rad/s. */
  omega: Vec3;
  /** Of gravity and lift at the middle of the flight, in m/s², up positive. */
  verticalAcceleration: number;
} {
  const { speedMs, spinRps, spinAxisDeg = 0, distanceM, heightM = 0, crossCourtDeg = 0, climbDeg = 2, pitchDeg = 0 } = options;
  const { pattern = 'spiral', seed, noise = DEFAULT_NOISE, width = 1920, height = 1080, fps = 240, maxFrames = Infinity, airScale = 1 } = options;
  const k = options.intrinsics ?? { fx: 1400, fy: 1400, cx: width / 2, cy: height / 2, source: 'calibrated' as const };
  const random = seededRandom(seed);
  const gauss = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  const rad = Math.PI / 180;

  // Level world axes, then a camera that looks down by the pitch.
  const cp = Math.cos(pitchDeg * rad);
  const sp = Math.sin(pitchDeg * rad);
  const toCamera = (v: Vec3): Vec3 => [v[0], cp * v[1] - sp * v[2], sp * v[1] + cp * v[2]];
  const heading: Vec3 = [Math.cos(crossCourtDeg * rad), 0, Math.sin(crossCourtDeg * rad)];
  const axis = [Math.cos(spinAxisDeg * rad) * heading[2], Math.sin(spinAxisDeg * rad), -Math.cos(spinAxisDeg * rad) * heading[0]] as Vec3;
  const omega = axis.map((a) => a * 2 * Math.PI * spinRps) as Vec3;
  const climb = climbDeg * rad;
  const v0: Vec3 = [heading[0] * Math.cos(climb) * speedMs, Math.sin(climb) * speedMs, heading[2] * Math.cos(climb) * speedMs];
  const middle: Vec3 = [0, heightM, -distanceM];
  /** Place and velocity in level axes, t seconds from the middle of the flight. */
  const stateAt = (t: number): { p: Vec3; v: Vec3 } => {
    const steps = Math.ceil(Math.abs(t) * 2000);
    const dt = t / Math.max(1, steps);
    const push = (v: Vec3): Vec3 => {
      const air = aeroAcceleration(v, omega);
      return [air[0] * airScale, air[1] * airScale - 9.81, air[2] * airScale];
    };
    let p: Vec3 = [0, 0, 0];
    let v = v0;
    for (let i = 0; i < steps; i++) {
      const a = push(v);
      const half: Vec3 = [v[0] + (a[0] * dt) / 2, v[1] + (a[1] * dt) / 2, v[2] + (a[2] * dt) / 2];
      const b = push(half);
      p = [p[0] + half[0] * dt, p[1] + half[1] * dt, p[2] + half[2] * dt];
      v = [v[0] + b[0] * dt, v[1] + b[1] * dt, v[2] + b[2] * dt];
    }
    return { p, v };
  };
  const position = (t: number): Vec3 => {
    const moved = toCamera(stateAt(t).p);
    return [middle[0] + moved[0], middle[1] + moved[1], middle[2] + moved[2]];
  };
  const project = (p: Vec3) => ({ x: k.cx - (k.fx * p[0]) / p[2], y: k.cy + (k.fy * p[1]) / p[2] });

  const startAxis = randomDirection(random);
  const startAngle = 2 * Math.PI * random();
  const dots = dotPattern(pattern).map((d) => rotateVec(d, startAxis, startAngle));
  const phase = random();
  const turnedDots = (t: number) => dots.map((d) => toCamera(rotateVec(d, axis, 2 * Math.PI * spinRps * t)));

  const sampleAt = (i: number): BallFrameSample | null => {
    const t = (i + phase) / fps;
    const c = position(t);
    if (c[2] > -0.1) return null;
    const center = project(c);
    const radiusPx = (k.fy * ITTF_BALL_RADIUS_M) / -c[2];
    if (center.x < radiusPx || center.x > width - radiusPx || center.y < radiusPx || center.y > height - radiusPx) return null;
    const facing = directionToCamera(center, k);
    const seen = turnedDots(t)
      .filter((d) => d[0] * facing[0] + d[1] * facing[1] + d[2] * facing[2] > 0.3)
      .map((d) => {
        const p = project([c[0] + ITTF_BALL_RADIUS_M * d[0], c[1] + ITTF_BALL_RADIUS_M * d[1], c[2] + ITTF_BALL_RADIUS_M * d[2]]);
        return { x: p.x + noise.dotPx * gauss(), y: p.y + noise.dotPx * gauss() };
      });
    const measured = radiusPx * (1 + noise.radiusFrac * gauss());
    return {
      timestampMs: t * 1000,
      xPx: center.x + noise.centerPx * gauss(),
      yPx: center.y + noise.centerPx * gauss(),
      radiusPx: measured,
      minorRadiusPx: measured,
      dots: seen,
    };
  };

  const samples: BallFrameSample[] = [];
  for (let i = 0, s = sampleAt(0); s && samples.length < maxFrames; s = sampleAt(++i)) samples.push(s);
  for (let i = -1, s = sampleAt(-1); s && samples.length < maxFrames; s = sampleAt(--i)) samples.unshift(s);
  return {
    samples,
    intrinsics: k,
    gravity: toCamera([0, -1, 0]),
    groundTruth: { speedMs, spinRps, spinAxisDeg },
    at: (timestampMs) => {
      const { v } = stateAt(timestampMs / 1000);
      return { speedMs: Math.hypot(...v), climbDeg: Math.atan2(v[1], Math.hypot(v[0], v[2])) / rad };
    },
    dotsAt: (timestampMs) => turnedDots(timestampMs / 1000),
    omega: toCamera(omega),
    verticalAcceleration: airScale * magnusAcceleration(v0, omega)[1] - 9.81,
  };
}

export type ShotPreset = 'topspin-loop' | 'heavy-backspin' | 'sidespin-serve' | 'flat-smash' | 'random';

/** Frames of each Lab flight: enough to measure, few enough to hold in memory. */
const LAB_FRAMES = 12;
/** Distance from the camera to the ball close up, and to the middle of the table. */
const LAB_DISTANCE_M = { net: 0.75, table: 2.4 };

export type PinholeFramesOptions = {
  placement: 'net' | 'table';
  speedMs: number;
  spinRps: number;
  spinAxisDeg: number;
  crossCourtDeg?: number;
  /** How much nearer than the middle of the table the ball flies. Close up the ball sets the distance itself. */
  depthOffsetM?: number;
  pattern?: DotPatternName;
};

/** Draws a flight as a lens at the net sees it, crossing the net half-way, with the calibration for it. */
export function renderPinholeFrames(options: PinholeFramesOptions): { frames: SyntheticFrame[]; calibration: CalibrationProfile } {
  const { placement, depthOffsetM = 0, ...shot } = options;
  const [width, height] = [1920, 1080];
  const lens = defaultIntrinsics(width, height);
  const close = placement === 'net';
  const flight = renderPinholeBallSamples({
    ...shot,
    distanceM: LAB_DISTANCE_M[placement] - (close ? 0 : depthOffsetM),
    intrinsics: lens,
    seed: 1,
    noise: { dotPx: 0, centerPx: 0, radiusFrac: 0 },
  });
  const middle = flight.samples.findIndex((s) => s.timestampMs >= 0);
  const start = Math.max(0, middle - LAB_FRAMES / 2);
  const frames = flight.samples.slice(start, start + LAB_FRAMES).map((s) => ({
    rgba: drawBall(width, height, { x: s.xPx, y: s.yPx }, s.radiusPx, flight.dotsAt(s.timestampMs), lens),
    width,
    height,
    timestampMs: s.timestampMs,
    centerX: s.xPx,
    centerY: s.yPx,
  }));
  const pixelsPerMeter = lens.fx / LAB_DISTANCE_M[placement];
  return {
    frames,
    calibration: {
      pixelsPerMeter,
      // The ball crosses 25 cm above the table.
      tableYpx: height / 2 + 0.25 * pixelsPerMeter,
      netXpx: width / 2,
      netTopYpx: height / 2 + (0.25 - ITTF_NET_HEIGHT_M) * pixelsPerMeter,
      tiltAngleRad: 0,
      ballRadiusPx: ITTF_BALL_RADIUS_M * pixelsPerMeter,
      frameWidth: width,
      frameHeight: height,
      isValid: true,
      warnings: [],
      ...(close && { scaleFromBall: true }),
    },
  };
}

export function generateSimulatedShot(preset: ShotPreset = 'topspin-loop'): ShotTelemetry {
  const jitter = (range: number) => (Math.random() * 2 - 1) * range;

  const chosen: Exclude<ShotPreset, 'random'> =
    preset === 'random'
      ? (['topspin-loop', 'heavy-backspin', 'sidespin-serve', 'flat-smash'][
          Math.floor(Math.random() * 4)
        ] as Exclude<ShotPreset, 'random'>)
      : preset;

  let speedKmh = 68;
  let spinRps = 96;
  let spinAxisDeg = -6;
  let spinType: SpinType = 'topspin';
  let launchAngleDeg = 9.5;
  let netClearanceCm = 16.5;

  switch (chosen) {
    case 'topspin-loop':
      speedKmh = 72 + jitter(8);
      spinRps = 104 + jitter(14);
      spinAxisDeg = jitter(12);
      spinType = 'topspin';
      launchAngleDeg = 10 + jitter(2.5);
      netClearanceCm = 18 + jitter(5);
      break;
    case 'heavy-backspin':
      speedKmh = 38 + jitter(6);
      spinRps = 78 + jitter(12);
      spinAxisDeg = 175 + jitter(8) > 180 ? -175 : 172 + jitter(6);
      spinType = 'backspin';
      launchAngleDeg = 4 + jitter(2);
      netClearanceCm = 11 + jitter(4);
      break;
    case 'sidespin-serve':
      speedKmh = 28 + jitter(5);
      spinRps = 62 + jitter(10);
      spinAxisDeg = (Math.random() > 0.5 ? 1 : -1) * (88 + jitter(10));
      spinType = 'sidespin';
      launchAngleDeg = 3 + jitter(2);
      netClearanceCm = 9 + jitter(3);
      break;
    case 'flat-smash':
      speedKmh = 98 + jitter(9);
      spinRps = 18 + jitter(6);
      spinAxisDeg = jitter(20);
      spinType = spinRps < 8 ? 'no-spin' : 'topspin';
      launchAngleDeg = 1.5 + jitter(1.5);
      netClearanceCm = 10 + jitter(4);
      break;
  }

  speedKmh = Number(Math.max(15, speedKmh).toFixed(1));
  spinRps = Number(Math.max(0, spinRps).toFixed(1));
  spinAxisDeg = Number(spinAxisDeg.toFixed(1));
  const power = computePowerMetrics(speedKmh / 3.6, spinRps);

  return {
    id: `sim-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestampMs: Date.now(),
    speedKmh,
    speedMph: Number((speedKmh * 0.621371192).toFixed(1)),
    spinRps,
    spinAxisDeg,
    spinType,
    powerScore: power.powerScore,
    spinEffect: power.spinEffect,
    energyMj: power.energyMj,
    powerKmh: power.powerKmh,
    launchAngleDeg: Number(launchAngleDeg.toFixed(1)),
    netClearanceCm: Number(netClearanceCm.toFixed(1)),
    confidence: Number((0.88 + Math.random() * 0.1).toFixed(2)),
    fps: 240,
    source: 'web-simulator',
  };
}
