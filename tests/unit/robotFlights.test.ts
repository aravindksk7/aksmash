import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fitFlight3D } from '../../src/core/flight3d';
import { findBounces, measuredSegment } from '../../src/core/strokeAnalyzer';
import type { BallFrameSample, CalibrationProfile, CameraModel } from '../../src/core/types';

/**
 * A robot's shots as BallTracker tracked them in two iPhone clips. The camera was worked out from the table's
 * lines, so where the ball bounced its height is known without looking at its size.
 */
type Flights = { camera: CameraModel; ballBelowCameraAtBounceM: number; flights: Array<{ clip: string; samples: BallFrameSample[] }> };
const { camera, ballBelowCameraAtBounceM, flights }: Flights = JSON.parse(readFileSync('tests/fixtures/robot-flights.json', 'utf8'));

/** Heights are given above a net standing on a table, here put right at the camera. */
const atCamera = (netXpx: number): CalibrationProfile => ({
  pixelsPerMeter: 1e7, tableYpx: 540, netXpx, netTopYpx: 0, tiltAngleRad: 0, ballRadiusPx: 20,
  frameWidth: 1920, frameHeight: 1080, isValid: true, warnings: [],
});

describe('robot shots filmed by an iPhone (AKS-16)', () => {
  const bounced = flights.flatMap(({ clip, samples }) => {
    const [i] = findBounces(samples);
    return i ? [{ clip, samples: samples.slice(0, i + 1) }] : [];
  });

  it('has a bounce in each clip', () => expect(bounced.map((f) => f.clip)).toEqual(['rob1', 'rob2']));

  it.each(bounced)('puts the ball on the table when it bounces: $clip', ({ samples }) => {
    const n = samples.length;
    const fit = fitFlight3D(samples, atCamera((samples[n - 1].xPx + samples[n - 2].xPx) / 2), camera)!;
    const below = -(fit.netClearanceCm! / 100 + 0.1525);
    expect(Math.abs(below / ballBelowCameraAtBounceM - 1)).toBeLessThan(0.03);
  });

  it.each(flights)('trusts the speed of a whole flight: $clip', ({ samples }) => {
    const fit = fitFlight3D(measuredSegment(samples, findBounces(samples), 6), atCamera(960), camera)!;
    expect(fit.speedAtNet).toBe(true);
    expect(fit.speedQuality).not.toBe('low');
  });
});
