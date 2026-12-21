import { analyzeTrajectory } from './ballPhysics';
import { scaleCalibration } from './calibration';
import { defaultIntrinsics } from './cameraGeometry';
import { accumulateBackground, detectBallAndDotsInRgba, samplesJustBefore, toSample } from './frameTracker';
import { longestFlight } from './strokeAnalyzer';
import type { BallFrameSample, CalibrationProfile, ShotTelemetry } from './types';

const SECONDS_ANALYZED = 1;
const BACKGROUND_FRAMES = 8;

export type VideoAnalysis = { shot: ShotTelemetry | null; framesRead: number; ballFrames: number };

/** Tracks the ball through up to one second of a clip, reading every frame at the capture rate. */
export async function analyzeVideo(
  file: File,
  options: { fps: number; startSec: number; calibration: CalibrationProfile; onProgress?: (done: number) => void }
): Promise<VideoAnalysis> {
  const { fps, startSec, onProgress } = options;
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  try {
    await settled(video, 'loadeddata', () => {
      video.src = url;
    });
    const width = video.videoWidth;
    const height = video.videoHeight;
    const cal = scaleCalibration(options.calibration, width, height);
    if (!cal.isValid) {
      throw new Error('Video shape does not match the camera calibration. Use a landscape 16:9 clip.');
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('This device cannot read video frames.');

    const first = Math.round(startSec * fps);
    const count = Math.min(Math.round(SECONDS_ANALYZED * fps), Math.floor(video.duration * fps) - first);
    if (count < 2) throw new Error('The clip ends before the chosen start time.');
    const readFrame = async (i: number) => {
      await settled(video, 'seeked', () => {
        // Aim for the middle of the frame so rounding cannot land on a neighbour.
        video.currentTime = (first + i + 0.5) / fps;
      });
      ctx.drawImage(video, 0, 0);
      return ctx.getImageData(0, 0, width, height).data;
    };

    let background: Uint8Array | undefined;
    for (let k = 0; k < BACKGROUND_FRAMES; k++) {
      const i = Math.floor((k * (count - 1)) / (BACKGROUND_FRAMES - 1));
      background = accumulateBackground(background ?? null, await readFrame(i));
    }

    const samples: BallFrameSample[] = [];
    for (let i = 0; i < count; i++) {
      const det = detectBallAndDotsInRgba(await readFrame(i), width, height, {
        expectedRadiusPx: cal.ballRadiusPx,
        background,
        earlier: samplesJustBefore(samples, (i * 1000) / fps),
      });
      if (det.found) samples.push(toSample(det, (i * 1000) / fps));
      onProgress?.((i + 1) / count);
    }

    const flight = longestFlight(samples, fps);
    const repeats = flight.filter((s, i) => i > 0 && s.xPx === flight[i - 1].xPx && s.yPx === flight[i - 1].yPx).length;
    if (repeats > flight.length * 0.3) {
      throw new Error(`The clip has fewer than ${fps} frames per second. Pick its real capture rate.`);
    }
    return {
      shot: flight.length > 0 ? analyzeTrajectory(flight, cal, fps, 'video-lab', { intrinsics: defaultIntrinsics(width, height) }) : null,
      framesRead: count,
      ballFrames: flight.length,
    };
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

function settled(video: HTMLVideoElement, event: 'loadeddata' | 'seeked', start: () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const cleanUp = () => {
      video.removeEventListener(event, done);
      video.removeEventListener('error', failed);
    };
    const done = () => {
      cleanUp();
      resolve();
    };
    const failed = () => {
      cleanUp();
      reject(new Error('This video format cannot be read.'));
    };
    video.addEventListener(event, done);
    video.addEventListener('error', failed);
    start();
  });
}
