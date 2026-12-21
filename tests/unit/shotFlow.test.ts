import { describe, expect, it } from 'vitest';
import {
  analyzeNativeStroke,
  classifyShot,
  continuesFlight,
  findBounces,
  measuredSegment,
  StrokeJoiner,
} from '../../src/core/strokeAnalyzer';
import { computePowerMetrics } from '../../src/core/ballPhysics';
import { evaluateDrillTarget, hasSpinReading } from '../../src/core/sessionStore';
import { ballSetupAdvice, ballSetupFrom, completeCameraConfig, DEFAULT_CAMERA_CONFIG, needsBallSetup } from '../../src/core/cameraConfig';
import { decodeShotPacket, encodeShotPacket } from '../../src/core/bleCodec';
import { generateSimulatedShot } from '../../src/core/ballSimulator';
import type { BallFrameSample, NativeStroke } from '../../src/core/types';
import { realisticCalibration } from '../support/syntheticBall';

const cal = realisticCalibration(); // net at x = 960, table top at y = 840, ball radius about 11.8 px
const ppm = cal.pixelsPerMeter;
const TABLE_Y = cal.tableYpx - cal.ballRadiusPx;

/** A plain ball seen side-on: it falls under gravity and bounces off the table. */
function flight(o: { x0: number; y0: number; vx: number; vy?: number; vxAfterBounce?: number; frames: number; startFrame?: number }) {
  const samples: BallFrameSample[] = [];
  let x = o.x0;
  let y = o.y0;
  let vx = o.vx;
  let vy = o.vy ?? 0;
  const dt = 1 / 240;
  for (let f = 0; f < o.frames; f++) {
    samples.push({ timestampMs: ((o.startFrame ?? 0) + f) * dt * 1000, xPx: x, yPx: y, radiusPx: cal.ballRadiusPx, dots: [] });
    vy += 9.81 * dt;
    x += vx * dt * ppm;
    y += vy * dt * ppm;
    if (y > TABLE_Y) {
      y = TABLE_Y - (y - TABLE_Y);
      vy = -0.9 * vy;
      if (o.vxAfterBounce !== undefined) vx = o.vxAfterBounce;
    }
  }
  return samples;
}

const stroke = (samples: BallFrameSample[]): NativeStroke => ({ samples, frameWidth: 1920, frameHeight: 1080, fps: 240 });

// Lands straight on the far side of the net.
const rally = flight({ x0: 300, y0: 600, vx: 8, frames: 80 });
// Bounces on the server's side, then on the far side.
const serve = flight({ x0: 300, y0: 760, vx: 6, vy: 1, frames: 110 });

describe('bounces and the kind of shot', () => {
  it('finds each bounce where the ball turns upward', () => {
    const rallyBounces = findBounces(rally);
    expect(rallyBounces).toHaveLength(1);
    expect(rally[rallyBounces[0]].xPx).toBeGreaterThan(960);
    const serveBounces = findBounces(serve);
    expect(serveBounces).toHaveLength(2);
    expect(serve[serveBounces[0]].xPx).toBeLessThan(960);
    expect(serve[serveBounces[1]].xPx).toBeGreaterThan(960);
  });

  it('calls one bounce on each side a serve, and a single landing a rally shot', () => {
    expect(classifyShot(serve, findBounces(serve), cal)).toBe('serve');
    expect(classifyShot(rally, findBounces(rally), cal)).toBe('rally');
    expect(analyzeNativeStroke(stroke(serve), cal)!.shotKind).toBe('serve');
    expect(analyzeNativeStroke(stroke(rally), cal)!.shotKind).toBe('rally');
  });

  it('cannot tell without a bounce, or from a close-up that sees only the net', () => {
    const noBounce = rally.slice(0, 40);
    expect(classifyShot(noBounce, findBounces(noBounce), cal)).toBe('unknown');
    expect(classifyShot(serve, findBounces(serve), { ...cal, scaleFromBall: true })).toBe('unknown');
  });

  it('measures speed before the bounce, so a faster-looking piece after it cannot inflate the reading', () => {
    const skewed = flight({ x0: 300, y0: 600, vx: 8, vxAfterBounce: 14, frames: 90 });
    const bounces = findBounces(skewed);
    expect(measuredSegment(skewed, bounces, 6)).toEqual(skewed.slice(0, bounces[0] + 1));
    const shot = analyzeNativeStroke(stroke(skewed), cal)!;
    const preBounce = analyzeNativeStroke(stroke(skewed.slice(0, bounces[0] + 1)), cal)!;
    expect(shot.speedKmh).toBe(preBounce.speedKmh);
    expect(shot.speedKmh).toBeLessThan(40);
  });

  it('skips a part too short to measure', () => {
    const bounces = [3];
    expect(measuredSegment(rally.slice(0, 30), bounces, 6)).toEqual(rally.slice(4, 30));
  });
});

describe('one shot per ball', () => {
  const first = rally.slice(0, 30);
  const second = rally.slice(36); // lost for 5 frames, as behind the net

  it('joins a flight picked up again after a short gap', () => {
    expect(continuesFlight(stroke(first), stroke(second))).toBe(true);
    const joiner = new StrokeJoiner();
    expect(joiner.push(stroke(first))).toEqual([]);
    expect(joiner.push(stroke(second))).toEqual([]);
    const [done] = joiner.flush();
    expect(done.samples).toEqual([...first, ...second]);
  });

  it('merges the same ball tracked twice at once', () => {
    const a = stroke(rally.slice(0, 40));
    const b = stroke(rally.slice(30, 60));
    expect(continuesFlight(a, b)).toBe(true);
    const joiner = new StrokeJoiner();
    joiner.push(a);
    joiner.push(b);
    expect(joiner.flush()[0].samples).toEqual(rally.slice(0, 60));
  });

  it('keeps the whole flight when a short duplicate of it arrives first', () => {
    const whole = stroke(rally);
    const duplicate = stroke(rally.slice(50, 60));
    const joiner = new StrokeJoiner();
    joiner.push(duplicate);
    joiner.push(whole);
    expect(joiner.flush()[0].samples).toEqual(rally);
  });

  it('finds a bounce the ball rises from only slowly', () => {
    const shallow = flight({ x0: 300, y0: 600, vx: 8, frames: 80 }).map((s, i, all) => {
      const b = findBounces(all)[0];
      return i > b ? { ...s, yPx: all[b].yPx - (all[b].yPx - s.yPx) * 0.3 } : s;
    });
    expect(findBounces(shallow)).toHaveLength(1);
  });

  it('keeps separate balls apart', () => {
    const next = flight({ x0: 300, y0: 600, vx: 8, frames: 40, startFrame: 360 });
    expect(continuesFlight(stroke(rally), stroke(next))).toBe(false);
    const backward = stroke(second.map((s) => ({ ...s, xPx: 2000 - s.xPx })));
    expect(continuesFlight(stroke(first), backward)).toBe(false);
    const joiner = new StrokeJoiner();
    joiner.push(stroke(rally));
    expect(joiner.push(stroke(next))).toEqual([stroke(rally)]);
  });

  it('drops a late piece of a ball that was already reported, rather than counting it again', () => {
    const joiner = new StrokeJoiner();
    joiner.push(stroke(first));
    expect(joiner.flush()).toHaveLength(1);
    expect(joiner.push(stroke(second))).toEqual([]);
    expect(joiner.flush()).toEqual([]);
  });

  it('drops that late piece even when the next ball is already waiting', () => {
    const next = stroke(flight({ x0: 300, y0: 600, vx: 8, frames: 40, startFrame: 360 }));
    const joiner = new StrokeJoiner();
    joiner.push(stroke(first));
    joiner.flush();
    joiner.push(next);
    expect(joiner.push(stroke(second))).toEqual([]);
    expect(joiner.flush()).toEqual([next]);
  });
});

describe('spin that cannot be read', () => {
  const shot = generateSimulatedShot();

  it('is hidden unless the solver is sure of it', () => {
    expect(hasSpinReading({ ...shot, confidence: 0.34 })).toBe(false);
    expect(hasSpinReading({ ...shot, confidence: 0.5 })).toBe(false);
    expect(hasSpinReading({ ...shot, confidence: 0.75 })).toBe(true);
  });

  it('never scores more power than the same shot with its spin measured', () => {
    const speedOnly = computePowerMetrics(10, null).powerScore;
    expect(speedOnly).toBeCloseTo(0.58 * (36 / 110) * 100, 1);
    for (const spin of [0, 20, 60, 120]) {
      expect(computePowerMetrics(10, spin).powerScore).toBeGreaterThanOrEqual(speedOnly);
    }
  });

  it('does not pass or fail a spin target on a spin it could not read', () => {
    const target = { enabled: true, minSpeedKmh: 0, minSpinRps: 70, requiredSpinType: 'topspin' as const };
    const unread = { ...shot, spinRps: 120, spinType: 'backspin' as const, confidence: 0.2 };
    expect(evaluateDrillTarget(unread, target)).toEqual({
      passed: null,
      reasons: ['Spin not readable, so the spin target cannot be checked'],
    });
    // Too slow is a miss whatever the spin was, and a drill without a spin target needs no spin.
    expect(evaluateDrillTarget(unread, { ...target, minSpeedKmh: 500 }).passed).toBe(false);
    expect(evaluateDrillTarget(unread, { ...target, minSpinRps: 0, requiredSpinType: 'any' }).passed).toBe(true);
  });

  it('a plain ball still gives a shot with speed', () => {
    const shotFromPlain = analyzeNativeStroke(stroke(rally), cal)!;
    expect(shotFromPlain.speedKmh).toBeGreaterThan(20);
    expect(hasSpinReading(shotFromPlain)).toBe(false);
  });
});

describe('setting up with the dotted ball', () => {
  const reading = {
    xPx: 960, yPx: 540, radiusPx: 24, pitchRad: 0.3, lensPosition: 0.6, dotsSeen: 6, frameWidth: 1920, frameHeight: 1080,
  };

  it('measures how far away the ball is and how far its dots can be read', () => {
    const setup = ballSetupFrom({ ...reading, focalLengthPx: 1440 });
    expect(setup.distanceM).toBe(1.2);
    expect(setup.dotRangeM).toBe(2.22);
    expect(setup.radiusPx).toBe(8);
    expect(ballSetupFrom(reading).distanceM).toBeUndefined();
  });

  it('is required whenever spin is to be read from dots, or at the net', () => {
    expect(needsBallSetup({ ...DEFAULT_CAMERA_CONFIG, ballMarkingsMode: 'spinsight-dotted' })).toBe(true);
    expect(needsBallSetup({ ...DEFAULT_CAMERA_CONFIG, ballMarkingsMode: 'standard-plain' })).toBe(false);
    expect(needsBallSetup({ ...DEFAULT_CAMERA_CONFIG, ballMarkingsMode: 'standard-plain', placement: 'net' })).toBe(true);
  });

  it('is measured again once the phone may have moved', () => {
    const now = 1_800_000_000_000;
    const saved = (o: object) => ({ ...DEFAULT_CAMERA_CONFIG, ballSetup: { ...ballSetupFrom(reading), ...o } });
    const kept = saved({ placement: 'table', measuredAt: now - 10 * 60_000 });
    expect(completeCameraConfig(kept, now)).toEqual(kept);
    expect(completeCameraConfig(saved({ placement: 'net', measuredAt: now }), now).ballSetup).toBeNull();
    expect(completeCameraConfig(saved({ placement: 'table', measuredAt: now - 24 * 3600_000 }), now).ballSetup).toBeNull();
    expect(completeCameraConfig(saved({}), now).ballSetup).toBeNull(); // saved by an older version
  });

  it('says when the ball is too far for its dots, and gives the distance', () => {
    const far = ballSetupFrom({ ...reading, radiusPx: 10, focalLengthPx: 1440 });
    const advice = ballSetupAdvice({ ...DEFAULT_CAMERA_CONFIG, ballSetup: far });
    expect(advice.tooFar).toBe(true);
    expect(advice.message).toContain('2.88 m away');
    expect(advice.message).toContain('2.22 m');
    const near = ballSetupAdvice({ ...DEFAULT_CAMERA_CONFIG, ballSetup: ballSetupFrom({ ...reading, focalLengthPx: 1440 }) });
    expect(near).toMatchObject({ ready: true, tooFar: false });
    expect(near.message).toContain('1.20 m away');
    expect(ballSetupAdvice(DEFAULT_CAMERA_CONFIG).ready).toBe(false);
  });
});

describe('serve or rally over Bluetooth', () => {
  it('travels in the spare flag bits without disturbing the spin type', () => {
    const shot = { ...generateSimulatedShot(), spinType: 'backspin' as const };
    for (const shotKind of ['serve', 'rally', 'unknown'] as const) {
      const decoded = decodeShotPacket(encodeShotPacket({ ...shot, shotKind }));
      expect(decoded.shotKind).toBe(shotKind);
      expect(decoded.spinType).toBe('backspin');
    }
    expect(decodeShotPacket(encodeShotPacket(shot)).shotKind).toBe('unknown');
  });
});
