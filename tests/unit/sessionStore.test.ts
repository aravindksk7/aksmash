import { describe, it, expect } from 'vitest';
import {
  computeSessionStats,
  evaluateDrillTarget,
  exportSessionCsv,
  exportSessionJson,
  formatVoiceCallout,
} from '../../src/core/sessionStore';
import type { DrillTarget, ShotTelemetry } from '../../src/core/types';

const shots: ShotTelemetry[] = [
  {
    id: '1',
    timestampMs: 1000,
    speedKmh: 70,
    speedMph: 43.5,
    spinRps: 90,
    spinAxisDeg: -8,
    spinType: 'topspin',
    powerScore: 72,
    spinEffect: 68,
    energyMj: 510,
    launchAngleDeg: 5,
    netClearanceCm: 14,
    confidence: 0.92,
    fps: 240,
    source: 'native-ble',
  },
  {
    id: '2',
    timestampMs: 2000,
    speedKmh: 90,
    speedMph: 55.9,
    spinRps: 50,
    spinAxisDeg: 170,
    spinType: 'backspin',
    powerScore: 80,
    spinEffect: 52,
    energyMj: 700,
    launchAngleDeg: 2,
    netClearanceCm: 8,
    confidence: 0.88,
    fps: 240,
    source: 'web-simulator',
  },
];

describe('Session store, drill evaluator, export & voice callouts (AKS-6)', () => {
  it('computes accurate session averages, peaks, and spin distribution', () => {
    const empty = computeSessionStats([]);
    expect(empty.count).toBe(0);
    expect(empty.avgSpeedKmh).toBe(0);

    const stats = computeSessionStats(shots);
    expect(stats.count).toBe(2);
    expect(stats.avgSpeedKmh).toBeCloseTo(80, 1);
    expect(stats.maxSpeedKmh).toBe(90);
    expect(stats.avgSpinRps).toBeCloseTo(70, 1);
    expect(stats.maxSpinRps).toBe(90);
    expect(stats.avgPowerScore).toBeCloseTo(76, 1);
    expect(stats.maxPowerScore).toBe(80);
    expect(stats.topspinCount).toBe(1);
    expect(stats.backspinCount).toBe(1);
  });

  it('evaluates drill target pass/fail with clear failure reasons', () => {
    const target: DrillTarget = {
      enabled: true,
      minSpeedKmh: 65,
      minSpinRps: 80,
      requiredSpinType: 'topspin',
    };
    const pass = evaluateDrillTarget(shots[0], target);
    expect(pass.passed).toBe(true);
    expect(pass.reasons).toHaveLength(0);

    const fail = evaluateDrillTarget(shots[1], target);
    expect(fail.passed).toBe(false);
    expect(fail.reasons.length).toBeGreaterThanOrEqual(2);
  });

  it('exports valid CSV and JSON payloads for club coaching review', () => {
    const csv = exportSessionCsv(shots);
    const lines = csv.trim().split('\n');
    expect(lines.length).toBe(3); // header + 2 rows
    expect(lines[0]).toContain('speedKmh');
    expect(lines[1]).toContain('topspin');

    const json = exportSessionJson(shots);
    const parsed = JSON.parse(json);
    expect(parsed.app).toBe('AKSmash');
    expect(parsed.shots).toHaveLength(2);
    expect(parsed.stats.maxSpeedKmh).toBe(90);
  });

  it('exports how good each speed is, where it was taken, and power in km/h', () => {
    const rated = { ...shots[0], speedQuality: 'high' as const, speedAtNet: true, speedConfidence: 0.91, powerKmh: 110.7 };
    const [header, first, old] = exportSessionCsv([rated, shots[1]]).split('\n').map((l) => l.split(','));
    const column = (row: string[], name: string) => row[header.indexOf(name)];
    expect(['speedQuality', 'speedAtNet', 'speedConfidence', 'powerKmh'].map((n) => column(first, n))).toEqual(['high', 'true', '0.91', '110.7']);
    // Shots saved by an older version: blank where nothing is known, but power can still be worked out.
    expect(['speedQuality', 'speedAtNet', 'speedConfidence'].map((n) => column(old, n))).toEqual(['', '', '']);
    expect(Number(column(old, 'powerKmh'))).toBeCloseTo(90 + 3.6 * 2 * Math.PI * 50 * 0.02, 1);
    expect(old).toHaveLength(header.length);

    const [a, b] = JSON.parse(exportSessionJson([rated, shots[1]])).shots;
    expect(a).toMatchObject({ speedQuality: 'high', speedAtNet: true, powerKmh: 110.7 });
    expect(b.powerKmh).toBeCloseTo(112.6, 1);
  });

  it('formats crisp spoken audio callouts in km/h and mph', () => {
    expect(formatVoiceCallout(shots[0], 'kmh')).toContain('70 kilometers per hour');
    expect(formatVoiceCallout(shots[0], 'kmh')).toContain('90 revs');
    expect(formatVoiceCallout(shots[0], 'mph')).toContain('44 miles per hour');
  });

  it('leaves shots without a spin reading out of spin statistics and callouts', () => {
    const measured = { ...shots[0], spinRps: 80, spinType: 'topspin' as const, confidence: 0.9 };
    const plain = { ...shots[0], spinRps: 0, spinType: 'no-spin' as const, confidence: 0 };
    const stats = computeSessionStats([measured, plain]);
    expect(stats.avgSpinRps).toBe(80);
    expect(stats.noSpinCount).toBe(0);
    expect(formatVoiceCallout(plain, 'kmh')).not.toMatch(/spin|revs/);
  });
});
