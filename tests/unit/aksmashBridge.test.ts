import { describe, it, expect, beforeEach } from 'vitest';
import {
  createWebBleTransport,
  getDefaultCameraCapabilities,
} from '../../src/native/aksmashBridge';
import { encodeShotPacket, computeCrc8 } from '../../src/core/bleCodec';
import type { BleConnectionState, RemoteCommand, ShotTelemetry } from '../../src/core/types';

class MockBroadcastChannel {
  static channels = new Map<string, Set<MockBroadcastChannel>>();
  name: string;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  private listeners = new Set<(event: { data: unknown }) => void>();

  constructor(name: string) {
    this.name = name;
    if (!MockBroadcastChannel.channels.has(name)) {
      MockBroadcastChannel.channels.set(name, new Set());
    }
    MockBroadcastChannel.channels.get(name)!.add(this);
  }

  addEventListener(_type: 'message', cb: (event: { data: unknown }) => void) {
    this.listeners.add(cb);
  }

  removeEventListener(_type: 'message', cb: (event: { data: unknown }) => void) {
    this.listeners.delete(cb);
  }

  postMessage(data: unknown) {
    const peers = MockBroadcastChannel.channels.get(this.name);
    if (!peers) return;
    for (const peer of peers) {
      if (peer === this) continue;
      const evt = { data };
      peer.onmessage?.(evt);
      for (const l of peer.listeners) l(evt);
    }
  }

  close() {
    MockBroadcastChannel.channels.get(this.name)?.delete(this);
  }
}

const testShot: ShotTelemetry = {
  id: 'loop-1',
  timestampMs: 1700000000001,
  speedKmh: 81.2,
  speedMph: 50.5,
  spinRps: 108.4,
  spinAxisDeg: -10.5,
  spinType: 'topspin',
  powerScore: 86.2,
  spinEffect: 81.1,
  energyMj: 675.2,
  launchAngleDeg: 7.5,
  netClearanceCm: 15.2,
  confidence: 0.95,
  fps: 240,
  source: 'native-camera',
};

describe('AKSmash Capacitor bridge & binary BLE simulator transport (AKS-7)', () => {
  beforeEach(() => {
    MockBroadcastChannel.channels.clear();
  });

  it('pairs camera peripheral and display central and transfers shots via 20-byte CRC-checked packets', async () => {
    const camStates: BleConnectionState[] = [];
    const dispStates: BleConnectionState[] = [];
    const receivedShots: ShotTelemetry[] = [];
    const foundDevices: Array<{ id: string; name: string }> = [];

    const cam = createWebBleTransport({
      channelName: 'test-ble-pair',
      ChannelImpl: MockBroadcastChannel as unknown as typeof BroadcastChannel,
    });
    const disp = createWebBleTransport({
      channelName: 'test-ble-pair',
      ChannelImpl: MockBroadcastChannel as unknown as typeof BroadcastChannel,
    });

    cam.onStateChange((s) => camStates.push(s));
    disp.onStateChange((s) => dispStates.push(s));
    disp.onDeviceFound((d) => foundDevices.push(d));
    disp.onShotReceived((s) => receivedShots.push(s));

    await cam.startAdvertising('AKSmash-Cam');
    expect(camStates).toContain('advertising');

    await disp.startScanning();
    expect(foundDevices.length).toBeGreaterThanOrEqual(1);
    expect(foundDevices[0].name).toBe('AKSmash-Cam');

    await disp.connect(foundDevices[0].id);
    expect(dispStates).toContain('connected');
    expect(camStates).toContain('connected');

    expect(await cam.broadcastShot(testShot)).toBe(true);
    expect(receivedShots).toHaveLength(1);
    expect(receivedShots[0].speedKmh).toBeCloseTo(81.2, 1);
    expect(receivedShots[0].spinRps).toBeCloseTo(108.4, 1);
    expect(receivedShots[0].source).toBe('native-ble');

    cam.dispose();
    disp.dispose();
  });

  it('transmits remote commands from iPad display to iPhone camera', async () => {
    const receivedCmds: RemoteCommand[] = [];
    const cam = createWebBleTransport({
      channelName: 'test-ble-cmd',
      ChannelImpl: MockBroadcastChannel as unknown as typeof BroadcastChannel,
    });
    const disp = createWebBleTransport({
      channelName: 'test-ble-cmd',
      ChannelImpl: MockBroadcastChannel as unknown as typeof BroadcastChannel,
    });

    cam.onCommandReceived((c) => receivedCmds.push(c));
    await cam.startAdvertising('AKSmash-Cam');
    await disp.connect('aksmash-web-cam');

    await disp.sendCommand('START_CAPTURE');
    await disp.sendCommand('RESET_SESSION');
    expect(receivedCmds).toEqual(['START_CAPTURE', 'RESET_SESSION']);

    cam.dispose();
    disp.dispose();
  });

  it('drops corrupted raw BLE frames with invalid CRC-8 and reports error count', async () => {
    const receivedShots: ShotTelemetry[] = [];
    const errors: string[] = [];

    const disp = createWebBleTransport({
      channelName: 'test-ble-crc',
      ChannelImpl: MockBroadcastChannel as unknown as typeof BroadcastChannel,
    });
    disp.onShotReceived((s) => receivedShots.push(s));
    disp.onError((e) => errors.push(e));

    const bad = encodeShotPacket(testShot);
    bad[19] = (computeCrc8(bad.subarray(0, 19)) ^ 0xff) & 0xff;
    const rawSender = new MockBroadcastChannel('test-ble-crc');
    rawSender.postMessage({ type: 'ble-shot', payload: Array.from(bad) });

    expect(receivedShots).toHaveLength(0);
    expect(errors.length).toBe(1);
    expect(errors[0]).toMatch(/CRC/i);

    rawSender.close();
    disp.dispose();
  });

  it('returns realistic web fallback camera capabilities', () => {
    const caps = getDefaultCameraCapabilities();
    expect(caps.isNative).toBe(false);
    expect(caps.maxFps).toBeGreaterThanOrEqual(60);
    expect(caps.supportedResolutions.length).toBeGreaterThan(0);
  });

  it('reports a shot as undelivered when no display is connected', async () => {
    const cam = createWebBleTransport({
      channelName: 'test-ble-alone',
      ChannelImpl: MockBroadcastChannel as unknown as typeof BroadcastChannel,
    });
    await cam.startAdvertising();
    expect(await cam.broadcastShot(testShot)).toBe(false);
    cam.dispose();
  });
});
