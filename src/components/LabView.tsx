import { useRef, useState } from 'react';
import {
  CheckCircle2,
  FlaskConical,
  Play,
  Send,
  ShieldAlert,
  Upload,
} from 'lucide-react';
import { computeCalibration } from '../core/calibration';
import { analyzeVideo } from '../core/videoAnalyzer';
import { renderSyntheticBallSequence, generateSimulatedShot } from '../core/ballSimulator';
import { processFrameSequence } from '../core/frameTracker';
import { bytesToHex, decodeShotPacket, encodeShotPacket, hexToBytes } from '../core/bleCodec';
import type { CalibrationProfile, ShotTelemetry } from '../core/types';

type LabViewProps = {
  /** The camera screen's calibration, also used for imported clips. */
  calibration: CalibrationProfile;
  onSendShotToDisplay: (shot: ShotTelemetry) => void;
};

// Same framing as the iPhone: the whole table at 1080p, so the ball is only ~12 px in radius.
const FRAME_W = 1920;
const FRAME_H = 1080;

type AccuracyRun = {
  truthSpeed: number;
  truthSpin: number;
  measured: ShotTelemetry;
  speedErrorPct: number;
  spinErrorPct: number;
  framesAnalyzed: number;
};

export function LabView({ calibration, onSendShotToDisplay }: LabViewProps) {
  const [truthSpeed, setTruthSpeed] = useState(52);
  const [truthSpin, setTruthSpin] = useState(72);
  const [truthAxis, setTruthAxis] = useState(0);
  const [accuracy, setAccuracy] = useState<AccuracyRun | null>(null);
  const [videoNote, setVideoNote] = useState<string | null>(null);
  const [videoShot, setVideoShot] = useState<ShotTelemetry | null>(null);
  const [videoBusy, setVideoBusy] = useState(false);
  const [videoFps, setVideoFps] = useState(240);
  const [videoStart, setVideoStart] = useState(0);

  // BLE 20-byte Packet Inspector
  const [packetHex, setPacketHex] = useState(() => bytesToHex(encodeShotPacket(generateSimulatedShot('topspin-loop'))));
  const [decodeStatus, setDecodeStatus] = useState<{ ok: boolean; text: string; shot?: ShotTelemetry }>({
    ok: true,
    text: 'Valid 20-byte CRC-8 packet ready',
  });

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const runSyntheticVerification = () => {
    const cal = computeCalibration({
      leftEdge: { x: 154, y: 840 },
      netTop: { x: 960, y: 750 },
      rightEdge: { x: 1766, y: 840 },
      frameWidth: FRAME_W,
      frameHeight: FRAME_H,
    });

    const seq = renderSyntheticBallSequence({
      width: FRAME_W,
      height: FRAME_H,
      speedKmh: truthSpeed,
      spinRps: truthSpin,
      spinAxisDeg: truthAxis,
      fps: 240,
      frameCount: 10,
      ballRadiusPx: cal.ballRadiusPx,
      cal,
    });

    // Render middle frame preview onto canvas
    const canvas = previewCanvasRef.current;
    if (canvas && seq.frames.length > 0) {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const mid = seq.frames[Math.floor(seq.frames.length / 2)];
        const img = new ImageData(new Uint8ClampedArray(mid.rgba), mid.width, mid.height);
        ctx.putImageData(img, 0, 0);
      }
    }

    const { samples, shot } = processFrameSequence(seq.frames, cal, 240, 'video-lab');
    if (!shot) return;

    const speedErrorPct = Math.abs(((shot.speedKmh - truthSpeed) / Math.max(1, truthSpeed)) * 100);
    const spinErrorPct =
      truthSpin > 0 ? Math.abs(((shot.spinRps - truthSpin) / truthSpin) * 100) : Math.abs(shot.spinRps);

    setAccuracy({
      truthSpeed,
      truthSpin,
      measured: shot,
      speedErrorPct: Number(speedErrorPct.toFixed(1)),
      spinErrorPct: Number(spinErrorPct.toFixed(1)),
      framesAnalyzed: samples.length,
    });
    setPacketHex(bytesToHex(encodeShotPacket(shot)));
    setDecodeStatus({ ok: true, text: 'Generated from live pixel-tracker output (CRC-8 OK)', shot });
  };

  const handleDecodeHex = (hex: string) => {
    setPacketHex(hex);
    try {
      const bytes = hexToBytes(hex);
      const shot = decodeShotPacket(bytes);
      setDecodeStatus({
        ok: true,
        text: `CRC-8 Valid · ${shot.speedKmh} km/h · ${shot.spinRps} rps (${shot.spinType})`,
        shot,
      });
    } catch (err) {
      setDecodeStatus({
        ok: false,
        text: err instanceof Error ? err.message : 'Invalid packet',
      });
    }
  };

  const handleCorruptByte = () => {
    try {
      const bytes = hexToBytes(packetHex);
      if (bytes.length > 6) {
        bytes[6] ^= 0xff;
        handleDecodeHex(bytesToHex(bytes));
      }
    } catch {
      setDecodeStatus({ ok: false, text: 'Cannot corrupt invalid hex string' });
    }
  };

  const handleVideoFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setVideoBusy(true);
    setVideoShot(null);
    try {
      const { shot, framesRead, ballFrames } = await analyzeVideo(file, {
        fps: videoFps,
        startSec: videoStart,
        calibration,
        onProgress: (done) => setVideoNote(`Analyzing "${file.name}": ${Math.round(done * 100)}%`),
      });
      setVideoShot(shot);
      if (shot) {
        const spin =
          shot.confidence > 0
            ? `${shot.spinRps} rps ${shot.spinType} (${Math.round(shot.confidence * 100)}% confidence)`
            : 'spin not measured';
        setVideoNote(`${shot.speedKmh} km/h · ${spin} from ${ballFrames} frames`);
      } else {
        setVideoNote(
          `No ball flight found in ${framesRead} frames. Check the start time and the calibration on the Camera screen.`
        );
      }
    } catch (err) {
      setVideoNote(err instanceof Error ? err.message : String(err));
    } finally {
      setVideoBusy(false);
    }
  };

  return (
    <main className="mx-auto flex max-w-6xl flex-col gap-5 px-4 py-5">
      <section className="arena-card flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-amber-500/20 text-amber-400">
            <FlaskConical className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="font-display text-2xl font-bold uppercase tracking-wide text-white">
              Physics &amp; Video Lab
            </h1>
            <p className="text-xs text-slate-400">
              End-to-end RGBA pixel tracking verification &amp; 20-byte BLE binary packet inspector
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-xs text-slate-400">
            <span>Captured at</span>
            <select
              value={videoFps}
              onChange={(e) => setVideoFps(Number(e.target.value))}
              data-testid="lab-video-fps"
              className="min-h-[44px] rounded-lg border border-slate-700 bg-slate-900 px-2 text-sm font-semibold text-white"
            >
              <option value={240}>240 fps</option>
              <option value={120}>120 fps</option>
              <option value={60}>60 fps</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-400">
            <span>Start (s)</span>
            <input
              type="number"
              min={0}
              step={0.5}
              value={videoStart}
              onChange={(e) => setVideoStart(Math.max(0, Number(e.target.value)))}
              className="min-h-[44px] w-20 rounded-lg border border-slate-700 bg-slate-900 px-2 text-sm font-semibold text-white tabular-nums"
            />
          </label>
          <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-4 text-xs font-bold uppercase text-slate-100 transition hover:bg-slate-700">
            <Upload className="h-4 w-4 text-cyan-400" aria-hidden="true" />
            {videoBusy ? 'Analyzing…' : 'Analyze 1 s of Video'}
            <input
              type="file"
              accept="video/*"
              disabled={videoBusy}
              onChange={(e) => void handleVideoFile(e)}
              data-testid="lab-video-input"
              className="hidden"
            />
          </label>
        </div>
      </section>

      {videoNote && (
        <div className="rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-4 py-2.5 text-sm text-cyan-200">
          <span data-testid="lab-video-note">{videoNote}</span>
          {videoShot && (
            <button
              type="button"
              onClick={() => onSendShotToDisplay(videoShot)}
              className="ml-3 min-h-[44px] cursor-pointer rounded-lg border border-cyan-500/40 px-3 text-xs font-bold uppercase"
            >
              Send to iPad
            </button>
          )}
        </div>
      )}

      {/* Synthetic Pixel Tracker Benchmark */}
      <section className="grid gap-5 lg:grid-cols-2">
        <div className="arena-card flex flex-col gap-4 rounded-2xl p-4">
          <h2 className="font-display text-lg font-bold uppercase tracking-wider text-white">
            Synthetic 3D Dotted-Ball Runner
          </h2>

          <div className="grid grid-cols-3 gap-3">
            <label className="flex flex-col gap-1 text-xs text-slate-400">
              <span>Speed (km/h)</span>
              <input
                type="number"
                min={20}
                max={100}
                value={truthSpeed}
                onChange={(e) => setTruthSpeed(Number(e.target.value))}
                data-testid="lab-truth-speed"
                className="min-h-[40px] rounded-lg border border-slate-700 bg-slate-900 px-3 text-sm font-semibold text-white tabular-nums"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-slate-400">
              <span>Spin (rps)</span>
              <input
                type="number"
                min={0}
                max={130}
                value={truthSpin}
                onChange={(e) => setTruthSpin(Number(e.target.value))}
                data-testid="lab-truth-spin"
                className="min-h-[40px] rounded-lg border border-slate-700 bg-slate-900 px-3 text-sm font-semibold text-white tabular-nums"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-slate-400">
              <span>Axis (deg)</span>
              <select
                value={truthAxis}
                onChange={(e) => setTruthAxis(Number(e.target.value))}
                data-testid="lab-truth-axis"
                className="min-h-[40px] rounded-lg border border-slate-700 bg-slate-900 px-2 text-xs font-semibold text-white"
              >
                <option value={0}>0° Topspin</option>
                <option value={180}>180° Backspin</option>
                <option value={90}>90° Sidespin</option>
              </select>
            </label>
          </div>

          <canvas
            ref={previewCanvasRef}
            width={FRAME_W}
            height={FRAME_H}
            className="w-full rounded-xl border border-slate-700 bg-[#0D1322]"
          />

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={runSyntheticVerification}
              data-testid="lab-run-btn"
              className="flex min-h-[44px] flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl bg-amber-600 px-4 text-sm font-bold text-white transition hover:bg-amber-500"
            >
              <Play className="h-4 w-4" aria-hidden="true" />
              Run Pixel Tracker
            </button>
            {accuracy && (
              <button
                type="button"
                onClick={() => onSendShotToDisplay(accuracy.measured)}
                data-testid="lab-send-display-btn"
                className="flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl bg-cyan-600 px-4 text-sm font-bold text-white transition hover:bg-cyan-500"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
                Send to iPad
              </button>
            )}
          </div>

          {accuracy && (
            <table className="w-full text-left text-xs tabular-nums" data-testid="lab-accuracy-table">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-1.5">Metric</th>
                  <th className="py-1.5">Ground Truth</th>
                  <th className="py-1.5">Measured</th>
                  <th className="py-1.5">Error</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                <tr>
                  <td className="py-1.5 text-slate-300">Speed</td>
                  <td className="py-1.5 text-white">{accuracy.truthSpeed.toFixed(1)} km/h</td>
                  <td className="py-1.5 text-emerald-300">{accuracy.measured.speedKmh.toFixed(1)} km/h</td>
                  <td className="py-1.5 text-amber-300">{accuracy.speedErrorPct}%</td>
                </tr>
                <tr>
                  <td className="py-1.5 text-slate-300">Spin</td>
                  <td className="py-1.5 text-white">{accuracy.truthSpin.toFixed(1)} rps</td>
                  <td className="py-1.5 text-cyan-300">
                    {accuracy.measured.spinRps.toFixed(1)} rps ({accuracy.measured.spinType})
                  </td>
                  <td className="py-1.5 text-amber-300">{accuracy.spinErrorPct}%</td>
                </tr>
              </tbody>
            </table>
          )}
        </div>

        {/* 20-Byte BLE Packet Inspector */}
        <div className="arena-card flex flex-col gap-4 rounded-2xl p-4">
          <h2 className="font-display text-lg font-bold uppercase tracking-wider text-white">
            20-Byte BLE Packet Hex &amp; CRC-8 Inspector
          </h2>
          <p className="text-xs leading-relaxed text-slate-400">
            Exact Big-Endian payload sent from the iPhone to the iPad, encoded and checked by <code className="text-slate-200">bleCodec.ts</code> on both.
            Flip any byte to verify CRC-8 corruption rejection.
          </p>

          <textarea
            rows={3}
            value={packetHex}
            onChange={(e) => handleDecodeHex(e.target.value)}
            data-testid="ble-hex-input"
            aria-label="20-byte BLE packet hex"
            className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3 font-mono text-sm tracking-wider text-cyan-300"
          />

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleCorruptByte}
              data-testid="ble-corrupt-btn"
              className="flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-600/20 px-3 text-xs font-bold uppercase text-red-200 transition hover:bg-red-600/30"
            >
              <ShieldAlert className="h-4 w-4" aria-hidden="true" />
              Corrupt Byte (Test CRC)
            </button>
            <button
              type="button"
              onClick={() => handleDecodeHex(bytesToHex(encodeShotPacket(generateSimulatedShot('random'))))}
              data-testid="ble-regenerate-btn"
              className="flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 text-xs font-bold uppercase text-slate-200 transition hover:bg-slate-700"
            >
              Generate Fresh Packet
            </button>
          </div>

          <div
            data-testid="ble-decode-status"
            className={`flex items-start gap-2 rounded-xl border p-3 text-sm ${
              decodeStatus.ok
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                : 'border-red-500/40 bg-red-500/10 text-red-200'
            }`}
          >
            {decodeStatus.ok ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <span>{decodeStatus.text}</span>
          </div>
        </div>
      </section>
    </main>
  );
}
