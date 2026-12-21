import { describe, expect, it } from 'vitest';
import { estimateSpinFromSamples } from '../../src/core/ballPhysics';
import { dotPattern, renderPinholeBallSamples } from '../../src/core/ballSimulator';
import { defaultIntrinsics, projectDotToWorldSphere, viewingBasis } from '../../src/core/cameraGeometry';
import { readable } from '../support/readableShots';

const camera = { fx: 1400, fy: 1400, cx: 960, cy: 540, source: 'calibrated' as const };
type Vec3 = [number, number, number];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

describe('camera geometry (AKS-13)', () => {
  it.each([[1920, 1080], [1080, 1920]])('falls back to a centred, finite camera for %i x %i', (w, h) => {
    const k = defaultIntrinsics(w, h);
    expect(k).toMatchObject({ cx: w / 2, cy: h / 2, source: 'fov' });
    expect(k.fx).toBe(k.fy);
    expect(k.fx).toBeCloseTo(960 / Math.tan((34 * Math.PI) / 180), 6);
  });

  it('looks straight at a ball in the middle and from the side at one near the edge', () => {
    const { ex, ey, ez } = viewingBasis({ x: 960, y: 540 }, camera);
    [ex, ey, ez].forEach((v, i) => v.forEach((c, j) => expect(c).toBeCloseTo(i === j ? 1 : 0, 9)));
    expect(viewingBasis({ x: 1920, y: 540 }, camera).ez[0]).toBeLessThan(-0.45);
  });

  it.each([[0, 0], [1920, 0], [0, 1080], [1920, 1080]])('gives perpendicular unit axes at corner %i,%i', (x, y) => {
    const { ex, ey, ez } = viewingBasis({ x, y }, camera);
    for (const v of [ex, ey, ez]) expect(Math.hypot(...v)).toBeCloseTo(1, 9);
    for (const [a, b] of [[ex, ey], [ey, ez], [ez, ex]]) expect(dot(a, b)).toBeCloseTo(0, 9);
  });

  it('puts a dot seen at the middle of an off-centre ball on the side facing the camera', () => {
    const ball = { x: 1800, y: 200 };
    const p = projectDotToWorldSphere(ball, ball, 37, camera)!;
    viewingBasis(ball, camera).ez.forEach((c, i) => expect(p[i]).toBeCloseTo(c, 3));
  });

  it('recovers where each drawn dot really is, anywhere in the picture', () => {
    for (const [x, y] of [[960, 540], [60, 540], [1860, 540], [80, 80], [1840, 1000]]) {
      const Z = 0.75;
      const c: Vec3 = [((x - 960) / 1400) * Z, (-(y - 540) / 1400) * Z, -Z];
      const toCamera = Math.hypot(...c);
      for (const d of dotPattern('irregular')) {
        if (-dot(d, c) / toCamera < 0.35) continue;
        const q = c.map((v, i) => v + 0.02 * d[i]);
        const seen = { x: 960 - (1400 * q[0]) / q[2], y: 540 + (1400 * q[1]) / q[2] };
        const p = projectDotToWorldSphere(seen, { x, y }, (1400 * 0.02) / Z, camera)!;
        expect(dot(p, d)).toBeGreaterThan(Math.cos(Math.PI / 180));
      }
    }
  });

  it('ignores a dot outside the ball', () => {
    expect(projectDotToWorldSphere({ x: 1000, y: 540 }, { x: 960, y: 540 }, 37, camera)).toBeNull();
    expect(projectDotToWorldSphere({ x: 960, y: 540 }, { x: 960, y: 540 }, 0, camera)).toBeNull();
  });
});

describe('dot patterns', () => {
  it('has an irregular pattern that is not the spiral turned round', () => {
    const angles = (name: 'spiral' | 'irregular') => {
      const d = dotPattern(name);
      return d.flatMap((a, i) => d.slice(i + 1).map((b) => Math.acos(Math.max(-1, Math.min(1, dot(a, b)))))).sort((a, b) => a - b);
    };
    const [s, r] = [angles('spiral'), angles('irregular')];
    expect(r).toHaveLength(s.length);
    expect(Math.max(...s.map((v, i) => Math.abs(v - r[i])))).toBeGreaterThan(0.1);
  });
});

describe('spin through a real lens (AKS-13)', () => {
  it.each([0.8, 1.2])('copes with a focal length %f times the true one', (error) => {
    expect(readable({ speedMs: 14, spinRps: 60, distanceM: 0.75 }, error)).toBeGreaterThanOrEqual(36);
  }, 60_000);

  it('still gives a finite reading without a camera model', () => {
    const { samples } = renderPinholeBallSamples({ speedMs: 14, spinRps: 60, distanceM: 0.75, seed: 1 });
    const spin = estimateSpinFromSamples(samples, 240);
    for (const v of [spin.spinRps, spin.spinAxisDeg, spin.confidence]) expect(Number.isFinite(v)).toBe(true);
  });
});
