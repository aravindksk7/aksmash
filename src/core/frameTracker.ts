import { findDots, measureEdge } from './ballMeasure';
import { analyzeTrajectory } from './ballPhysics';
import { MIN_DOT_RADIUS_PX } from './cameraConfig';
import { defaultIntrinsics } from './cameraGeometry';
import type { BallFrameSample, CalibrationProfile, Point2D, ShotSource, ShotTelemetry } from './types';

export type FrameDetectionResult = {
  found: boolean;
  xPx: number;
  yPx: number;
  radiusPx: number;
  minorRadiusPx?: number;
  blurLengthPx?: number;
  /** Whether the edge was clear enough to trust the size. */
  sharp?: boolean;
  dots: Point2D[];
};

export type DetectionOptions = {
  /** Ball radius implied by the calibration; blobs far from this size are ignored. */
  expectedRadiusPx?: number;
  /** Per-pixel luma of the empty scene. Pixels no brighter than it are treated as backdrop. */
  background?: Uint8Array;
  /** The ball in the frames just before, which tell where it is going. */
  earlier?: BallFrameSample[];
};

const NOT_FOUND: FrameDetectionResult = { found: false, xPx: 0, yPx: 0, radiusPx: 0, dots: [] };
const BALL_LUMA_THRESHOLD = 175;
const FOREGROUND_CONTRAST = 40;
const DOT_LUMA_THRESHOLD = 95;
/** Search almost to the rim: clipping a dot part-way shifts its centroid and skews the spin. */
const DOT_SEARCH_RADIUS = 0.97;
/** Centroids beyond this are slivers of the dark backdrop, not dots. */
const DOT_CENTER_RADIUS = 0.92;
const MIN_BALL_PIXELS = 35;

function lumaAt(rgba: Uint8ClampedArray, idx: number): number {
  return 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
}

/** Darkest value each pixel takes across frames: the scene with any moving bright ball removed. */
export function accumulateBackground(background: Uint8Array | null, rgba: Uint8ClampedArray): Uint8Array {
  const n = rgba.length / 4;
  const out = background ?? new Uint8Array(n).fill(255);
  for (let i = 0; i < n; i++) {
    const luma = lumaAt(rgba, i * 4);
    if (luma < out[i]) out[i] = luma;
  }
  return out;
}

type Blob = { count: number; minX: number; maxX: number; minY: number; maxY: number };

function findBrightBlobs(rgba: Uint8ClampedArray, width: number, height: number, background?: Uint8Array): Blob[] {
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i++) {
    const idx = i * 4;
    const luma = lumaAt(rgba, idx);
    if (luma < BALL_LUMA_THRESHOLD) continue;
    if (background && luma - background[i] < FOREGROUND_CONTRAST) continue;
    const r = rgba[idx];
    const g = rgba[idx + 1];
    const b = rgba[idx + 2];
    if (Math.max(r, g, b) - Math.min(r, g, b) < 55) mask[i] = 1;
  }

  const blobs: Blob[] = [];
  const stack: number[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start]) continue;
    mask[start] = 0;
    stack.push(start);
    const blob: Blob = { count: 0, minX: width, maxX: 0, minY: height, maxY: 0 };
    while (stack.length > 0) {
      const p = stack.pop()!;
      const x = p % width;
      const y = (p - x) / width;
      blob.count++;
      if (x < blob.minX) blob.minX = x;
      if (x > blob.maxX) blob.maxX = x;
      if (y < blob.minY) blob.minY = y;
      if (y > blob.maxY) blob.maxY = y;
      for (const [ok, q] of [
        [x > 0, p - 1],
        [x < width - 1, p + 1],
        [y > 0, p - width],
        [y < height - 1, p + width],
      ] as Array<[boolean, number]>) {
        if (ok && mask[q]) {
          mask[q] = 0;
          stack.push(q);
        }
      }
    }
    if (blob.count >= MIN_BALL_PIXELS) blobs.push(blob);
  }
  return blobs;
}

/** Picks the blob most like a ball: round, mostly filled and, if known, of the expected size. */
function pickBall(blobs: Blob[], expectedRadiusPx?: number): Blob | null {
  let best: Blob | null = null;
  let bestCost = Infinity;
  for (const blob of blobs) {
    const w = blob.maxX - blob.minX + 1;
    const h = blob.maxY - blob.minY + 1;
    const radius = (w + h) / 4;
    const aspect = Math.max(w, h) / Math.min(w, h);
    const fill = blob.count / ((Math.PI / 4) * w * h);
    if (radius < 4 || aspect > 1.8 || fill < 0.4) continue;
    if (expectedRadiusPx && (radius < expectedRadiusPx * 0.6 || radius > expectedRadiusPx * 1.7)) continue;
    const sizeCost = expectedRadiusPx ? Math.abs(Math.log(radius / expectedRadiusPx)) : 1 / radius;
    const cost = sizeCost + (aspect - 1);
    if (cost < bestCost) {
      bestCost = cost;
      best = blob;
    }
  }
  return best;
}

/**
 * Detects a bright white 40mm table tennis ball and its interior Spinsight-style dark dots
 * directly from an RGBA pixel buffer.
 */
export function detectBallAndDotsInRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: DetectionOptions = {}
): FrameDetectionResult {
  if (rgba.length < width * height * 4) return NOT_FOUND;

  const ball = pickBall(findBrightBlobs(rgba, width, height, options.background), options.expectedRadiusPx);
  if (!ball) return NOT_FOUND;

  // Use bounding box center (immune to dark dots biasing the white pixel centroid!)
  const cx = (ball.minX + ball.maxX) / 2;
  const cy = (ball.minY + ball.maxY) / 2;
  const radiusPx = (ball.maxX - ball.minX + ball.maxY - ball.minY + 2) / 4;

  const width0 = ball.maxX - ball.minX + 1;
  const height0 = ball.maxY - ball.minY + 1;
  const minor = Math.min(width0, height0) / 2;
  const coarse = { x: cx, y: cy, radius: minor };
  const earlier = options.earlier ?? [];
  const last = earlier.at(-1);
  const before = earlier.at(-2);
  const headingTo = (p: Point2D): Point2D => {
    const move = last ? Math.hypot(p.x - last.xPx, p.y - last.yPx) : 0;
    if (move > 1) return { x: (p.x - last!.xPx) / move, y: (p.y - last!.yPx) / move };
    return width0 >= height0 ? { x: 1, y: 0 } : { x: 0, y: 1 };
  };
  const image = { width, height, at: (x: number, y: number) => lumaAt(rgba, (y * width + x) * 4) };
  const { background } = options;
  const backdrop = (x: number, y: number) =>
    background![Math.max(0, Math.min(height - 1, Math.round(y))) * width + Math.max(0, Math.min(width - 1, Math.round(x)))];
  const measure = (start: typeof coarse) => measureEdge(image, start, headingTo(start), background && backdrop);
  let edge: ReturnType<typeof measureEdge> = null;
  // A line or tape behind the ball can leave only part of it standing out. Look for the rest of it where the
  // flight should have got to.
  if (before && last?.sharp && minor < 0.9 * last.minorRadiusPx!) {
    edge = measure({ x: 2 * last.xPx - before.xPx, y: 2 * last.yPx - before.yPx, radius: last.minorRadiusPx! });
  }
  edge ??= measure(coarse);
  const heading = headingTo(edge ?? coarse);
  const seen = {
    found: true,
    xPx: edge?.x ?? cx,
    yPx: edge?.y ?? cy,
    radiusPx: Math.max(radiusPx, edge?.radius ?? 0),
    minorRadiusPx: edge?.radius ?? minor,
    blurLengthPx: edge?.blurLength,
    sharp: edge !== null,
  };
  if (seen.minorRadiusPx >= MIN_DOT_RADIUS_PX) {
    const at = { x: seen.xPx, y: seen.yPx, radius: seen.minorRadiusPx };
    return { ...seen, dots: findDots(image, at, edge?.blurLength ?? Math.max(0, 4 * (radiusPx - minor)), heading) };
  }

  // Pass 2, for a ball too small for that: segment connected dark dots inside the ball
  const searchMinX = Math.max(0, Math.floor(cx - radiusPx));
  const searchMaxX = Math.min(width - 1, Math.ceil(cx + radiusPx));
  const searchMinY = Math.max(0, Math.floor(cy - radiusPx));
  const searchMaxY = Math.min(height - 1, Math.ceil(cy + radiusPx));
  const sw = searchMaxX - searchMinX + 1;
  const sh = searchMaxY - searchMinY + 1;
  const innerR2 = (radiusPx * DOT_SEARCH_RADIUS) ** 2;

  const visited = new Uint8Array(sw * sh);
  const darkMask = new Uint8Array(sw * sh);

  for (let sy = 0; sy < sh; sy++) {
    const y = searchMinY + sy;
    for (let sx = 0; sx < sw; sx++) {
      const x = searchMinX + sx;
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy <= innerR2) {
        if (lumaAt(rgba, (y * width + x) * 4) <= DOT_LUMA_THRESHOLD) {
          darkMask[sy * sw + sx] = 1;
        }
      }
    }
  }

  const dots: Point2D[] = [];
  const stack: number[] = [];

  for (let sy = 0; sy < sh; sy++) {
    for (let sx = 0; sx < sw; sx++) {
      const p = sy * sw + sx;
      if (!darkMask[p] || visited[p]) continue;

      let cSumX = 0;
      let cSumY = 0;
      let cCount = 0;
      stack.push(p);
      visited[p] = 1;

      while (stack.length > 0) {
        const cur = stack.pop()!;
        const cyLocal = Math.floor(cur / sw);
        const cxLocal = cur - cyLocal * sw;
        cSumX += searchMinX + cxLocal;
        cSumY += searchMinY + cyLocal;
        cCount++;

        const neighbors = [
          [cxLocal - 1, cyLocal],
          [cxLocal + 1, cyLocal],
          [cxLocal, cyLocal - 1],
          [cxLocal, cyLocal + 1],
        ];
        for (const [nx, ny] of neighbors) {
          if (nx >= 0 && nx < sw && ny >= 0 && ny < sh) {
            const np = ny * sw + nx;
            if (darkMask[np] && !visited[np]) {
              visited[np] = 1;
              stack.push(np);
            }
          }
        }
      }

      const x = cSumX / cCount;
      const y = cSumY / cCount;
      const onBall = Math.hypot(x - cx, y - cy) <= radiusPx * DOT_CENTER_RADIUS;
      if (onBall && cCount >= 3 && cCount <= Math.PI * radiusPx * radiusPx * 0.18) {
        dots.push({ x, y });
      }
    }
  }

  return { ...seen, dots };
}

export function processFrameSequence(
  frames: Array<{ rgba: Uint8ClampedArray; width: number; height: number; timestampMs: number }>,
  cal: CalibrationProfile,
  fps: number,
  source: ShotSource = 'video-lab'
): { samples: BallFrameSample[]; shot: ShotTelemetry | null } {
  let background: Uint8Array | null = null;
  for (const frame of frames) background = accumulateBackground(background, frame.rgba);

  const samples: BallFrameSample[] = [];
  for (const frame of frames) {
    const det = detectBall(frame.rgba, frame.width, frame.height, cal.ballRadiusPx, background, samplesJustBefore(samples, frame.timestampMs));
    if (det.found) samples.push(toSample(det, frame.timestampMs));
  }

  const camera = frames.length > 0 ? { intrinsics: defaultIntrinsics(frames[0].width, frames[0].height) } : undefined;
  return { samples, shot: analyzeTrajectory(samples, cal, fps, source, camera) };
}

/** The last two sightings of the ball, if they are recent. */
export function samplesJustBefore(samples: BallFrameSample[], timestampMs: number): BallFrameSample[] {
  return samples.slice(-2).filter((s) => timestampMs - s.timestampMs < 25);
}

/**
 * Looks for an isolated ball first. Background removal is the fallback for a ball touching something
 * white, because it would also erase a ball too slow to leave its own footprint.
 */
export function detectBall(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  expectedRadiusPx: number,
  background: Uint8Array | null,
  earlier?: BallFrameSample[]
): FrameDetectionResult {
  const plain = detectBallAndDotsInRgba(rgba, width, height, { expectedRadiusPx, earlier });
  if (plain.found || !background) return plain;
  return detectBallAndDotsInRgba(rgba, width, height, { expectedRadiusPx, background, earlier });
}

export function toSample(det: FrameDetectionResult, timestampMs: number): BallFrameSample {
  const { found: _, ...measured } = det;
  return { timestampMs, ...measured };
}
