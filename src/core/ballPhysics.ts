import {
  ITTF_BALL_MASS_KG,
  ITTF_BALL_RADIUS_M,
  ITTF_NET_HEIGHT_M,
  pixelToTableMeters,
} from './calibration';
import type { BallFrameSample, CalibrationProfile, Point2D, ShotSource, ShotTelemetry, SpinType } from './types';

type Vec3 = [number, number, number];

const KMH_TO_MPH = 0.621371192;
const PRO_SPEED_BENCHMARK_KMH = 110;
const PRO_SPIN_BENCHMARK_RPS = 140;
const PRO_POWER_SPIN_REF_RPS = 130;
const MAX_HEMISPHERE_R2 = 0.96;
const MAX_ANGULAR_STEP_RAD = 1.6;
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

/**
 * Refines the incremental rotation vector w = omega * dt between matched 3D unit vectors (p1 -> p2)
 * using Gauss-Newton iterations over Rodrigues rotation.
 */
function solveRotationVector(pairs: Array<[Vec3, Vec3]>, initial: Vec3): Vec3 | null {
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

    for (const [p1, p2] of pairs) {
      const pred = rotateAroundAxis(p1, w);
      const err = sub3(pred, p2);
      const Jcols: Vec3[] = [];
      for (let k = 0; k < 3; k++) {
        const wp: Vec3 = [w[0], w[1], w[2]];
        wp[k] += eps;
        const predP = rotateAroundAxis(p1, wp);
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
  const vy = median(vyList);
  const speedMs = Math.hypot(vx, vy);
  const speedKmh = speedMs * 3.6;
  const speedMph = speedKmh * KMH_TO_MPH;
  const launchAngleDeg = (Math.atan2(vy, Math.abs(vx) || 1e-6) * 180) / Math.PI;

  let netClearanceCm = 0;
  if (netHeightsM.length > 0) {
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

function matchHemisphereDots(dotsA: Vec3[], dotsB: Vec3[]): Array<[Vec3, Vec3]> {
  const candidates: Array<{ i: number; j: number; angle: number }> = [];
  for (let i = 0; i < dotsA.length; i++) {
    for (let j = 0; j < dotsB.length; j++) {
      const cosA = clamp(dot3(dotsA[i], dotsB[j]), -1, 1);
      const angle = Math.acos(cosA);
      if (angle <= MAX_ANGULAR_STEP_RAD) {
        candidates.push({ i, j, angle });
      }
    }
  }
  candidates.sort((a, b) => a.angle - b.angle);

  const usedA = new Set<number>();
  const usedB = new Set<number>();
  const pairs: Array<[Vec3, Vec3]> = [];

  for (const c of candidates) {
    if (usedA.has(c.i) || usedB.has(c.j)) continue;
    usedA.add(c.i);
    usedB.add(c.j);
    pairs.push([dotsA[c.i], dotsB[c.j]]);
  }
  return pairs;
}

/**
 * Finds the best consensus rotation vector w from matched dot pairs, using an angular-velocity
 * consensus step to handle dots rotating around the camera Z-axis (topspin/backspin) as well
 * as X/Y axes (sidespin). Uses RANSAC-style pair consensus followed by Gauss-Newton refinement.
 */
function findConsensusRotation(dotsA: Vec3[], dotsB: Vec3[], hintW?: Vec3): { w: Vec3; pairs: Array<[Vec3, Vec3]>; medianErr: number } | null {
  const candidates: Array<{ w: Vec3; pairs: Array<[Vec3, Vec3]>; inliers: number; medianErr: number }> = [];

  // Build candidate rotations from: (1) hintW if available, (2) nearest-neighbor pairs, (3) 1-pair hypotheses around cardinal axes
  const basePairs = matchHemisphereDots(dotsA, dotsB);
  const seedWs: Vec3[] = [];
  if (hintW && norm3(hintW) > 0.05) seedWs.push(hintW);

  // Average cross-product seed from nearest-neighbor pairs
  if (basePairs.length >= 2) {
    let sx = 0;
    let sy = 0;
    let sz = 0;
    for (const [a, b] of basePairs) {
      const c = cross3(a, b);
      const cn = norm3(c);
      const ang = Math.acos(clamp(dot3(a, b), -1, 1));
      if (cn > 1e-4 && ang > 1e-3) {
        sx += (c[0] / cn) * ang;
        sy += (c[1] / cn) * ang;
        sz += (c[2] / cn) * ang;
      }
    }
    seedWs.push([sx / basePairs.length, sy / basePairs.length, sz / basePairs.length]);
  }

  // Test zero-rotation seed too (crucial for flat/no-spin balls)
  seedWs.push([0, 0, 0]);

  // Also test pure Z-axis (topspin/backspin) and Y-axis (sidespin) angle sweeps up to max step
  // so fast spins where nearest-neighbor jumps to the wrong dot still lock cleanly!
  const stepAngles = [-3.0, -2.5, -2.0, -1.5, -1.0, -0.5, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0];
  for (const ang of stepAngles) {
    seedWs.push([0, 0, ang]);
    seedWs.push([0, ang, 0]);
  }

  for (const seed of seedWs) {
    const rotA = dotsA.map((p) => rotateAroundAxis(p, seed));
    const idxPairs: Array<[number, number, number]> = [];
    for (let i = 0; i < rotA.length; i++) {
      let bestJ = -1;
      let bestDist = 0.55;
      for (let j = 0; j < dotsB.length; j++) {
        const d = norm3(sub3(rotA[i], dotsB[j]));
        if (d < bestDist) {
          bestDist = d;
          bestJ = j;
        }
      }
      if (bestJ >= 0) idxPairs.push([i, bestJ, bestDist]);
    }
    idxPairs.sort((a, b) => a[2] - b[2]);
    const usedA = new Set<number>();
    const usedB = new Set<number>();
    const pairs: Array<[Vec3, Vec3]> = [];
    for (const [i, j] of idxPairs) {
      if (usedA.has(i) || usedB.has(j)) continue;
      usedA.add(i);
      usedB.add(j);
      pairs.push([dotsA[i], dotsB[j]]);
    }
    if (pairs.length < 2) continue;

    const refined = solveRotationVector(pairs, seed);
    if (!refined) continue;
    const errs = pairs.map(([a, b]) => norm3(sub3(rotateAroundAxis(a, refined), b)));
    const inliers = errs.filter((e) => e < 0.08).length;
    const strictMedErr = median(errs);
    if (inliers >= Math.min(2, pairs.length) && strictMedErr < 0.18) {
      candidates.push({ w: refined, pairs, inliers, medianErr: strictMedErr });
    }
  }

  if (candidates.length === 0) return null;
  // Prefer highest inlier count, then lowest median residual, then smallest rotation angle (prevents 2pi aliasing)
  candidates.sort((a, b) => {
    // Only prefer more inliers when both have tight residuals; otherwise exact fit wins
    const aTight = a.medianErr < 0.02;
    const bTight = b.medianErr < 0.02;
    if (aTight !== bTight) return aTight ? -1 : 1;
    if (b.inliers !== a.inliers) return b.inliers - a.inliers;
    if (Math.abs(a.medianErr - b.medianErr) > 0.005) return a.medianErr - b.medianErr;
    return norm3(a.w) - norm3(b.w);
  });

  const best = candidates[0];
  return { w: best.w, pairs: best.pairs, medianErr: best.medianErr };
}

export function estimateSpinFromSamples(
  samples: BallFrameSample[],
  fps: number
): {
  spinRps: number;
  spinAxisDeg: number;
  spinType: SpinType;
  confidence: number;
  axisVector: Vec3;
} {
  if (samples.length < 2 || fps <= 0) {
    return { spinRps: 0, spinAxisDeg: 0, spinType: 'no-spin', confidence: 0, axisVector: [0, 0, -1] };
  }

  const omegaEstimates: Vec3[] = [];
  let matchedPairCount = 0;
  let framePairsEvaluated = 0;
  let prevInitialW: Vec3 = [0, 0, 0];

  for (let i = 1; i < samples.length; i++) {
    const prev = samples[i - 1];
    const curr = samples[i];
    const dtSec = (curr.timestampMs - prev.timestampMs) / 1000 || 1 / fps;
    if (dtSec <= 1e-5) continue;

    const hemiA: Vec3[] = [];
    for (const d of prev.dots) {
      const p = projectDotToHemisphere(d, { x: prev.xPx, y: prev.yPx }, prev.radiusPx);
      if (p) hemiA.push([p.x, p.y, p.z]);
    }
    const hemiB: Vec3[] = [];
    for (const d of curr.dots) {
      const p = projectDotToHemisphere(d, { x: curr.xPx, y: curr.yPx }, curr.radiusPx);
      if (p) hemiB.push([p.x, p.y, p.z]);
    }

    if (hemiA.length < 2 || hemiB.length < 2) continue;
    framePairsEvaluated++;

    const result = findConsensusRotation(hemiA, hemiB, prevInitialW);
    if (!result) continue;

    const omega: Vec3 = [result.w[0] / dtSec, result.w[1] / dtSec, result.w[2] / dtSec];
    omegaEstimates.push(omega);
    matchedPairCount += result.pairs.length;
    prevInitialW = result.w;
  }

  if (omegaEstimates.length === 0) {
    return { spinRps: 0, spinAxisDeg: 0, spinType: 'no-spin', confidence: 0, axisVector: [0, 0, -1] };
  }

  const wx = median(omegaEstimates.map((o) => o[0]));
  const wy = median(omegaEstimates.map((o) => o[1]));
  const wz = median(omegaEstimates.map((o) => o[2]));
  const mag = norm3([wx, wy, wz]);
  const spinRps = mag / (2 * Math.PI);
  const axisVector: Vec3 = mag > 1e-6 ? [wx / mag, wy / mag, wz / mag] : [0, 0, -1];

  const flightDirX = samples[samples.length - 1].xPx - samples[0].xPx;
  const { spinAxisDeg, spinType } = classifySpin(spinRps, axisVector, flightDirX);

  const avgPairsPerFrame = framePairsEvaluated > 0 ? matchedPairCount / framePairsEvaluated : 0;
  const coverage = clamp(omegaEstimates.length / Math.max(1, samples.length - 1), 0, 1);
  const pairScore = clamp(avgPairsPerFrame / 5, 0, 1);
  const confidence = Number(clamp(0.45 * coverage + 0.55 * pairScore, 0, 1).toFixed(2));

  return {
    spinRps: Number(spinRps.toFixed(2)),
    spinAxisDeg: Number(spinAxisDeg.toFixed(1)),
    spinType,
    confidence,
    axisVector,
  };
}

export function computePowerMetrics(
  speedMs: number,
  spinRps: number
): { powerScore: number; spinEffect: number; energyMj: number } {
  const safeSpeed = Math.max(0, speedMs);
  const safeSpin = Math.max(0, spinRps);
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

  const powerScore = clamp(
    0.58 * (speedKmh / PRO_SPEED_BENCHMARK_KMH) * 100 + 0.42 * (safeSpin / PRO_POWER_SPIN_REF_RPS) * 100,
    0,
    120
  );

  return {
    powerScore: Number(powerScore.toFixed(1)),
    spinEffect: Number(spinEffect.toFixed(1)),
    energyMj: Number(energyMj.toFixed(1)),
  };
}

export function analyzeTrajectory(
  samples: BallFrameSample[],
  cal: CalibrationProfile,
  fps: number,
  source: ShotSource
): ShotTelemetry | null {
  if (samples.length < 2 || !cal.isValid) return null;

  const speed = computeSpeedMetrics(samples, cal);
  if (speed.speedMs <= 0.1) return null;

  const spin = estimateSpinFromSamples(samples, fps);
  const power = computePowerMetrics(speed.speedMs, spin.spinRps);

  return {
    id: `shot-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestampMs: samples[samples.length - 1].timestampMs || Date.now(),
    speedKmh: Number(speed.speedKmh.toFixed(1)),
    speedMph: Number(speed.speedMph.toFixed(1)),
    spinRps: Number(spin.spinRps.toFixed(1)),
    spinAxisDeg: Number(spin.spinAxisDeg.toFixed(1)),
    spinType: spin.spinType,
    powerScore: power.powerScore,
    spinEffect: power.spinEffect,
    energyMj: power.energyMj,
    launchAngleDeg: Number(speed.launchAngleDeg.toFixed(1)),
    netClearanceCm: Number(speed.netClearanceCm.toFixed(1)),
    confidence: spin.confidence,
    fps,
    source,
  };
}
