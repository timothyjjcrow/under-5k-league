import type { LandscapeName } from "./scene";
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

const skyTones = {
  sun: [0xa64457, 0xff9958, 0xffefac],
  blue: [0x787ac0, 0xffbc9d, 0xfff9d4],
  pearl: [0x6f85ac, 0xffe9be, 0xfffada],
  dusk: [0x392d6b, 0xac6592, 0xffb08b],
  moon: [0x0d2249, 0x447299, 0x9dcee0],
  storm: [0x171636, 0x393969, 0x9285a8],
};
type Tone = keyof typeof skyTones;
type Sky = [
  tone: Tone,
  center: number,
  height: number,
  speed: number,
  opacity: number,
  outline: string,
];

// Skyline silhouettes keep each depth of cloud behind the architecture.
// The open windows on the council wall and the round gate have their own sky.
const skies: Partial<Record<LandscapeName, Sky>> = {
  home: [
    "sun",
    64,
    102,
    1,
    0.56,
    "M352 0H1800V112L1700 105 1472 165 1467 88 1400 104 1383 166 1100 198 815 122 666 159 644 73 597 60 570 169 471 139 497 109 441 72 440 54 352 33Z",
  ],
  match: [
    "sun",
    141,
    295,
    1.3,
    0.68,
    "M598 0H1460L1330 64 1190 86 1072 149 1010 198 1025 277 1080 256 1070 411 868 400 786 334 816 323 852 207 806 177 753 124 697 94Z",
  ],
  inhouse: [
    "moon",
    82,
    142,
    0.78,
    0.53,
    "M510 0H1480L1403 31 1334 87 1352 132 1215 177 970 215 752 157 510 184 528 109Z",
  ],
  arena: [
    "sun",
    91,
    87,
    0.81,
    0.43,
    // Sky between the shadowed arch, the wings and the pines.
    "M874 0H1694L1634 96 1590 111 1596 88 1568 46 1544 44 1491 9Q1505 84 1440 141Q1374 81 1398 6L1315 72 1294 113 1222 127 1097 68 1011 96 917 60 782 103Z",
  ],
  crossing: [
    "sun",
    24,
    60,
    0.72,
    0.4,
    "M610 0H1800V76L1621 112 1606 39 1541 62 1524 118 1221 27 1174 24 925 108 791 71 697 97Z",
  ],
  ridge: [
    "pearl",
    98,
    181,
    1,
    0.7,
    "M843 0H1800V215L1731 232 1722 135 1659 173 1608 302 1100 304 774 251 497 319 313 298 313 160 771 147 691 95 845 72Z",
  ],
  harbor: [
    "blue",
    85,
    144,
    0.94,
    0.67,
    "M703 0H1800V42L1692 36 1635 84 1498 60 1413 168 1350 47 1264 84 1235 84 1187 123 1110 143 1069 225 1009 231 986 205 947 195 883 246 874 210 795 310 554 296 443 179 517 139 461 77 704 53Z",
  ],
  draft: [
    "sun",
    64,
    72,
    0.6,
    0.78,
    "M878 0H1194V44L1160 109 1142 109 1040 127 876 112ZM1481 69L1581 104 1481 122Z",
  ],
  orchard: [
    "sun",
    68,
    111,
    0.8,
    0.73,
    "M830 0H1345L1110 95 1040 154 920 203 743 139 790 76Z",
  ],
  relay: [
    "blue",
    164,
    238,
    -0.92,
    0.73,
    "M0 0H1800V145L1712 167 1690 231 1508 304 0 304Z",
  ],
  mill: [
    "pearl",
    108,
    183,
    1.07,
    0.7,
    "M0 0H1800V182L1650 146 1390 230 1268 100 1107 233 862 287 0 315Z",
  ],
  isles: [
    "blue",
    121,
    153,
    -0.8,
    0.61,
    "M600 0H1800V214L1591 260 1432 245 1420 148 1280 72 1136 154 971 233 502 302 474 180 581 133Z",
  ],
  beacon: [
    "storm",
    133,
    210,
    1.59,
    0.75,
    "M0 0H1800V80L1376 219 1337 123 1281 204 1170 299 402 347 231 230 338 152 196 93 0 76Z",
  ],
  heartwood: [
    "dusk",
    137,
    181,
    -0.85,
    0.37,
    "M0 0H830L681 143 602 272 413 279 201 226 0 278Z",
  ],
  summit: [
    "sun",
    186,
    205,
    0.77,
    0.49,
    "M591 0H1800V247L1536 298 1370 314 1322 194 1143 195 1117 309 256 360 263 254 547 199 461 114 821 81Z",
  ],
  trail: [
    "sun",
    168,
    115,
    -0.86,
    0.58,
    "M124 233L274 161 354 99 484 174 892 91 906 169 793 261 237 250ZM1186 256Q1218 128 1322 132Q1407 141 1425 220L1258 260Z",
  ],
  archive: [
    "moon",
    157,
    142,
    0.82,
    0.35,
    "M357 165L535 79 750 0H1420L1613 94 1500 195 1454 285 882 314 475 205 357 241Z",
  ],
  forge: [
    "storm",
    54,
    76,
    1.32,
    0.47,
    "M810 0H1227L1147 93 1120 167 955 155ZM1459 0H1660V68L1595 136Z",
  ],
};

const banks = new Map<string, HTMLCanvasElement>();
// Build a handful of small gouache cloud shapes on demand. A bank is a
// sequence of lit lobes with broken edges and streaks of reflected light.
function bank(tone: Tone, variant: number) {
  const key = tone + variant;
  const cached = banks.get(key);
  if (cached) return cached;
  const image = document.createElement("canvas");
  image.width = 320;
  image.height = 96;
  const brush = image.getContext("2d");
  if (!brush) return image;
  const pixels = brush.createImageData(320, 96);
  const [shade, mid, rim] = skyTones[tone];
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
  banks.set(key, image);
  return image;
}

const outlines = new Map<LandscapeName, Path2D>();
export function weather(
  pen: Brush,
  place: LandscapeName,
  t: number,
  night: number,
) {
  const layer = skies[place];
  if (!layer) return;
  const [tone, center, height, speed, opacity, path] = layer;
  const outline = outlines.get(place) ?? new Path2D(path);
  outlines.set(place, outline);
  // Share the skyline with the stars and wisps. Cloud banks pass in
  // front of the moon without crossing the rocks or overhanging trees.
  if (place === "home") sky(pen, t, 1110, 99, night, 46, outline);
  if (place === "inhouse") sky(pen, t, 1134, 127, 1, 39, outline);
  pen.clip(outline);
  const moon = place === "home" ? night : 0;
  // Advect two layers at different speeds. Number clouds by distance
  // travelled so no shape or group has to reset at a loop boundary.
  for (const near of [false, true]) {
    const offset = near ? 367 : 194;
    const wind = (near ? 18.7 : 7.46) * speed;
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
      const slope =
        (place === "relay" ? (960 - x) / 5300 : -0.09) +
        0.16 * (hash(id + 7) - 0.5);
      pen.save();
      pen.translate(x, y);
      pen.transform(1, slope, -0.57 + 0.15 * sin(0.13 * t + id), 1, 0, 0);
      const light =
        opacity * (near ? 1 : 0.76) * (0.84 + 0.15 * cos(t * 0.23 + id));
      for (let layer = 0; layer < 2; layer++) {
        const a = layer ? moon : 1 - moon;
        if (a === 0) continue;
        pen.globalAlpha = a * light;
        pen.drawImage(
          bank(layer ? "moon" : tone, Math.floor(4 * hash(id + 5))),
          -0.5 * w,
          -h * 0.58,
          w,
          h,
        );
      }
      pen.restore();
    }
  }
}

// Low wind in the canopy moves pools of light across the water. On the
// open hills a wider, slower shadow crosses the field below the cloud deck.
export function sunlight(p: Brush, place: LandscapeName, t: number) {
  if (place === "grove" || place === "heartwood") {
    const grove = place === "grove";
    p.translate(grove ? 1254 : 1250, grove ? 147 : 134);
    p.globalCompositeOperation = "lighter";
    const beam = p.createLinearGradient(0, 0, 0, 402);
    beam.addColorStop(0, "#fff0a600");
    beam.addColorStop(0.22, "#ffda7b");
    beam.addColorStop(0.76, "#ffcb5c66");
    beam.addColorStop(1, "#ff9b3900");
    p.fillStyle = beam;
    for (let i = 0; i < 11; i++) {
      const x = i * 22;
      const bend = breeze(t, x + 1181);
      const angle = 0.42 + 0.055 * i + 0.026 * bend + 0.035 * cos(i + 1.4 * t);
      const offset = 18 * cos(i * 27 + t * 0.26) + 38 * sin(i * 44);
      p.save();
      p.rotate(angle);
      p.globalAlpha = 0.031 + 0.017 * bend + 0.013 * sin(t * 0.57 + i * 4);
      p.beginPath();
      p.moveTo(offset - 6, 0);
      p.lineTo(offset + 8, 0);
      p.lineTo(56 + offset, 402);
      p.lineTo(-16 + offset, 402);
      p.fill();
      p.restore();
    }
  }
  if (place === "mill" || place === "ridge" || place === "isles") {
    const y = place === "isles" ? 468 : 545;
    p.translate(0, y);
    p.scale(1, 0.24);
    for (let i = 0; i < 3; i++) {
      const phase = (t + i * 21.7) * (place === "isles" ? -0.0147 : 0.0158);
      const x = -650 + 3100 * (phase - Math.floor(phase));
      p.globalAlpha = 0.16 + 0.05 * cos(t * 0.24 + i);
      const r = 453 + 80 * sin(t * 0.33 + i);
      const shadow = p.createRadialGradient(x, 0, 0, x, 0, r);
      shadow.addColorStop(0, "#432448");
      shadow.addColorStop(0.63, "#29184289");
      shadow.addColorStop(1, "#20144800");
      p.fillStyle = shadow;
      p.fillRect(x - r, -r, 2 * r, 2 * r);
    }
  }
}
