import { breeze } from "./weather";

type Brush = CanvasRenderingContext2D;
const { sin, cos } = Math;
const fraction = (x: number) => x - Math.floor(x);
const noise = (x: number) => fraction(28412.97 * sin(47.51 * x));

// Coordinates in the original 1800 × 600 painting. Keep the nearest
// reeds, rocks, jetty and moored boats in front of the moving surface.
const lake: {
  shore: string;
  horizon: number;
  chop: number;
  deep: string;
  sky: string;
  // Ribbon of colour cast by a boat, a lantern or the fire.
  reflections: [x: number, halfWidth: number, shade: string, light: string][];
} = {
  shore:
    "M261 415H695L720 456L911 456L1436 454L1748 467L1662 507L1578 545L1522 544L1409 600H746L677 568L477 539L431 551L383 485L235 493Z",
  horizon: 411,
  chop: 0.48,
  deep: "#021932",
  sky: "#35737d",
  reflections: [
    [936, 23, "#061933", "#f5a245"],
    [1136, 50, "#194851", "#56bc99"],
    [1162, 18, "#163335", "#ffad40"],
    [1301, 36, "#362639", "#e84228"],
    [1411, 56, "#2e323e", "#f38237"],
    [1543, 19, "#241f31", "#e78039"],
  ],
};

// Widen and spread out the wave fronts in perspective. The long swell,
// crossing wind and fine wavelets travel at different speeds. Neighbours
// brighten together as a slope turns toward the sky, then reveal the
// darker water below it. The reflected bands break up towards the viewer.
function swells(pen: Brush, t: number) {
  // The phone viewer can pan across a narrow slice of the panorama.
  // Leave a full crest of overlap so no stroke pops in at the edge.
  const { a: scaleX, d: scaleY, e: dx, f: dy } = pen.getTransform();
  const left = -dx / scaleX - 170;
  const right = Math.min(1900, (pen.canvas.width - dx) / scaleX + 170);
  const bottom = (pen.canvas.height - dy) / scaleY + 60;
  // Ripples follow the same gust that lifts the pennants a moment earlier.
  const gust = 0.89 + 0.14 * sin(0.087 * t) + 0.22 * breeze(t - 0.9, 1200);
  const wind = t * (0.68 + lake.chop * 0.31) + 1.7 * sin(t * 0.12);
  const reach = Math.min(1, 0.51 + 0.48 * lake.chop);
  for (let row = 0; row < 23; row++) {
    const z = (row + 0.5) / 23;
    const depth = 0.27 * z + 0.73 * z * z;
    const y = lake.horizon + (600 - lake.horizon) * depth;
    if (y > bottom) break;
    const scale = 0.31 + z * 0.86;
    const step = 89 * scale;
    const height = scale * scale * lake.chop * gust;
    const first = Math.max(0, Math.floor(left / step));
    for (let i = first; i * step < right; i++) {
      const id = 87 * row + i + 2;
      const u = i * step + step * noise(id);
      const v = y + scale * (noise(id + 87) * 14 - 7);
      const swell = sin(
        0.022 * u - 0.187 * v + 1.77 * wind + 0.64 * cos(0.006 * u - 0.19 * t),
      );
      const cross = cos(0.043 * u + 0.28 * v - 1.56 * wind);
      const ripple = sin(id + wind * (2.4 + noise(id - 51)));
      const tilt = 0.54 * swell + 0.3 * cross + 0.16 * ripple;
      const x = u + scale * (15 * cross - 9 * swell);
      const level = v + height * (5 * swell + 3 * cross);
      const width =
        step * reach * (0.29 + 0.46 * noise(id + 16) + 0.15 * cross);
      const h = height * (6 + 5 * noise(id - 17) + 2 * ripple);
      const lift = h * 0.5 * cross;
      const lip = level - h * (0.42 + 0.25 * swell);
      pen.globalAlpha = 0.4 * Math.abs(tilt);
      pen.fillStyle = tilt > 0 ? lake.sky : lake.deep;
      pen.beginPath();
      pen.moveTo(x - width, level - lift);
      pen.quadraticCurveTo(
        x - width * 0.56,
        lip - lift * 0.9,
        x - width * 0.28,
        lip + 0.17 * h,
      );
      pen.lineTo(x + width * 0.12, lip);
      pen.quadraticCurveTo(
        x + width * 0.38,
        lip + lift * 0.44,
        x + width,
        level + lift,
      );
      pen.lineTo(x + width * 0.41, level + lift + 0.14 * h);
      pen.quadraticCurveTo(
        x + width * 0.28,
        level + 0.49 * h,
        x - width * 0.22,
        level + 0.18 * h,
      );
      pen.lineTo(x - width * 0.41, level + 0.34 * h - lift * 0.65);
      pen.fill();
      const source =
        x + (0.3 + depth) * (28 * cross + 16 * ripple + 13 * swell);
      for (const [center, radius, shade, light] of lake.reflections) {
        // Ease the colour across the edge as the facet turns, especially
        // where the reflection of a small lantern passes through it.
        const distance =
          Math.abs(source - center) / (radius * (0.85 + 0.53 * depth));
        if (distance >= 1) continue;
        // A narrow source can only light a small part of the slope.
        const half = Math.min(width * 0.81, radius * (0.38 + 0.23 * depth));
        const mid = x + (center - source) * (0.14 * width / radius);
        const line = level - 0.16 * h;
        pen.globalAlpha = 0.71 * (1 - distance * distance) * Math.abs(tilt);
        pen.fillStyle = tilt > 0 ? light : shade;
        pen.beginPath();
        pen.moveTo(mid - half, line);
        pen.quadraticCurveTo(mid - half * 0.27, line - h, mid + half, line);
        pen.quadraticCurveTo(mid + half * 0.46, line + h * 0.51, mid - half, line);
        pen.fill();
      }
      if (tilt > 0.41) {
        pen.globalAlpha = 0.82 * (tilt - 0.41);
        pen.fillStyle = "#fffbd9";
        pen.beginPath();
        pen.moveTo(x - width * 0.48, lip - lift * 0.65);
        pen.lineTo(x - width * 0.14, lip + 0.14 * h);
        pen.lineTo(x + width * 0.35, lip + lift * 0.33);
        pen.lineTo(x - width * 0.07, lip - 0.1 * h);
        pen.fill();
      }
    }
  }
}

let shore: Path2D | undefined;
export function tides(pen: Brush, t: number) {
  shore ??= new Path2D(lake.shore);
  pen.clip(shore);
  swells(pen, t);
}
