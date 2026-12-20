import { computePowerMetrics, magnusVertical } from './ballPhysics';
import type { CalibrationProfile, ShotTelemetry, SpinType } from './types';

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

function createSpinsightDotPattern(): Vec3[] {
  // 16 evenly-spaced golden-spiral markings (mirrors Spinsight dot distribution)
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
  const dots3D = createSpinsightDotPattern().map((d) => rotateVec(d, orientation.axis, orientation.angleRad));

  const speedMs = speedKmh / 3.6;
  const vxPx = speedMs * Math.cos(launchRad) * cal.pixelsPerMeter;
  const vyPx = -speedMs * Math.sin(launchRad) * cal.pixelsPerMeter;

  // Real flights curve: gravity plus the lift produced by the spin.
  const omega = spinAxis.map((a) => a * 2 * Math.PI * spinRps) as Vec3;
  const ayPx = (9.81 - magnusVertical(omega, 1, speedMs)) * cal.pixelsPerMeter;

  const totalDx = vxPx * ((frameCount - 1) / fps);
  const startX = Math.max(ballRadiusPx + 20, width * 0.5 - totalDx * 0.5);
  const startY = Math.min(cal.tableYpx - ballRadiusPx - 20, height * 0.52);

  const frames: SyntheticFrame[] = [];
  const dotRadiusPx = Math.max(2.6, ballRadiusPx * 0.125);

  for (let f = 0; f < frameCount; f++) {
    const tSec = f / fps;
    const cx = startX + vxPx * tSec;
    const cy = startY + vyPx * tSec + 0.5 * ayPx * tSec * tSec;
    const angle = 2 * Math.PI * spinRps * tSec;

    const rgba = new Uint8ClampedArray(width * height * 4);
    // Dark club arena backdrop (#0D1322)
    for (let i = 0; i < width * height; i++) {
      const idx = i * 4;
      rgba[idx] = 13;
      rgba[idx + 1] = 19;
      rgba[idx + 2] = 34;
      rgba[idx + 3] = 255;
    }

    // Project visible dots onto front hemisphere in screen space
    const projectedDots: Array<{ x: number; y: number; r: number }> = [];
    for (const d of dots3D) {
      const rot = rotateVec(d, spinAxis, angle);
      if (rot[2] > 0.22) {
        projectedDots.push({
          x: cx + rot[0] * ballRadiusPx,
          y: cy - rot[1] * ballRadiusPx,
          r: dotRadiusPx * (0.72 + 0.28 * rot[2]),
        });
      }
    }

    // Rasterize ball disc + interior dots
    const minX = Math.max(0, Math.floor(cx - ballRadiusPx - 2));
    const maxX = Math.min(width - 1, Math.ceil(cx + ballRadiusPx + 2));
    const minY = Math.max(0, Math.floor(cy - ballRadiusPx - 2));
    const maxY = Math.min(height - 1, Math.ceil(cy + ballRadiusPx + 2));

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const dx = x - cx;
        const dy = y - cy;
        const dist2 = dx * dx + dy * dy;
        if (dist2 <= ballRadiusPx * ballRadiusPx) {
          const z = Math.sqrt(Math.max(0, 1 - dist2 / (ballRadiusPx * ballRadiusPx)));
          // Crisp bright white table tennis ball with subtle sphere shading
          const shade = Math.round(215 + 40 * z);
          let r = shade;
          let g = shade;
          let b = shade;

          // Check dark Spinsight dot occlusion
          for (const dot of projectedDots) {
            const ddx = x - dot.x;
            const ddy = y - dot.y;
            if (ddx * ddx + ddy * ddy <= dot.r * dot.r) {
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

export type ShotPreset = 'topspin-loop' | 'heavy-backspin' | 'sidespin-serve' | 'flat-smash' | 'random';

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
    launchAngleDeg: Number(launchAngleDeg.toFixed(1)),
    netClearanceCm: Number(netClearanceCm.toFixed(1)),
    confidence: Number((0.88 + Math.random() * 0.1).toFixed(2)),
    fps: 240,
    source: 'web-simulator',
  };
}
