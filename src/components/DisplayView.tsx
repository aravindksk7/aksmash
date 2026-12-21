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
  powerKmhOf,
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
import { loadJson, saveJson } from '../core/storage';
import { SPEED_QUALITY } from './speedQuality';
import { SpinAxisDial } from './SpinAxisDial';

type PowerUnit = 'index' | 'kmh';
const POWER_UNIT_KEY = 'aksmash.powerUnit';
const POWER_UNITS: Array<[PowerUnit, string]> = [['index', 'Index'], ['kmh', 'km/h']];
const isPowerUnit = (v: unknown): v is PowerUnit => POWER_UNITS.some(([id]) => id === v);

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

/** Small iOS toolbar control: subtle fill, coloured glyph/label. */
const TOOLBAR_BTN =
  'flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-[11px] bg-[var(--color-fill-secondary)] px-3 text-[13px] font-semibold transition hover:bg-[var(--color-fill-tertiary)]';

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
  const [powerUnit, setPowerUnit] = useState<PowerUnit>(() => loadJson(POWER_UNIT_KEY, isPowerUnit, 'index'));
  const choosePowerUnit = (unit: PowerUnit) => {
    setPowerUnit(unit);
    saveJson(POWER_UNIT_KEY, unit);
  };
  const powerOf = (shot: ShotTelemetry) => (powerUnit === 'kmh' ? powerKmhOf(shot) : shot.powerScore).toFixed(1);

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
    <main className="mx-auto flex max-w-7xl flex-col gap-5 px-4 py-5 pb-[max(env(safe-area-inset-bottom),1.25rem)]">
      {/* BLE & remote control bar */}
      <section className="arena-card flex flex-wrap items-center justify-between gap-3 rounded-[16px] px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          {bleState !== 'connected' && bleState !== 'connecting' ? (
            <button
              type="button"
              onClick={onScan}
              data-testid="ble-scan-btn"
              className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[11px] bg-[#007AFF] px-4 text-[15px] font-semibold text-white transition hover:bg-[#0062CC] focus-visible:outline-2 focus-visible:outline-[#007AFF]"
            >
              <Bluetooth className="h-4 w-4" aria-hidden="true" />
              {bleState === 'scanning' ? 'Scanning…' : 'Scan for iPhone Camera'}
            </button>
          ) : (
            <button
              type="button"
              onClick={onDisconnect}
              data-testid="ble-disconnect-btn"
              className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[11px] bg-[var(--color-fill-secondary)] px-4 text-[15px] font-semibold text-[var(--color-text-primary)] transition hover:bg-[var(--color-fill-tertiary)]"
            >
              <BluetoothOff className="h-4 w-4 text-[var(--color-brand-red)]" aria-hidden="true" />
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
                className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[11px] bg-[#34C759]/15 px-3 text-[15px] font-semibold text-[#248A3D] transition hover:bg-[#34C759]/25"
              >
                Connect {dev.name} ({dev.rssi} dBm)
              </button>
            ))}

          {cameraStatus && (
            <span
              data-testid="camera-status"
              className={`rounded-full px-2.5 py-1 text-[13px] font-semibold ${
                cameraStatus.trackingState === 'error'
                  ? 'bg-[#FF3B30]/15 text-[#D70015]'
                  : cameraStatus.capturing
                    ? 'bg-[#34C759]/15 text-[#248A3D]'
                    : 'bg-[var(--color-fill-secondary)] text-[var(--color-text-secondary)]'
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

          {cameraStatus?.flickerDetected && (
            <span
              data-testid="camera-flicker"
              className="rounded-full bg-[#FF9500]/15 px-2.5 py-1 text-[13px] font-semibold text-[#8A4B00]"
            >
              Lights flicker: spin is harder to read
            </span>
          )}

          {bleErrors > 0 && (
            <span className="rounded-full bg-[#FF3B30]/15 px-2.5 py-1 text-[13px] font-semibold text-[#D70015]">
              CRC Drops: {bleErrors}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onSendCommand('START_CAPTURE')}
            data-testid="remote-start-btn"
            className={`${TOOLBAR_BTN} text-[#248A3D]`}
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            Remote Start
          </button>
          <button
            type="button"
            onClick={() => onSendCommand('STOP_CAPTURE')}
            data-testid="remote-stop-btn"
            className={`${TOOLBAR_BTN} text-[#C76E00]`}
          >
            <Square className="h-3.5 w-3.5" aria-hidden="true" />
            Remote Stop
          </button>
          <button
            type="button"
            onClick={handleReset}
            data-testid="reset-session-btn"
            className={`${TOOLBAR_BTN} text-[var(--color-brand-red)]`}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Reset Session
          </button>
          <button
            type="button"
            onClick={onToggleVoice}
            data-testid="voice-toggle-btn"
            aria-pressed={voiceEnabled}
            className={`flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-[11px] px-3 text-[13px] font-semibold transition ${
              voiceEnabled
                ? 'bg-[#007AFF]/15 text-[#007AFF]'
                : 'bg-[var(--color-fill-secondary)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
            }`}
          >
            {voiceEnabled ? <Volume2 className="h-4 w-4" aria-hidden="true" /> : <VolumeX className="h-4 w-4" aria-hidden="true" />}
            Voice {voiceEnabled ? 'On' : 'Off'}
          </button>
        </div>
      </section>

      {/* Giant across-the-table live hero cards */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-label="Live shot metrics">
        {/* SPEED */}
        <article
          className="@container flex flex-col justify-between rounded-[22px] bg-[linear-gradient(145deg,#D42A1E_0%,#B0102E_100%)] p-6 text-white shadow-[0_14px_34px_-14px_rgba(255,45,85,0.65)]"
          data-testid="hero-speed-card"
        >
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-semibold uppercase tracking-wide text-white" data-testid="hero-speed-label">
              {latestShot?.speedAtNet ? 'Speed at net' : 'Speed'}
            </span>
            <span className="flex items-center gap-2 text-[13px] font-medium text-white">
              {latestShot?.speedQuality && (
                <span
                  data-testid="speed-quality"
                  aria-label={`Speed quality: ${SPEED_QUALITY[latestShot.speedQuality].label}`}
                  className={`rounded-full px-2 py-0.5 text-[12px] font-semibold ${SPEED_QUALITY[latestShot.speedQuality].pill}`}
                >
                  {SPEED_QUALITY[latestShot.speedQuality].label}
                </span>
              )}
              {unitLabel}
            </span>
          </div>
          <div className="font-display tabular-nums my-2 overflow-hidden text-ellipsis text-[clamp(2.75rem,22cqi,5.5rem)] font-bold leading-none tracking-tight" data-testid="hero-speed-value">
            {latestShot ? displaySpeed.toFixed(1) : '--'}
          </div>
          <div className="flex items-center justify-between border-t border-white/25 pt-3 text-[13px] text-white tabular-nums">
            <span>Avg: <strong className="font-semibold text-white">{stats.count ? avgSpeed.toFixed(1) : '--'}</strong></span>
            <span>Peak: <strong className="font-semibold text-white">{stats.count ? maxSpeed.toFixed(1) : '--'}</strong></span>
          </div>
        </article>

        {/* SPIN */}
        <article
          className="@container flex flex-col justify-between rounded-[22px] bg-[linear-gradient(145deg,#0A6BD6_0%,#0A48B0_100%)] p-6 text-white shadow-[0_14px_34px_-14px_rgba(10,96,224,0.6)]"
          data-testid="hero-spin-card"
        >
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-semibold uppercase tracking-wide text-white">Spin Rate</span>
            <span className="text-[13px] font-medium text-white">
              {latestShot && !spinKnown ? 'Not readable' : 'rps'}
            </span>
          </div>
          <div className="font-display tabular-nums my-2 overflow-hidden text-ellipsis text-[clamp(2.75rem,22cqi,5.5rem)] font-bold leading-none tracking-tight" data-testid="hero-spin-value">
            {spinKnown ? latestShot.spinRps.toFixed(1) : '--'}
          </div>
          <div className="flex items-center justify-between border-t border-white/25 pt-3 text-[13px] text-white tabular-nums">
            <span>Avg: <strong className="font-semibold text-white">{stats.count ? stats.avgSpinRps.toFixed(1) : '--'}</strong></span>
            <span>Peak: <strong className="font-semibold text-white">{stats.count ? stats.maxSpinRps.toFixed(1) : '--'}</strong></span>
          </div>
        </article>

        {/* POWER */}
        <article
          className="@container flex flex-col justify-between rounded-[22px] bg-[linear-gradient(145deg,#C25700_0%,#9E4400_100%)] p-6 text-white shadow-[0_14px_34px_-14px_rgba(255,122,0,0.6)]"
          data-testid="hero-power-card"
        >
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-semibold uppercase tracking-wide text-white">Power</span>
            {latestShot && !spinKnown ? (
              <span className="text-[13px] font-medium text-white">Speed only</span>
            ) : (
              <Zap className="h-4 w-4 text-white" aria-hidden="true" />
            )}
          </div>
          <div className="font-display tabular-nums my-2 overflow-hidden text-ellipsis text-[clamp(2.75rem,22cqi,5.5rem)] font-bold leading-none tracking-tight" data-testid="hero-power-value">
            {latestShot ? powerOf(latestShot) : '--'}
          </div>
          <div role="radiogroup" aria-label="Show power as" className="mb-3 flex rounded-[10px] bg-black/20 p-0.5">
            {POWER_UNITS.map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={powerUnit === id}
                data-testid={`power-unit-${id}`}
                onClick={() => choosePowerUnit(id)}
                className={`min-h-[44px] flex-1 cursor-pointer rounded-[8px] text-[13px] font-semibold transition focus-visible:outline-2 focus-visible:outline-white ${
                  powerUnit === id ? 'bg-white text-[#8A3B00]' : 'text-white hover:bg-white/10'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex items-center justify-between border-t border-white/25 pt-3 text-[13px] text-white tabular-nums">
            <span>Spin Eff: <strong className="font-semibold text-white">{spinKnown ? latestShot.spinEffect.toFixed(0) : '--'}</strong></span>
            <span>Energy: <strong className="font-semibold text-white">{latestShot ? `${latestShot.energyMj.toFixed(0)} mJ` : '--'}</strong></span>
          </div>
        </article>

        {/* SPIN AXIS DIAL */}
        <article className="flex flex-col items-center justify-center rounded-[22px] border border-[#5856D6]/15 bg-[linear-gradient(160deg,#F4F3FF_0%,#FFFFFF_60%)] p-4 shadow-[0_8px_24px_-14px_rgba(88,86,214,0.35)]">
          <SpinAxisDial
            spinAxisDeg={latestShot?.spinAxisDeg ?? 0}
            spinRps={latestShot?.spinRps ?? 0}
            spinType={latestShot?.spinType ?? 'no-spin'}
            readable={latestShot === null || spinKnown}
            size={148}
          />
          {latestShot && (
            <div className="mt-2 flex w-full justify-between border-t border-[var(--color-separator)] pt-2 text-[12px] text-[var(--color-text-secondary)] tabular-nums">
              <span>Net: <strong className="font-semibold text-[var(--color-text-primary)]">{latestShot.netClearanceCm === 0 ? '--' : `${latestShot.netClearanceCm.toFixed(1)} cm`}</strong></span>
              <span>Arc: <strong className="font-semibold text-[var(--color-text-primary)]">{latestShot.launchAngleDeg.toFixed(1)}°</strong></span>
              <span>Confidence: <strong className="font-semibold text-[var(--color-text-primary)]">{Math.round(latestShot.confidence * 100)}%</strong></span>
            </div>
          )}
        </article>
      </section>

      {/* Drill target + quick simulator */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="arena-card rounded-[16px] p-4 lg:col-span-2">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Target className="h-4 w-4 text-[#34C759]" aria-hidden="true" />
              <h2 className="font-display text-[17px] font-semibold tracking-tight text-[var(--color-text-primary)]">
                Club Drill Target
              </h2>
              <label className="ml-2 flex cursor-pointer items-center gap-1.5 text-[13px] font-medium text-[var(--color-text-secondary)]">
                <input
                  type="checkbox"
                  checked={drillTarget.enabled}
                  onChange={(e) => onChangeDrillTarget({ ...drillTarget, enabled: e.target.checked })}
                  data-testid="drill-enable-checkbox"
                  className="h-4 w-4 rounded accent-[#34C759]"
                />
                Active
              </label>
            </div>
            <div className="flex items-center gap-2">
              <span
                data-testid="drill-streak-badge"
                className="inline-flex items-center gap-1 rounded-full bg-[#FF9500]/15 px-3 py-1 text-[13px] font-semibold text-[#C76E00] tabular-nums"
              >
                <Flame className="h-3.5 w-3.5" aria-hidden="true" />
                Streak: {streak}
              </span>
              {drillTarget.enabled && drillEval && (
                <span
                  data-testid="drill-status-badge"
                  className={`rounded-full px-3 py-1 text-[13px] font-semibold ${
                    drillEval.passed === null
                      ? 'bg-[var(--color-fill-secondary)] text-[var(--color-text-secondary)]'
                      : drillEval.passed
                        ? 'bg-[#34C759]/15 text-[#248A3D]'
                        : 'bg-[#FF3B30]/15 text-[#D70015]'
                  }`}
                >
                  {drillEval.passed === null ? 'Not checked' : drillEval.passed ? 'Target hit' : 'Miss'}
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="flex flex-col gap-1.5 text-[13px] font-medium text-[var(--color-text-secondary)]">
              <span>Min Speed (km/h)</span>
              <input
                type="number"
                min={0}
                max={140}
                value={drillTarget.minSpeedKmh}
                onChange={(e) => onChangeDrillTarget({ ...drillTarget, minSpeedKmh: Number(e.target.value) })}
                data-testid="drill-min-speed"
                className="min-h-[44px] rounded-[10px] border border-[var(--color-separator)] bg-white px-3 text-[15px] font-medium text-[var(--color-text-primary)] tabular-nums"
              />
            </label>
            <label className="flex flex-col gap-1.5 text-[13px] font-medium text-[var(--color-text-secondary)]">
              <span>Min Spin (rps)</span>
              <input
                type="number"
                min={0}
                max={180}
                value={drillTarget.minSpinRps}
                onChange={(e) => onChangeDrillTarget({ ...drillTarget, minSpinRps: Number(e.target.value) })}
                data-testid="drill-min-spin"
                className="min-h-[44px] rounded-[10px] border border-[var(--color-separator)] bg-white px-3 text-[15px] font-medium text-[var(--color-text-primary)] tabular-nums"
              />
            </label>
            <label className="flex flex-col gap-1.5 text-[13px] font-medium text-[var(--color-text-secondary)]">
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
                className="min-h-[44px] rounded-[10px] border border-[var(--color-separator)] bg-white px-3 text-[15px] font-medium text-[var(--color-text-primary)]"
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
            <p className={`mt-2 text-[13px] ${drillEval.passed === null ? 'text-[var(--color-text-secondary)]' : 'text-[#D70015]'}`}>{drillEval.reasons.join(' · ')}</p>
          )}
        </div>

        {/* Quick simulate */}
        <div className="arena-card flex flex-col justify-between rounded-[16px] p-4">
          <h2 className="ios-section-header mb-2">Quick simulate shot</h2>
          <div className="grid grid-cols-2 gap-2">
            {quickPresets.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => onInjectShot(generateSimulatedShot(p.id))}
                data-testid={`sim-shot-${p.id}`}
                className="min-h-[44px] cursor-pointer rounded-[10px] bg-[var(--color-fill-secondary)] px-2.5 text-[13px] font-semibold text-[var(--color-text-primary)] transition hover:bg-[var(--color-fill-tertiary)]"
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Session history & export */}
      <section className="arena-card rounded-[16px] p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-[20px] font-semibold tracking-tight text-[var(--color-text-primary)]">
              Session Shot Log ({stats.count})
            </h2>
            {exportNote && <p className="text-[13px] text-[#248A3D]" data-testid="export-status">{exportNote}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={shots.length === 0}
              onClick={() => void exportSession('csv')}
              data-testid="export-csv-btn"
              className="flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-[10px] bg-[var(--color-fill-secondary)] px-3 text-[13px] font-semibold text-[var(--color-text-primary)] transition hover:bg-[var(--color-fill-tertiary)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Export CSV
            </button>
            <button
              type="button"
              disabled={shots.length === 0}
              onClick={() => void exportSession('json')}
              data-testid="export-json-btn"
              className="flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-[10px] bg-[var(--color-fill-secondary)] px-3 text-[13px] font-semibold text-[var(--color-text-primary)] transition hover:bg-[var(--color-fill-tertiary)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <FileJson className="h-3.5 w-3.5" aria-hidden="true" />
              Export JSON
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-[15px]" data-testid="shot-history-table">
            <thead>
              <tr className="ios-section-header border-b border-[var(--color-separator)] text-left">
                <th className="py-2 pr-3 font-normal">#</th>
                  <th className="py-2 pr-3 font-normal">Shot</th>
                <th className="py-2 pr-3 font-normal">Speed ({unitLabel})</th>
                <th className="py-2 pr-3 font-normal">Spin (rps)</th>
                <th className="py-2 pr-3 font-normal">Type / Axis</th>
                <th className="py-2 pr-3 font-normal">Power{powerUnit === 'kmh' ? ' (km/h)' : ''}</th>
                <th className="py-2 pr-3 font-normal">Net Clear</th>
                <th className="py-2 font-normal">Source</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--color-separator)] tabular-nums">
              {shots.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-[var(--color-text-secondary)]">
                    Waiting for shots from iPhone Camera or click a Quick Simulate Shot button above.
                  </td>
                </tr>
              ) : (
                shots.slice(0, HISTORY_ROWS).map((shot, idx) => (
                  <tr key={shot.id} className={idx === 0 ? 'bg-[var(--color-fill-tertiary)]' : ''}>
                    <td className="py-2 pr-3 text-[var(--color-text-secondary)]">{shots.length - idx}</td>
                    <td className="py-2 pr-3 capitalize text-[var(--color-text-primary)]" data-testid="shot-kind">
                      {shot.shotKind && shot.shotKind !== 'unknown' ? shot.shotKind : '--'}
                    </td>
                    <td className="py-2 pr-3 font-semibold text-[var(--color-text-primary)]">
                      {(speedUnit === 'kmh' ? shot.speedKmh : shot.speedMph).toFixed(1)}
                      {(shot.speedQuality || shot.speedAtNet) && (
                        <span className="ml-1.5 text-[12px] font-normal text-[var(--color-text-secondary)]">
                          {[shot.speedQuality && SPEED_QUALITY[shot.speedQuality].label, shot.speedAtNet && 'at net'].filter(Boolean).join(', ')}
                        </span>
                      )}
                    </td>
                    <td className="py-2 pr-3 font-semibold text-[#007AFF]">{hasSpinReading(shot) ? shot.spinRps.toFixed(1) : '--'}</td>
                    <td className="py-2 pr-3 capitalize text-[var(--color-text-primary)]">
                      {hasSpinReading(shot) ? (
                        <>
                          {shot.spinType} <span className="text-[var(--color-text-secondary)]">({shot.spinAxisDeg.toFixed(0)}°)</span>
                        </>
                      ) : (
                        'Not measured'
                      )}
                    </td>
                    <td className="py-2 pr-3 font-semibold text-[#C76E00]">{powerOf(shot)}</td>
                    <td className="py-2 pr-3 text-[var(--color-text-secondary)]">{shot.netClearanceCm === 0 ? '--' : `${shot.netClearanceCm.toFixed(1)} cm`}</td>
                    <td className="py-2 text-[13px] text-[var(--color-text-secondary)]">{shot.source}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          {shots.length > HISTORY_ROWS && (
            <p className="pt-2 text-[13px] text-[var(--color-text-secondary)]">
              Showing the latest {HISTORY_ROWS}. Statistics and exports include all {shots.length}.
            </p>
          )}
        </div>
      </section>
    </main>
  );
}
