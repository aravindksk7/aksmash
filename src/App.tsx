import { useCallback, useEffect, useRef, useState } from 'react';
import { BrandHeader, type AppScreen } from './components/BrandHeader';
import { HomeView } from './components/HomeView';
import { DisplayView } from './components/DisplayView';
import { CameraView } from './components/CameraView';
import { LabView } from './components/LabView';
import { evaluateDrillTarget, formatVoiceCallout } from './core/sessionStore';
import type {
  BleConnectionState,
  CalibrationProfile,
  DrillTarget,
  RemoteCommand,
  ShotTelemetry,
  SpeedUnit,
} from './core/types';
import {
  AKSmashCameraService,
  createBleTransport,
  type BleTransport,
  type DiscoveredBleDevice,
} from './native/aksmashBridge';

export default function App() {
  const [screen, setScreen] = useState<AppScreen>('home');
  const [speedUnit, setSpeedUnit] = useState<SpeedUnit>('kmh');
  const [shots, setShots] = useState<ShotTelemetry[]>([]);
  const [bleState, setBleState] = useState<BleConnectionState>('idle');
  const [peerName, setPeerName] = useState<string | null>(null);
  const [discoveredDevices, setDiscoveredDevices] = useState<DiscoveredBleDevice[]>([]);
  const [bleErrors, setBleErrors] = useState(0);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [sentCount, setSentCount] = useState(0);
  const [lastSentShot, setLastSentShot] = useState<ShotTelemetry | null>(null);
  const [lastRemoteCommand, setLastRemoteCommand] = useState<string | null>(null);
  const [streak, setStreak] = useState(0);
  const [drillTarget, setDrillTarget] = useState<DrillTarget>({
    enabled: true,
    minSpeedKmh: 55,
    minSpinRps: 70,
    requiredSpinType: 'topspin',
  });

  const transportRef = useRef<BleTransport | null>(null);
  const voiceRef = useRef(voiceEnabled);
  const unitRef = useRef(speedUnit);
  const drillRef = useRef(drillTarget);
  voiceRef.current = voiceEnabled;
  unitRef.current = speedUnit;
  drillRef.current = drillTarget;

  const recordIncomingShot = useCallback((shot: ShotTelemetry) => {
    setShots((prev) => [shot, ...prev].slice(0, 120));

    if (drillRef.current.enabled) {
      const evalRes = evaluateDrillTarget(shot, drillRef.current);
      setStreak((prev) => (evalRes.passed ? prev + 1 : 0));
    }

    if (voiceRef.current && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const utter = new SpeechSynthesisUtterance(formatVoiceCallout(shot, unitRef.current));
      utter.rate = 1.08;
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utter);
    }
  }, []);

  useEffect(() => {
    const transport = createBleTransport();
    transportRef.current = transport;

    const unsubState = transport.onStateChange((state, peer) => {
      setBleState(state);
      if (peer) setPeerName(peer);
      if (state === 'disconnected' || state === 'idle') setPeerName(null);
    });

    const unsubDevice = transport.onDeviceFound((dev) => {
      setDiscoveredDevices((prev) =>
        prev.some((d) => d.id === dev.id) ? prev : [...prev, dev]
      );
    });

    const unsubShot = transport.onShotReceived((shot) => {
      recordIncomingShot(shot);
    });

    const unsubCmd = transport.onCommandReceived((cmd) => {
      setLastRemoteCommand(cmd);
      if (cmd === 'START_CAPTURE') {
        setCapturing(true);
      } else if (cmd === 'STOP_CAPTURE') {
        setCapturing(false);
        void AKSmashCameraService.stopCapture();
      } else if (cmd === 'RESET_SESSION') {
        setSentCount(0);
        setLastSentShot(null);
        setShots([]);
        setStreak(0);
      }
    });

    const unsubErr = transport.onError(() => {
      setBleErrors((c) => c + 1);
    });

    const unsubNativeShot = AKSmashCameraService.onShotDetected((shot) => {
      setLastSentShot(shot);
      setSentCount((c) => c + 1);
      recordIncomingShot(shot);
      void transport.broadcastShot(shot);
    });

    return () => {
      unsubState();
      unsubDevice();
      unsubShot();
      unsubCmd();
      unsubErr();
      unsubNativeShot();
      transport.dispose();
    };
  }, [recordIncomingShot]);

  const handleStartAdvertising = () => {
    void transportRef.current?.startAdvertising('AKSmash-Cam');
  };

  const handleStopAdvertising = () => {
    void transportRef.current?.stopAdvertising();
  };

  const handleScan = () => {
    setDiscoveredDevices([]);
    void transportRef.current?.startScanning();
  };

  const handleConnect = (deviceId: string) => {
    void transportRef.current?.connect(deviceId);
  };

  const handleDisconnect = () => {
    void transportRef.current?.disconnect();
  };

  const handleSendCommand = (cmd: RemoteCommand) => {
    void transportRef.current?.sendCommand(cmd);
  };

  const handleBroadcastShot = (shot: ShotTelemetry) => {
    setLastSentShot(shot);
    setSentCount((c) => c + 1);
    void transportRef.current?.broadcastShot(shot);
  };

  const handleStartCapture = async (opts: {
    fps: number;
    shutterDenominator: number;
    calibration: CalibrationProfile;
    ballMarkingsMode: 'spinsight-dotted' | 'standard-plain';
  }) => {
    setCapturing(true);
    await AKSmashCameraService.startCapture(opts);
  };

  const handleStopCapture = async () => {
    setCapturing(false);
    await AKSmashCameraService.stopCapture();
  };

  const handleCalibrationChange = useCallback((cal: CalibrationProfile) => {
    void AKSmashCameraService.setCalibration(cal);
  }, []);

  const handleClearSession = () => {
    setShots([]);
    setStreak(0);
  };

  return (
    <div className="min-h-screen bg-[#090D16] text-slate-100">
      <BrandHeader
        screen={screen}
        onNavigate={setScreen}
        bleState={bleState}
        peerName={peerName}
        speedUnit={speedUnit}
        onToggleUnit={() => setSpeedUnit((u) => (u === 'kmh' ? 'mph' : 'kmh'))}
        isNative={transportRef.current?.isNative ?? false}
      />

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
          voiceEnabled={voiceEnabled}
          onToggleVoice={() => setVoiceEnabled((v) => !v)}
          onScan={handleScan}
          onConnect={handleConnect}
          onDisconnect={handleDisconnect}
          onSendCommand={handleSendCommand}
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
          capturing={capturing}
          lastSentShot={lastSentShot}
          sentCount={sentCount}
          lastRemoteCommand={lastRemoteCommand}
          onStartAdvertising={handleStartAdvertising}
          onStopAdvertising={handleStopAdvertising}
          onStartCapture={handleStartCapture}
          onStopCapture={handleStopCapture}
          onBroadcastShot={handleBroadcastShot}
          onCalibrationChange={handleCalibrationChange}
        />
      )}

      {screen === 'lab' && (
        <LabView
          onSendShotToDisplay={(shot) => {
            recordIncomingShot(shot);
            void transportRef.current?.broadcastShot(shot);
            setScreen('display');
          }}
        />
      )}
    </div>
  );
}
