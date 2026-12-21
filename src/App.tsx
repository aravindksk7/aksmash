import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BrandHeader, type AppScreen } from './components/BrandHeader';
import { HomeView } from './components/HomeView';
import { DisplayView } from './components/DisplayView';
import { CameraView, type CameraMode } from './components/CameraView';
import { LabView } from './components/LabView';
import {
  ballSetupFrom,
  calibrationOf,
  completeCameraConfig,
  DEFAULT_CAMERA_CONFIG,
  isCameraConfig,
  needsBallSetup,
  type CameraConfig,
} from './core/cameraConfig';
import { evaluateDrillTarget, formatVoiceCallout } from './core/sessionStore';
import { loadJson, saveJson } from './core/storage';
import { analyzeNativeStroke, StrokeJoiner } from './core/strokeAnalyzer';
import type {
  BleConnectionState,
  DrillTarget,
  NativeStroke,
  RemoteCommand,
  SensorStatus,
  ShotTelemetry,
  SpeedUnit,
} from './core/types';
import {
  AKSmashCameraService,
  createBleTransport,
  isNativeIos,
  type CaptureStats,
  type BleTransport,
  type DiscoveredBleDevice,
} from './native/aksmashBridge';

const SHOTS_KEY = 'aksmash.shots';
const CAMERA_KEY = 'aksmash.camera';
/** Several hours of play; keeps the saved session well inside the storage quota. */
const MAX_SESSION_SHOTS = 5000;

const isShotList = (v: unknown): v is ShotTelemetry[] =>
  Array.isArray(v) && v.every((s) => s && typeof s.id === 'string' && Number.isFinite(s.speedKmh));

const TRACKING_SHOWN_MS = 1200;
/** How long a reported flight waits for a later piece of the same ball before it becomes a shot. */
const JOIN_HOLD_MS = 120;

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

export default function App() {
  const [isNative] = useState(isNativeIos);
  const [screen, setScreen] = useState<AppScreen>('home');
  const [speedUnit, setSpeedUnit] = useState<SpeedUnit>('kmh');
  const [shots, setShots] = useState<ShotTelemetry[]>(() => loadJson(SHOTS_KEY, isShotList, []));
  const [bleState, setBleState] = useState<BleConnectionState>('idle');
  const [peerName, setPeerName] = useState<string | null>(null);
  const [discoveredDevices, setDiscoveredDevices] = useState<DiscoveredBleDevice[]>([]);
  const [bleErrors, setBleErrors] = useState(0);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [cameraConfig, setCameraConfig] = useState<CameraConfig>(() =>
    completeCameraConfig(loadJson(CAMERA_KEY, isCameraConfig, DEFAULT_CAMERA_CONFIG))
  );
  const [cameraMode, setCameraMode] = useState<CameraMode>('off');
  const [actualFps, setActualFps] = useState(0);
  const [trackingState, setTrackingState] = useState<SensorStatus['trackingState']>('idle');
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [remoteCameraStatus, setRemoteCameraStatus] = useState<SensorStatus | null>(null);
  const [sentCount, setSentCount] = useState(0);
  const [undeliveredCount, setUndeliveredCount] = useState(0);
  const [settingUp, setSettingUp] = useState(false);
  const [captureStats, setCaptureStats] = useState<CaptureStats | null>(null);
  /** Why the last thing tracked did not become a shot. */
  const [missReason, setMissReason] = useState<string | null>(null);
  const [lastSentShot, setLastSentShot] = useState<ShotTelemetry | null>(null);
  const [lastRemoteCommand, setLastRemoteCommand] = useState<string | null>(null);
  const [streak, setStreak] = useState(0);
  const [drillTarget, setDrillTarget] = useState<DrillTarget>({
    enabled: true,
    minSpeedKmh: 55,
    minSpinRps: 70,
    requiredSpinType: 'topspin',
  });

  const calibration = useMemo(() => calibrationOf(cameraConfig), [cameraConfig]);
  const heldLens = needsBallSetup(cameraConfig) ? (cameraConfig.ballSetup?.lensPosition ?? null) : null;
  const status: SensorStatus = {
    capturing: cameraMode === 'capturing',
    actualFps,
    shutterDenominator: cameraConfig.shutterDenominator,
    trackingState,
    ballMarkingsMode: cameraConfig.ballMarkingsMode,
    flickerDetected: captureStats?.flickerDetected ?? false,
  };

  const transportRef = useRef<BleTransport | null>(null);
  // What the device event handlers, subscribed only once, need to see up to date.
  const current = { voiceEnabled, speedUnit, drillTarget, cameraConfig, calibration, heldLens, cameraMode, status, isNative };
  const latest = useRef(current);
  latest.current = current;

  useEffect(() => {
    if (!saveJson(SHOTS_KEY, shots)) {
      setNotice('Storage is full: new shots will be lost when the app closes. Export now.');
    }
  }, [shots]);
  useEffect(() => {
    saveJson(CAMERA_KEY, cameraConfig);
  }, [cameraConfig]);

  /** Runs a device action, showing any failure to the user. */
  const attempt = useCallback(async <T,>(action: Promise<T> | undefined): Promise<T | undefined> => {
    try {
      return await action;
    } catch (err) {
      setNotice(messageOf(err));
      return undefined;
    }
  }, []);

  const recordIncomingShot = useCallback((shot: ShotTelemetry) => {
    setShots((prev) => [shot, ...prev].slice(0, MAX_SESSION_SHOTS));

    const { drillTarget: target, voiceEnabled: speak, speedUnit: unit } = latest.current;
    if (target.enabled) {
      const evalRes = evaluateDrillTarget(shot, target);
      if (evalRes.passed !== null) setStreak((prev) => (evalRes.passed ? prev + 1 : 0));
    }

    if (speak && 'speechSynthesis' in window) {
      const utter = new SpeechSynthesisUtterance(formatVoiceCallout(shot, unit));
      utter.rate = 1.08;
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utter);
    }
  }, []);

  const broadcastShot = useCallback(
    async (shot: ShotTelemetry) => {
      setLastSentShot(shot);
      const delivered = await attempt(transportRef.current?.broadcastShot(shot));
      (delivered ? setSentCount : setUndeliveredCount)((c) => c + 1);
    },
    [attempt]
  );

  const startCamera = useCallback(async (mode: 'preview' | 'capturing') => {
    const { cameraConfig: config, calibration: cal } = latest.current;
    setNotice(null);
    try {
      if (mode === 'capturing' && latest.current.isNative && needsBallSetup(config) && !config.ballSetup) {
        throw new Error(
          'Rest the dotted ball in the circle and tap Set Up With Ball first: it measures how far away the ball is and locks the focus on it.'
        );
      }
      if (mode === 'capturing' && !cal.isValid) {
        throw new Error(
          config.placement === 'net'
            ? 'Rest a ball in the circle and tap Set Up With Ball first.'
            : 'Calibrate the table before capturing.'
        );
      }
      const { actualFps: fps } = await AKSmashCameraService.startCapture({
        fps: config.fps,
        shutterDenominator: config.shutterDenominator,
        ballMarkingsMode: config.ballMarkingsMode,
        calibration: cal,
        lensPosition: latest.current.heldLens,
        tracking: mode === 'capturing',
      });
      setActualFps(fps);
      setCameraMode(mode);
      setTrackingState(mode === 'capturing' ? 'searching' : 'idle');
    } catch (err) {
      setCameraMode('off');
      setTrackingState('error');
      setNotice(messageOf(err));
    }
  }, []);

  const stopCamera = useCallback(async () => {
    setCameraMode('off');
    setTrackingState('idle');
    setPreviewImage(null);
    setCaptureStats(null);
    setMissReason(null);
    await attempt(AKSmashCameraService.stopCapture());
  }, [attempt]);

  useEffect(() => {
    const transport = createBleTransport();
    transportRef.current = transport;

    // Shows a device's warning, and takes that same warning down once the device reports it recovered.
    const deviceNotice = () => {
      let shown: string | null = null;
      return (message: string | undefined, recovered: boolean) => {
        const previous = shown;
        if (message) setNotice((shown = message));
        else if (recovered) setNotice((current) => (current === previous ? null : current));
      };
    };
    // The ball is in view for a fraction of a second; keep saying so long enough to read.
    let trackingHold = 0;
    const showTracking = (state: 'searching' | 'tracking') => {
      window.clearTimeout(trackingHold);
      if (state === 'tracking') setTrackingState(state);
      trackingHold = window.setTimeout(
        () => setTrackingState((now) => (now === 'tracking' ? 'searching' : now)),
        TRACKING_SHOWN_MS
      );
    };

    const bluetoothNotice = deviceNotice();
    const cameraNotice = deviceNotice();

    // A ball the camera reported in pieces becomes one shot; the last piece is held briefly for the rest.
    const joiner = new StrokeJoiner();
    let joinHold = 0;
    const handleStroke = (stroke: NativeStroke) => {
      if (latest.current.cameraMode !== 'capturing') return;
      const shot = analyzeNativeStroke(stroke, latest.current.calibration);
      if (!shot) {
        setMissReason(
          stroke.frameWidth > stroke.frameHeight
            ? 'Saw something move, but not at a ball\'s speed'
            : 'Hold the phone in landscape'
        );
        return;
      }
      setMissReason(null);
      showTracking('tracking');
      recordIncomingShot(shot);
      void broadcastShot(shot);
    };

    const unsubscribe = [
      transport.onStateChange((state, peer, message) => {
        setBleState(state);
        if (peer) setPeerName(peer);
        bluetoothNotice(message, state !== 'error');
        if (state === 'disconnected' || state === 'idle') setPeerName(null);
        if (state !== 'connected') setRemoteCameraStatus(null);
      }),
      transport.onDeviceFound((dev) => {
        setDiscoveredDevices((prev) => (prev.some((d) => d.id === dev.id) ? prev : [...prev, dev]));
      }),
      transport.onShotReceived(recordIncomingShot),
      transport.onStatusReceived(setRemoteCameraStatus),
      transport.onCommandReceived((cmd) => {
        setLastRemoteCommand(cmd);
        if (cmd === 'START_CAPTURE') {
          void startCamera('capturing');
        } else if (cmd === 'STOP_CAPTURE') {
          void stopCamera();
        } else if (cmd === 'RESET_SESSION') {
          setSentCount(0);
          setUndeliveredCount(0);
          setLastSentShot(null);
          setShots([]);
          setStreak(0);
        } else if (cmd === 'PING') {
          void attempt(transport.broadcastStatus(latest.current.status));
        }
      }),
      transport.onError(() => setBleErrors((c) => c + 1)),
      AKSmashCameraService.onStroke((piece) => {
        if (latest.current.cameraMode !== 'capturing') return;
        window.clearTimeout(joinHold);
        for (const stroke of joiner.push(piece)) handleStroke(stroke);
        joinHold = window.setTimeout(() => joiner.flush().forEach(handleStroke), JOIN_HOLD_MS);
      }),
      AKSmashCameraService.onCaptureState(({ state, message }) => {
        cameraNotice(message, state === 'running');
        if (state === 'error') setCameraMode('off');
        const running = latest.current.cameraMode === 'capturing' ? 'searching' : 'idle';
        setTrackingState(state === 'running' ? running : 'error');
      }),
      AKSmashCameraService.onPreviewFrame((jpeg) => setPreviewImage(`data:image/jpeg;base64,${jpeg}`)),
      AKSmashCameraService.onSensorStatus((s) => {
        if (latest.current.cameraMode === 'capturing') showTracking(s.trackingState);
      }),
      AKSmashCameraService.onCaptureStats(setCaptureStats),
    ];

    return () => {
      window.clearTimeout(trackingHold);
      window.clearTimeout(joinHold);
      for (const stop of unsubscribe) stop();
      transport.dispose();
    };
  }, [attempt, broadcastShot, recordIncomingShot, startCamera, stopCamera]);

  // Keep a running camera in step with the markers and settings.
  const { shutterDenominator, ballMarkingsMode } = cameraConfig;
  useEffect(() => {
    if (cameraMode === 'off') return;
    void attempt(AKSmashCameraService.updateSettings({ shutterDenominator, ballMarkingsMode, calibration, lensPosition: heldLens }));
  }, [attempt, cameraMode, shutterDenominator, ballMarkingsMode, calibration, heldLens]);

  // Tell the iPad whenever something it shows about the camera changes.
  const hasProblem = trackingState === 'error';
  const isCameraDevice = cameraMode !== 'off' || hasProblem || lastRemoteCommand !== null;
  useEffect(() => {
    if (bleState !== 'connected' || !isCameraDevice) return;
    void attempt(transportRef.current?.broadcastStatus(latest.current.status));
  }, [attempt, bleState, isCameraDevice, cameraMode, trackingState, actualFps, shutterDenominator, ballMarkingsMode, status.flickerDetected]);

  const handleSetUpWithBall = async () => {
    setNotice(null);
    // The old setup no longer holds once the camera refocuses.
    setCameraConfig((c) => ({ ...c, ballSetup: null }));
    setSettingUp(true);
    const ballSetup = await attempt(AKSmashCameraService.setUpWithBall().then(ballSetupFrom));
    setSettingUp(false);
    if (ballSetup) setCameraConfig((c) => ({ ...c, ballSetup: { ...ballSetup, placement: c.placement, measuredAt: Date.now() } }));
  };

  const handleStartAdvertising = () => {
    void attempt(transportRef.current?.startAdvertising('AKSmash-Cam'));
  };

  const handleStopAdvertising = () => {
    void attempt(transportRef.current?.stopAdvertising());
  };

  const handleScan = () => {
    setDiscoveredDevices([]);
    void attempt(transportRef.current?.startScanning());
  };

  const handleConnect = (deviceId: string) => {
    void attempt(transportRef.current?.connect(deviceId));
  };

  const handleDisconnect = () => {
    void attempt(transportRef.current?.disconnect());
  };

  const handleSendCommand = async (cmd: RemoteCommand) => {
    const sent = await attempt(transportRef.current?.sendCommand(cmd));
    if (sent === false && cmd !== 'RESET_SESSION') setNotice('No iPhone camera is connected.');
  };

  const handleClearSession = () => {
    setShots([]);
    setStreak(0);
  };

  return (
    <div className="min-h-screen pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] text-[var(--color-text-primary)]">
      <BrandHeader
        screen={screen}
        onNavigate={setScreen}
        bleState={bleState}
        peerName={peerName}
        speedUnit={speedUnit}
        onToggleUnit={() => setSpeedUnit((u) => (u === 'kmh' ? 'mph' : 'kmh'))}
        isNative={isNative}
      />

      {notice && (
        <div
          role="alert"
          className="mx-auto mt-3 flex max-w-6xl items-center justify-between gap-3 rounded-[12px] bg-[var(--color-brand-red)]/12 px-4 py-2.5 text-[14px] text-[var(--color-brand-red-dark)]"
        >
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="min-h-[44px] cursor-pointer px-3 text-[13px] font-semibold"
          >
            Dismiss
          </button>
        </div>
      )}

      {screen === 'home' && <HomeView onSelectScreen={setScreen} />}

      {screen === 'display' && (
        <DisplayView
          shots={shots}
          latestShot={shots[0] ?? null}
          speedUnit={speedUnit}
          bleState={bleState}
          discoveredDevices={discoveredDevices}
          peerName={peerName}
          bleErrors={bleErrors}
          cameraStatus={remoteCameraStatus}
          voiceEnabled={voiceEnabled}
          onToggleVoice={() => setVoiceEnabled((v) => !v)}
          onScan={handleScan}
          onConnect={handleConnect}
          onDisconnect={handleDisconnect}
          onSendCommand={(cmd) => void handleSendCommand(cmd)}
          onInjectShot={recordIncomingShot}
          onClearSession={handleClearSession}
          drillTarget={drillTarget}
          onChangeDrillTarget={setDrillTarget}
          streak={streak}
        />
      )}

      {screen === 'camera' && (
        <CameraView
          bleState={bleState}
          peerName={peerName}
          isNative={isNative}
          mode={cameraMode}
          config={cameraConfig}
          calibration={calibration}
          previewImage={previewImage}
          trackingState={trackingState}
          captureStats={captureStats}
          missReason={missReason}
          lastSentShot={lastSentShot}
          sentCount={sentCount}
          undeliveredCount={undeliveredCount}
          lastRemoteCommand={lastRemoteCommand}
          settingUp={settingUp}
          onSetUpWithBall={() => void handleSetUpWithBall()}
          onChangeConfig={setCameraConfig}
          onStartAdvertising={handleStartAdvertising}
          onStopAdvertising={handleStopAdvertising}
          onOpenPreview={() => void startCamera('preview')}
          onStartCapture={() => void startCamera('capturing')}
          onStopCapture={() => void stopCamera()}
          onBroadcastShot={(shot) => void broadcastShot(shot)}
        />
      )}

      {screen === 'lab' && (
        <LabView
          calibration={calibration}
          onSendShotToDisplay={(shot) => {
            recordIncomingShot(shot);
            void attempt(transportRef.current?.broadcastShot(shot));
            setScreen('display');
          }}
        />
      )}
    </div>
  );
}
