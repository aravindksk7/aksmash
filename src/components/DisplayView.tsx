import { useMemo, useState } from 'react';
import {
  Bluetooth,
  BluetoothOff,
  Download,
  FileJson,
  Flame,
  Play,
  RotateCcw,
  Square,
  Target,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import {
  computeSessionStats,
  evaluateDrillTarget,
  exportSessionCsv,
  exportSessionJson,
  hasSpinReading,
} from '../core/sessionStore';
import { generateSimulatedShot, type ShotPreset } from '../core/ballSimulator';
import type {
  BleConnectionState,
  DrillTarget,
  RemoteCommand,
  SensorStatus,
  ShotTelemetry,
  SpeedUnit,
  SpinType,
} from '../core/types';
import { exportTextFile } from '../native/exportFile';
import type { DiscoveredBleDevice } from '../native/aksmashBridge';
import { SpinAxisDial } from './SpinAxisDial';

type DisplayViewProps = {
  shots: ShotTelemetry[];
  latestShot: ShotTelemetry | null;
  speedUnit: SpeedUnit;
  bleState: BleConnectionState;
  discoveredDevices: DiscoveredBleDevice[];
  peerName: string | null;
  bleErrors: number;
  cameraStatus: SensorStatus | null;
  voiceEnabled: boolean;
  onToggleVoice: () => void;
  onScan: () => void;
  onConnect: (deviceId: string) => void;
  onDisconnect: () => void;
  onSendCommand: (cmd: RemoteCommand) => void;
  onInjectShot: (shot: ShotTelemetry) => void;
  onClearSession: () => void;
  drillTarget: DrillTarget;
  onChangeDrillTarget: (target: DrillTarget) => void;
  streak: number;
};

const HISTORY_ROWS = 100;

export function DisplayView({
  shots,
  latestShot,
  speedUnit,
  bleState,
  discoveredDevices,
  peerName,
  bleErrors,
  cameraStatus,
  voiceEnabled,
  onToggleVoice,
  onScan,
  onConnect,
  onDisconnect,
  onSendCommand,
  onInjectShot,
  onClearSession,
  drillTarget,
  onChangeDrillTarget,
  streak,
}: DisplayViewProps) {
  const [exportNote, setExportNote] = useState<string | null>(null);

  const stats = useMemo(() => computeSessionStats(shots), [shots]);
  const drillEval = useMemo(
    () => (latestShot ? evaluateDrillTarget(latestShot, drillTarget) : null),
    [latestShot, drillTarget]
  );

  const displaySpeed = latestShot
    ? speedUnit === 'kmh'
      ? latestShot.speedKmh
      : latestShot.speedMph
    : 0;
  const avgSpeed = speedUnit === 'kmh' ? stats.avgSpeedKmh : stats.avgSpeedKmh * 0.621371192;
  const maxSpeed = speedUnit === 'kmh' ? stats.maxSpeedKmh : stats.maxSpeedKmh * 0.621371192;
  const unitLabel = speedUnit === 'kmh' ? 'km/h' : 'mph';

  const exportSession = async (kind: 'csv' | 'json') => {
    const content = kind === 'csv' ? exportSessionCsv(shots) : exportSessionJson(shots);
    const mime = kind === 'csv' ? 'text/csv;charset=utf-8' : 'application/json';
    try {
      const done = await exportTextFile(`aksmash-session-${Date.now()}.${kind}`, content, mime);
      setExportNote(done ? `Exported ${shots.length} shots to ${kind.toUpperCase()}` : 'Export cancelled');
    } catch (err) {
      setExportNote(`Export failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleReset = () => {
    if (shots.length > 0 && !window.confirm(`Delete all ${shots.length} shots on both devices?`)) return;
    onSendCommand('RESET_SESSION');
    onClearSession();
  };

  const spinKnown = latestShot !== null && hasSpinReading(latestShot);

  const quickPresets: Array<{ id: ShotPreset; label: string }> = [
    { id: 'topspin-loop', label: 'Topspin Loop' },
    { id: 'heavy-backspin', label: 'Backspin Chop' },
    { id: 'sidespin-serve', label: 'Sidespin Serve' },
    { id: 'flat-smash', label: 'Flat Smash' },
  ];

  return (
    <main className="mx-auto flex max-w-7xl flex-col gap-5 px-4 py-5">
      {/* Top BLE & Remote Control Bar */}
      <section className="arena-card flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          {bleState !== 'connected' && bleState !== 'connecting' ? (
            <button
              type="button"
              onClick={onScan}
              data-testid="ble-scan-btn"
              className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl bg-cyan-600 px-4 text-sm font-bold text-white transition hover:bg-cyan-500 focus-visible:outline-2 focus-visible:outline-cyan-400"
            >
              <Bluetooth className="h-4 w-4" aria-hidden="true" />
              {bleState === 'scanning' ? 'Scanning…' : 'Scan for iPhone Camera'}
            </button>
          ) : (
            <button
              type="button"
              onClick={onDisconnect}
              data-testid="ble-disconnect-btn"
              className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-slate-600 bg-slate-800 px-4 text-sm font-semibold text-slate-200 transition hover:bg-slate-700"
            >
              <BluetoothOff className="h-4 w-4 text-red-400" aria-hidden="true" />
              {bleState === 'connecting' ? 'Cancel Connecting' : `Disconnect ${peerName ?? 'AKSmash-Cam'}`}
            </button>
          )}

          {bleState !== 'connected' &&
            discoveredDevices.map((dev) => (
              <button
                key={dev.id}
                type="button"
                onClick={() => onConnect(dev.id)}
                data-testid={`ble-connect-${dev.id}`}
                className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-emerald-500/50 bg-emerald-600/20 px-3 text-sm font-semibold text-emerald-200 transition hover:bg-emerald-600/30"
              >
                Connect {dev.name} ({dev.rssi} dBm)
              </button>
            ))}

          {cameraStatus && (
            <span
              data-testid="camera-status"
              className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                cameraStatus.trackingState === 'error'
                  ? 'bg-red-500/15 text-red-300'
                  : cameraStatus.capturing
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : 'bg-slate-800 text-slate-300'
              }`}
            >
              {cameraStatus.trackingState === 'error'
                ? 'Camera error: check the iPhone'
                : cameraStatus.capturing
                  ? cameraStatus.trackingState === 'tracking'
                    ? 'Ball tracked'
                    : `Camera on · ${cameraStatus.actualFps} fps`
                  : 'Camera off'}
            </span>
          )}

          {bleErrors > 0 && (
            <span className="rounded-lg bg-red-500/15 px-2.5 py-1 text-xs font-semibold text-red-300">
              CRC Drops: {bleErrors}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onSendCommand('START_CAPTURE')}
            data-testid="remote-start-btn"
            className="flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 text-xs font-bold uppercase tracking-wider text-emerald-300 transition hover:bg-slate-700"
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            Remote Start
          </button>
          <button
            type="button"
            onClick={() => onSendCommand('STOP_CAPTURE')}
            data-testid="remote-stop-btn"
            className="flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 text-xs font-bold uppercase tracking-wider text-amber-300 transition hover:bg-slate-700"
          >
            <Square className="h-3.5 w-3.5" aria-hidden="true" />
            Remote Stop
          </button>
          <button
            type="button"
            onClick={handleReset}
            data-testid="reset-session-btn"
            className="flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 text-xs font-bold uppercase tracking-wider text-red-300 transition hover:bg-slate-700"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Reset Session
          </button>
          <button
            type="button"
            onClick={onToggleVoice}
            data-testid="voice-toggle-btn"
            aria-pressed={voiceEnabled}
            className={`flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl border px-3 text-xs font-bold uppercase tracking-wider transition ${
              voiceEnabled
                ? 'border-cyan-500/50 bg-cyan-500/20 text-cyan-200'
                : 'border-slate-700 bg-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            {voiceEnabled ? <Volume2 className="h-4 w-4" aria-hidden="true" /> : <VolumeX className="h-4 w-4" aria-hidden="true" />}
            Voice {voiceEnabled ? 'On' : 'Off'}
          </button>
        </div>
      </section>

      {/* Giant Across-the-Table Live Hero Cards */}
      <section className="grid gap-4 lg:grid-cols-4" aria-label="Live shot metrics">
        {/* SPEED */}
        <article className="arena-card arena-glow-red flex flex-col justify-between rounded-3xl p-6" data-testid="hero-speed-card">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-[0.2em] text-red-400">Speed</span>
            <span className="text-xs font-semibold uppercase text-slate-400">{unitLabel}</span>
          </div>
          <div className="font-display tabular-nums my-2 text-7xl font-bold leading-none text-white sm:text-8xl" data-testid="hero-speed-value">
            {latestShot ? displaySpeed.toFixed(1) : '--'}
          </div>
          <div className="flex items-center justify-between border-t border-slate-800 pt-3 text-xs text-slate-400 tabular-nums">
            <span>Avg: <strong className="text-slate-200">{stats.count ? avgSpeed.toFixed(1) : '--'}</strong></span>
            <span>Peak: <strong className="text-red-300">{stats.count ? maxSpeed.toFixed(1) : '--'}</strong></span>
          </div>
        </article>

        {/* SPIN */}
        <article className="arena-card arena-glow-cyan flex flex-col justify-between rounded-3xl p-6" data-testid="hero-spin-card">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-[0.2em] text-cyan-400">Spin Rate</span>
            <span className="text-xs font-semibold uppercase text-slate-400">
              {spinKnown && latestShot.confidence <= 0.5 ? 'rps · uncertain' : 'rps'}
            </span>
          </div>
          <div className="font-display tabular-nums my-2 text-7xl font-bold leading-none text-white sm:text-8xl" data-testid="hero-spin-value">
            {spinKnown ? latestShot.spinRps.toFixed(1) : '--'}
          </div>
          <div className="flex items-center justify-between border-t border-slate-800 pt-3 text-xs text-slate-400 tabular-nums">
            <span>Avg: <strong className="text-slate-200">{stats.count ? stats.avgSpinRps.toFixed(1) : '--'}</strong></span>
            <span>Peak: <strong className="text-cyan-300">{stats.count ? stats.maxSpinRps.toFixed(1) : '--'}</strong></span>
          </div>
        </article>

        {/* POWER */}
        <article className="arena-card arena-glow-gold flex flex-col justify-between rounded-3xl p-6" data-testid="hero-power-card">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-[0.2em] text-amber-400">Power Index</span>
            <Zap className="h-4 w-4 text-amber-400" aria-hidden="true" />
          </div>
          <div className="font-display tabular-nums my-2 text-7xl font-bold leading-none text-white sm:text-8xl" data-testid="hero-power-value">
            {latestShot ? latestShot.powerScore.toFixed(1) : '--'}
          </div>
          <div className="flex items-center justify-between border-t border-slate-800 pt-3 text-xs text-slate-400 tabular-nums">
            <span>Spin Eff: <strong className="text-amber-300">{latestShot ? latestShot.spinEffect.toFixed(0) : '--'}</strong></span>
            <span>Energy: <strong className="text-slate-200">{latestShot ? `${latestShot.energyMj.toFixed(0)} mJ` : '--'}</strong></span>
          </div>
        </article>

        {/* SPIN AXIS DIAL */}
        <article className="arena-card flex flex-col items-center justify-center rounded-3xl p-4">
          <SpinAxisDial
            spinAxisDeg={latestShot?.spinAxisDeg ?? 0}
            spinRps={latestShot?.spinRps ?? 0}
            spinType={latestShot?.spinType ?? 'no-spin'}
            size={148}
          />
          {latestShot && (
            <div className="mt-2 flex w-full justify-between border-t border-slate-800 pt-2 text-[11px] text-slate-400 tabular-nums">
              <span>Net: <strong className="text-slate-200">{latestShot.netClearanceCm === 0 ? '--' : `${latestShot.netClearanceCm.toFixed(1)} cm`}</strong></span>
              <span>Arc: <strong className="text-slate-200">{latestShot.launchAngleDeg.toFixed(1)}°</strong></span>
              <span>{Math.round(latestShot.confidence * 100)}%</span>
            </div>
          )}
        </article>
      </section>

      {/* Drill Target Bar + Quick Simulator Triggers */}
      <section className="grid gap-4 lg:grid-cols-3">
        <div className="arena-card rounded-2xl p-4 lg:col-span-2">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Target className="h-4 w-4 text-emerald-400" aria-hidden="true" />
              <h2 className="font-display text-lg font-bold uppercase tracking-wider text-white">
                Club Drill Target
              </h2>
              <label className="ml-2 flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-slate-300">
                <input
                  type="checkbox"
                  checked={drillTarget.enabled}
                  onChange={(e) => onChangeDrillTarget({ ...drillTarget, enabled: e.target.checked })}
                  data-testid="drill-enable-checkbox"
                  className="h-4 w-4 rounded accent-emerald-500"
                />
                Active
              </label>
            </div>
            <div className="flex items-center gap-2">
              <span
                data-testid="drill-streak-badge"
                className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-3 py-1 text-xs font-bold text-amber-300 tabular-nums"
              >
                <Flame className="h-3.5 w-3.5" aria-hidden="true" />
                Streak: {streak}
              </span>
              {drillTarget.enabled && drillEval && (
                <span
                  data-testid="drill-status-badge"
                  className={`rounded-full px-3 py-1 text-xs font-bold uppercase ${
                    drillEval.passed
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-red-500/20 text-red-300'
                  }`}
                >
                  {drillEval.passed ? 'TARGET HIT' : 'MISS'}
                </span>
              )}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <label className="flex flex-col gap-1 text-xs text-slate-400">
              <span>Min Speed (km/h)</span>
              <input
                type="number"
                min={0}
                max={140}
                value={drillTarget.minSpeedKmh}
                onChange={(e) => onChangeDrillTarget({ ...drillTarget, minSpeedKmh: Number(e.target.value) })}
                data-testid="drill-min-speed"
                className="min-h-[40px] rounded-lg border border-slate-700 bg-slate-900 px-3 text-sm font-semibold text-white tabular-nums"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-slate-400">
              <span>Min Spin (rps)</span>
              <input
                type="number"
                min={0}
                max={180}
                value={drillTarget.minSpinRps}
                onChange={(e) => onChangeDrillTarget({ ...drillTarget, minSpinRps: Number(e.target.value) })}
                data-testid="drill-min-spin"
                className="min-h-[40px] rounded-lg border border-slate-700 bg-slate-900 px-3 text-sm font-semibold text-white tabular-nums"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-slate-400">
              <span>Spin Type</span>
              <select
                value={drillTarget.requiredSpinType}
                onChange={(e) =>
                  onChangeDrillTarget({
                    ...drillTarget,
                    requiredSpinType: e.target.value as SpinType | 'any',
                  })
                }
                data-testid="drill-spin-type"
                className="min-h-[40px] rounded-lg border border-slate-700 bg-slate-900 px-3 text-sm font-semibold text-white"
              >
                <option value="any">Any Spin</option>
                <option value="topspin">Topspin</option>
                <option value="backspin">Backspin</option>
                <option value="sidespin">Sidespin</option>
                <option value="no-spin">No-Spin</option>
              </select>
            </label>
          </div>
          {drillTarget.enabled && drillEval && !drillEval.passed && (
            <p className="mt-2 text-xs text-red-300">{drillEval.reasons.join(' · ')}</p>
          )}
        </div>

        {/* Web Demo Shot Generator */}
        <div className="arena-card flex flex-col justify-between rounded-2xl p-4">
          <h2 className="font-display mb-2 text-lg font-bold uppercase tracking-wider text-slate-200">
            Quick Simulate Shot
          </h2>
          <div className="grid grid-cols-2 gap-2">
            {quickPresets.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => onInjectShot(generateSimulatedShot(p.id))}
                data-testid={`sim-shot-${p.id}`}
                className="min-h-[40px] cursor-pointer rounded-lg border border-slate-700 bg-slate-800/90 px-2.5 text-xs font-semibold text-slate-100 transition hover:border-red-500/60 hover:bg-slate-800"
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Session Shot History & Export */}
      <section className="arena-card rounded-2xl p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-xl font-bold uppercase tracking-wider text-white">
              Session Shot Log ({stats.count})
            </h2>
            {exportNote && <p className="text-xs text-emerald-300" data-testid="export-status">{exportNote}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={shots.length === 0}
              onClick={() => void exportSession('csv')}
              data-testid="export-csv-btn"
              className="flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 text-xs font-bold uppercase text-slate-100 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Export CSV
            </button>
            <button
              type="button"
              disabled={shots.length === 0}
              onClick={() => void exportSession('json')}
              data-testid="export-json-btn"
              className="flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 text-xs font-bold uppercase text-slate-100 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <FileJson className="h-3.5 w-3.5" aria-hidden="true" />
              Export JSON
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm" data-testid="shot-history-table">
            <thead>
              <tr className="border-b border-slate-800 text-xs uppercase tracking-wider text-slate-400">
                <th className="py-2 pr-3">#</th>
                <th className="py-2 pr-3">Speed ({unitLabel})</th>
                <th className="py-2 pr-3">Spin (rps)</th>
                <th className="py-2 pr-3">Type / Axis</th>
                <th className="py-2 pr-3">Power</th>
                <th className="py-2 pr-3">Net Clear</th>
                <th className="py-2">Source</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 tabular-nums">
              {shots.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-400">
                    Waiting for shots from iPhone Camera or click a Quick Simulate Shot button above.
                  </td>
                </tr>
              ) : (
                shots.slice(0, HISTORY_ROWS).map((shot, idx) => (
                  <tr key={shot.id} className={idx === 0 ? 'bg-slate-800/40' : ''}>
                    <td className="py-2 pr-3 text-slate-400">{shots.length - idx}</td>
                    <td className="py-2 pr-3 font-bold text-white">
                      {(speedUnit === 'kmh' ? shot.speedKmh : shot.speedMph).toFixed(1)}
                    </td>
                    <td className="py-2 pr-3 font-bold text-cyan-300">{hasSpinReading(shot) ? shot.spinRps.toFixed(1) : '--'}</td>
                    <td className="py-2 pr-3 capitalize text-slate-200">
                      {hasSpinReading(shot) ? (
                        <>
                          {shot.spinType} <span className="text-slate-400">({shot.spinAxisDeg.toFixed(0)}°)</span>
                        </>
                      ) : (
                        'Not measured'
                      )}
                    </td>
                    <td className="py-2 pr-3 font-bold text-amber-300">{shot.powerScore.toFixed(1)}</td>
                    <td className="py-2 pr-3 text-slate-300">{shot.netClearanceCm === 0 ? '--' : `${shot.netClearanceCm.toFixed(1)} cm`}</td>
                    <td className="py-2 text-xs text-slate-400">{shot.source}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          {shots.length > HISTORY_ROWS && (
            <p className="pt-2 text-xs text-slate-400">
              Showing the latest {HISTORY_ROWS}. Statistics and exports include all {shots.length}.
            </p>
          )}
        </div>
      </section>
    </main>
  );
}
