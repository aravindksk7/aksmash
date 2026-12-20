import { describe, it, expect } from 'vitest';
import {
  AKSMASH_SERVICE_UUID,
  AKSMASH_SHOT_CHAR_UUID,
  AKSMASH_STATUS_CHAR_UUID,
  AKSMASH_COMMAND_CHAR_UUID,
  SHOT_PACKET_LENGTH,
  computeCrc8,
  encodeShotPacket,
  decodeShotPacket,
  bytesToHex,
  hexToBytes,
  encodeCommand,
  decodeCommand,
  encodeSensorStatus,
  decodeSensorStatus,
} from '../../src/core/bleCodec';
import type { SensorStatus, ShotTelemetry, RemoteCommand } from '../../src/core/types';

const sampleShot: ShotTelemetry = {
  id: 'shot-test-1',
  timestampMs: 1700000000000,
  speedKmh: 78.4,
  speedMph: 48.7,
  spinRps: 112.6,
  spinAxisDeg: -14.2,
  spinType: 'topspin',
  powerScore: 84.5,
  spinEffect: 79.3,
  energyMj: 642.1,
  launchAngleDeg: 6.4,
  netClearanceCm: 18.7,
  confidence: 0.94,
  fps: 240,
  source: 'native-camera',
};

describe('20-byte BLE binary packet codec (AKS-4)', () => {
  it('exposes stable AKSmash GATT service and characteristic UUIDs', () => {
    expect(AKSMASH_SERVICE_UUID).toBe('A4530001-5A4B-4D53-4821-000000000001');
    expect(AKSMASH_SHOT_CHAR_UUID).toBe('A4530002-5A4B-4D53-4821-000000000001');
    expect(AKSMASH_STATUS_CHAR_UUID).toBe('A4530003-5A4B-4D53-4821-000000000001');
    expect(AKSMASH_COMMAND_CHAR_UUID).toBe('A4530004-5A4B-4D53-4821-000000000001');
    expect(SHOT_PACKET_LENGTH).toBe(20);
  });

  it('round-trips a full ShotTelemetry record through 20 big-endian bytes with CRC-8', () => {
    const packet = encodeShotPacket(sampleShot);
    expect(packet.length).toBe(20);
    expect(packet[0]).toBe(0x01); // version
    expect(packet[19]).toBe(computeCrc8(packet.subarray(0, 19)));

    const decoded = decodeShotPacket(packet, sampleShot.id, sampleShot.timestampMs);
    expect(decoded.speedKmh).toBeCloseTo(sampleShot.speedKmh, 1);
    expect(decoded.spinRps).toBeCloseTo(sampleShot.spinRps, 1);
    expect(decoded.spinAxisDeg).toBeCloseTo(sampleShot.spinAxisDeg, 1);
    expect(decoded.spinType).toBe('topspin');
    expect(decoded.powerScore).toBeCloseTo(sampleShot.powerScore, 1);
    expect(decoded.spinEffect).toBeCloseTo(sampleShot.spinEffect, 1);
    expect(decoded.launchAngleDeg).toBeCloseTo(sampleShot.launchAngleDeg, 1);
    expect(decoded.netClearanceCm).toBeCloseTo(sampleShot.netClearanceCm, 1);
    expect(decoded.confidence).toBeCloseTo(sampleShot.confidence, 2);
    expect(decoded.fps).toBe(240);
    expect(decoded.source).toBe('native-ble');
  });

  it('handles negative launch angles, backspin 180°, and all spinType enums', () => {
    const spinTypes: ShotTelemetry['spinType'][] = ['topspin', 'backspin', 'sidespin', 'mixed', 'no-spin'];
    for (const spinType of spinTypes) {
      const shot: ShotTelemetry = {
        ...sampleShot,
        spinType,
        spinAxisDeg: spinType === 'backspin' ? -175.5 : 88.2,
        launchAngleDeg: -4.8,
        netClearanceCm: -1.5,
      };
      const decoded = decodeShotPacket(encodeShotPacket(shot));
      expect(decoded.spinType).toBe(spinType);
      expect(decoded.launchAngleDeg).toBeCloseTo(-4.8, 1);
      expect(decoded.netClearanceCm).toBeCloseTo(-1.5, 1);
    }
  });

  it('rejects corrupted packets failing CRC-8 validation or invalid length', () => {
    const packet = encodeShotPacket(sampleShot);
    const corrupted = new Uint8Array(packet);
    corrupted[5] ^= 0xff;
    expect(() => decodeShotPacket(corrupted)).toThrow(/CRC/i);
    expect(() => decodeShotPacket(new Uint8Array(10))).toThrow(/length/i);
  });

  it('round-trips hex encoding and decoding cleanly', () => {
    const packet = encodeShotPacket(sampleShot);
    const hex = bytesToHex(packet);
    expect(hex.split(' ').length).toBe(20);
    const back = hexToBytes(hex);
    expect(Array.from(back)).toEqual(Array.from(packet));
  });

  it('encodes and decodes all remote commands', () => {
    const cmds: RemoteCommand[] = ['START_CAPTURE', 'STOP_CAPTURE', 'RESET_SESSION', 'PING'];
    for (const cmd of cmds) {
      const encoded = encodeCommand(cmd);
      expect(encoded.length).toBe(2);
      expect(decodeCommand(encoded)).toBe(cmd);
    }
    expect(() => decodeCommand(new Uint8Array([0xff, 0xff]))).toThrow(/command/i);
  });

  it('round-trips sensor status and rejects corruption', () => {
    const status: SensorStatus = {
      capturing: true,
      actualFps: 120,
      shutterDenominator: 4000,
      trackingState: 'tracking',
      ballMarkingsMode: 'standard-plain',
    };
    const packet = encodeSensorStatus(status);
    expect(decodeSensorStatus(packet)).toEqual(status);
    packet[3] ^= 0xff;
    expect(() => decodeSensorStatus(packet)).toThrow(/CRC/i);
  });
});
