import { birds, halo } from "./sky";
import { breeze } from "./weather";

type Brush = CanvasRenderingContext2D;
const { sin, cos, PI } = Math;
const cycle = (n: number) => n - Math.floor(n);

// Each fire starts at the lip of a bowl on the west stair, the judges'
// gallery or the near parapet. The same gust travels down the line of
// torches as through the flags above them.
const fires = [
  [748, 330, 11], [794, 335, 14], [858, 409, 11], [876, 428, 13],
  [917, 445, 13], [950, 454, 14], [1017, 466, 18], [1104, 287, 10],
  [1223, 284, 8], [1339, 281, 9], [1515, 281, 8], [1609, 294, 9],
  [1030, 331, 12], [1068, 382, 10], [1088, 324, 8], [1343, 316, 7],
  [1492, 319, 9], [1624, 343, 10], [1627, 366, 9], [1595, 454, 11],
  [1500, 474, 12], [1407, 481, 15], [1214, 533, 15], [1049, 508, 12],
] as const;

function torches(p: Brush, t: number) {
  p.save();
  p.globalCompositeOperation = "lighter";
  for (const [x, y, size] of fires) {
    const gust = breeze(t, x);
    const phase = t * (6.7 + sin(x) * 1.25) + y;
    const strength = 0.94 + 0.17 * sin(phase) + 0.12 * sin(phase * 1.6 + x);
    p.globalAlpha = 0.44 * strength;
    halo(p, x, y - size * 0.5, size * (1.9 + strength), "#ff6a1e");
    for (let i = -1; i <= 1; ++i) {
      const u = x + size * i * 0.17;
      const h = size * (strength - 0.39 * Math.abs(i) + 0.18 * sin(phase + i * 2));
      const lean = h * (0.22 + 0.32 * gust + 0.12 * cos(phase + i));
      const curl = h * 0.22 * sin(phase * 1.38 + i);
      p.fillStyle = i ? "#ff8c29" : "#ffd971";
      p.globalAlpha = i ? 0.73 : 0.93;
      p.beginPath();
      p.moveTo(u - size * 0.15, y);
      p.bezierCurveTo(u - h * 0.3, y - h * 0.34, u + curl, y - h * 0.6, u + lean, y - h);
      p.quadraticCurveTo(u + size * 0.3 + curl, y - h * 0.3, u + size * 0.12, y);
      p.fill();
    }
    if (size < 10) continue;
    for (let i = 0; i < 3; i++) {
      const age = cycle(t * (0.37 + 0.07 * cos(i + x)) + x * 0.75 + i / 3);
      const drift = (0.95 + gust * 0.7) * age * size;
      p.globalAlpha = sin(PI * age) * 0.91;
      p.fillStyle = "#ffc567";
      p.fillRect(x + drift + sin(phase * 0.43 + i) * 4, y - (0.6 + 1.7 * age) * size, 1.3, 2.3);
    }
  }
  p.restore();
}

// Upper and lower rows in the packed stands. Individual lights bob and
// disappear behind heads as a cheer makes its way around the terraces.
const galleries = [
  [841, 309, 947, 283, 8], [865, 368, 996, 325, 13],
  [933, 406, 1046, 353, 10], [1038, 279, 1317, 275, 5],
  [1073, 324, 1312, 313, 10], [1530, 278, 1672, 292, 8],
  [1513, 310, 1664, 361, 11], [1055, 478, 1317, 519, 13],
  [1332, 521, 1548, 473, 13],
] as const;

function stands(p: Brush, t: number) {
  p.save();
  p.fillStyle = "#ffe7a0";
  for (const [left, start, right, end, depth] of galleries) {
    for (let i = 0; i < 27; ++i) {
      const seed = left + i * 32.74;
      const u = (i + 0.5 + 0.48 * sin(seed)) / 27;
      const x = left + u * (right - left);
      const y = start + (end - start) * u - sin(PI * u) * 4 + depth * cos(seed * 0.4);
      const cheer = Math.max(0, sin(t * 0.31 + 0.83 * cos(t * 0.15) - 0.008 * x + y * 0.012)) ** 8;
      const bob = sin(t * (2.5 + cos(seed)) + seed);
      const lit = 0.5 + 0.5 * cos(t * (0.87 + 0.22 * sin(i)) + seed);
      p.globalAlpha = (0.44 * lit + 0.53 * cheer) * lit;
      p.fillRect(x, y - (1 + bob) * (0.8 + 2.1 * cheer), 2.4, 2.9);
    }
  }
  p.restore();
}

function sunlight(p: Brush, t: number) {
  p.save();
  p.globalCompositeOperation = "lighter";
  const light = 0.5 + 0.32 * sin(t * 0.61) + 0.17 * sin(t * 1.11);
  p.globalAlpha = 0.22 + 0.22 * light;
  halo(p, 1446, 92, 84, "#ffdd75");
  p.globalAlpha = 0.14 + 0.2 * light;
  halo(p, 1435, 267, 86, "#ff9e47");

  // The polished stone catches light across the oval, not across the text.
  p.translate(1310, 399);
  p.rotate(-0.055);
  p.scale(1, 0.26);
  p.globalAlpha = 0.21 + 0.23 * light;
  halo(p, 0, 0, 160, "#ffc553");
  for (const direction of [-1, 1]) {
    const angle = t * 0.27 + 0.28 * sin(t * 0.39) + direction * PI / 2;
    const x = 230 * cos(angle), y = 230 * sin(angle);
    p.globalAlpha = 0.7;
    halo(p, x, y, 35, "#ffcc66");
    halo(p, x, y, 10, "#fff8bc");
  }
  p.restore();
}

export function tournament(p: Brush, t: number) {
  p.save();
  p.translate(0, 32);
  birds(p, t, 1194, 796, 0);
  p.restore();
  sunlight(p, t);
  stands(p, t);
  torches(p, t);
}
