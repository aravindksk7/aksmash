import { computeCalibration } from './calibration';
import type { BallMarkingsMode, CalibrationProfile, Point2D } from './types';

/** Calibration markers are placed on a canvas of this size, whatever the camera resolution is. */
export const CALIBRATION_FRAME = { width: 640, height: 360 };

export type CameraConfig = {
  fps: number;
  shutterDenominator: number;
  ballMarkingsMode: BallMarkingsMode;
  points: { leftEdge: Point2D; netTop: Point2D; rightEdge: Point2D };
};

export const DEFAULT_CAMERA_CONFIG: CameraConfig = {
  fps: 240,
  shutterDenominator: 2000,
  ballMarkingsMode: 'spinsight-dotted',
  points: {
    leftEdge: { x: 64, y: 274 },
    netTop: { x: 320, y: 245 },
    rightEdge: { x: 576, y: 274 },
  },
};

export function isCameraConfig(value: unknown): value is CameraConfig {
  const c = value as CameraConfig | null;
  const isPoint = (p: Point2D | undefined) => Number.isFinite(p?.x) && Number.isFinite(p?.y);
  return (
    !!c &&
    Number.isFinite(c.fps) &&
    Number.isFinite(c.shutterDenominator) &&
    (c.ballMarkingsMode === 'spinsight-dotted' || c.ballMarkingsMode === 'standard-plain') &&
    isPoint(c.points?.leftEdge) &&
    isPoint(c.points?.netTop) &&
    isPoint(c.points?.rightEdge)
  );
}

export function calibrationOf(config: CameraConfig): CalibrationProfile {
  return computeCalibration({
    ...config.points,
    frameWidth: CALIBRATION_FRAME.width,
    frameHeight: CALIBRATION_FRAME.height,
  });
}
