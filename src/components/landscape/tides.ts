import type { LandscapeName } from "./scene";
import { streams } from "./water";
import { breeze } from "./weather";

type Brush = CanvasRenderingContext2D;
const { sin, cos, PI } = Math;
const fraction = (x: number) => x - Math.floor(x);
const noise = (x: number) => fraction(28412.97 * sin(47.51 * x));

// Coordinates in the original 1800 × 600 painting. Keep the nearest
// reeds, rocks, jetty and moored boats in front of the moving surface.
type Basin = {
  shore: string;
  clip?: Path2D;
  horizon: number;
  chop: number;
  deep: string;
  sky: string;
  // Ribbon of colour cast by a sail, tree, bridge or lantern.
  reflections: [x: number, halfWidth: number, shade: string, light: string][];
};
const basins: Partial<Record<LandscapeName, Basin>> = {
  harbor: {
    shore:
      "M116 384H810V394H1107L1124 402H1405V398H1800V600H225L185 532L116 496Z",
    horizon: 383,
    chop: 1,
    deep: "#04506d",
    sky: "#82eef2",
    reflections: [
      [927, 110, "#458783", "#ffce63"],
      [1204, 97, "#893737", "#ff8d32"],
      [1334, 101, "#732c4c", "#ef562c"],
      [1570, 96, "#006c55", "#aedf55"],
    ],
  },
  orchard: {
    shore:
      "M526 400H862L919 417L1113 425L1123 432L1574 438L1800 451V600H390L275 505L321 484L267 469L340 444L526 439Z",
    horizon: 398,
    chop: 0.64,
    deep: "#0e495b",
    sky: "#6cd6b6",
    reflections: [
      [1065, 91, "#813933", "#ff651f"],
      [1206, 68, "#0e2837", "#805340"],
      [1303, 62, "#893f37", "#ffac39"],
      [1580, 118, "#802f30", "#ef4028"],
      [1742, 68, "#773031", "#ef5429"],
    ],
  },
  grove: {
    shore: "M319 439L1379 442L1800 448V600H296L292 562L244 483L319 456Z",
    horizon: 438,
    chop: 0.5,
    deep: "#21736f",
    sky: "#c4faba",
    reflections: [
      [1112, 100, "#496e64", "#ed8870"],
      [1288, 92, "#e1a485", "#fff4aa"],
      [1516, 182, "#679085", "#ff8e93"],
    ],
  },
  inhouse: {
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
  },
  beacon: {
    shore:
      "M261 459H1034L1016 500L971 511L1039 517L1055 538L1149 538L1204 517L1181 580L1306 585L1294 600H0V524L108 527L210 543L322 545L304 503L275 465Z",
    horizon: 457,
    chop: 1.48,
    deep: "#011e32",
    sky: "#438c97",
    reflections: [[519, 238, "#0c2543", "#446b8e"]],
  },
};

// Widen and spread out the wave fronts in perspective. The long swell,
// crossing wind and fine wavelets travel at different speeds. Neighbours
// brighten together as a slope turns toward the sky, then reveal the
// darker water below it. The reflected bands break up towards the viewer.
function swells(pen: Brush, sea: Basin, t: number) {
  // The phone viewer can pan across a narrow slice of the panorama.
  // Leave a full crest of overlap so no stroke pops in at the edge.
  const { a: scaleX, d: scaleY, e: dx, f: dy } = pen.getTransform();
  const left = -dx / scaleX - 170;
  const right = Math.min(1900, (pen.canvas.width - dx) / scaleX + 170);
  const bottom = (pen.canvas.height - dy) / scaleY + 60;
  // Ripples follow the same gust that lifts the pennants a moment earlier.
  const gust = 0.89 + 0.14 * sin(0.087 * t) + 0.22 * breeze(t - 0.9, 1200);
  const wind = t * (0.68 + sea.chop * 0.31) + 1.7 * sin(t * 0.12);
  const reach = Math.min(1, 0.51 + 0.48 * sea.chop);
  for (let row = 0; row < 23; row++) {
    const z = (row + 0.5) / 23;
    const depth = 0.27 * z + 0.73 * z * z;
    const y = sea.horizon + (600 - sea.horizon) * depth;
    if (y > bottom) break;
    const scale = 0.31 + z * 0.86;
    const step = 89 * scale;
    const height = scale * scale * sea.chop * gust;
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
      pen.fillStyle = tilt > 0 ? sea.sky : sea.deep;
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
      for (const [center, radius, shade, light] of sea.reflections) {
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

// A broken line of white water curls along the crest. Each surge starts
// at a different point along the rocks and trails away into the undertow.
function wash(
  pen: Brush,
  t: number,
  x: number,
  y: number,
  width: number,
  rise: number,
) {
  const clock =
    t * (0.196 + 0.073 * noise(x)) + 0.05 * sin(t * 0.66) + noise(x + 34);
  const age = fraction(clock);
  const id = Math.floor(clock) + x;
  const surge = sin(PI * age);
  const lift = rise * (0.64 + 0.53 * noise(id)) * surge;
  const center =
    x + width * (0.34 * (noise(id + 23) - 0.5) + 0.16 * (age - 0.5));
  const line = y + (age - 0.5) * rise * 1.5;
  const span = width * (0.51 + 0.44 * age);
  // The face is darker under the lip. The back scatters a little sky light.
  pen.globalAlpha = 0.28 * surge;
  pen.fillStyle = "#54c0cb";
  pen.beginPath();
  pen.moveTo(center - span, line);
  pen.bezierCurveTo(
    center - span * 0.4,
    line,
    center - span * 0.3,
    line - lift * 1.3,
    center,
    line - lift,
  );
  pen.quadraticCurveTo(
    center + span * 0.63,
    line + lift * 0.22,
    center + span,
    line,
  );
  pen.quadraticCurveTo(
    center + span * 0.16,
    line - lift * 0.34,
    center - span,
    line,
  );
  pen.fill();
  pen.fillStyle = "#fff9d9";
  for (let i = 0; i < 53; i++) {
    const key = 59 * id + i;
    const u = i / 26 - 1;
    const foam = 1 - u * u;
    const px = center + span * (u + 0.061 * (noise(key + 1) - 0.5));
    const py =
      line -
      lift * foam * foam +
      rise *
        (0.11 * sin(u * 9 + id - 5 * age) +
          0.07 * cos(u * 21 + id) +
          0.16 * (noise(key) - 0.5));
    const splash = rise * (0.09 + 0.79 * noise(key + 12) ** 2) * age * foam;
    const length = span * (0.016 + 0.073 * noise(key + 81));
    pen.globalAlpha = surge * foam * (0.22 + 0.51 * noise(key + 60));
    pen.beginPath();
    pen.moveTo(px - length, py - 2);
    pen.lineTo(px, py - 0.6);
    pen.lineTo(px + length, py - 1.6);
    pen.lineTo(px + length * 0.2, py + 1.3);
    pen.lineTo(px - splash * (0.34 + 1.03 * noise(key + 33)), py + splash);
    pen.lineTo(px - length * 0.21, py + 0.8);
    pen.fill();
    if (rise > 5) {
      const arc = foam * lift * noise(key + 9) * 0.74;
      pen.fillRect(px + arc * 0.76, py - arc, 1.3, 1.1 + noise(key + 42));
    }
  }
}

export function tides(
  pen: Brush,
  place: LandscapeName,
  t: number,
  night: number,
) {
  if (place === "home" || place === "crossing") {
    streams(pen, t, place, night);
    return;
  }
  const sea = basins[place];
  if (!sea) return;
  pen.save();
  sea.clip ??= new Path2D(sea.shore);
  pen.clip(sea.clip);
  swells(pen, sea, t);
  if (place === "beacon") {
    wash(pen, t, 424, 543, 164, 18);
    wash(pen, t, 795, 552, 223, 26);
    wash(pen, t, 657, 507, 136, 11);
    wash(pen, t, 1057, 573, 179, 24);
    wash(pen, t, 139, 560, 182, 19);
  } else if (place === "harbor") {
    wash(pen, t, 1175, 407, 108, 4);
    wash(pen, t, 1371, 407, 79, 3);
    wash(pen, t, 1560, 403, 71, 3);
    wash(pen, t, 894, 402, 90, 3);
  }
  pen.restore();
}
