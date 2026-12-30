import type { Air } from "./carvings";
import type { Rect } from "./geometry";
import { random, wander } from "./pieces";

// What passes over a carving now and then. Like the loose pieces, all of it
// follows from the clock, so leaving a page and coming back changes nothing.
const { sin, max, min, floor, PI } = Math;
const smooth = (t: number) => {
  const k = min(1, max(0, t));
  return k * k * (3 - 2 * k);
};

/** Something that happens once in a while: once soon after the page opens,
 * then at uneven gaps. Its age in seconds, or -1 between times. */
export function spell(time: number, gap: number, long: number, seed: number) {
  const n = floor(time / gap);
  const start = n ? n * gap + random(n + seed) * (gap - long) : 5;
  const age = time - start;
  return { age: age >= 0 && age < long ? age : -1, turn: n + seed };
}

const DAY = 100;
const REST = 45;
/** A low sun that takes a hundred seconds to cross, then leaves the flame
 * alone for a while. Up runs from 0 at the hills to 1 at its highest. */
export function sunlight(time: number) {
  const across = min(1, ((time + 12) % (DAY + REST)) / DAY);
  const up = max(0, sin(across * PI));
  return { x: -0.1 + 1.2 * across, y: 0.4 - 0.55 * up, up, bright: smooth(up * 1.6) };
}

/** Lightning far behind the hills: one soft swell of light, never a flash. */
export function lightning(time: number) {
  const { age, turn } = spell(time, 23, 3.4, 400);
  const swell = age < 0 ? 0 : smooth(age / 0.7) * smooth((3.4 - age) / 2.6);
  return {
    x: 0.14 + 0.72 * random(turn * 3.3),
    y: 0.1 + 0.12 * random(turn * 5.1),
    bright: swell * (0.7 + 0.3 * random(turn * 7.7)),
  };
}

export const GUST = 8;
/** A gust of wind: how old it is and how hard it leans on the flame. */
export function wind(time: number) {
  const { age, turn } = spell(time, 24, GUST, 300);
  return { age, turn, lean: age < 0 ? 0 : sin((age / GUST) * PI) ** 2 };
}

export type Firefly = readonly [x: number, y: number, glow: number];
/** Fireflies, each wandering its own way through the part of the picture on
 * screen. A light swells quickly, fades slowly and rests dark in between. */
export function fireflies(
  time: number,
  flies: NonNullable<Air["flies"]>,
  rect: Rect,
  width: number,
): Firefly[] {
  const [count, from, to] = flies;
  const left = max(from, -rect.x / rect.w);
  const right = max(left + 0.1, min(to, (width - rect.x) / rect.w));
  return Array.from({ length: count }, (_, i) => {
    const beat = (time / (5.5 + 3 * random(i + 230)) + random(i + 240)) % 1;
    const glow = smooth(beat / 0.14) * smooth((0.72 - beat) / 0.5);
    const across = 0.5 + 0.5 * wander(time * 0.055 + i * 5.3, i + 210) + 0.05 * sin(time * 0.7 + i * 2);
    return [
      left + (right - left) * across,
      0.56 + 0.24 * wander(time * 0.07 + i * 2.7, i + 220) + 0.014 * sin(time * 1.1 + i * 1.7),
      glow,
    ];
  });
}
