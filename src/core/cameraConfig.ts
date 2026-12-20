import { computeCalibration, ITTF_BALL_RADIUS_M } from './calibration';
import type { BallMarkingsMode, CalibrationProfile, Point2D } from './types';

/** Calibration markers are placed on a canvas of this size, whatever the camera resolution is. */
export const CALIBRATION_FRAME = { width: 640, height: 360 };

/** Where the phone stands: across the whole table, or close to the net. */
export type CameraPlacement = 'table' | 'net';

/** What was learned from a ball resting near the net; positions are on the calibration canvas. */
export type BallSetup = {
  xPx: number;
  yPx: number;
  radiusPx: number;
  /** How far the camera looks down, in radians. */
  pitchRad: number;
  /** Focus position to lock the lens at, from 0 (near) to 1 (far). */
  lensPosition: number;
  dotsSeen: number;
};

export type CameraConfig = {
  placement: CameraPlacement;
  ballSetup: BallSetup | null;
  fps: number;
  shutterDenominator: number;
  ballMarkingsMode: BallMarkingsMode;
  points: { leftEdge: Point2D; netTop: Point2D; rightEdge: Point2D };
};

export const DEFAULT_CAMERA_CONFIG: CameraConfig = {
  placement: 'table',
  ballSetup: null,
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

/** Moves a measurement from camera pixels onto the calibration canvas. */
export function ballSetupFrom(ball: BallSetup & { frameWidth: number; frameHeight: number }): BallSetup {
  const { width, height } = CALIBRATION_FRAME;
  if (Math.abs((ball.frameWidth * height) / (ball.frameHeight * width) - 1) > 0.02) {
    throw new Error('Hold the phone in landscape and set up again.');
  }
  const k = width / ball.frameWidth;
  const { pitchRad, lensPosition, dotsSeen } = ball;
  return { xPx: ball.xPx * k, yPx: ball.yPx * k, radiusPx: ball.radiusPx * k, pitchRad, lensPosition, dotsSeen };
}

/** Fills in settings added since the configuration was saved. */
export function completeCameraConfig(saved: CameraConfig): CameraConfig {
  return { ...DEFAULT_CAMERA_CONFIG, ...saved };
}

/** A resting ball gives the scale, and its lowest point the height of the table. */
function calibrationFromBall(setup: BallSetup | null): CalibrationProfile {
  const { width, height } = CALIBRATION_FRAME;
  const ball = setup ?? { xPx: width / 2, yPx: height / 2, radiusPx: 0, pitchRad: 0 };
  return {
    pixelsPerMeter: ball.radiusPx / ITTF_BALL_RADIUS_M,
    tableYpx: ball.yPx + ball.radiusPx,
    netXpx: ball.xPx,
    netTopYpx: 0,
    tiltAngleRad: 0,
    ballRadiusPx: ball.radiusPx,
    frameWidth: width,
    frameHeight: height,
    isValid: setup !== null,
    warnings: [],
    scaleFromBall: true,
    pitchRad: ball.pitchRad,
  };
}

export function calibrationOf(config: CameraConfig): CalibrationProfile {
  if (config.placement === 'net') return calibrationFromBall(config.ballSetup);
  return computeCalibration({
    ...config.points,
    frameWidth: CALIBRATION_FRAME.width,
    frameHeight: CALIBRATION_FRAME.height,
  });
}
