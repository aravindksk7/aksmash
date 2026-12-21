import type { Point2D } from './types';

/**
 * Measures the ball in one frame. A line-by-line twin of BallMeasure.swift, so that an imported clip is read
 * exactly as the live camera would; tests/unit/ballMeasure.test.ts holds the two together.
 */

export type LumaImage = {
  width: number;
  height: number;
  /** Brightness of a pixel, 0 to 255. */
  at: (x: number, y: number) => number;
};

export type BallEdge = {
  x: number;
  y: number;
  /** Across the flight, which motion blur does not lengthen. */
  radius: number;
  blurLength: number;
};

/** Brightness of the picture without the ball. */
type Backdrop = (x: number, y: number) => number;
/** A ball, or one smeared along its flight: every point `radius` away from a line of twice `half` in length. */
type Outline = { x: number; y: number; radius: number; half: number };

const RAYS = 48;
/** How many edge points must fit in each quarter of the outline: front, back and both sides. */
const MIN_PER_QUARTER = 3;
/** And how many of all 48. Fewer happen to fit when dots and glare are all there is to see. */
const MIN_AGREEING = 30;

const sorted = (list: number[]) => [...list].sort((a, b) => a - b);
/** Amount of light, 0 to 1, for a brightness value. Motion blur averages light, not the values stored from it. */
const toLight = (value: number) => Math.pow(Math.round(value) / 255, 2.2);

/** Brightness between pixels, or undefined outside the picture. */
function valueAt(image: LumaImage, x: number, y: number): number | undefined {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  if (x0 < 0 || y0 < 0 || x0 + 1 >= image.width || y0 + 1 >= image.height) return undefined;
  const fx = x - x0;
  const fy = y - y0;
  const top = image.at(x0, y0) * (1 - fx) + image.at(x0 + 1, y0) * fx;
  const bottom = image.at(x0, y0 + 1) * (1 - fx) + image.at(x0 + 1, y0 + 1) * fx;
  return top * (1 - fy) + bottom * fy;
}

/**
 * Finds the ball's outline to a fraction of a pixel from a rough place and size, or null when too little of it
 * is visible. `heading` is the direction of flight, as a unit vector.
 */
export function measureEdge(
  image: LumaImage,
  rough: { x: number; y: number; radius: number },
  heading: Point2D,
  backdrop?: Backdrop
): BallEdge | null {
  // The rough size can be far too small in front of something pale, so look widely first.
  let ball: Outline = { ...rough, half: 0 };
  for (const [from, to, needed] of [
    [0.45, 1.9, 0],
    [0.7, 1.35, 0],
    [0.7, 1.35, MIN_PER_QUARTER],
  ]) {
    const next = fitOutline(image, ball, from, to, heading, needed, backdrop);
    if (!next) return null;
    ball = next;
  }
  const { x, y, radius } = ball;
  if (radius <= 0.6 * rough.radius || radius >= 1.9 * rough.radius) return null;
  if (Math.hypot(x - rough.x, y - rough.y) >= rough.radius) return null;
  return { x, y, radius, blurLength: smearLength(image, ball, heading) };
}

/** How far a point is outside, and which way is out, with the point given along and across the flight. */
function offset(o: Outline, p: Point2D): { error: number; out: Point2D } {
  const along = p.x - o.x;
  const across = p.y - o.y;
  const beyond = along - Math.max(-o.half, Math.min(o.half, along));
  const length = Math.max(1e-6, Math.hypot(beyond, across));
  return { error: length - o.radius, out: { x: beyond / length, y: across / length } };
}

/** Distance from the middle to the outline. */
function reachOf(o: Outline, along: number, across: number): number {
  // Beyond the straight part, the end is a circle around the end of the line.
  const side = Math.abs(across) > 1e-6 ? o.radius / Math.abs(across) : Infinity;
  if (side * Math.abs(along) <= o.half) return side;
  return o.half * Math.abs(along) + Math.sqrt(o.radius * o.radius - o.half * o.half * across * across);
}

function fitOutline(
  image: LumaImage,
  ball: Outline,
  from: number,
  to: number,
  heading: Point2D,
  needed: number,
  backdrop?: Backdrop
): Outline | null {
  // Away from the middle of the picture a lens stretches a ball outwards, by up to a sixth in the corners.
  // Undoing that makes the outline a circle again. The usual focal length of a phone is close enough here.
  const focal = 0.68 * Math.max(image.width, image.height);
  const outX = ball.x - image.width / 2;
  const outY = ball.y - image.height / 2;
  const out = Math.max(1e-6, Math.hypot(outX, outY));
  const stretch = Math.sqrt(1 + (out * out) / (focal * focal));
  const scaled = (dx: number, dy: number, k: number): Point2D => {
    const outwards = ((dx * outX + dy * outY) / (out * out)) * (k - 1);
    return { x: dx + outwards * outX, y: dy + outwards * outY };
  };

  // The brightness of the ball itself, between its dots.
  const inside: number[] = [];
  for (let i = 0; i <= 8; i++) {
    for (let j = 0; j <= 8; j++) {
      const k = -0.6 + i * 0.15;
      const m = -0.6 + j * 0.15;
      if (k * k + m * m > 0.36) continue;
      const v = valueAt(image, ball.x + k * ball.radius, ball.y + m * ball.radius);
      if (v !== undefined) inside.push(v);
    }
  }
  if (inside.length <= 20) return null;
  const body = sorted(inside)[Math.floor((inside.length * 2) / 3)];

  // A line or tape behind the ball has edges of its own, so do not look past where one starts.
  let isLine = (_x: number, _y: number) => false;
  if (backdrop) {
    const around = sorted(
      Array.from({ length: 16 }, (_, i) => {
        const a = (i * Math.PI) / 8;
        return backdrop(ball.x + 1.5 * ball.radius * Math.cos(a), ball.y + 1.5 * ball.radius * Math.sin(a));
      })
    )[8];
    const bright = around + 0.4 * Math.max(20, body - around);
    isLine = (x, y) => backdrop(x, y) > bright;
  }

  // Edge points from the middle of the ball, along and across the flight.
  const points: Point2D[] = [];
  for (let i = 0; i < RAYS; i++) {
    const a = (2 * Math.PI * (i + 0.5)) / RAYS;
    const along = Math.cos(a);
    const across = Math.sin(a);
    const dir = { x: along * heading.x - across * heading.y, y: along * heading.y + across * heading.x };
    const reach = reachOf(ball, along, across);
    const d = crossing(image, ball, dir, from * reach, to * reach, body, isLine);
    if (d === null) continue;
    const p = scaled(d * dir.x, d * dir.y, 1 / stretch);
    points.push({ x: p.x * heading.x + p.y * heading.y, y: p.y * heading.x - p.x * heading.y });
  }
  const n = points.length;
  if (n < RAYS / 2) return null;

  // Start from the shape that most points agree with, then keep to those that agree and drop what is in the
  // way. Tried are the shape so far, with more or less smear, and circles through three points.
  const close = Math.max(0.7, 0.04 * ball.radius);
  let model = ball;
  let most = -1;
  const attempt = (shape: Outline) => {
    const agree = points.reduce((sum, p) => sum + (Math.abs(offset(shape, p).error) <= 1.5 * close ? 1 : 0), 0);
    if (agree > most) {
      most = agree;
      model = shape;
    }
  };
  for (const half of [ball.half, 0, 0.15 * ball.radius, 0.3 * ball.radius, 0.5 * ball.radius]) {
    attempt({ x: 0, y: 0, radius: ball.radius, half });
  }
  for (let i = 0; i < n; i++) {
    for (const gap of [Math.floor(n / 4), Math.floor(n / 3), Math.floor((n * 5) / 12)]) {
      const c = circleThrough(points[i], points[(i + gap) % n], points[(i + 2 * gap) % n]);
      if (c && Math.hypot(c.x, c.y) < ball.radius && c.radius > from * ball.radius && c.radius < to * ball.radius) attempt(c);
    }
  }

  let kept: Point2D[] = [];
  for (let round = 0; round < 8; round++) {
    const errors = points.map((p) => Math.abs(offset(model, p).error));
    const typical = sorted(errors)[Math.floor(n / 2)];
    const slack = Math.max(close, Math.min(2 * typical, round < 5 ? Infinity : 0.08 * ball.radius));
    kept = points.filter((_, i) => errors[i] <= slack);
    if (kept.length < RAYS / 3) return null;
    const rows = kept.map((p) => {
      const { error, out: o } = offset(model, p);
      return { row: [1, o.x, o.y, Math.abs(o.x)], distance: error };
    });
    let change = solve(rows, 4);
    if (!change) return null;
    if (model.half + change[3] < 0) change = [...(solve(rows, 3) ?? [0, 0, 0]), -model.half];
    model = {
      x: model.x + change[1],
      y: model.y + change[2],
      radius: model.radius + change[0],
      half: Math.min(1.5 * ball.radius, model.half + change[3]),
    };
    if (model.radius <= 0) return null;
  }
  const quarters = [0, 0, 0, 0];
  for (const p of kept) {
    const { out: o } = offset(model, p);
    quarters[Math.abs(o.x) > Math.abs(o.y) ? (o.x > 0 ? 0 : 1) : o.y > 0 ? 2 : 3]++;
  }
  if (needed > 0 && (Math.min(...quarters) < needed || kept.length < MIN_AGREEING)) return null;
  const middle = scaled(model.x * heading.x - model.y * heading.y, model.x * heading.y + model.y * heading.x, stretch);
  return { x: ball.x + middle.x, y: ball.y + middle.y, radius: model.radius, half: model.half };
}

function circleThrough(a: Point2D, b: Point2D, c: Point2D): Outline | null {
  const bx = b.x - a.x;
  const by = b.y - a.y;
  const cx = c.x - a.x;
  const cy = c.y - a.y;
  const d = 2 * (bx * cy - by * cx);
  if (Math.abs(d) <= 1e-6) return null;
  const bb = bx * bx + by * by;
  const cc = cx * cx + cy * cy;
  const x = (cy * bb - by * cc) / d;
  const y = (bx * cc - cx * bb) / d;
  return { x: a.x + x, y: a.y + y, radius: Math.hypot(x, y), half: 0 };
}

/** Least squares for the numbers that describe the outline. */
function solve(points: Array<{ row: number[]; distance: number }>, size: number): number[] | null {
  const m = Array.from({ length: size }, () => new Array<number>(size + 1).fill(0));
  for (const p of points) {
    for (let i = 0; i < size; i++) {
      for (let j = 0; j < size; j++) m[i][j] += p.row[i] * p.row[j];
      m[i][size] += p.row[i] * p.distance;
    }
  }
  for (let i = 0; i < size; i++) {
    let top = i;
    for (let r = i + 1; r < size; r++) if (Math.abs(m[r][i]) > Math.abs(m[top][i])) top = r;
    if (Math.abs(m[top][i]) <= 1e-3) return null;
    [m[i], m[top]] = [m[top], m[i]];
    for (let r = 0; r < size; r++) {
      if (r === i) continue;
      const k = m[r][i] / m[i][i];
      for (let c = i; c <= size; c++) m[r][c] -= k * m[i][c];
    }
  }
  return m.map((row, i) => row[size] / row[i]);
}

/** Distance along a ray to the ball's edge. */
function crossing(
  image: LumaImage,
  ball: Outline,
  dir: Point2D,
  from: number,
  to: number,
  body: number,
  isLine: (x: number, y: number) => boolean
): number | null {
  const step = 0.5;
  const width = Math.max(2, 0.12 * ball.radius);
  const w = Math.max(4, Math.round(width / step));
  const start = Math.max(0, from - 1.5 * width);
  const total = [0];
  const values: number[] = [];
  for (let i = 0; start + i * step <= to + 1.5 * width; i++) {
    const d = start + i * step;
    const x = ball.x + d * dir.x;
    const y = ball.y + d * dir.y;
    const v = valueAt(image, x, y);
    if (v === undefined || (d >= 0.7 * ball.radius && isLine(x, y))) break;
    values.push(v);
    total.push(total[total.length - 1] + v);
  }
  const n = values.length;
  const mean = (a: number, b: number) => (total[b] - total[a]) / (b - a);
  const far = Math.floor((w * 3) / 2);
  const near = Math.max(1, Math.floor(w / 2));
  if (n - far <= far) return null;
  const falls: number[] = [];
  for (let i = far; i < n - far; i++) falls.push(mean(i - far, i - near) - mean(i + near + 1, i + far + 1));
  const best = Math.max(...falls);
  if (best <= 8) return null;
  // A ball darkens towards its rim and has dots, so take the outermost clear fall, not the steepest.
  let i = falls.length - 1;
  while (falls[i] <= 0.35 * best) i--;
  while (i > 0 && falls[i - 1] >= falls[i]) i--;
  const at = i + far;
  // Half-way in light from the ball's rim to the backdrop, or in brightness from its middle, if lower: the
  // picture shows less of the light of an over-exposed ball than there was.
  const rim = mean(at - far, at - near);
  const outside = mean(at + near + 1, at + far + 1);
  const half = Math.pow((Math.pow(rim, 2.2) + Math.pow(outside, 2.2)) / 2, 1 / 2.2);
  const level = Math.min(half, Math.max((body + outside) / 2, (rim + outside) / 2));
  for (let k = at + far - 1; k >= at - far; k--) {
    if (values[k] >= level && values[k + 1] < level) {
      return start + (k + (values[k] - level) / (values[k] - values[k + 1])) * step;
    }
  }
  return null;
}

/** Length of the smear: how far the light takes to fall at the front and back of the ball. */
function smearLength(image: LumaImage, ball: Outline, heading: Point2D): number {
  const lengths: number[] = [];
  for (const end of [1, -1]) {
    for (const degrees of [-20, -10, 0, 10, 20]) {
      const a = (degrees * Math.PI) / 180;
      const dir = {
        x: end * (Math.cos(a) * heading.x - Math.sin(a) * heading.y),
        y: end * (Math.cos(a) * heading.y + Math.sin(a) * heading.x),
      };
      const profile: number[] = [];
      for (let i = 0; 0.3 + (i * 0.5) / ball.radius <= 1.7; i++) {
        const d = (0.3 + (i * 0.5) / ball.radius) * ball.radius;
        const v = valueAt(image, ball.x + d * dir.x, ball.y + d * dir.y);
        if (v !== undefined) profile.push(toLight(v));
      }
      if (profile.length <= 12) continue;
      const outer = sorted(profile.slice(-Math.floor(profile.length / 5)));
      const low = outer[Math.floor(outer.length / 2)];
      const rim = Math.floor((0.7 * ball.radius) / 0.5);
      let length = 0.3 * ball.radius;
      // The ball darkens towards its rim, so compare with the light just inside the smear, which takes a few
      // rounds to find.
      for (let round = 0; round < 4; round++) {
        const inside = Math.max(1, Math.min(rim, Math.trunc(rim - length - 1)));
        if (inside + 1 >= profile.length) break;
        const high = (profile[inside - 1] + profile[inside] + profile[inside + 1]) / 3;
        // Between a quarter and three quarters of the way, which is half of the smear.
        let last = profile.length - 1;
        while (last >= 0 && profile[last] <= low + 0.75 * (high - low)) last--;
        let foot = Math.max(0, last);
        while (foot < profile.length && profile[foot] >= low + 0.25 * (high - low)) foot++;
        if (high - low <= 0.03 || last < 0 || foot === profile.length) {
          length = -1;
          break;
        }
        length = foot - last;
      }
      if (length > 0) lengths.push(length / Math.cos(a));
    }
  }
  return lengths.length === 0 ? 0 : sorted(lengths)[Math.floor(lengths.length / 2)];
}

/**
 * Compares each spot with the ball around it, so shade on the underside is not mistaken for a dot and dots that
 * fast spin has smeared to grey still show.
 */
export function findDots(
  image: LumaImage,
  ball: { x: number; y: number; radius: number },
  blurLength: number,
  heading: Point2D
): Point2D[] {
  const { x, y, radius } = ball;
  const reach = radius + 1;
  const x0 = Math.max(0, Math.floor(x - reach));
  const x1 = Math.min(image.width - 1, Math.ceil(x + reach));
  const y0 = Math.max(0, Math.floor(y - reach));
  const y1 = Math.min(image.height - 1, Math.ceil(y + reach));
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  if (w <= 4 || h <= 4) return [];

  // The leading and trailing edges blend into the backdrop and would pass for dots.
  const rimAcross = 0.97 * radius;
  const rimAlong = Math.max(0.5 * radius, rimAcross - 0.1 * blurLength);
  // Running totals of brightness and of pixels on the ball, for quick averages over any rectangle.
  const total = new Float64Array((w + 1) * (h + 1));
  const area = new Float64Array((w + 1) * (h + 1));
  const onBall = new Uint8Array(w * h);
  for (let py = 0; py < h; py++) {
    for (let px = 0; px < w; px++) {
      const dx = x0 + px - x;
      const dy = y0 + py - y;
      const u = (dx * heading.x + dy * heading.y) / rimAlong;
      const v = (dy * heading.x - dx * heading.y) / rimAcross;
      const inside = u * u + v * v <= 1 ? 1 : 0;
      onBall[py * w + px] = inside;
      const i = (py + 1) * (w + 1) + px + 1;
      total[i] = (inside ? image.at(x0 + px, y0 + py) : 0) + total[i - 1] + total[i - w - 1] - total[i - w - 2];
      area[i] = inside + area[i - 1] + area[i - w - 1] - area[i - w - 2];
    }
  }
  const mean = (px: number, py: number, r: number) => {
    const l = Math.max(0, px - r);
    const rr = Math.min(w, px + r + 1);
    const t = Math.max(0, py - r) * (w + 1);
    const b = Math.min(h, py + r + 1) * (w + 1);
    return (total[b + rr] - total[b + l] - total[t + rr] + total[t + l]) / Math.max(1, area[b + rr] - area[b + l] - area[t + rr] + area[t + l]);
  };
  const inner = Math.max(1, Math.floor(0.08 * radius));
  const outer = Math.max(3, Math.round(0.35 * radius));
  const contrast = new Float64Array(w * h);
  const window = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) {
    if (!onBall[p]) continue;
    const px = p % w;
    const py = (p - px) / w;
    const around = mean(px, py, outer);
    contrast[p] = (around - mean(px, py, inner)) / Math.max(20, around);
    if (contrast[p] >= 0.1) window[p] = 1;
  }

  // A dot spans up to 0.22 radii, and looks bigger by the size of the inner square.
  const widest = 0.22 * radius + inner;
  const largest = Math.PI * widest * (widest + blurLength / 2);
  const smallest = Math.max(4, Math.PI * radius * radius * 0.004);
  const everywhere = Array.from(window.keys());
  return groups(window, w, h, everywhere).flatMap((pixels) => {
    if (pixels.length < smallest) return [];
    // Two dots side by side run into one another; each still has a dark core of its own.
    const darkest = Math.max(...pixels.map((p) => contrast[p]));
    const cores = new Uint8Array(w * h);
    for (const p of pixels) if (contrast[p] >= 0.75 * darkest) cores[p] = 1;
    const parts = groups(cores, w, h, pixels).filter((part) => part.length >= 4);
    const dots = parts.length > 1 ? parts : pixels.length <= largest ? [pixels] : [];
    return dots.map((dot) => {
      // Weighted by darkness, which finds the middle of a smeared dot.
      let sx = 0;
      let sy = 0;
      let weight = 0;
      for (const p of dot) {
        sx += contrast[p] * (p % w);
        sy += contrast[p] * Math.floor(p / w);
        weight += contrast[p];
      }
      return { x: x0 + sx / weight, y: y0 + sy / weight };
    });
  });
}

/** The 4-connected groups of set pixels, clearing the window as it goes. */
function groups(window: Uint8Array, w: number, h: number, starts: number[]): number[][] {
  const found: number[][] = [];
  for (const start of starts) {
    if (!window[start]) continue;
    window[start] = 0;
    const pixels = [start];
    for (let next = 0; next < pixels.length; next++) {
      const p = pixels[next];
      const x = p % w;
      const add = (ok: boolean, q: number) => {
        if (ok && window[q]) {
          window[q] = 0;
          pixels.push(q);
        }
      };
      add(x > 0, p - 1);
      add(x < w - 1, p + 1);
      add(p >= w, p - w);
      add(p + w < w * h, p + w);
    }
    found.push(pixels);
  }
  return found;
}
