import { computePowerMetrics, spinIsReadable } from './ballPhysics';
import type { DrillEvaluation, DrillTarget, SessionStats, ShotTelemetry, SpeedUnit } from './types';

/**
 * Confidence 0 means spin was not measured (plain ball, low frame rate), not that it was zero. A low
 * confidence means the estimate is noise: dotless balls read 0-120 rps at random with confidence up to 0.34.
 */
export function hasSpinReading(shot: ShotTelemetry): boolean {
  return spinIsReadable(shot.confidence);
}

/** Power in km/h. Shots saved by an older version do not have it, but it follows from their speed and spin. */
export function powerKmhOf(shot: ShotTelemetry): number {
  return shot.powerKmh ?? computePowerMetrics(shot.speedKmh / 3.6, hasSpinReading(shot) ? shot.spinRps : null).powerKmh;
}

export function computeSessionStats(shots: ShotTelemetry[]): SessionStats {
  if (shots.length === 0) {
    return {
      count: 0,
      avgSpeedKmh: 0,
      maxSpeedKmh: 0,
      avgSpinRps: 0,
      maxSpinRps: 0,
      avgPowerScore: 0,
      maxPowerScore: 0,
      topspinCount: 0,
      backspinCount: 0,
      sidespinCount: 0,
      mixedCount: 0,
      noSpinCount: 0,
    };
  }

  let sumSpeed = 0;
  let maxSpeed = 0;
  let sumSpin = 0;
  let spinReadings = 0;
  let maxSpin = 0;
  let sumPower = 0;
  let maxPower = 0;
  let topspinCount = 0;
  let backspinCount = 0;
  let sidespinCount = 0;
  let mixedCount = 0;
  let noSpinCount = 0;

  for (const s of shots) {
    sumSpeed += s.speedKmh;
    if (s.speedKmh > maxSpeed) maxSpeed = s.speedKmh;
    sumPower += s.powerScore;
    if (s.powerScore > maxPower) maxPower = s.powerScore;

    if (!hasSpinReading(s)) continue;
    spinReadings++;
    sumSpin += s.spinRps;
    if (s.spinRps > maxSpin) maxSpin = s.spinRps;
    switch (s.spinType) {
      case 'topspin':
        topspinCount++;
        break;
      case 'backspin':
        backspinCount++;
        break;
      case 'sidespin':
        sidespinCount++;
        break;
      case 'mixed':
        mixedCount++;
        break;
      case 'no-spin':
        noSpinCount++;
        break;
    }
  }

  const n = shots.length;
  return {
    count: n,
    avgSpeedKmh: Number((sumSpeed / n).toFixed(1)),
    maxSpeedKmh: Number(maxSpeed.toFixed(1)),
    avgSpinRps: Number((sumSpin / Math.max(1, spinReadings)).toFixed(1)),
    maxSpinRps: Number(maxSpin.toFixed(1)),
    avgPowerScore: Number((sumPower / n).toFixed(1)),
    maxPowerScore: Number(maxPower.toFixed(1)),
    topspinCount,
    backspinCount,
    sidespinCount,
    mixedCount,
    noSpinCount,
  };
}

export function evaluateDrillTarget(shot: ShotTelemetry, target: DrillTarget): DrillEvaluation {
  if (!target.enabled) {
    return { passed: true, reasons: [] };
  }

  const reasons: string[] = [];
  if (shot.speedKmh < target.minSpeedKmh) {
    reasons.push(`Speed ${shot.speedKmh.toFixed(1)} km/h below target ${target.minSpeedKmh} km/h`);
  }
  const spinTargeted = target.minSpinRps > 0 || target.requiredSpinType !== 'any';
  if (spinTargeted && !hasSpinReading(shot)) {
    const tooSlow = reasons.length > 0;
    return {
      passed: tooSlow ? false : null,
      reasons: [...reasons, 'Spin not readable, so the spin target cannot be checked'],
    };
  }
  if (shot.spinRps < target.minSpinRps) {
    reasons.push(`Spin ${shot.spinRps.toFixed(1)} rps below target ${target.minSpinRps} rps`);
  }
  if (target.requiredSpinType !== 'any' && shot.spinType !== target.requiredSpinType) {
    reasons.push(`Spin type ${shot.spinType} does not match target ${target.requiredSpinType}`);
  }

  return {
    passed: reasons.length === 0,
    reasons,
  };
}

export function exportSessionCsv(shots: ShotTelemetry[]): string {
  const header = [
    'id',
    'timestampMs',
    'speedKmh',
    'speedMph',
    'spinRps',
    'spinAxisDeg',
    'spinType',
    'powerScore',
    'spinEffect',
    'energyMj',
    'launchAngleDeg',
    'netClearanceCm',
    'confidence',
    'fps',
    'source',
    'shotKind',
    'speedQuality',
    'speedAtNet',
    'speedConfidence',
    'powerKmh',
  ].join(',');

  const rows = shots.map((s) =>
    [
      s.id,
      s.timestampMs,
      s.speedKmh,
      s.speedMph,
      s.spinRps,
      s.spinAxisDeg,
      s.spinType,
      s.powerScore,
      s.spinEffect,
      s.energyMj,
      s.launchAngleDeg,
      s.netClearanceCm,
      s.confidence,
      s.fps,
      s.source,
      s.shotKind ?? 'unknown',
      s.speedQuality ?? '',
      s.speedAtNet ?? '',
      s.speedConfidence ?? '',
      powerKmhOf(s),
    ].join(',')
  );

  return [header, ...rows].join('\n');
}

export function exportSessionJson(shots: ShotTelemetry[]): string {
  return JSON.stringify(
    {
      app: 'AKSmash',
      exportedAt: new Date().toISOString(),
      stats: computeSessionStats(shots),
      shots: shots.map((s) => ({ ...s, powerKmh: powerKmhOf(s) })),
    },
    null,
    2
  );
}

export function formatVoiceCallout(shot: ShotTelemetry, unit: SpeedUnit): string {
  const speedVal = Math.round(unit === 'kmh' ? shot.speedKmh : shot.speedMph);
  const unitText = unit === 'kmh' ? 'kilometers per hour' : 'miles per hour';
  if (!hasSpinReading(shot)) return `${speedVal} ${unitText}`;
  const spinVal = Math.round(shot.spinRps);
  const powerVal = Math.round(shot.powerScore);
  return `${speedVal} ${unitText}, ${spinVal} revs ${shot.spinType}, power ${powerVal}`;
}
