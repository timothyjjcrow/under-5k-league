import { noise, sky } from "./sky";

type Brush = CanvasRenderingContext2D;
const { sin, cos } = Math;
const hash = (id: number) => {
  const n = 4973.725 * sin(id * 12.345);
  return n - Math.floor(n);
};

/** Wind strength variation. Gust fronts travel across the 1800-unit landscape. */
export function breeze(t: number, x: number) {
  const phase = t - x * 0.0014;
  return (
    0.46 * Math.sin(0.77 * phase + 0.79 * Math.sin(0.128 * phase)) +
    0.29 * Math.sin(0.319 * phase + 2.1) +
    0.16 * Math.sin(phase * 1.24) +
    0.09 * Math.sin(0.052 * phase)
  );
}

// The painted sky, clear of the rocks and overhanging trees, and the shades
// its clouds are painted in.
const outline =
  "M510 0H1480L1403 31 1334 87 1352 132 1215 177 970 215 752 157 510 184 528 109Z";
const [shade, mid, rim] = [0x0d2249, 0x447299, 0x9dcee0];
const center = 82;
const height = 142;

const banks = new Map<number, HTMLCanvasElement>();
// Build a handful of small gouache cloud shapes on demand. A bank is a
// sequence of lit lobes with broken edges and streaks of reflected light.
function bank(variant: number) {
  const cached = banks.get(variant);
  if (cached) return cached;
  const image = document.createElement("canvas");
  image.width = 320;
  image.height = 96;
  const brush = image.getContext("2d");
  if (!brush) return image;
  const pixels = brush.createImageData(320, 96);
  const id = 19 * variant;
  const lobes = Array.from({ length: 9 }, (_, i) => {
    const crest = Math.max(0, 1 - Math.abs(i - (2.5 + variant)) / 4);
    const r = 0.08 + (0.18 + 0.76 * hash(id + i + 13)) * crest;
    return {
      x: 39 + i * 29 + 23 * hash(i + id),
      y: 57 + 16 * hash(i + id + 43) - 26 * r,
      w: 23 + 41 * r,
      h: 3 + 33 * r,
    };
  });
  for (let y = 0, index = 0; y < 96; y++) {
    for (let x = 0; x < 320; x++, index += 4) {
      const u = x + y * 0.81;
      const grain = noise(u * 0.35, y * 0.44) - 0.5;
      const broken = noise(5 * variant + u * 0.051, y * 0.093) - 0.5;
      const bias =
        broken * 0.72 + grain * 0.33 + (noise(u * 0.15, y * 0.24) - 0.5) * 0.51;
      let depth = -1,
        light = 0;
      for (const lobe of lobes) {
        const a = (x - lobe.x) / lobe.w;
        const b = (y - lobe.y) / lobe.h;
        const d = 1 - a * a - b * b;
        if (d > depth) {
          depth = d;
          light = -0.48 * a - 0.81 * b + 0.28 * d;
        }
      }
      const alpha = Math.min(
        1,
        (depth + bias) * 2.8 + 0.27,
        x / 24,
        (320 - x) / 24,
        (96 - y) / 15,
        y / 9,
      );
      if (alpha <= 0) continue;
      const f = Math.min(
        2,
        Math.max(0, 0.84 + light * 1.4 + bias + grain * 0.21),
      );
      const a = f < 1 ? shade : mid;
      const b = f < 1 ? mid : rim;
      for (let i = 0; i < 3; i++) {
        const shift = 16 - i * 8;
        const c = (a >> shift) & 255;
        pixels.data[index + i] =
          c + (((b >> shift) & 255) - c) * (f < 1 ? f : f - 1);
      }
      pixels.data[index + 3] =
        255 * alpha * (0.91 + grain * 0.21) * Math.min(1, 0.57 + f * 0.51);
    }
  }
  brush.putImageData(pixels, 0, 0);
  banks.set(variant, image);
  return image;
}

let skyline: Path2D | undefined;
export function weather(pen: Brush, t: number) {
  skyline ??= new Path2D(outline);
  // Share the skyline with the stars and wisps. Cloud banks pass in
  // front of the moon without crossing the rocks or overhanging trees.
  sky(pen, t, 1134, 127, 1, 39, skyline);
  pen.clip(skyline);
  // Advect two layers at different speeds. Number clouds by distance
  // travelled so no shape or group has to reset at a loop boundary.
  for (const near of [false, true]) {
    const offset = near ? 367 : 194;
    const wind = (near ? 18.7 : 7.46) * 0.78;
    const s =
      -wind * (t + 1.15 * sin(0.073 * t) + 0.46 * sin(0.221 * t)) + offset;
    const step = near ? 643 : 498;
    const head = Math.floor(s / step);
    for (let i = head - 1; i <= head + 6; i++) {
      const id = i * 17 + offset + height;
      // High winds stretch the leading edge while the cloud thins.
      // Each bank has a different drift relative to its neighbours.
      const swell = sin(t * (0.08 + 0.05 * hash(id + 2)) + id);
      const x = i * step - s + 114 * hash(id) + 12 * swell;
      const y =
        center +
        height * (0.19 * (near ? -1 : 1) + (hash(id + 3) - 0.5) * 0.6) +
        5 * sin(0.14 * t + id);
      const w = (near ? 495 : 302) * (0.66 + 0.62 * hash(id + 1) + 0.04 * swell);
      if (x < -w || x > 1800 + w) continue;
      const h = Math.min(
        1.26 * height,
        w * (0.08 + 0.34 * hash(id + 6) ** 1.6) * (1 - 0.14 * swell),
      );
      const slope = -0.09 + 0.16 * (hash(id + 7) - 0.5);
      pen.save();
      pen.translate(x, y);
      pen.transform(1, slope, -0.57 + 0.15 * sin(0.13 * t + id), 1, 0, 0);
      pen.globalAlpha =
        0.53 * (near ? 1 : 0.76) * (0.84 + 0.15 * cos(t * 0.23 + id));
      pen.drawImage(
        bank(Math.floor(4 * hash(id + 5))),
        -0.5 * w,
        -h * 0.58,
        w,
        h,
      );
      pen.restore();
    }
  }
}
