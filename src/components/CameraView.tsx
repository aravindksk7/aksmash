import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Crosshair,
  Radio,
  Send,
  Square,
  TriangleAlert,
} from 'lucide-react';
import { ITTF_TABLE_LENGTH_M } from '../core/calibration';
import { ballSetupAdvice, CALIBRATION_FRAME, needsBallSetup, type CameraConfig } from '../core/cameraConfig';
import { hasSpinReading } from '../core/sessionStore';
import { generateSimulatedShot, type ShotPreset } from '../core/ballSimulator';
import type {
  BallMarkingsMode,
  BleConnectionState,
  CalibrationProfile,
  Point2D,
  SensorStatus,
  ShotTelemetry,
} from '../core/types';
import type { CaptureStats } from '../native/aksmashBridge';
import { SPEED_QUALITY } from './speedQuality';

export type CameraMode = 'off' | 'preview' | 'capturing';

type CameraViewProps = {
  bleState: BleConnectionState;
  peerName: string | null;
  isNative: boolean;
  mode: CameraMode;
  config: CameraConfig;
  calibration: CalibrationProfile;
  /** Latest camera picture as a data URL; null while the camera is off. */
  previewImage: string | null;
  trackingState: SensorStatus['trackingState'];
  captureStats: CaptureStats | null;
  missReason: string | null;
  lastSentShot: ShotTelemetry | null;
  sentCount: number;
  undeliveredCount: number;
  lastRemoteCommand: string | null;
  onStartAdvertising: () => void;
  onStopAdvertising: () => void;
  settingUp: boolean;
  onSetUpWithBall: () => void;
  onChangeConfig: (config: CameraConfig) => void;
  onOpenPreview: () => void;
  onStartCapture: () => void;
  onStopCapture: () => void;
  onBroadcastShot: (shot: ShotTelemetry) => void;
};

type CalPointKey = 'leftEdge' | 'netTop' | 'rightEdge';

const { width: FRAME_W, height: FRAME_H } = CALIBRATION_FRAME;

const SELECT_CLASS =
  'min-h-[44px] rounded-[10px] border border-[var(--color-separator)] bg-white px-3 text-[15px] font-medium text-[var(--color-text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--color-brand-red)]';

function useIsPortrait(): boolean {
  const query = '(orientation: portrait)';
  const [portrait, setPortrait] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setPortrait(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return portrait;
}

export function CameraView({
  bleState,
  peerName,
  isNative,
  mode,
  config,
  calibration: cal,
  previewImage,
  trackingState,
  captureStats,
  missReason,
  lastSentShot,
  sentCount,
  undeliveredCount,
  lastRemoteCommand,
  onStartAdvertising,
  onStopAdvertising,
  settingUp,
  onSetUpWithBall,
  onChangeConfig,
  onOpenPreview,
  onStartCapture,
  onStopCapture,
  onBroadcastShot,
}: CameraViewProps) {
  const { fps, shutterDenominator, ballMarkingsMode, points, placement, ballSetup } = config;
  const atNet = placement === 'net';
  const setupShown = needsBallSetup(config);
  const setupAdvice = ballSetupAdvice(config);
  // Spin needs the ball's distance and a held focus first; the web build has no camera to set up.
  const captureBlocked = isNative && setupShown && !ballSetup;
  const capturing = mode === 'capturing';
  const portrait = useIsPortrait();
  const [activeMarker, setActiveMarker] = useState<CalPointKey | null>(null);
  const [preset, setPreset] = useState<ShotPreset>('topspin-loop');

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const calibrationRef = useRef<HTMLDivElement | null>(null);

  // On a phone held sideways the picture starts below the fold, so bring it up when the camera opens.
  const cameraOn = mode !== 'off';
  useEffect(() => {
    if (cameraOn && window.matchMedia('(orientation: landscape) and (max-height: 500px)').matches) {
      calibrationRef.current?.scrollIntoView({ block: 'start' });
    }
  }, [cameraOn]);

  const [preview, setPreview] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    if (!previewImage) {
      setPreview(null);
      return;
    }
    const img = new Image();
    img.onload = () => setPreview(img);
    img.src = previewImage;
    return () => {
      img.onload = null;
    };
  }, [previewImage]);

  // Draw crisp side-on table calibration overlay
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (preview) {
      ctx.drawImage(preview, 0, 0, FRAME_W, FRAME_H);
    } else {
      ctx.fillStyle = '#0B1220';
      ctx.fillRect(0, 0, FRAME_W, FRAME_H);

      // Subtle club background grid
      ctx.strokeStyle = 'rgba(148,163,184,0.08)';
      ctx.lineWidth = 1;
      for (let x = 0; x <= FRAME_W; x += 40) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, FRAME_H);
        ctx.stroke();
      }
      for (let y = 0; y <= FRAME_H; y += 40) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(FRAME_W, y);
        ctx.stroke();
      }
    }

    if (setupShown) {
      // Where to rest the ball, and once measured, the ball itself.
      ctx.strokeStyle = ballSetup ? '#34C759' : '#FF9500';
      ctx.lineWidth = 3;
      ctx.setLineDash(ballSetup ? [] : [8, 6]);
      ctx.beginPath();
      if (ballSetup) ctx.arc(ballSetup.xPx, ballSetup.yPx, ballSetup.radiusPx + 4, 0, Math.PI * 2);
      else ctx.arc(FRAME_W / 2, FRAME_H / 2, FRAME_H / 4, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      if (atNet) return;
    }

    // Table surface line
    ctx.strokeStyle = '#0A84FF';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(points.leftEdge.x, points.leftEdge.y);
    ctx.lineTo(points.rightEdge.x, points.rightEdge.y);
    ctx.stroke();

    // Net line
    const netBaseY = (points.leftEdge.y + points.rightEdge.y) / 2;
    ctx.strokeStyle = '#F8FAFC';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(points.netTop.x, netBaseY);
    ctx.lineTo(points.netTop.x, points.netTop.y);
    ctx.stroke();

    // Draw markers
    const markers: Array<{ key: CalPointKey; p: Point2D; color: string; label: string }> = [
      { key: 'leftEdge', p: points.leftEdge, color: '#FF3B30', label: 'L' },
      { key: 'netTop', p: points.netTop, color: '#FF9500', label: 'NET' },
      { key: 'rightEdge', p: points.rightEdge, color: '#34C759', label: 'R' },
    ];
    for (const m of markers) {
      ctx.fillStyle = m.color;
      ctx.beginPath();
      ctx.arc(m.p.x, m.p.y, activeMarker === m.key ? 12 : 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#0B1220';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 10px -apple-system, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(m.label, m.p.x, m.p.y - 14);
    }
  }, [points, activeMarker, preview, atNet, setupShown, ballSetup]);

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!activeMarker) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.round(((e.clientX - rect.left) / rect.width) * FRAME_W);
    const y = Math.round(((e.clientY - rect.top) / rect.height) * FRAME_H);
    onChangeConfig({ ...config, points: { ...points, [activeMarker]: { x, y } } });
    setActiveMarker(null);
  };

  const handleFireTestShot = () => {
    const shot = generateSimulatedShot(preset);
    onBroadcastShot({ ...shot, fps });
  };

  const liveShot = lastSentShot?.source === 'native-camera' ? lastSentShot : null;
  const ballSeen = capturing && trackingState === 'tracking';
  const liveStatus = ballSeen
    ? 'Ball tracked'
    : capturing
      ? 'Watching for the ball'
      : 'Preview only: tap Start Capture to track balls';

  const isAdvertisingOrConnected = bleState === 'advertising' || bleState === 'connected';

  return (
    <main className="mx-auto flex max-w-6xl flex-col gap-5 px-4 py-5 pb-[max(env(safe-area-inset-bottom),1.25rem)]">
      {/* Camera header & BLE broadcast controls */}
      <section className="arena-card flex flex-wrap items-center justify-between gap-3 rounded-[16px] p-4">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-[12px] bg-[#FF3B30]/12 text-[var(--color-brand-red)]">
            <Camera className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="font-display text-[22px] font-semibold tracking-tight text-[var(--color-text-primary)]">
              iPhone Camera Sensor
            </h1>
            <p className="text-[13px] text-[var(--color-text-secondary)]">
              {peerName ? `Paired with ${peerName}` : 'Advertise as AKSmash-Cam for your iPad Display'}
              {lastRemoteCommand ? ` · Last cmd: ${lastRemoteCommand}` : ''}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {!isAdvertisingOrConnected ? (
            <button
              type="button"
              onClick={onStartAdvertising}
              data-testid="ble-advertise-btn"
              className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[11px] bg-[#FF9500] px-4 text-[15px] font-semibold text-white transition hover:bg-[#DB8000]"
            >
              <Radio className="h-4 w-4" aria-hidden="true" />
              Start BLE Advertising
            </button>
          ) : (
            <button
              type="button"
              onClick={onStopAdvertising}
              data-testid="ble-stop-advertise-btn"
              className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[11px] bg-[#FF9500]/15 px-4 text-[15px] font-semibold text-[#C76E00] transition hover:bg-[#FF9500]/25"
            >
              <Radio className="h-4 w-4" aria-hidden="true" />
              {bleState === 'connected' ? `Connected: ${peerName ?? 'iPad'}` : 'Advertising (Stop)'}
            </button>
          )}

          {isNative && mode === 'off' && (
            <button
              type="button"
              onClick={onOpenPreview}
              data-testid="open-preview-btn"
              className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[11px] bg-[var(--color-fill-secondary)] px-4 text-[15px] font-medium text-[var(--color-text-primary)] transition hover:bg-[var(--color-fill-tertiary)]"
            >
              <Crosshair className="h-4 w-4" aria-hidden="true" />
              {atNet ? 'Show Camera' : 'Show Camera to Calibrate'}
            </button>
          )}

          {!capturing ? (
            <button
              type="button"
              onClick={onStartCapture}
              disabled={captureBlocked}
              title={captureBlocked ? 'Set up with the ball first' : undefined}
              data-testid="start-capture-btn"
              className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[11px] bg-[var(--color-brand-red)] px-4 text-[15px] font-semibold text-white transition hover:bg-[var(--color-brand-red-dark)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Camera className="h-4 w-4" aria-hidden="true" />
              Start Capture ({fps} fps)
            </button>
          ) : (
            <button
              type="button"
              onClick={onStopCapture}
              data-testid="stop-capture-btn"
              className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[11px] bg-[var(--color-brand-red)]/12 px-4 text-[15px] font-semibold text-[var(--color-brand-red-dark)] transition hover:bg-[var(--color-brand-red)]/20"
            >
              <Square className="h-4 w-4" aria-hidden="true" />
              Stop Capture
            </button>
          )}
        </div>
      </section>

      <section className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Where the phone stands">
        {(
          [
            ['net', 'Net Camera', 'Speed and spin. Phone 50-100 cm from the ball, near the net.'],
            ['table', 'Whole Table', 'Mostly speed. Phone about 2 m back, seeing both table ends.'],
          ] as const
        ).map(([id, title, detail]) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={placement === id}
            data-testid={`placement-${id}`}
            onClick={() => {
              setActiveMarker(null);
              // Close up, a faster shutter keeps spinning dots sharp.
              // A setup made from the other spot no longer holds once the phone moves.
              if (placement !== id) onChangeConfig({ ...config, placement: id, ballSetup: null, shutterDenominator: id === 'net' ? 4000 : 2000 });
            }}
            className={`min-h-[44px] cursor-pointer rounded-[12px] border px-4 py-2.5 text-left transition ${
              placement === id
                ? 'border-[var(--color-brand-red)] bg-[var(--color-brand-red)]/8'
                : 'border-[var(--color-separator)] bg-white hover:bg-[var(--color-fill-tertiary)]'
            }`}
          >
            <span className="block text-[15px] font-semibold text-[var(--color-text-primary)]">{title}</span>
            <span className="block text-[13px] text-[var(--color-text-secondary)]">{detail}</span>
          </button>
        ))}
      </section>

      {/* Calibration viewport + settings */}
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <div
          ref={calibrationRef}
          className="arena-card flex flex-col gap-3 rounded-[16px] p-4 lg:col-span-2 phone-landscape:grid phone-landscape:grid-cols-[minmax(0,1fr)_9.5rem] phone-landscape:grid-rows-[auto_1fr]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 phone-landscape:col-start-2">
            <button
              type="button"
              onClick={capturing ? onStopCapture : onStartCapture}
              disabled={!capturing && captureBlocked}
              data-testid="quick-capture-btn"
              className="hidden min-h-[44px] w-full cursor-pointer items-center justify-center rounded-[11px] bg-[var(--color-brand-red)] px-3 text-[15px] font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50 phone-landscape:flex"
            >
              {capturing ? 'Stop Capture' : 'Start Capture'}
            </button>
            <div className="flex items-center gap-2 phone-landscape:hidden">
              <Crosshair className="h-4 w-4 text-[#007AFF]" aria-hidden="true" />
              <h2 className="font-display text-[17px] font-semibold tracking-tight text-[var(--color-text-primary)]">
                {atNet ? 'Set up with a ball' : `3-Point Table Calibration (${ITTF_TABLE_LENGTH_M} m)`}
              </h2>
            </div>
            <span
              data-testid="calibration-status-badge"
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[13px] font-semibold ${
                cal.isValid ? 'bg-[#34C759]/15 text-[#248A3D]' : 'bg-[#FF3B30]/15 text-[#D70015]'
              }`}
            >
              {cal.isValid ? (
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <TriangleAlert className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {atNet
                ? ballSetup
                  ? `Focus locked${ballSetup.distanceM !== undefined ? ` · ${ballSetup.distanceM.toFixed(2)} m` : ''} · ${ballSetup.dotsSeen} dots seen`
                  : 'Not set up yet'
                : cal.isValid
                  ? `Valid · ${cal.pixelsPerMeter.toFixed(1)} px/m`
                  : 'Invalid Calibration'}
            </span>
          </div>

          <div className="relative phone-landscape:col-start-1 phone-landscape:row-span-2 phone-landscape:row-start-1">
            <canvas
              ref={canvasRef}
              width={FRAME_W}
              height={FRAME_H}
              onClick={handleCanvasClick}
              data-testid="calibration-canvas"
              className={`w-full rounded-[12px] border ${
                activeMarker ? 'cursor-crosshair border-[#FF9500]' : 'border-[var(--color-separator)]'
              }`}
            />
            {isNative && cameraOn && (
              <div className="pointer-events-none absolute inset-x-2 top-2 flex flex-wrap items-center gap-2 text-sm font-semibold">
                <span
                  role="status"
                  data-testid="live-status"
                  className={`rounded-[10px] px-3 py-1.5 ${
                    ballSeen ? 'bg-[#34C759] text-white' : 'bg-black/65 text-white backdrop-blur-sm'
                  }`}
                >
                  {liveStatus}
                </span>
                {capturing && (liveShot || missReason) && (
                  <span className="rounded-[10px] bg-black/65 px-3 py-1.5 text-white tabular-nums backdrop-blur-sm" data-testid="live-result">
                    {missReason ??
                      `${liveShot!.shotKind === 'serve' ? 'Serve · ' : liveShot!.shotKind === 'rally' ? 'Rally · ' : ''}${liveShot!.speedKmh.toFixed(1)} km/h · ${
                        hasSpinReading(liveShot!) ? `${liveShot!.spinRps.toFixed(1)} rps` : 'spin not readable'
                      }`}
                  </span>
                )}
                {capturing && !missReason && liveShot?.speedQuality && (
                  <span
                    className={`rounded-[10px] px-3 py-1.5 text-xs ${SPEED_QUALITY[liveShot.speedQuality].pill}`}
                    data-testid="live-speed-quality"
                  >
                    Speed: {SPEED_QUALITY[liveShot.speedQuality].label}
                  </span>
                )}
                {captureStats && (
                  <span className="rounded-[10px] bg-black/65 px-3 py-1.5 text-xs text-white/85 tabular-nums backdrop-blur-sm" data-testid="live-stats">
                    {captureStats.measuredFps} fps · ISO {captureStats.iso}
                  </span>
                )}
                {captureStats?.tooDark && (
                  <span className="rounded-[10px] bg-[#FF9500] px-3 py-1.5 text-xs font-semibold text-black">
                    Too dark: add light or use a slower shutter
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 phone-landscape:col-start-2 phone-landscape:flex-col phone-landscape:items-stretch">

            {!atNet && (['leftEdge', 'netTop', 'rightEdge'] as CalPointKey[]).map((key) => {
              const label =
                key === 'leftEdge' ? 'Place Left Edge' : key === 'netTop' ? 'Place Net Top' : 'Place Right Edge';
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setActiveMarker(key)}
                  data-testid={`cal-btn-${key}`}
                  className={`min-h-[40px] cursor-pointer rounded-[10px] border px-3 text-[13px] font-semibold transition ${
                    activeMarker === key
                      ? 'border-[#FF9500] bg-[#FF9500]/15 text-[#C76E00]'
                      : 'border-[var(--color-separator)] bg-white text-[var(--color-text-primary)] hover:bg-[var(--color-fill-tertiary)]'
                  }`}
                >
                  {label}
                </button>
              );
            })}
            {setupShown && (
              <>
                <button
                  type="button"
                  onClick={onSetUpWithBall}
                  disabled={!cameraOn || settingUp}
                  data-testid="ball-setup-btn"
                  className="min-h-[44px] cursor-pointer rounded-[10px] bg-[#FF9500]/15 px-3 text-[13px] font-semibold text-[#C76E00] transition hover:bg-[#FF9500]/25 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {settingUp ? 'Focusing on the ball...' : ballSetup ? 'Set Up Again' : 'Set Up With Ball'}
                </button>
                <p
                  className={`text-[13px] ${setupAdvice.tooFar ? 'font-semibold text-[#C76E00]' : 'text-[var(--color-text-secondary)]'}`}
                  data-testid="ball-setup-help"
                >
                  {setupAdvice.message}
                </p>
              </>
            )}
            {setupShown && ballSetup && (
              <span
                data-testid="lens-source"
                className="rounded-full bg-[var(--color-fill-secondary)] px-2.5 py-1 text-[13px] font-medium text-[var(--color-text-secondary)]"
              >
                {ballSetup.lensSource === 'calibrated' ? 'Calibrated intrinsics' : 'FoV estimate'}
              </span>
            )}
            {!atNet && (
              <span className="ml-auto text-[13px] text-[var(--color-text-secondary)] tabular-nums phone-landscape:ml-0" data-testid="calibration-metrics">
                Tilt: {((cal.tiltAngleRad * 180) / Math.PI).toFixed(1)}° · Ball r: {cal.ballRadiusPx.toFixed(1)} px
              </span>
            )}
          </div>

          {captureStats?.flickerDetected && (
            <div role="status" data-testid="flicker-warning" className="col-span-full rounded-[10px] bg-[#FF9500]/12 p-2.5 text-[13px] font-semibold text-[#8A4B00]">
              The lights flicker, so the ball dims in some frames and spin is harder to read. Use other lights or daylight.
            </div>
          )}

          {isNative && portrait && (
            <div className="rounded-[10px] bg-[#FF9500]/12 p-2.5 text-[13px] text-[#C76E00]">
              Mount the phone in landscape. Calibration only holds for the orientation it was made in.
            </div>
          )}

          {cal.warnings.length > 0 && (
            <div className="col-span-full rounded-[10px] bg-[#FF9500]/12 p-2.5 text-[13px] text-[#C76E00]">
              {cal.warnings.join(' · ')}
            </div>
          )}
        </div>

        {/* Sensor tuning & test broadcast */}
        <div className="arena-card flex flex-col gap-4 rounded-[16px] p-4">
          <h2 className="font-display text-[17px] font-semibold tracking-tight text-[var(--color-text-primary)]">
            Sensor Settings
          </h2>

          <label className="flex flex-col gap-1.5 text-[13px] font-medium text-[var(--color-text-secondary)]">
            <span>Capture frame rate (FPS)</span>
            <select
              value={fps}
              disabled={mode !== 'off'}
              onChange={(e) => onChangeConfig({ ...config, fps: Number(e.target.value) })}
              data-testid="camera-fps-select"
              className={SELECT_CLASS}
            >
              <option value={240}>240 fps (iPhone 15+ Spin Mode)</option>
              <option value={120}>120 fps (Low Light, Spin Often Uncertain)</option>
              <option value={60}>60 fps (Speed Only Fallback)</option>
            </select>
          </label>

          <label className="flex flex-col gap-1.5 text-[13px] font-medium text-[var(--color-text-secondary)]">
            <span>Manual shutter lock</span>
            <select
              value={shutterDenominator}
              onChange={(e) => onChangeConfig({ ...config, shutterDenominator: Number(e.target.value) })}
              data-testid="camera-shutter-select"
              className={SELECT_CLASS}
            >
              <option value={4000}>1 / 4000 s (Net Camera, Bright Light)</option>
              <option value={2000}>1 / 2000 s (Whole Table)</option>
              <option value={1000}>1 / 1000 s (Dim Hall)</option>
            </select>
          </label>

          <label className="flex flex-col gap-1.5 text-[13px] font-medium text-[var(--color-text-secondary)]">
            <span>Ball markings</span>
            <select
              value={ballMarkingsMode}
              onChange={(e) =>
                onChangeConfig({ ...config, ballMarkingsMode: e.target.value as BallMarkingsMode })
              }
              data-testid="camera-ball-mode-select"
              className={SELECT_CLASS}
            >
              <option value="spinsight-dotted">Any Dotted Ball (Speed + Spin)</option>
              <option value="standard-plain">Plain Ball (Speed Only)</option>
            </select>
          </label>

          <div className="mt-auto flex flex-col gap-2 border-t border-[var(--color-separator)] pt-4">
            <h3 className="ios-section-header">Connection test</h3>
            <p className="text-[13px] text-[var(--color-text-secondary)]">
              Sends a made-up shot to check the Bluetooth link. Real shots are sent by themselves while capturing.
            </p>
            <select
              value={preset}
              onChange={(e) => setPreset(e.target.value as ShotPreset)}
              data-testid="camera-test-preset"
              className={SELECT_CLASS}
            >
              <option value="topspin-loop">Topspin Loop (~72 km/h, 104 rps)</option>
              <option value="heavy-backspin">Heavy Backspin (~38 km/h, 78 rps)</option>
              <option value="sidespin-serve">Sidespin Serve (~28 km/h, 62 rps)</option>
              <option value="flat-smash">Flat Smash (~98 km/h, 18 rps)</option>
            </select>
            <button
              type="button"
              onClick={handleFireTestShot}
              data-testid="broadcast-test-shot-btn"
              className="flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-[11px] bg-[#007AFF] px-4 text-[15px] font-semibold text-white transition hover:bg-[#0062CC]"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              Send Made-Up Shot to iPad
            </button>
            <p className="text-[13px] text-[var(--color-text-secondary)] tabular-nums" data-testid="camera-sent-count">
              Packets sent: <strong className="font-semibold text-[var(--color-text-primary)]">{sentCount}</strong>
              {undeliveredCount > 0 ? ` · Not delivered: ${undeliveredCount}` : ''}
              {lastSentShot
                ? ` · Last: ${lastSentShot.speedKmh.toFixed(1)} km/h / ${lastSentShot.spinRps.toFixed(1)} rps`
                : ''}
            </p>
          </div>
        </div>
      </section>
    </main>
  );
}
