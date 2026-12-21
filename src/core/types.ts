export type DeviceRole = 'camera' | 'display';

export type SpinType = 'topspin' | 'backspin' | 'sidespin' | 'mixed' | 'no-spin';

export type SpeedUnit = 'kmh' | 'mph';

export type Point2D = {
  x: number;
  y: number;
};

export type CalibrationPoints = {
  leftEdge: Point2D;
  netTop: Point2D;
  rightEdge: Point2D;
  frameWidth: number;
  frameHeight: number;
};

export type CalibrationProfile = {
  pixelsPerMeter: number;
  /** The scale at the table, where `pixelsPerMeter` was taken from a ball nearer or farther than it. */
  tablePixelsPerMeter?: number;
  tableYpx: number;
  netXpx: number;
  netTopYpx: number;
  tiltAngleRad: number;
  ballRadiusPx: number;
  /** Size of the image the pixel values above refer to. */
  frameWidth: number;
  frameHeight: number;
  isValid: boolean;
  warnings: string[];
  /** Close-up set up from a ball: every shot is measured by the ball's own size. */
  scaleFromBall?: boolean;
  /** How far the camera looks down, in radians. Left out when it looks level across the table. */
  pitchRad?: number;
};

export type BallFrameSample = {
  timestampMs: number;
  xPx: number;
  yPx: number;
  radiusPx: number;
  /** Across its shorter side, which motion blur does not lengthen. */
  minorRadiusPx?: number;
  /** How far the ball moved while the shutter was open. */
  blurLengthPx?: number;
  /** Whether its edge was clear enough to trust its size. Absent from older apps. */
  sharp?: boolean;
  dots: Point2D[];
};

/** A camera's lens, in pixels of the picture it took. */
export type CameraIntrinsics = {
  fx: number;
  fy: number;
  cx: number;
  cy: number;
  /** Reported by the camera for each frame, or worked out from its field of view. */
  source: 'calibrated' | 'fov';
};

/** The camera as it was for one stroke. */
export type CameraModel = {
  intrinsics: CameraIntrinsics;
  /** Unit vector pointing down. Axes: +X right, +Y up, +Z out of the back of the picture, at the viewer. */
  gravity?: [number, number, number];
};

/** One ball flight as tracked by the native camera, in camera-frame pixels. */
export type NativeStroke = {
  samples: BallFrameSample[];
  frameWidth: number;
  frameHeight: number;
  fps: number;
  intrinsics?: CameraIntrinsics;
  gravity?: [number, number, number];
};

/**
 * What the bounces say about the shot. A serve bounces once on each side of the net; a rally shot lands
 * straight on the far side. Unknown when no bounce was seen, or the camera cannot see both sides.
 */
export type ShotKind = 'serve' | 'rally' | 'unknown';

export type ShotSource = 'native-ble' | 'native-camera' | 'web-simulator' | 'video-lab';

export type SpeedQuality = 'high' | 'medium' | 'low';

export type ShotTelemetry = {
  id: string;
  timestampMs: number;
  speedKmh: number;
  speedMph: number;
  spinRps: number;
  spinAxisDeg: number;
  spinType: SpinType;
  powerScore: number;
  spinEffect: number;
  energyMj: number;
  launchAngleDeg: number;
  netClearanceCm: number;
  confidence: number;
  fps: number;
  source: ShotSource;
  shotKind?: ShotKind;
  /** How far the speed can be trusted, 0 to 1. Not sent over Bluetooth. */
  speedConfidence?: number;
  speedQuality?: SpeedQuality;
  /** Whether the speed is the one at the net rather than half-way along what was seen. */
  speedAtNet?: boolean;
  /** Movement and rotation together, in km/h; movement only when the spin could not be read. */
  powerKmh?: number;
};

export type DrillTarget = {
  enabled: boolean;
  minSpeedKmh: number;
  minSpinRps: number;
  requiredSpinType: SpinType | 'any';
};

export type BleConnectionState =
  | 'idle'
  | 'advertising'
  | 'scanning'
  | 'connecting'
  | 'connected'
  | 'disconnected'
  | 'error';

export type RemoteCommand = 'START_CAPTURE' | 'STOP_CAPTURE' | 'RESET_SESSION' | 'PING';

export type CameraCapabilities = {
  maxFps: number;
  supportedResolutions: string[];
  deviceModel: string;
  hasManualShutter: boolean;
  isNative: boolean;
};

export type BallMarkingsMode = 'spinsight-dotted' | 'standard-plain';

export type SensorStatus = {
  capturing: boolean;
  actualFps: number;
  shutterDenominator: number;
  trackingState: 'idle' | 'searching' | 'tracking' | 'error';
  ballMarkingsMode: BallMarkingsMode;
  /** Whether the lights pulse, which makes the ball come and go between frames. */
  flickerDetected?: boolean;
};

export type SessionStats = {
  count: number;
  avgSpeedKmh: number;
  maxSpeedKmh: number;
  avgSpinRps: number;
  maxSpinRps: number;
  avgPowerScore: number;
  maxPowerScore: number;
  topspinCount: number;
  backspinCount: number;
  sidespinCount: number;
  mixedCount: number;
  noSpinCount: number;
};

export type DrillEvaluation = {
  /** Null when the shot could not be checked: its spin was not readable and nothing else missed the target. */
  passed: boolean | null;
  reasons: string[];
};
