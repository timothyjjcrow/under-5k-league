import { weather } from "./weather";
import { tides } from "./tides";
import { foliage } from "./foliage";
import { halo } from "./sky";
import { falls, mist, reflection, ripples } from "./water";

type Brush = CanvasRenderingContext2D;
const { sin, cos, PI } = Math;
const fraction = (n: number) => n - Math.floor(n);
const seed = (i: number) => fraction(sin(i * 137.54) * 3987.123);

function landing(pen: Brush, t: number) {
  falls(pen, t, 1168, 219, 159, 31, -31);
  mist(pen, t, 965, 398, 340);
  mist(pen, t, 1135, 380, 164);
  pen.globalCompositeOperation = "lighter";
  // A faint curtain of light follows the painted fold of the aurora.
  // Paint the same narrow gradient under a different transform per stroke.
  const band = pen.createLinearGradient(0, -1, 0, 0);
  band.addColorStop(0, "#51aacc00");
  band.addColorStop(0.9, "#5cffbd");
  band.addColorStop(1, "#57dba500");
  pen.fillStyle = band;
  // Follow the S-shaped band above the lake. Uneven overlapping strokes
  // avoid regular stripes and keep the two bright folds softly moving.
  for (let i = 0; i < 74; i++) {
    const u = (i + seed(i)) / 74;
    const fold = u * 6.4 + 0.28 * sin(t * 0.24) + 0.17 * cos(t * 0.43);
    const x = 421 + 410 * u + 106 * sin(fold) + 8 * cos(23 * u - t * 0.38);
    const y = 164 - 161 * u + 7 * sin(12 * u - t * 0.29);
    const height = 63 + 23 * sin(u * 17 + t * 0.42) + 18 * seed(i + 17);
    const width = 11 + 22 * seed(i + 1);
    pen.save();
    pen.globalAlpha =
      sin(PI * u) *
      (0.034 + 0.021 * cos(25 * u - t * 0.73) + 0.018 * seed(i + 3));
    pen.transform(1, 0, -21 - 9 * cos(fold + 0.49), height, x, y);
    pen.fillRect(-width * 0.5, -1, width, 1);
    pen.restore();
  }
  for (const [x, y, radius, color] of [
    [935, 379, 26, "#ffb13f"],
    [1162, 379, 27, "#ffb83f"],
    [1299, 330, 59, "#ff531e"],
    [1411, 337, 73, "#ff902b"],
    [1541, 352, 43, "#ff992a"],
  ] as const) {
    pen.globalAlpha = 0.31 + 0.1 * cos(x + t * 3.1) + 0.04 * sin(t * 6.8);
    halo(pen, x, y, radius, color);
    reflection(pen, t, x - 2, 467, 0.5 * radius, x > 1500 ? 68 : 108, color);
  }
  // Short paired firefly flashes. Their paths meander independently
  // along the shore and the glow contracts as each light goes out.
  for (let i = 1; i <= 33; i++) {
    const drift = t * (0.29 + 0.24 * seed(i * 7)) + i;
    const x = 603 + seed(i) * 968 + 52 * sin(drift) + 9 * cos(drift * 3.25);
    const y =
      319 + seed(i + 65) * 106 + 17 * cos(drift * 1.63) + 8 * sin(drift * 2.74);
    const cycle = t * (0.104 + 0.084 * seed(i + 44)) + seed(i + 113);
    const f = fraction(cycle);
    const echo = 0.23 + 0.1 * seed(i + 37 * Math.floor(cycle));
    const glow = Math.max(
      0,
      1 - Math.abs(f - 0.18) * 6,
      0.76 - Math.abs(f - 0.18 - echo) * 6,
    );
    if (!glow) continue;
    pen.globalAlpha = glow * glow * (3 - 2 * glow);
    halo(pen, x, y, 3 + 3.5 * glow, "#fff781");
  }
  ripples(pen, t);
}

/** One frame of the inhouse lake, over its painting. */
export function paintScene(pen: Brush, t: number) {
  for (const layer of [weather, tides, landing, foliage]) {
    pen.save();
    layer(pen, t);
    pen.restore();
  }
}
