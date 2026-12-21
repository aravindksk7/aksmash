import { computeCalibration, ITTF_BALL_RADIUS_M } from './calibration';
import type { BallMarkingsMode, CalibrationProfile, CameraIntrinsics, Point2D } from './types';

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
  /** Camera to ball, in metres, from the ball's size and the lens's field of view. */
  distanceM?: number;
  /** Farthest the ball can be for its dots to be read. */
  dotRangeM?: number;
  /** Whether the lens was reported by the camera or worked out from its field of view. */
  lensSource?: CameraIntrinsics['source'];
  /** Where the phone stood, and when (Unix ms): a setup is only good for as long as the phone stays put. */
  placement?: CameraPlacement;
  measuredAt?: number;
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

/** Whether the ball has markings that spin can be read from. */
export function hasDots(mode: BallMarkingsMode): boolean {
  return mode !== 'standard-plain';
}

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

/** Below this radius in camera pixels the dot finder cannot read a ball's markings. */
export const MIN_DOT_RADIUS_PX = 10;

export type RestingBallReading = BallSetup & {
  frameWidth: number;
  frameHeight: number;
  /** Lens focal length in camera pixels; absent from older apps. */
  focalLengthPx?: number;
  /** Where the focal length came from. */
  lensSource?: CameraIntrinsics['source'];
};

/** Moves a measurement from camera pixels onto the calibration canvas. */
export function ballSetupFrom(ball: RestingBallReading): BallSetup {
  const { width, height } = CALIBRATION_FRAME;
  if (Math.abs((ball.frameWidth * height) / (ball.frameHeight * width) - 1) > 0.02) {
    throw new Error('Hold the phone in landscape and set up again.');
  }
  const k = width / ball.frameWidth;
  const { pitchRad, lensPosition, dotsSeen, focalLengthPx, lensSource } = ball;
  const setup: BallSetup = { xPx: ball.xPx * k, yPx: ball.yPx * k, radiusPx: ball.radiusPx * k, pitchRad, lensPosition, dotsSeen };
  if (focalLengthPx && focalLengthPx > 0 && ball.radiusPx > 0) {
    setup.distanceM = round2((focalLengthPx * ITTF_BALL_RADIUS_M) / ball.radiusPx);
    setup.dotRangeM = round2((focalLengthPx * ITTF_BALL_RADIUS_M) / MIN_DOT_RADIUS_PX);
    if (lensSource) setup.lensSource = lensSource;
  }
  return setup;
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/**
 * Spin is read from the dots, so a dotted-ball session first measures how far away the ball is and locks
 * the focus on it. A close-up has no other scale and needs it whatever the ball.
 */
export function needsBallSetup(config: CameraConfig): boolean {
  return config.placement === 'net' || hasDots(config.ballMarkingsMode);
}

export type BallSetupAdvice = { ready: boolean; tooFar: boolean; message: string };

export function ballSetupAdvice(config: CameraConfig): BallSetupAdvice {
  const setup = config.ballSetup;
  if (!setup) {
    return {
      ready: false,
      tooFar: false,
      message:
        config.placement === 'net'
          ? 'Open the camera and rest a ball in the circle, about 10 cm from the net and off the white lines. Keep it still.'
          : 'Open the camera and rest the dotted ball still in the circle, off the white lines.',
    };
  }
  const away = setup.distanceM !== undefined ? `Ball ${setup.distanceM.toFixed(2)} m away. ` : '';
  const dotted = hasDots(config.ballMarkingsMode);
  if (dotted && setup.distanceM !== undefined && setup.dotRangeM !== undefined && setup.distanceM > setup.dotRangeM) {
    return {
      ready: true,
      tooFar: true,
      message: `${away}Dots can be read only within ${setup.dotRangeM.toFixed(2)} m, so spin will not read. Move the phone closer and set up again.`,
    };
  }
  if (dotted && setup.dotsSeen < 3) {
    return {
      ready: true,
      tooFar: false,
      message: `${away}Few dots are visible, so spin may not read. Move the phone closer, turn the ball or add light, then set up again.`,
    };
  }
  return {
    ready: true,
    tooFar: false,
    message: `${away}Ready. Take the ball away and start capture. Set up again if the phone moves.`,
  };
}

/** iOS may reload the app in the middle of a session, so a saved ball setup survives that, but not much more. */
const BALL_SETUP_KEPT_MS = 60 * 60 * 1000;

/**
 * Fills in settings added since the configuration was saved, and drops a ball setup that was measured in
 * another placement or too long ago to trust that the phone has not moved.
 */
export function completeCameraConfig(saved: CameraConfig, now = Date.now()): CameraConfig {
  const config = { ...DEFAULT_CAMERA_CONFIG, ...saved };
  const setup = config.ballSetup;
  const age = now - (setup?.measuredAt ?? -Infinity);
  const holds = setup?.placement === config.placement && age >= 0 && age < BALL_SETUP_KEPT_MS;
  return holds ? config : { ...config, ballSetup: null };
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
