import { analyzeTrajectory } from './ballPhysics';
import type { BallFrameSample, CalibrationProfile, Point2D, ShotSource, ShotTelemetry } from './types';

export type FrameDetectionResult = {
  found: boolean;
  xPx: number;
  yPx: number;
  radiusPx: number;
  dots: Point2D[];
};

const BALL_LUMA_THRESHOLD = 175;
const DOT_LUMA_THRESHOLD = 95;
const MIN_BALL_PIXELS = 35;

/**
 * Detects a bright white 40mm table tennis ball and its interior Spinsight-style dark dots
 * directly from an RGBA pixel buffer.
 */
export function detectBallAndDotsInRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): FrameDetectionResult {
  const totalPixels = width * height;
  if (rgba.length < totalPixels * 4) {
    return { found: false, xPx: 0, yPx: 0, radiusPx: 0, dots: [] };
  }

  let sumX = 0;
  let sumY = 0;
  let count = 0;
  let minX = width;
  let maxX = 0;
  let minY = height;
  let maxY = 0;

  // Pass 1: find bright white ball pixels (low saturation, high luma)
  for (let y = 0; y < height; y++) {
    const rowOff = y * width * 4;
    for (let x = 0; x < width; x++) {
      const idx = rowOff + x * 4;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      if (luma >= BALL_LUMA_THRESHOLD) {
        const maxC = Math.max(r, g, b);
        const minC = Math.min(r, g, b);
        if (maxC - minC < 55) {
          sumX += x;
          sumY += y;
          count++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
  }

  if (count < MIN_BALL_PIXELS) {
    return { found: false, xPx: 0, yPx: 0, radiusPx: 0, dots: [] };
  }

  const bboxW = maxX - minX + 1;
  const bboxH = maxY - minY + 1;
  // Use bounding box center (immune to dark dots biasing the white pixel centroid!)
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const radiusPx = (bboxW + bboxH) / 4;

  if (radiusPx < 4) {
    return { found: false, xPx: 0, yPx: 0, radiusPx: 0, dots: [] };
  }

  // Pass 2: segment connected dark dots strictly inside 0.88 * radiusPx
  const searchMinX = Math.max(0, Math.floor(cx - radiusPx));
  const searchMaxX = Math.min(width - 1, Math.ceil(cx + radiusPx));
  const searchMinY = Math.max(0, Math.floor(cy - radiusPx));
  const searchMaxY = Math.min(height - 1, Math.ceil(cy + radiusPx));
  const sw = searchMaxX - searchMinX + 1;
  const sh = searchMaxY - searchMinY + 1;
  const innerR2 = (radiusPx * 0.88) * (radiusPx * 0.88);

  const visited = new Uint8Array(sw * sh);
  const darkMask = new Uint8Array(sw * sh);

  for (let sy = 0; sy < sh; sy++) {
    const y = searchMinY + sy;
    for (let sx = 0; sx < sw; sx++) {
      const x = searchMinX + sx;
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy <= innerR2) {
        const idx = (y * width + x) * 4;
        const luma = 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
        if (luma <= DOT_LUMA_THRESHOLD) {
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

      if (cCount >= 3 && cCount <= Math.PI * radiusPx * radiusPx * 0.18) {
        dots.push({
          x: cSumX / cCount,
          y: cSumY / cCount,
        });
      }
    }
  }

  return {
    found: true,
    xPx: cx,
    yPx: cy,
    radiusPx,
    dots,
  };
}

export function processFrameSequence(
  frames: Array<{ rgba: Uint8ClampedArray; width: number; height: number; timestampMs: number }>,
  cal: CalibrationProfile,
  fps: number,
  source: ShotSource = 'video-lab'
): { samples: BallFrameSample[]; shot: ShotTelemetry | null } {
  const samples: BallFrameSample[] = [];
  for (const frame of frames) {
    const det = detectBallAndDotsInRgba(frame.rgba, frame.width, frame.height);
    if (det.found) {
      samples.push({
        timestampMs: frame.timestampMs,
        xPx: det.xPx,
        yPx: det.yPx,
        radiusPx: det.radiusPx,
        dots: det.dots,
      });
    }
  }

  const shot = analyzeTrajectory(samples, cal, fps, source);
  return { samples, shot };
}
