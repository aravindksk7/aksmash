import { computePowerMetrics, spinIsReadable } from './ballPhysics';
import type { RemoteCommand, SensorStatus, ShotKind, ShotTelemetry, SpeedQuality, SpinType } from './types';

export const AKSMASH_SERVICE_UUID = 'A4530001-5A4B-4D53-4821-000000000001';
export const AKSMASH_SHOT_CHAR_UUID = 'A4530002-5A4B-4D53-4821-000000000001';
export const AKSMASH_STATUS_CHAR_UUID = 'A4530003-5A4B-4D53-4821-000000000001';
export const AKSMASH_COMMAND_CHAR_UUID = 'A4530004-5A4B-4D53-4821-000000000001';

export const SHOT_PACKET_VERSION = 0x01;
export const SHOT_PACKET_LENGTH = 20;

const KMH_TO_MPH = 0.621371192;

const SPIN_TYPE_TO_CODE: Record<SpinType, number> = {
  topspin: 0,
  backspin: 1,
  sidespin: 2,
  mixed: 3,
  'no-spin': 4,
};

const CODE_TO_SPIN_TYPE: Record<number, SpinType> = {
  0: 'topspin',
  1: 'backspin',
  2: 'sidespin',
  3: 'mixed',
  4: 'no-spin',
};

const COMMAND_TO_CODE: Record<RemoteCommand, number> = {
  START_CAPTURE: 0x10,
  STOP_CAPTURE: 0x11,
  RESET_SESSION: 0x12,
  PING: 0x13,
};

const CODE_TO_COMMAND: Record<number, RemoteCommand> = {
  0x10: 'START_CAPTURE',
  0x11: 'STOP_CAPTURE',
  0x12: 'RESET_SESSION',
  0x13: 'PING',
};

function clampInt(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

/**
 * CRC-8-CCITT (polynomial 0x07, init 0x00).
 */
export function computeCrc8(bytes: Uint8Array): number {
  let crc = 0x00;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x80) !== 0) {
        crc = ((crc << 1) ^ 0x07) & 0xff;
      } else {
        crc = (crc << 1) & 0xff;
      }
    }
  }
  return crc;
}

const SHOT_KIND_TO_CODE: Record<ShotKind, number> = { unknown: 0, rally: 1, serve: 2 };
const CODE_TO_SHOT_KIND: ShotKind[] = ['unknown', 'rally', 'serve'];

/** By code. An app from before speeds were rated sends 0. */
const SPEED_QUALITIES: Array<SpeedQuality | undefined> = [undefined, 'low', 'medium', 'high'];

export function encodeShotPacket(shot: ShotTelemetry): Uint8Array {
  const buf = new ArrayBuffer(SHOT_PACKET_LENGTH);
  const view = new DataView(buf);
  const out = new Uint8Array(buf);

  const spinCode = SPIN_TYPE_TO_CODE[shot.spinType] ?? 4;

  view.setUint8(0, SHOT_PACKET_VERSION);
  // Bits 0-2 spin type, 3-4 serve or rally, 5-6 speed quality, 7 speed at the net. Older readers mask off the upper bits.
  view.setUint8(
    1,
    (spinCode & 0x07) |
      (SHOT_KIND_TO_CODE[shot.shotKind ?? 'unknown'] << 3) |
      (SPEED_QUALITIES.indexOf(shot.speedQuality) << 5) |
      (shot.speedAtNet ? 0x80 : 0)
  );
  view.setUint16(2, clampInt(shot.speedKmh * 100, 0, 65535), false);
  view.setUint16(4, clampInt(shot.spinRps * 100, 0, 65535), false);
  view.setInt16(6, clampInt(shot.spinAxisDeg * 10, -1800, 1800), false);
  view.setUint16(8, clampInt(shot.powerScore * 10, 0, 65535), false);
  view.setUint16(10, clampInt(shot.spinEffect * 10, 0, 65535), false);
  view.setInt16(12, clampInt(shot.launchAngleDeg * 10, -900, 900), false);
  view.setInt16(14, clampInt(shot.netClearanceCm * 10, -32768, 32767), false);
  view.setUint8(16, clampInt(shot.confidence * 100, 0, 100));
  view.setUint16(17, clampInt(shot.fps, 30, 480), false);
  view.setUint8(19, computeCrc8(out.subarray(0, 19)));

  return out;
}

export function decodeShotPacket(
  bytes: Uint8Array,
  id?: string,
  timestampMs?: number
): ShotTelemetry {
  if (bytes.length !== SHOT_PACKET_LENGTH) {
    throw new Error(`Invalid AKSmash packet length: expected ${SHOT_PACKET_LENGTH}, got ${bytes.length}`);
  }

  const expectedCrc = computeCrc8(bytes.subarray(0, 19));
  if (bytes[19] !== expectedCrc) {
    throw new Error(`AKSmash packet CRC-8 mismatch: expected 0x${expectedCrc.toString(16)}, got 0x${bytes[19].toString(16)}`);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint8(0);
  if (version !== SHOT_PACKET_VERSION) {
    throw new Error(`Unsupported AKSmash packet version: ${version}`);
  }

  const flags = view.getUint8(1);
  const spinCode = flags & 0x07;
  const spinType = CODE_TO_SPIN_TYPE[spinCode] ?? 'no-spin';
  const shotKind = CODE_TO_SHOT_KIND[(flags >> 3) & 0x03] ?? 'unknown';

  const speedKmh = Number((view.getUint16(2, false) / 100).toFixed(1));
  const spinRps = Number((view.getUint16(4, false) / 100).toFixed(1));
  const spinAxisDeg = Number((view.getInt16(6, false) / 10).toFixed(1));
  const powerScore = Number((view.getUint16(8, false) / 10).toFixed(1));
  const spinEffect = Number((view.getUint16(10, false) / 10).toFixed(1));
  const launchAngleDeg = Number((view.getInt16(12, false) / 10).toFixed(1));
  const netClearanceCm = Number((view.getInt16(14, false) / 10).toFixed(1));
  const confidence = Number((view.getUint8(16) / 100).toFixed(2));
  const fps = view.getUint16(17, false);

  const speedMs = speedKmh / 3.6;
  const omega = 2 * Math.PI * spinRps;
  const mass = 0.0027;
  const r = 0.02;
  const energyMj = Number(
    ((0.5 * mass * speedMs * speedMs + 0.5 * ((2 / 3) * mass * r * r) * omega * omega) * 1000).toFixed(1)
  );

  return {
    id: id ?? `ble-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestampMs: timestampMs ?? Date.now(),
    speedKmh,
    speedMph: Number((speedKmh * KMH_TO_MPH).toFixed(1)),
    spinRps,
    spinAxisDeg,
    spinType,
    powerScore,
    spinEffect,
    energyMj,
    launchAngleDeg,
    netClearanceCm,
    confidence,
    fps,
    source: 'native-ble',
    shotKind,
    speedQuality: SPEED_QUALITIES[(flags >> 5) & 0x03],
    speedAtNet: (flags & 0x80) !== 0,
    powerKmh: computePowerMetrics(speedMs, spinIsReadable(confidence) ? spinRps : null).powerKmh,
  };
}

const STATUS_PACKET_LENGTH = 8;
const TRACKING_STATES: SensorStatus['trackingState'][] = ['idle', 'searching', 'tracking', 'error'];

/** version, flags (bit 0 capturing, bit 1 plain ball, bit 2 flickering lights), tracking state, fps u16, shutter u16, crc8 */
export function encodeSensorStatus(status: SensorStatus): Uint8Array {
  const out = new Uint8Array(STATUS_PACKET_LENGTH);
  const view = new DataView(out.buffer);
  out[0] = SHOT_PACKET_VERSION;
  out[1] = (status.capturing ? 1 : 0) | (status.ballMarkingsMode === 'standard-plain' ? 2 : 0) | (status.flickerDetected ? 4 : 0);
  out[2] = TRACKING_STATES.indexOf(status.trackingState);
  view.setUint16(3, clampInt(status.actualFps, 0, 65535), false);
  view.setUint16(5, clampInt(status.shutterDenominator, 0, 65535), false);
  out[7] = computeCrc8(out.subarray(0, 7));
  return out;
}

export function decodeSensorStatus(bytes: Uint8Array): SensorStatus {
  if (bytes.length !== STATUS_PACKET_LENGTH) throw new Error('Invalid AKSmash status length');
  if (bytes[7] !== computeCrc8(bytes.subarray(0, 7))) throw new Error('AKSmash status CRC-8 mismatch');
  if (bytes[0] !== SHOT_PACKET_VERSION) throw new Error(`Unsupported AKSmash packet version: ${bytes[0]}`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    capturing: (bytes[1] & 1) !== 0,
    actualFps: view.getUint16(3, false),
    shutterDenominator: view.getUint16(5, false),
    trackingState: TRACKING_STATES[bytes[2]] ?? 'error',
    ballMarkingsMode: (bytes[1] & 2) !== 0 ? 'standard-plain' : 'spinsight-dotted',
    flickerDetected: (bytes[1] & 4) !== 0,
  };
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join(' ');
}

export function hexToBytes(hex: string): Uint8Array {
  const cleaned = hex.replace(/[^0-9a-fA-F]/g, '');
  if (cleaned.length % 2 !== 0) {
    throw new Error('Invalid hex string length');
  }
  const out = new Uint8Array(cleaned.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(cleaned.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function encodeCommand(cmd: RemoteCommand): Uint8Array {
  const code = COMMAND_TO_CODE[cmd];
  const out = new Uint8Array(2);
  out[0] = code;
  out[1] = computeCrc8(out.subarray(0, 1));
  return out;
}

export function decodeCommand(bytes: Uint8Array): RemoteCommand {
  if (bytes.length < 2) {
    throw new Error('Invalid AKSmash command length');
  }
  const expectedCrc = computeCrc8(bytes.subarray(0, 1));
  if (bytes[1] !== expectedCrc) {
    throw new Error('AKSmash command CRC-8 mismatch');
  }
  const cmd = CODE_TO_COMMAND[bytes[0]];
  if (!cmd) {
    throw new Error(`Unknown AKSmash command code: 0x${bytes[0].toString(16)}`);
  }
  return cmd;
}
