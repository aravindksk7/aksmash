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
import { computeCalibration, ITTF_TABLE_LENGTH_M } from '../core/calibration';
import { generateSimulatedShot, type ShotPreset } from '../core/ballSimulator';
import type {
  BleConnectionState,
  CalibrationProfile,
  Point2D,
  ShotTelemetry,
} from '../core/types';

type CameraViewProps = {
  bleState: BleConnectionState;
  peerName: string | null;
  capturing: boolean;
  lastSentShot: ShotTelemetry | null;
  sentCount: number;
  lastRemoteCommand: string | null;
  onStartAdvertising: () => void;
  onStopAdvertising: () => void;
  onStartCapture: (opts: {
    fps: number;
    shutterDenominator: number;
    calibration: CalibrationProfile;
    ballMarkingsMode: 'spinsight-dotted' | 'standard-plain';
  }) => void;
  onStopCapture: () => void;
  onBroadcastShot: (shot: ShotTelemetry) => void;
  onCalibrationChange: (cal: CalibrationProfile) => void;
};

type CalPointKey = 'leftEdge' | 'netTop' | 'rightEdge';

const FRAME_W = 640;
const FRAME_H = 360;

export function CameraView({
  bleState,
  peerName,
  capturing,
  lastSentShot,
  sentCount,
  lastRemoteCommand,
  onStartAdvertising,
  onStopAdvertising,
  onStartCapture,
  onStopCapture,
  onBroadcastShot,
  onCalibrationChange,
}: CameraViewProps) {
  const [fps, setFps] = useState(240);
  const [shutterDenominator, setShutterDenominator] = useState(2000);
  const [markingsMode, setMarkingsMode] = useState<'spinsight-dotted' | 'standard-plain'>('spinsight-dotted');
  const [activeMarker, setActiveMarker] = useState<CalPointKey | null>(null);
  const [points, setPoints] = useState<{ leftEdge: Point2D; netTop: Point2D; rightEdge: Point2D }>({
    leftEdge: { x: 64, y: 274 },
    netTop: { x: 320, y: 245 },
    rightEdge: { x: 576, y: 274 },
  });
  const [preset, setPreset] = useState<ShotPreset>('topspin-loop');

  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const cal = computeCalibration({
    ...points,
    frameWidth: FRAME_W,
    frameHeight: FRAME_H,
  });

  useEffect(() => {
    onCalibrationChange(cal);
  }, [cal.pixelsPerMeter, cal.tiltAngleRad, cal.isValid, onCalibrationChange]);

  // Draw crisp side-on table calibration overlay
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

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

    // Table surface line
    ctx.strokeStyle = '#38BDF8';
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

    // Dotted ball preview traveling arc
    if (capturing) {
      ctx.strokeStyle = 'rgba(239,68,68,0.6)';
      ctx.setLineDash([6, 6]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(points.leftEdge.x + 25, points.leftEdge.y - 60);
      ctx.quadraticCurveTo(points.netTop.x, points.netTop.y - 80, points.rightEdge.x - 30, points.rightEdge.y - 25);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Draw markers
    const markers: Array<{ key: CalPointKey; p: Point2D; color: string; label: string }> = [
      { key: 'leftEdge', p: points.leftEdge, color: '#EF4444', label: 'L' },
      { key: 'netTop', p: points.netTop, color: '#F59E0B', label: 'NET' },
      { key: 'rightEdge', p: points.rightEdge, color: '#10B981', label: 'R' },
    ];
    for (const m of markers) {
      ctx.fillStyle = m.color;
      ctx.beginPath();
      ctx.arc(m.p.x, m.p.y, activeMarker === m.key ? 12 : 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#090D16';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 10px Barlow, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(m.label, m.p.x, m.p.y - 14);
    }
  }, [points, activeMarker, capturing]);

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!activeMarker) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.round(((e.clientX - rect.left) / rect.width) * FRAME_W);
    const y = Math.round(((e.clientY - rect.top) / rect.height) * FRAME_H);
    setPoints((prev) => ({ ...prev, [activeMarker]: { x, y } }));
    setActiveMarker(null);
  };

  const handleFireTestShot = () => {
    const shot = generateSimulatedShot(preset);
    onBroadcastShot({ ...shot, fps });
  };

  const isAdvertisingOrConnected = bleState === 'advertising' || bleState === 'connected';

  return (
    <main className="mx-auto flex max-w-6xl flex-col gap-5 px-4 py-5">
      {/* Camera Header & BLE Broadcast Controls */}
      <section className="arena-card flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-red-600/20 text-red-400">
            <Camera className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="font-display text-2xl font-bold uppercase tracking-wide text-white">
              iPhone Camera Sensor
            </h1>
            <p className="text-xs text-slate-400">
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
              className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl bg-amber-600 px-4 text-sm font-bold text-white transition hover:bg-amber-500"
            >
              <Radio className="h-4 w-4" aria-hidden="true" />
              Start BLE Advertising
            </button>
          ) : (
            <button
              type="button"
              onClick={onStopAdvertising}
              data-testid="ble-stop-advertise-btn"
              className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/15 px-4 text-sm font-semibold text-amber-200 transition hover:bg-amber-500/25"
            >
              <Radio className="h-4 w-4" aria-hidden="true" />
              {bleState === 'connected' ? `Connected: ${peerName ?? 'iPad'}` : 'Advertising (Stop)'}
            </button>
          )}

          {!capturing ? (
            <button
              type="button"
              onClick={() =>
                onStartCapture({
                  fps,
                  shutterDenominator,
                  calibration: cal,
                  ballMarkingsMode: markingsMode,
                })
              }
              data-testid="start-capture-btn"
              className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl bg-red-600 px-4 text-sm font-bold text-white transition hover:bg-red-500"
            >
              <Camera className="h-4 w-4" aria-hidden="true" />
              Start Capture ({fps} fps)
            </button>
          ) : (
            <button
              type="button"
              onClick={onStopCapture}
              data-testid="stop-capture-btn"
              className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-red-500/50 bg-red-600/20 px-4 text-sm font-bold text-red-200 transition hover:bg-red-600/30"
            >
              <Square className="h-4 w-4" aria-hidden="true" />
              Stop Capture
            </button>
          )}
        </div>
      </section>

      {/* Calibration Viewport + Settings */}
      <section className="grid gap-5 lg:grid-cols-3">
        <div className="arena-card flex flex-col gap-3 rounded-2xl p-4 lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Crosshair className="h-4 w-4 text-cyan-400" aria-hidden="true" />
              <h2 className="font-display text-lg font-bold uppercase tracking-wider text-white">
                3-Point Table Calibration ({ITTF_TABLE_LENGTH_M} m)
              </h2>
            </div>
            <span
              data-testid="calibration-status-badge"
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${
                cal.isValid
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'bg-red-500/20 text-red-300'
              }`}
            >
              {cal.isValid ? (
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <TriangleAlert className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {cal.isValid ? `Valid · ${cal.pixelsPerMeter.toFixed(1)} px/m` : 'Invalid Calibration'}
            </span>
          </div>

          <canvas
            ref={canvasRef}
            width={FRAME_W}
            height={FRAME_H}
            onClick={handleCanvasClick}
            data-testid="calibration-canvas"
            className={`w-full rounded-xl border ${
              activeMarker ? 'cursor-crosshair border-amber-400' : 'border-slate-700'
            }`}
          />

          <div className="flex flex-wrap items-center gap-2">
            {(['leftEdge', 'netTop', 'rightEdge'] as CalPointKey[]).map((key) => {
              const label =
                key === 'leftEdge' ? 'Place Left Edge' : key === 'netTop' ? 'Place Net Top' : 'Place Right Edge';
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setActiveMarker(key)}
                  data-testid={`cal-btn-${key}`}
                  className={`min-h-[40px] cursor-pointer rounded-lg border px-3 text-xs font-bold transition ${
                    activeMarker === key
                      ? 'border-amber-400 bg-amber-500/25 text-amber-200'
                      : 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                  }`}
                >
                  {label}
                </button>
              );
            })}
            <span className="ml-auto text-xs text-slate-400 tabular-nums" data-testid="calibration-metrics">
              Tilt: {((cal.tiltAngleRad * 180) / Math.PI).toFixed(1)}° · Ball r: {cal.ballRadiusPx.toFixed(1)} px
            </span>
          </div>

          {cal.warnings.length > 0 && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-200">
              {cal.warnings.join(' · ')}
            </div>
          )}
        </div>

        {/* Camera Tuning & Test Broadcast */}
        <div className="arena-card flex flex-col gap-4 rounded-2xl p-4">
          <h2 className="font-display text-lg font-bold uppercase tracking-wider text-white">
            Sensor Settings
          </h2>

          <label className="flex flex-col gap-1 text-xs text-slate-300">
            <span>Capture Frame Rate (FPS)</span>
            <select
              value={fps}
              onChange={(e) => setFps(Number(e.target.value))}
              data-testid="camera-fps-select"
              className="min-h-[44px] rounded-xl border border-slate-700 bg-slate-900 px-3 text-sm font-semibold text-white"
            >
              <option value={240}>240 fps (iPhone 15+ Spin Mode)</option>
              <option value={120}>120 fps (Low-Light Club Mode)</option>
              <option value={60}>60 fps (Speed Only Fallback)</option>
            </select>
          </label>

          <label className="flex flex-col gap-1 text-xs text-slate-300">
            <span>Manual Shutter Lock</span>
            <select
              value={shutterDenominator}
              onChange={(e) => setShutterDenominator(Number(e.target.value))}
              data-testid="camera-shutter-select"
              className="min-h-[44px] rounded-xl border border-slate-700 bg-slate-900 px-3 text-sm font-semibold text-white"
            >
              <option value={4000}>1 / 4000 s (Bright LED Arena)</option>
              <option value={2000}>1 / 2000 s (Recommended Club)</option>
              <option value={1000}>1 / 1000 s (Dim Hall)</option>
            </select>
          </label>

          <label className="flex flex-col gap-1 text-xs text-slate-300">
            <span>Ball Markings</span>
            <select
              value={markingsMode}
              onChange={(e) =>
                setMarkingsMode(e.target.value as 'spinsight-dotted' | 'standard-plain')
              }
              data-testid="camera-ball-mode-select"
              className="min-h-[44px] rounded-xl border border-slate-700 bg-slate-900 px-3 text-sm font-semibold text-white"
            >
              <option value="spinsight-dotted">Spinsight Dotted (Speed + Spin)</option>
              <option value="standard-plain">Standard Plain (Speed Only)</option>
            </select>
          </label>

          <div className="mt-auto flex flex-col gap-2 border-t border-slate-800 pt-4">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Test BLE Broadcast
            </h3>
            <select
              value={preset}
              onChange={(e) => setPreset(e.target.value as ShotPreset)}
              data-testid="camera-test-preset"
              className="min-h-[40px] rounded-lg border border-slate-700 bg-slate-900 px-3 text-xs font-semibold text-white"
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
              className="flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl bg-cyan-600 px-4 text-sm font-bold text-white transition hover:bg-cyan-500"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              Broadcast Shot to iPad
            </button>
            <p className="text-xs text-slate-400 tabular-nums" data-testid="camera-sent-count">
              Packets sent: <strong className="text-white">{sentCount}</strong>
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
