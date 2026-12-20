import { Capacitor, registerPlugin } from '@capacitor/core';
import type { BallSetup } from '../core/cameraConfig';
import {
  AKSMASH_SERVICE_UUID,
  bytesToHex,
  decodeCommand,
  decodeSensorStatus,
  decodeShotPacket,
  encodeCommand,
  encodeSensorStatus,
  encodeShotPacket,
  hexToBytes,
} from '../core/bleCodec';
import type {
  BallMarkingsMode,
  BleConnectionState,
  CalibrationProfile,
  CameraCapabilities,
  NativeStroke,
  RemoteCommand,
  SensorStatus,
  ShotTelemetry,
} from '../core/types';

export type DiscoveredBleDevice = {
  id: string;
  name: string;
  rssi: number;
  serviceUuid: string;
};

export type CaptureSettings = {
  shutterDenominator: number;
  calibration: CalibrationProfile;
  ballMarkingsMode: BallMarkingsMode;
  /** Focus position to hold, or null to focus automatically. */
  lensPosition: number | null;
};

/** A ball resting in the middle of the picture, in camera pixels. */
export type RestingBall = BallSetup & { frameWidth: number; frameHeight: number };

/** `tracking: false` only streams preview pictures, for placing the calibration markers. */
export type CaptureOptions = CaptureSettings & { fps: number; tracking: boolean };

/** What the camera really delivers, reported once a second. */
export type CaptureStats = { measuredFps: number; iso: number; tooDark: boolean };

export type CaptureState = { state: 'running' | 'interrupted' | 'error'; message?: string };

type Subscription = Promise<{ remove: () => Promise<void> }>;

interface NativeAKSmashCameraPlugin {
  getCapabilities(): Promise<CameraCapabilities>;
  startCapture(options: CaptureOptions): Promise<{ started: boolean; actualFps: number }>;
  stopCapture(): Promise<{ stopped: boolean }>;
  updateSettings(options: CaptureSettings): Promise<void>;
  setUpWithBall(): Promise<RestingBall>;
  addListener(eventName: 'strokeDetected', listenerFunc: (stroke: NativeStroke) => void): Subscription;
  addListener(eventName: 'captureState', listenerFunc: (state: CaptureState) => void): Subscription;
  addListener(eventName: 'captureStats', listenerFunc: (stats: CaptureStats) => void): Subscription;
  addListener(eventName: 'previewFrame', listenerFunc: (frame: { jpegBase64: string }) => void): Subscription;
  addListener(
    eventName: 'sensorStatus',
    listenerFunc: (status: { trackingState: 'searching' | 'tracking' }) => void
  ): Subscription;
}

/** The plugin only moves bytes; packets are encoded, checked and decoded here by bleCodec. */
interface NativeAKSmashBluetoothPlugin {
  startAdvertising(options: { localName: string }): Promise<{ advertising: boolean }>;
  stopAdvertising(): Promise<void>;
  startScanning(): Promise<{ scanning: boolean }>;
  stopScanning(): Promise<void>;
  connect(options: { deviceId: string }): Promise<void>;
  disconnect(): Promise<void>;
  broadcastShot(options: { packetHex: string }): Promise<{ sent: boolean }>;
  broadcastStatus(options: { packetHex: string }): Promise<{ sent: boolean }>;
  sendCommand(options: { packetHex: string }): Promise<{ sent: boolean }>;
  addListener(
    eventName: 'stateChange',
    listenerFunc: (data: { state: BleConnectionState; peerName?: string; message?: string }) => void
  ): Subscription;
  addListener(eventName: 'deviceFound', listenerFunc: (device: DiscoveredBleDevice) => void): Subscription;
  addListener(
    eventName: 'shotReceived' | 'statusReceived' | 'commandReceived',
    listenerFunc: (data: { packetHex: string }) => void
  ): Subscription;
}

const NativeCamera = registerPlugin<NativeAKSmashCameraPlugin>('AKSmashCamera');
const NativeBluetooth = registerPlugin<NativeAKSmashBluetoothPlugin>('AKSmashBluetooth');

export function isNativeIos(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios';
}

export function getDefaultCameraCapabilities(): CameraCapabilities {
  return {
    maxFps: 240,
    supportedResolutions: ['1920x1080 @ 240fps', '1280x720 @ 240fps', '1920x1080 @ 120fps'],
    deviceModel: 'Web Simulator (iPhone 15+ Target)',
    hasManualShutter: true,
    isNative: false,
  };
}

type StateListener = (state: BleConnectionState, peerName?: string, message?: string) => void;

export type BleTransport = {
  isNative: boolean;
  startAdvertising(localName?: string): Promise<void>;
  stopAdvertising(): Promise<void>;
  startScanning(): Promise<void>;
  stopScanning(): Promise<void>;
  connect(deviceId: string): Promise<void>;
  disconnect(): Promise<void>;
  /** These resolve to whether a connected peer was there to receive the packet. */
  broadcastShot(shot: ShotTelemetry): Promise<boolean>;
  broadcastStatus(status: SensorStatus): Promise<boolean>;
  sendCommand(command: RemoteCommand): Promise<boolean>;
  onStateChange(cb: StateListener): () => void;
  onDeviceFound(cb: (device: DiscoveredBleDevice) => void): () => void;
  onShotReceived(cb: (shot: ShotTelemetry, rawPacket: Uint8Array) => void): () => void;
  onStatusReceived(cb: (status: SensorStatus) => void): () => void;
  onCommandReceived(cb: (command: RemoteCommand) => void): () => void;
  onError(cb: (message: string) => void): () => void;
  dispose(): void;
};

type WireMessage =
  | { type: 'ble-advertise'; id: string; name: string; serviceUuid: string }
  | { type: 'ble-scan-query' }
  | { type: 'ble-connect-req'; deviceId: string }
  | { type: 'ble-connect-ack'; deviceId: string; name: string }
  | { type: 'ble-disconnect' }
  | { type: 'ble-shot'; payload: number[]; id?: string; timestampMs?: number }
  | { type: 'ble-status'; payload: number[] }
  | { type: 'ble-cmd'; payload: number[] };

export function createWebBleTransport(options?: {
  channelName?: string;
  ChannelImpl?: typeof BroadcastChannel;
}): BleTransport {
  const channelName = options?.channelName ?? 'aksmash-ble-sim';
  const ChannelCtor =
    options?.ChannelImpl ??
    (typeof BroadcastChannel !== 'undefined' ? BroadcastChannel : undefined);

  const channel = ChannelCtor ? new ChannelCtor(channelName) : null;
  let localAdvertisedName: string | null = null;
  const localDeviceId = 'aksmash-web-cam';

  const stateListeners = new Set<StateListener>();
  const deviceListeners = new Set<(device: DiscoveredBleDevice) => void>();
  const shotListeners = new Set<(shot: ShotTelemetry, rawPacket: Uint8Array) => void>();
  const statusListeners = new Set<(status: SensorStatus) => void>();
  const cmdListeners = new Set<(command: RemoteCommand) => void>();
  const errorListeners = new Set<(message: string) => void>();

  let connected = false;
  const emitState = (state: BleConnectionState, peerName?: string) => {
    connected = state === 'connected';
    for (const cb of stateListeners) cb(state, peerName);
  };
  const emitError = (msg: string) => {
    for (const cb of errorListeners) cb(msg);
  };

  const handleMessage = (event: MessageEvent<unknown>) => {
    const msg = event.data as WireMessage | undefined;
    if (!msg || typeof msg !== 'object' || !('type' in msg)) return;

    switch (msg.type) {
      case 'ble-scan-query':
        if (localAdvertisedName && channel) {
          channel.postMessage({
            type: 'ble-advertise',
            id: localDeviceId,
            name: localAdvertisedName,
            serviceUuid: AKSMASH_SERVICE_UUID,
          } satisfies WireMessage);
        }
        break;
      case 'ble-advertise':
        for (const cb of deviceListeners) {
          cb({
            id: msg.id,
            name: msg.name,
            rssi: -48,
            serviceUuid: msg.serviceUuid,
          });
        }
        break;
      case 'ble-connect-req':
        if (localAdvertisedName && channel) {
          emitState('connected', 'AKSmash-iPad');
          channel.postMessage({
            type: 'ble-connect-ack',
            deviceId: localDeviceId,
            name: localAdvertisedName,
          } satisfies WireMessage);
        }
        break;
      case 'ble-connect-ack':
        emitState('connected', msg.name);
        break;
      case 'ble-disconnect':
        emitState(localAdvertisedName ? 'advertising' : 'disconnected');
        break;
      case 'ble-shot': {
        try {
          const bytes = new Uint8Array(msg.payload);
          const decoded = decodeShotPacket(bytes, msg.id, msg.timestampMs);
          for (const cb of shotListeners) cb(decoded, bytes);
        } catch (err) {
          emitError(err instanceof Error ? err.message : String(err));
        }
        break;
      }
      case 'ble-status': {
        try {
          const status = decodeSensorStatus(new Uint8Array(msg.payload));
          for (const cb of statusListeners) cb(status);
        } catch (err) {
          emitError(err instanceof Error ? err.message : String(err));
        }
        break;
      }
      case 'ble-cmd': {
        try {
          const bytes = new Uint8Array(msg.payload);
          const cmd = decodeCommand(bytes);
          for (const cb of cmdListeners) cb(cmd);
        } catch (err) {
          emitError(err instanceof Error ? err.message : String(err));
        }
        break;
      }
    }
  };

  if (channel) {
    channel.addEventListener('message', handleMessage);
  }

  return {
    isNative: false,
    async startAdvertising(localName = 'AKSmash-Cam') {
      localAdvertisedName = localName;
      emitState('advertising');
      channel?.postMessage({
        type: 'ble-advertise',
        id: localDeviceId,
        name: localName,
        serviceUuid: AKSMASH_SERVICE_UUID,
      } satisfies WireMessage);
    },
    async stopAdvertising() {
      localAdvertisedName = null;
      emitState('idle');
    },
    async startScanning() {
      emitState('scanning');
      channel?.postMessage({ type: 'ble-scan-query' } satisfies WireMessage);
    },
    async stopScanning() {
      emitState('idle');
    },
    async connect(deviceId: string) {
      emitState('connecting');
      channel?.postMessage({ type: 'ble-connect-req', deviceId } satisfies WireMessage);
    },
    async disconnect() {
      channel?.postMessage({ type: 'ble-disconnect' } satisfies WireMessage);
      emitState('disconnected');
    },
    async broadcastShot(shot: ShotTelemetry) {
      const bytes = encodeShotPacket(shot);
      channel?.postMessage({
        type: 'ble-shot',
        payload: Array.from(bytes),
        id: shot.id,
        timestampMs: shot.timestampMs,
      } satisfies WireMessage);
      return connected;
    },
    async broadcastStatus(status: SensorStatus) {
      channel?.postMessage({
        type: 'ble-status',
        payload: Array.from(encodeSensorStatus(status)),
      } satisfies WireMessage);
      return connected;
    },
    async sendCommand(command: RemoteCommand) {
      const bytes = encodeCommand(command);
      channel?.postMessage({
        type: 'ble-cmd',
        payload: Array.from(bytes),
      } satisfies WireMessage);
      return connected;
    },
    onStateChange(cb) {
      stateListeners.add(cb);
      return () => stateListeners.delete(cb);
    },
    onDeviceFound(cb) {
      deviceListeners.add(cb);
      return () => deviceListeners.delete(cb);
    },
    onShotReceived(cb) {
      shotListeners.add(cb);
      return () => shotListeners.delete(cb);
    },
    onStatusReceived(cb) {
      statusListeners.add(cb);
      return () => statusListeners.delete(cb);
    },
    onCommandReceived(cb) {
      cmdListeners.add(cb);
      return () => cmdListeners.delete(cb);
    },
    onError(cb) {
      errorListeners.add(cb);
      return () => errorListeners.delete(cb);
    },
    dispose() {
      channel?.removeEventListener('message', handleMessage);
      channel?.close();
      stateListeners.clear();
      deviceListeners.clear();
      shotListeners.clear();
      statusListeners.clear();
      cmdListeners.clear();
      errorListeners.clear();
    },
  };
}

export function createBleTransport(): BleTransport {
  if (!isNativeIos()) {
    return createWebBleTransport();
  }

  const stateListeners = new Set<StateListener>();
  const deviceListeners = new Set<(device: DiscoveredBleDevice) => void>();
  const shotListeners = new Set<(shot: ShotTelemetry, rawPacket: Uint8Array) => void>();
  const statusListeners = new Set<(status: SensorStatus) => void>();
  const cmdListeners = new Set<(command: RemoteCommand) => void>();
  const errorListeners = new Set<(message: string) => void>();
  const handles: Array<Promise<{ remove: () => Promise<void> }>> = [];

  handles.push(
    NativeBluetooth.addListener('stateChange', ({ state, peerName, message }) => {
      for (const cb of stateListeners) cb(state, peerName, message);
    })
  );
  handles.push(
    NativeBluetooth.addListener('deviceFound', (device) => {
      for (const cb of deviceListeners) cb(device);
    })
  );

  const onPacket = (
    event: 'shotReceived' | 'statusReceived' | 'commandReceived',
    handle: (bytes: Uint8Array) => void
  ) => {
    handles.push(
      NativeBluetooth.addListener(event, ({ packetHex }) => {
        try {
          handle(hexToBytes(packetHex));
        } catch (err) {
          for (const cb of errorListeners) cb(err instanceof Error ? err.message : String(err));
        }
      })
    );
  };
  onPacket('shotReceived', (bytes) => {
    const shot = decodeShotPacket(bytes);
    for (const cb of shotListeners) cb(shot, bytes);
  });
  onPacket('statusReceived', (bytes) => {
    const status = decodeSensorStatus(bytes);
    for (const cb of statusListeners) cb(status);
  });
  onPacket('commandReceived', (bytes) => {
    const command = decodeCommand(bytes);
    for (const cb of cmdListeners) cb(command);
  });

  return {
    isNative: true,
    async startAdvertising(localName = 'AKSmash-Cam') {
      await NativeBluetooth.startAdvertising({ localName });
    },
    async stopAdvertising() {
      await NativeBluetooth.stopAdvertising();
    },
    async startScanning() {
      await NativeBluetooth.startScanning();
    },
    async stopScanning() {
      await NativeBluetooth.stopScanning();
    },
    async connect(deviceId: string) {
      await NativeBluetooth.connect({ deviceId });
    },
    async disconnect() {
      await NativeBluetooth.disconnect();
    },
    async broadcastShot(shot: ShotTelemetry) {
      return (await NativeBluetooth.broadcastShot({ packetHex: bytesToHex(encodeShotPacket(shot)) })).sent;
    },
    async broadcastStatus(status: SensorStatus) {
      return (await NativeBluetooth.broadcastStatus({ packetHex: bytesToHex(encodeSensorStatus(status)) })).sent;
    },
    async sendCommand(command: RemoteCommand) {
      return (await NativeBluetooth.sendCommand({ packetHex: bytesToHex(encodeCommand(command)) })).sent;
    },
    onStateChange(cb) {
      stateListeners.add(cb);
      return () => stateListeners.delete(cb);
    },
    onDeviceFound(cb) {
      deviceListeners.add(cb);
      return () => deviceListeners.delete(cb);
    },
    onShotReceived(cb) {
      shotListeners.add(cb);
      return () => shotListeners.delete(cb);
    },
    onStatusReceived(cb) {
      statusListeners.add(cb);
      return () => statusListeners.delete(cb);
    },
    onCommandReceived(cb) {
      cmdListeners.add(cb);
      return () => cmdListeners.delete(cb);
    },
    onError(cb) {
      errorListeners.add(cb);
      return () => errorListeners.delete(cb);
    },
    dispose() {
      for (const h of handles) {
        void h.then((sub) => sub.remove());
      }
      stateListeners.clear();
      deviceListeners.clear();
      shotListeners.clear();
      statusListeners.clear();
      cmdListeners.clear();
      errorListeners.clear();
    },
  };
}

/** Subscribes on iOS and does nothing in the browser, where these events never fire. */
function nativeOnly(subscribe: () => Subscription): () => void {
  if (!isNativeIos()) return () => {};
  const sub = subscribe();
  return () => {
    void sub.then((s) => s.remove());
  };
}

export const AKSmashCameraService = {
  async getCapabilities(): Promise<CameraCapabilities> {
    if (!isNativeIos()) return getDefaultCameraCapabilities();
    return NativeCamera.getCapabilities();
  },
  async startCapture(options: CaptureOptions): Promise<{ started: boolean; actualFps: number }> {
    if (!isNativeIos()) return { started: true, actualFps: options.fps };
    return NativeCamera.startCapture(options);
  },
  async stopCapture(): Promise<void> {
    if (!isNativeIos()) return;
    await NativeCamera.stopCapture();
  },
  async updateSettings(settings: CaptureSettings): Promise<void> {
    if (!isNativeIos()) return;
    await NativeCamera.updateSettings(settings);
  },
  /** Focuses on the ball resting in the circle, holds that focus and measures the ball. */
  async setUpWithBall(): Promise<RestingBall> {
    if (!isNativeIos()) throw new Error('Setting up with a ball needs the iPhone app.');
    return NativeCamera.setUpWithBall();
  },
  onStroke: (cb: (stroke: NativeStroke) => void) =>
    nativeOnly(() => NativeCamera.addListener('strokeDetected', cb)),
  onCaptureState: (cb: (state: CaptureState) => void) =>
    nativeOnly(() => NativeCamera.addListener('captureState', cb)),
  onCaptureStats: (cb: (stats: CaptureStats) => void) =>
    nativeOnly(() => NativeCamera.addListener('captureStats', cb)),
  onPreviewFrame: (cb: (jpegBase64: string) => void) =>
    nativeOnly(() => NativeCamera.addListener('previewFrame', (f) => cb(f.jpegBase64))),
  onSensorStatus: (cb: (status: { trackingState: 'searching' | 'tracking' }) => void) =>
    nativeOnly(() => NativeCamera.addListener('sensorStatus', cb)),
};
