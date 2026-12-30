import type { CarvingArt, Fire } from "./carvings";
import type { Rect } from "./geometry";
import type { Firefly } from "./weather";

// Everything here follows from the clock alone, so a paused or resumed scene
// holds its leaves and sparks exactly where they were.
const { sin, cos, PI, floor, min, max, hypot, sqrt, abs } = Math;

export const random = (i: number) => {
  const x = sin(i * 127.1 + 311.7) * 43758.5453;
  return x - floor(x);
};
/** A slow, smooth wander between -1 and 1. */
export const wander = (x: number, seed: number) => {
  const i = floor(x);
  const f = x - i;
  const k = f * f * (3 - 2 * f);
  return (random(i + seed * 57) * (1 - k) + random(i + 1 + seed * 57) * k) * 2 - 1;
};
const ease = (a: number, b: number, x: number) => {
  const t = min(1, max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** How each flame stands right now: moved by x and y, how bright, how deep
 * its shadows are. */
export type Flicker = readonly [dx: number, dy: number, bright: number, depth: number];
export type Camera = readonly [x: number, y: number, zoom: number];

export function flicker(time: number, i: number): Flicker {
  const waver =
    wander(time * 1.1, i) * 0.5 + wander(time * 2.7, i + 9) * 0.32 + wander(time * 5.6, i + 20) * 0.18;
  const dip = max(0, wander(time * 0.23, i + 60) - 0.45) * 0.55;
  return [
    wander(time * 1.5, i + 30) * 0.05,
    wander(time * 1.9, i + 40) * 0.06,
    1 + waver * 0.42 - dip,
    1 + wander(time * 2.2, i + 50) * 0.8,
  ];
}
/** The slow camera, or the one that follows the reader: how far they look to
 * each side, from -0.5 to 0.5. The zoom always covers the sideways drift. */
export function camera(time: number, look?: readonly [x: number, y: number]): Camera {
  if (look) return [look[0] * 0.062, look[1] * 0.032, 0.058];
  return [sin(time * 0.17) * 0.011, sin(time * 0.11 + 1) * 0.004, 0.034 + 0.016 * sin(time * 0.09)];
}

export const SHAPE = { leaf: 0, shadow: 1, dot: 2, streak: 3 } as const;
/** x, y, texture x, y, red, green, blue, alpha, shape. */
export const VERTEX = 9;
const LEAVES = 3;
const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]] as const;
const DOT = [-1, -1, 2, 2] as const;
const SECONDS = { oak: 19, ember: 8, spray: 4.2, mist: 3.6, snow: 21, star: 17 };
const SPRAY = [[0.62, 0.84, 1], [0.6, 0.98, 0.86], [0.92, 0.95, 1]] as const;

/** Every loose piece at one moment, as triangles in page pixels. */
export function pieces(
  art: CarvingArt,
  time: number,
  rect: Rect,
  fires: readonly Fire[],
  flames: readonly Flicker[],
  cam: Camera,
  gust: { age: number; turn: number },
  flies: readonly Firefly[],
) {
  const out: number[] = [];
  const scale = min(1.35, max(0.72, rect.w / 1300));
  const px = (x: number) => ((x - 0.5) * (1 + cam[2]) + 0.5 + cam[0] * 1.1) * rect.w + rect.x;
  const py = (y: number) => ((y - 0.42) * (1 + cam[2]) + 0.42 + cam[1] * 1.1) * rect.h + rect.y;
  /** Pieces pass through the same firelight as the wood behind them. */
  const light = (x: number, y: number) => {
    let sum = 0.08;
    fires.forEach(([fx, fy, reach, strength], i) => {
      const r = hypot((fx + flames[i][0] - x) * 2, fy + flames[i][1] - y);
      sum += (strength * flames[i][2]) / (1 + (r / reach) ** 2.2);
    });
    return min(1.25, sqrt(sum * 0.6));
  };
  const quad = (
    x: number, y: number, ax: number, ay: number, bx: number, by: number,
    uv: readonly [number, number, number, number],
    colour: readonly [number, number, number], alpha: number, shape: number,
  ) => {
    for (const [i, j] of CORNERS)
      out.push(
        x + ax * i + bx * j, y + ay * i + by * j,
        uv[0] + (uv[2] * (i + 1)) / 2, uv[1] + (uv[3] * (j + 1)) / 2,
        colour[0], colour[1], colour[2], alpha, shape,
      );
  };

  if (art.air.gust && gust.age >= 0) {
    const [kind, count] = art.air.gust;
    const T = gust.age;
    for (let i = 0; i < count; i++) {
      const s = gust.turn * 31 + i * 7.7;
      const [a, b, d] = [random(s), random(s + 1), random(s + 2)];
      // Not a wall of them: a few run ahead and the rest straggle after.
      const h = (T - a * 3.4) / (3 + 1.6 * b);
      if (h <= 0 || h >= 1) continue;
      const x = -0.08 + h * 1.18;
      const y = 0.14 + b * 0.6 - sin(h * 3.1 + d) * (0.05 + 0.1 * d) + sin(T * (1.7 + d) + a * 6) * 0.02 + h * 0.1;
      const alpha = ease(0, 0.1, h) * (1 - ease(0.88, 1, h));
      const [X, Y] = [px(x), py(y)];
      if (kind !== "oak") {
        const snow = kind === "snow";
        const R = (snow ? 2 + 2.6 * d : 1.3 + 1.5 * d) * scale;
        const g = (0.45 + 0.55 * light(x, y)) * 0.95;
        // A flake or a grain, drawn out a little along the wind.
        quad(
          X, Y, R * (snow ? 2.4 : 4), R * 0.5, -R * 0.2, R, DOT,
          snow ? [g * 0.93, g * 0.96, g] : [g, g * 0.78, g * 0.5], alpha * (0.35 + 0.4 * d), SHAPE.dot,
        );
        continue;
      }
      const turn = T * (1.7 + 2 * d) + a * 2 * PI;
      const tip = cos(T * (2.2 + 2 * a) + b * 6);
      const w = max(0.14, abs(tip));
      const R = (13 + 19 * d * d) * scale;
      const [c, e] = [cos(turn), sin(turn)];
      const uv = [floor(a * LEAVES) / LEAVES, 0, 1 / LEAVES, 1] as const;
      const g = light(x, y) * (0.62 + 0.42 * w) * (tip < 0 ? 0.8 : 1);
      quad(X + 11 * scale, Y + 17 * scale, c * R, e * R, -e * R * w, c * R * w, uv, [0, 0, 0], 0.4 * alpha, SHAPE.shadow);
      // Half of them have turned: cherry red against the pale oak.
      const red = i % 2 === 0;
      quad(X, Y, c * R, e * R, -e * R * w, c * R * w, uv, red ? [g * 0.92, g * 0.44, g * 0.4] : [g * 0.95, g * 0.86, g * 0.72], alpha, SHAPE.leaf);
    }
  }
  flies.forEach(([x, y, glow], i) => {
    if (glow < 0.02) return;
    // Some are nearer than others.
    const R = (0.75 + 0.6 * random(i + 250)) * scale;
    quad(px(x), py(y), 19 * R, 0, 0, 19 * R, DOT, [1, 0.74, 0.24], 0.46 * glow, SHAPE.dot);
    quad(px(x), py(y), 4.2 * R, 0, 0, 4.2 * R, DOT, [1, 0.93, 0.62], glow, SHAPE.dot);
  });

  for (const [kind, count, from, to = 1] of art.loose) {
    for (let i = 0; i < count; i++) {
      const s = i * 13.7 + kind.length * 101;
      const life = SECONDS[kind] * (0.8 + 0.4 * random(s));
      const z = time / life + random(s + 1) + i / count;
      const lap = floor(z);
      const p = z - lap;
      const a = random(s + lap * 7.3 + 2);
      const b = random(s + lap * 5.1 + 3);
      const d = random(s + lap * 3.7 + 4);

      if (kind === "oak") {
        const T = p * life;
        const go = p * 0.85 + p * p * 0.15;
        const sway = sin(T * 1.15 + a * 6) * 0.018 + sin(T * 0.47 + d * 6) * 0.02;
        const x = (from ?? 0) + a * (to - (from ?? 0)) + (0.3 + d * 0.25) * go + sway * ease(0, 0.12, p);
        const y = 0.12 + b * 0.25 + 0.72 * go - cos(T * 2.3 + a * 12) * 0.006;
        const alpha = ease(0, 0.05, p) * (1 - ease(0.9, 0.99, p));
        const turn = sin(T * 1.15 + a * 6 + 0.9) * 0.7 + a * 2 * PI;
        const tip = cos(T * (0.8 + 0.5 * d) + b * 6);
        const w = max(0.12, abs(tip));
        const R = (25 + 9 * d) * scale;
        const c = cos(turn);
        const e = sin(turn);
        const uv = [floor(b * LEAVES) / LEAVES, 0, 1 / LEAVES, 1] as const;
        const g = light(x, y) * (0.62 + 0.42 * w) * (tip < 0 ? 0.8 : 1);
        const far = (10 + 12 * sin(p * 3.1)) * scale;
        const [X, Y] = [px(x), py(y)];
        quad(X + far * 0.7, Y + far, c * R, e * R, -e * R * w, c * R * w, uv, [0, 0, 0], 0.42 * alpha, SHAPE.shadow);
        quad(X, Y, c * R, e * R, -e * R * w, c * R * w, uv, [g * 0.84, g, g * 1.2], alpha, SHAPE.leaf);
        continue;
      }
      if (kind === "star") {
        const h = (p * life) / 1.3;
        if (h >= 1) continue;
        const shine = sin(h * PI);
        const R = 70 * scale * shine;
        quad(
          px(0.12 + a * 0.5 + h * 0.2), py(0.04 + b * 0.16 + h * 0.1),
          0.97 * R, 0.25 * R, -0.25 * 2.2, 0.97 * 2.2,
          [0, -1, 1, 2], [0.75, 0.92, 1], 0.85 * shine, SHAPE.streak,
        );
        continue;
      }

      let x: number, y: number, R: number, colour: readonly [number, number, number];
      let alpha = sin(p * PI);
      if (kind === "ember") {
        // Burning ground throws them higher than a torch near the page's foot.
        const burnt = from !== undefined;
        x = (burnt ? from + a * (to - from) : 0.05 + a * 0.9) + sin(p * 7 + a * 9) * 0.012 + p * 0.03;
        y = (burnt ? 0.5 + b * 0.45 : 0.62 + b * 0.38) - p * (0.22 + 0.2 * d);
        R = 3.6 + 3.6 * d;
        colour = [1, 0.5 - 0.14 * p, 0.14];
        alpha *= 0.95 * (0.75 + 0.25 * sin(time * (3 + 3 * a) + b * 9));
      } else if (kind === "spray") {
        x = 0.36 + a * 0.24 + p * (0.05 + 0.1 * d);
        y = 0.29 - sin(a * 2.6) * 0.045 - p * (0.1 + 0.1 * b) + p * p * (0.32 + 0.1 * d);
        R = 2.6 + 3.4 * b;
        colour = SPRAY[floor(d * SPRAY.length)];
        alpha *= 0.8;
      } else if (kind === "mist") {
        const cloud = i % 4 === 0;
        x = 0.728 + (a - 0.5) * (cloud ? 0.13 : 0.15) + (a - 0.5) * p * 0.12;
        y = 0.86 - p * (cloud ? 0.12 : 0.05 + 0.15 * b) + (cloud ? 0 : p * p * 0.09);
        R = cloud ? 58 + 40 * d : 2.4 + 2.6 * d;
        colour = [0.66, 0.84, 1];
        alpha *= cloud ? 0.045 : 0.7;
      } else {
        x = a * 1.1 - 0.05 + sin(p * 9 + b * 9) * 0.015 - p * 0.05;
        y = -0.03 + p * 1.02;
        R = 2.2 + 3 * d;
        colour = [0.93, 0.95, 1];
        alpha = ease(0, 0.06, p) * (1 - ease(0.85, 1, p)) * (0.35 + 0.45 * d);
      }
      const g = kind === "ember" ? 1 : 0.45 + 0.55 * light(x, y);
      quad(px(x), py(y), R * scale, 0, 0, R * scale, DOT, [colour[0] * g, colour[1] * g, colour[2] * g], alpha, SHAPE.dot);
    }
  }
  return new Float32Array(out);
}
