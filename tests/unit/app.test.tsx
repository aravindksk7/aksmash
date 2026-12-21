// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { BleConnectionState, NativeStroke, RemoteCommand, SensorStatus, ShotTelemetry } from '../../src/core/types';
import { generateSimulatedShot } from '../../src/core/ballSimulator';
import { DEFAULT_CAMERA_CONFIG } from '../../src/core/cameraConfig';
import { defaultIntrinsics } from '../../src/core/cameraGeometry';
import { idealSamples } from '../support/syntheticBall';

// Stands in for the iPhone plugins, which cannot run here.
const device = vi.hoisted(() => {
  const on: Record<string, (...args: never[]) => void> = {};
  const listen = (name: string) => (cb: (...args: never[]) => void) => {
    on[name] = cb;
    return () => {};
  };
  return { on, listen, startCapture: vi.fn(), updateSettings: vi.fn(), setUpWithBall: vi.fn(), sent: [] as unknown[], statuses: [] as unknown[], delivered: true };
});

vi.mock('../../src/native/aksmashBridge', () => ({
  isNativeIos: () => true,
  createBleTransport: () => ({
    isNative: true,
    startAdvertising: async () => {},
    stopAdvertising: async () => {},
    startScanning: async () => {
      throw new Error('Bluetooth is off');
    },
    stopScanning: async () => {},
    connect: async () => {},
    disconnect: async () => {},
    broadcastShot: async (s: unknown) => (device.sent.push(s), device.delivered),
    broadcastStatus: async (s: unknown) => (device.statuses.push(s), true),
    sendCommand: async () => true,
    onStateChange: device.listen('state'),
    onDeviceFound: device.listen('device'),
    onShotReceived: device.listen('shot'),
    onStatusReceived: device.listen('status'),
    onCommandReceived: device.listen('command'),
    onError: device.listen('error'),
    dispose: () => {},
  }),
  AKSmashCameraService: {
    startCapture: device.startCapture,
    stopCapture: async () => {},
    updateSettings: device.updateSettings,
    setUpWithBall: device.setUpWithBall,
    onStroke: device.listen('stroke'),
    onCaptureState: device.listen('captureState'),
    onPreviewFrame: device.listen('preview'),
    onSensorStatus: device.listen('sensorStatus'),
    onCaptureStats: device.listen('captureStats'),
  },
}));

import App from '../../src/App';

const emit = {
  command: (c: RemoteCommand) => act(async () => device.on.command(c as never)),
  // A flight is held briefly in case more of the same ball follows, then becomes a shot.
  stroke: (s: NativeStroke) =>
    act(async () => {
      device.on.stroke(s as never);
      await new Promise((done) => setTimeout(done, 350));
    }),
  shot: (s: ShotTelemetry) => act(async () => device.on.shot(s as never)),
  state: (s: BleConnectionState) => act(async () => device.on.state(s as never)),
  status: (s: SensorStatus) => act(async () => device.on.status(s as never)),
};
const stroke: NativeStroke = {
  samples: idealSamples({ rps: 60, axis: [0, 0, -1], fps: 240, speedMs: 20, lens: defaultIntrinsics(1920, 1080) }),
  frameWidth: 1920,
  frameHeight: 1080,
  fps: 240,
};
const open = (nav: string) => fireEvent.click(screen.getByTestId(`nav-${nav}`));

describe('App on a device', () => {
  beforeEach(() => {
    localStorage.clear();
    // A dotted-ball session starts only once the ball has been set up.
    localStorage.setItem(
      'aksmash.camera',
      JSON.stringify({
        ...DEFAULT_CAMERA_CONFIG,
        ballSetup: {
          xPx: 320, yPx: 250, radiusPx: 6, pitchRad: 0, lensPosition: 0.55, dotsSeen: 6, distanceM: 1.2, dotRangeM: 2.2,
          placement: 'table', measuredAt: Date.now(),
        },
      })
    );
    HTMLCanvasElement.prototype.getContext = (() => null) as never;
    window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never;
    device.startCapture.mockReset().mockResolvedValue({ started: true, actualFps: 240 });
    device.updateSettings.mockReset().mockResolvedValue(undefined);
    device.sent.length = 0;
    device.statuses.length = 0;
    device.delivered = true;
  });
  afterEach(cleanup);

  it('starts the camera with the chosen settings on a remote START_CAPTURE', async () => {
    render(<App />);
    open('camera');
    fireEvent.change(screen.getByTestId('camera-shutter-select'), { target: { value: '4000' } });
    open('home');
    await emit.command('START_CAPTURE');
    expect(device.startCapture).toHaveBeenCalledWith(
      expect.objectContaining({
        fps: 240,
        shutterDenominator: 4000,
        tracking: true,
        calibration: expect.objectContaining({ frameWidth: 640, isValid: true }),
      })
    );
    open('camera');
    expect(screen.getByTestId('stop-capture-btn')).toBeTruthy();
  });

  it('does not claim to capture when the camera fails to start, and says why', async () => {
    device.startCapture.mockRejectedValue(new Error('Camera permission denied'));
    render(<App />);
    open('camera');
    await act(async () => fireEvent.click(screen.getByTestId('start-capture-btn')));
    expect(screen.getByTestId('start-capture-btn')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('Camera permission denied');
  });

  it('turns a native stroke into a shot and sends it', async () => {
    render(<App />);
    await emit.command('START_CAPTURE');
    await emit.stroke(stroke);
    expect(device.sent).toHaveLength(1);
    expect((device.sent[0] as ShotTelemetry).spinRps).toBeCloseTo(60, 0);
    open('camera');
    expect(screen.getByTestId('camera-sent-count').textContent).toContain('Packets sent: 1');
  });

  it('counts undelivered shots separately', async () => {
    device.delivered = false;
    render(<App />);
    await emit.command('START_CAPTURE');
    await emit.stroke(stroke);
    open('camera');
    expect(screen.getByTestId('camera-sent-count').textContent).toMatch(/sent: 0.*Not delivered: 1/);
  });

  it('pushes marker and shutter changes to a running camera', async () => {
    render(<App />);
    open('camera');
    await act(async () => fireEvent.click(screen.getByTestId('start-capture-btn')));
    device.updateSettings.mockClear();
    const canvas = screen.getByTestId('calibration-canvas');
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 640, height: 360 }) as DOMRect;
    fireEvent.click(screen.getByTestId('cal-btn-netTop'));
    await act(async () => fireEvent.click(canvas, { clientX: 300, clientY: 240 }));
    expect(device.updateSettings.mock.lastCall![0].calibration).toMatchObject({ netXpx: 300, netTopYpx: 240 });
    await act(async () => fireEvent.change(screen.getByTestId('camera-shutter-select'), { target: { value: '1000' } }));
    expect(device.updateSettings.mock.lastCall![0].shutterDenominator).toBe(1000);
  });

  it('answers PING with its status and shows the camera status on the display', async () => {
    render(<App />);
    await emit.command('START_CAPTURE');
    device.statuses.length = 0;
    await emit.command('PING');
    expect(device.statuses).toEqual([expect.objectContaining({ capturing: true, actualFps: 240 })]);

    open('display');
    await emit.state('connected');
    await emit.status({ capturing: false, actualFps: 240, shutterDenominator: 2000, trackingState: 'error', ballMarkingsMode: 'spinsight-dotted' });
    expect(screen.getByTestId('camera-status').textContent).toMatch(/error/i);
  });

  it('reports bluetooth failures', async () => {
    render(<App />);
    open('display');
    await act(async () => fireEvent.click(screen.getByTestId('ble-scan-btn')));
    expect(screen.getByRole('alert').textContent).toContain('Bluetooth is off');
  });

  it('keeps every shot of a long session across a restart', async () => {
    const first = render(<App />);
    for (let i = 0; i < 130; i++) await emit.shot({ ...generateSimulatedShot(), id: `s${i}` });
    first.unmount();
    render(<App />);
    open('display');
    expect(screen.getByText(/Session Shot Log \(130\)/)).toBeTruthy();
  });

  it('asks before discarding a session', async () => {
    render(<App />);
    open('display');
    await emit.shot(generateSimulatedShot());
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(screen.getByTestId('reset-session-btn'));
    expect(screen.getByText(/Session Shot Log \(1\)/)).toBeTruthy();
    confirm.mockReturnValue(true);
    await act(async () => fireEvent.click(screen.getByTestId('reset-session-btn')));
    expect(screen.getByText(/Session Shot Log \(0\)/)).toBeTruthy();
  });

  it('shows unmeasured spin as unknown instead of zero', async () => {
    render(<App />);
    open('display');
    await emit.shot({ ...generateSimulatedShot(), spinRps: 0, spinType: 'no-spin', confidence: 0 });
    expect(screen.getByTestId('hero-spin-value').textContent).toBe('--');
  });

  it('keeps the streak and claims no miss when the spin of a shot could not be read', async () => {
    render(<App />);
    open('display');
    fireEvent.change(screen.getByTestId('drill-min-speed'), { target: { value: '10' } });
    fireEvent.change(screen.getByTestId('drill-min-spin'), { target: { value: '10' } });
    const good = { ...generateSimulatedShot('topspin-loop'), speedKmh: 60, spinRps: 60, confidence: 0.9 };
    await emit.shot(good);
    expect(screen.getByTestId('drill-streak-badge').textContent).toContain('1');
    await emit.shot({ ...good, id: 'unread', confidence: 0.4 });
    expect(screen.getByTestId('drill-status-badge').textContent).toBe('Not checked');
    expect(screen.getByTestId('drill-streak-badge').textContent).toContain('1');
    await emit.shot({ ...good, id: 'slow', speedKmh: 8, confidence: 0.4 });
    expect(screen.getByTestId('drill-status-badge').textContent).toBe('Miss');
    expect(screen.getByTestId('drill-streak-badge').textContent).toContain('0');
  });

  it('draws no spin axis from noise: a low-confidence reading shows as not readable', async () => {
    render(<App />);
    open('display');
    // The robot clips read 0-120 rps of noise at confidence up to 0.5; none of it may reach the dial.
    await emit.shot({ ...generateSimulatedShot('topspin-loop'), spinRps: 87, spinAxisDeg: 40, confidence: 0.4 });
    const dial = screen.getByTestId('spin-axis-dial');
    expect(dial.querySelector('svg')?.getAttribute('aria-label')).toBe('Spin not readable');
    expect(dial.querySelector('line')).toBeNull();
    expect(dial.textContent).toContain('Not readable');
    expect(dial.textContent).not.toContain('40°');
    expect(screen.getByTestId('hero-spin-card').textContent).toContain('Not readable');
  });

  it('draws the spin axis when the dots were read', async () => {
    render(<App />);
    open('display');
    await emit.shot({ ...generateSimulatedShot('topspin-loop'), spinRps: 60, spinAxisDeg: 10, confidence: 0.9 });
    const dial = screen.getByTestId('spin-axis-dial');
    expect(dial.querySelector('line')).not.toBeNull();
    expect(dial.querySelector('svg')?.getAttribute('aria-label')).toMatch(/^Spin axis 10 degrees/);
  });

  it('drops a Bluetooth or camera warning once the problem is over, but keeps unrelated ones', async () => {
    render(<App />);
    const problem = (name: string, data: unknown[]) => act(async () => device.on[name](...(data as never[])));

    await problem('state', ['error', undefined, 'Bluetooth is off.']);
    expect(screen.getByText('Bluetooth is off.')).toBeTruthy();
    await problem('state', ['connected', 'AKSmash-Cam', undefined]);
    expect(screen.queryByText('Bluetooth is off.')).toBeNull();

    await problem('captureState', [{ state: 'interrupted', message: 'Camera interrupted.' }]);
    await emit.state('connected');
    expect(screen.getByText('Camera interrupted.')).toBeTruthy();
    await problem('captureState', [{ state: 'running' }]);
    expect(screen.queryByText('Camera interrupted.')).toBeNull();
  });

  it('shows tracking and sends the shot by itself when a ball passes, with no button pressed', async () => {
    render(<App />);
    open('camera');
    await emit.state('connected');
    await emit.command('START_CAPTURE');
    expect(screen.getByTestId('live-status').textContent).toBe('Watching for the ball');
    device.sent.length = device.statuses.length = 0;

    await emit.stroke(stroke);
    expect(screen.getByTestId('live-status').textContent).toBe('Ball tracked');
    expect(screen.getByTestId('live-result').textContent).toBe('71.9 km/h · 60.0 rps');
    expect(device.sent).toHaveLength(1);
    expect(device.statuses).toContainEqual(expect.objectContaining({ trackingState: 'tracking' }));
  });

  it('says why something it tracked was not a shot', async () => {
    render(<App />);
    open('camera');
    await emit.command('START_CAPTURE');
    device.sent.length = 0;
    await emit.stroke({ ...stroke, samples: idealSamples({ rps: 0, axis: [0, 0, -1], fps: 240, speedMs: 1 }) });
    expect(screen.getByTestId('live-result').textContent).toContain('not at a ball');
    expect(device.sent).toHaveLength(0);
  });

  it('holds the focus found while setting up with a ball', async () => {
    device.setUpWithBall.mockResolvedValue({
      xPx: 960, yPx: 540, radiusPx: 36, pitchRad: 0.5, lensPosition: 0.62, dotsSeen: 6, frameWidth: 1920, frameHeight: 1080,
    });
    render(<App />);
    open('camera');
    fireEvent.click(screen.getByTestId('placement-net'));
    await act(async () => fireEvent.click(screen.getByTestId('open-preview-btn')));
    await act(async () => fireEvent.click(screen.getByTestId('ball-setup-btn')));
    await act(async () => fireEvent.click(screen.getByTestId('start-capture-btn')));
    expect(device.startCapture.mock.lastCall![0]).toMatchObject({
      tracking: true,
      lensPosition: 0.62,
      calibration: { isValid: true, scaleFromBall: true, ballRadiusPx: 12, pitchRad: 0.5 },
    });
  });

  it('says so when no ball is found, and keeps the old setup out of use', async () => {
    device.setUpWithBall
      .mockResolvedValueOnce({
        xPx: 960, yPx: 540, radiusPx: 36, pitchRad: 0.5, lensPosition: 0.62, dotsSeen: 6, frameWidth: 1920, frameHeight: 1080,
      })
      .mockRejectedValueOnce(new Error('No ball found in the circle.'));
    render(<App />);
    open('camera');
    fireEvent.click(screen.getByTestId('placement-net'));
    await act(async () => fireEvent.click(screen.getByTestId('open-preview-btn')));
    await act(async () => fireEvent.click(screen.getByTestId('ball-setup-btn')));
    expect(screen.getByTestId('calibration-status-badge').textContent).toContain('Focus locked');
    await act(async () => fireEvent.click(screen.getByTestId('ball-setup-btn')));
    expect(screen.getByRole('alert').textContent).toContain('No ball found');
    expect(screen.getByTestId('calibration-status-badge').textContent).toContain('Not set up');
  });
  it('will not measure a dotted ball until it has been set up', async () => {
    localStorage.setItem('aksmash.camera', JSON.stringify(DEFAULT_CAMERA_CONFIG));
    render(<App />);
    open('camera');
    expect((screen.getByTestId('start-capture-btn') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId('ball-setup-help').textContent).toContain('rest the dotted ball still');
    await emit.command('START_CAPTURE');
    expect(device.startCapture).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('Set Up With Ball first');
  });

  it('measures a plain ball for speed without a setup', async () => {
    localStorage.setItem('aksmash.camera', JSON.stringify({ ...DEFAULT_CAMERA_CONFIG, ballMarkingsMode: 'standard-plain' }));
    render(<App />);
    open('camera');
    expect(screen.queryByTestId('ball-setup-btn')).toBeNull();
    await act(async () => fireEvent.click(screen.getByTestId('start-capture-btn')));
    expect(device.startCapture).toHaveBeenCalledWith(expect.objectContaining({ tracking: true, lensPosition: null }));
  });

  it('shows the distance to the ball once set up', async () => {
    localStorage.setItem('aksmash.camera', JSON.stringify(DEFAULT_CAMERA_CONFIG));
    device.setUpWithBall.mockResolvedValue({
      xPx: 960, yPx: 540, radiusPx: 24, pitchRad: 0.2, lensPosition: 0.6, dotsSeen: 6, frameWidth: 1920, frameHeight: 1080, focalLengthPx: 1440,
    });
    render(<App />);
    open('camera');
    await act(async () => fireEvent.click(screen.getByTestId('open-preview-btn')));
    await act(async () => fireEvent.click(screen.getByTestId('ball-setup-btn')));
    expect(screen.getByTestId('ball-setup-help').textContent).toContain('1.20 m away');
    await act(async () => fireEvent.click(screen.getByTestId('start-capture-btn')));
    expect(device.startCapture.mock.lastCall![0]).toMatchObject({ tracking: true, lensPosition: 0.6 });
  });

  it('sends one shot for a ball reported in two pieces', async () => {
    render(<App />);
    await emit.command('START_CAPTURE');
    const samples = stroke.samples;
    const half = samples.length >> 1;
    await act(async () => {
      device.on.stroke({ ...stroke, samples: samples.slice(0, half) } as never);
      device.on.stroke({ ...stroke, samples: samples.slice(half + 2) } as never);
      await new Promise((done) => setTimeout(done, 350));
    });
    expect(device.sent).toHaveLength(1);
  });
});
