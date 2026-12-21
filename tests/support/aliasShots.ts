import { estimateSpinFromSamples, spinIsReadable } from '../../src/core/ballPhysics';
import { renderPinholeBallSamples, type PinholeShotOptions } from '../../src/core/ballSimulator';

const SEEDS = 40;
const axisGap = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

/** Of 40 close-up shots, how many are shown to the player and right, and how many shown and wrong. */
export function tally(shot: Omit<PinholeShotOptions, 'seed' | 'distanceM'>, radiusBias = 1): { right: number; wrong: number } {
  const count = { right: 0, wrong: 0 };
  for (let seed = 1; seed <= SEEDS; seed++) {
    const { samples, intrinsics, gravity } = renderPinholeBallSamples({ distanceM: 0.75, ...shot, seed, airScale: seed % 2 ? 1.15 : 0.85 });
    const seen = samples.map((s) => ({ ...s, radiusPx: s.radiusPx * radiusBias, minorRadiusPx: s.minorRadiusPx! * radiusBias }));
    const spin = estimateSpinFromSamples(seen, shot.fps ?? 240, undefined, { intrinsics, gravity });
    if (!spinIsReadable(spin.confidence)) continue;
    const ok = Math.abs(spin.spinRps / shot.spinRps - 1) < 0.1 && axisGap(spin.spinAxisDeg, shot.spinAxisDeg ?? 0) < 15;
    count[ok ? 'right' : 'wrong']++;
  }
  return count;
}
