import { Capacitor, registerPlugin } from '@capacitor/core';
import {
  AKSMASH_SERVICE_UUID,
  decodeCommand,
  decodeShotPacket,
  encodeCommand,
  encodeShotPacket,
} from '../core/bleCodec';
import type {
  BleConnectionState,
  CalibrationProfile,
  CameraCapabilities,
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

interface NativeAKSmashCameraPlugin {
  getCapabilities(): Promise<CameraCapabilities>;
  startCapture(options: {
    fps: number;
    shutterDenominator: number;
    calibration: CalibrationProfile;
    ballMarkingsMode: 'spinsight-dotted' | 'standard-plain';
  }): Promise<{ started: boolean; actualFps: number }>;
  stopCapture(): Promise<{ stopped: boolean }>;
  setCalibration(options: { calibration: CalibrationProfile }): Promise<void>;
  setShutterSpeed(options: { shutterDenominator: number }): Promise<void>;
  addListener(
    eventName: 'shotDetected',
    listenerFunc: (shot: ShotTelemetry) => void
  ): Promise<{ remove: () => Promise<void> }>;
  addListener(
    eventName: 'sensorStatus',
    listenerFunc: (status: SensorStatus) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

interface NativeAKSmashBluetoothPlugin {
  startAdvertising(options: { localName: string }): Promise<{ advertising: boolean }>;
  stopAdvertising(): Promise<void>;
  startScanning(): Promise<{ scanning: boolean }>;
  stopScanning(): Promise<void>;
  connect(options: { deviceId: string }): Promise<{ connected: boolean }>;
  disconnect(): Promise<void>;
  broadcastShot(options: { packetHex: string }): Promise<{ sent: boolean }>;
  sendCommand(options: { commandHex: string }): Promise<{ sent: boolean }>;
  addListener(
    eventName: 'stateChange',
    listenerFunc: (data: { state: BleConnectionState; peerName?: string }) => void
  ): Promise<{ remove: () => Promise<void> }>;
  addListener(
    eventName: 'deviceFound',
    listenerFunc: (device: DiscoveredBleDevice) => void
  ): Promise<{ remove: () => Promise<void> }>;
  addListener(
    eventName: 'shotReceived',
    listenerFunc: (shot: ShotTelemetry) => void
  ): Promise<{ remove: () => Promise<void> }>;
  addListener(
    eventName: 'commandReceived',
    listenerFunc: (data: { command: RemoteCommand }) => void
  ): Promise<{ remove: () => Promise<void> }>;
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

export type BleTransport = {
  isNative: boolean;
  startAdvertising(localName?: string): Promise<void>;
  stopAdvertising(): Promise<void>;
  startScanning(): Promise<void>;
  stopScanning(): Promise<void>;
  connect(deviceId: string): Promise<void>;
  disconnect(): Promise<void>;
  broadcastShot(shot: ShotTelemetry): Promise<void>;
  sendCommand(command: RemoteCommand): Promise<void>;
  onStateChange(cb: (state: BleConnectionState, peerName?: string) => void): () => void;
  onDeviceFound(cb: (device: DiscoveredBleDevice) => void): () => void;
  onShotReceived(cb: (shot: ShotTelemetry, rawPacket: Uint8Array) => void): () => void;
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

  const stateListeners = new Set<(state: BleConnectionState, peerName?: string) => void>();
  const deviceListeners = new Set<(device: DiscoveredBleDevice) => void>();
  const shotListeners = new Set<(shot: ShotTelemetry, rawPacket: Uint8Array) => void>();
  const cmdListeners = new Set<(command: RemoteCommand) => void>();
  const errorListeners = new Set<(message: string) => void>();

  const emitState = (state: BleConnectionState, peerName?: string) => {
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
    },
    async sendCommand(command: RemoteCommand) {
      const bytes = encodeCommand(command);
      channel?.postMessage({
        type: 'ble-cmd',
        payload: Array.from(bytes),
      } satisfies WireMessage);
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
      cmdListeners.clear();
      errorListeners.clear();
    },
  };
}

export function createBleTransport(): BleTransport {
  if (!isNativeIos()) {
    return createWebBleTransport();
  }

  const stateListeners = new Set<(state: BleConnectionState, peerName?: string) => void>();
  const deviceListeners = new Set<(device: DiscoveredBleDevice) => void>();
  const shotListeners = new Set<(shot: ShotTelemetry, rawPacket: Uint8Array) => void>();
  const cmdListeners = new Set<(command: RemoteCommand) => void>();
  const errorListeners = new Set<(message: string) => void>();
  const handles: Array<Promise<{ remove: () => Promise<void> }>> = [];

  handles.push(
    NativeBluetooth.addListener('stateChange', ({ state, peerName }) => {
      for (const cb of stateListeners) cb(state, peerName);
    })
  );
  handles.push(
    NativeBluetooth.addListener('deviceFound', (device) => {
      for (const cb of deviceListeners) cb(device);
    })
  );
  handles.push(
    NativeBluetooth.addListener('shotReceived', (shot) => {
      const raw = encodeShotPacket(shot);
      for (const cb of shotListeners) cb(shot, raw);
    })
  );
  handles.push(
    NativeBluetooth.addListener('commandReceived', ({ command }) => {
      for (const cb of cmdListeners) cb(command);
    })
  );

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
      const hex = Array.from(encodeShotPacket(shot))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      await NativeBluetooth.broadcastShot({ packetHex: hex });
    },
    async sendCommand(command: RemoteCommand) {
      const hex = Array.from(encodeCommand(command))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      await NativeBluetooth.sendCommand({ commandHex: hex });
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
      cmdListeners.clear();
      errorListeners.clear();
    },
  };
}

export const AKSmashCameraService = {
  async getCapabilities(): Promise<CameraCapabilities> {
    if (!isNativeIos()) return getDefaultCameraCapabilities();
    return NativeCamera.getCapabilities();
  },
  async startCapture(options: {
    fps: number;
    shutterDenominator: number;
    calibration: CalibrationProfile;
    ballMarkingsMode: 'spinsight-dotted' | 'standard-plain';
  }): Promise<{ started: boolean; actualFps: number }> {
    if (!isNativeIos()) return { started: true, actualFps: options.fps };
    return NativeCamera.startCapture(options);
  },
  async stopCapture(): Promise<void> {
    if (!isNativeIos()) return;
    await NativeCamera.stopCapture();
  },
  async setCalibration(calibration: CalibrationProfile): Promise<void> {
    if (!isNativeIos()) return;
    await NativeCamera.setCalibration({ calibration });
  },
  async setShutterSpeed(shutterDenominator: number): Promise<void> {
    if (!isNativeIos()) return;
    await NativeCamera.setShutterSpeed({ shutterDenominator });
  },
  onShotDetected(cb: (shot: ShotTelemetry) => void): () => void {
    if (!isNativeIos()) return () => {};
    const p = NativeCamera.addListener('shotDetected', cb);
    return () => {
      void p.then((sub) => sub.remove());
    };
  },
  onSensorStatus(cb: (status: SensorStatus) => void): () => void {
    if (!isNativeIos()) return () => {};
    const p = NativeCamera.addListener('sensorStatus', cb);
    return () => {
      void p.then((sub) => sub.remove());
    };
  },
};
