import { breeze } from "./weather";

type Brush = CanvasRenderingContext2D;
const { sin, cos, PI } = Math;
const hash = (i: number) => {
  const v = sin(i * 59.712) * 4788.35;
  return v - Math.floor(v);
};

const cedar = ["#102b39", "#193b48", "#406465"];
type Twig = [x: number, y: number, bearing: number, length: number];
// Each anchor sits inside a painted bough. Small sprigs are flexible at
// their ends, with a lag between the twig bending and the needles turning.
const tips: Twig[] = [
  [387, 71, 0.46, 79],
  [441, 263, 0.46, 84],
  [1448, 45, 2.81, 84],
];

let needles: Path2D | undefined;
function blade(p: Brush, index: number, length: number, roll: number) {
  // Split tips read as brush marks at the scale of the distant trees.
  needles ??= new Path2D(
    "M0 0L.87 -.26 .44 -.05 1 -.07 .54 .04 .92 .18 .31 .09Z",
  );
  p.scale(length, length * roll);
  p.fillStyle = cedar[index];
  p.fill(needles);
}

function sprig(p: Brush, t: number, [x, y, angle, l]: Twig) {
  const gust = breeze(t, x);
  const count = 24;
  const arc = 0.08;
  p.save();
  p.translate(x, y);
  p.rotate(angle + arc * (gust + 0.19 * sin(t * 3.24 + x)));
  p.globalAlpha = 0.69;
  p.lineWidth = 1.1;
  p.strokeStyle = cedar[0];
  p.beginPath();
  p.moveTo(0, 0);
  const bend = l * arc * 0.8 * gust;
  p.quadraticCurveTo(l * 0.42, 0, l, bend);
  p.stroke();
  for (let j = 0; j < count; j++) {
    const u = (j + 0.9 * hash(j * x) + 0.5) / (count + 1);
    const id = x + j * 3;
    const r = hash(id) * 0.61 + 0.56;
    const twist = sin(t * (2.6 + r) + id) + gust;
    p.save();
    // Use the stem's quadratic itself so needles stay attached in gusts.
    p.translate(l * u * (0.84 + 0.16 * u), bend * u * u);
    p.rotate(
      (j % 2 ? 1 : -1) * (0.39 + 0.96 * hash(id + 11)) +
        1.5 * arc * gust * u +
        arc * twist,
    );
    blade(
      p,
      hash(id + 65) > 0.47 ? 1 : 0,
      0.19 * r * l * (1.21 - 0.54 * u),
      0.81 + 0.32 * sin(twist + 0.7),
    );
    p.restore();
  }
  p.restore();
}

// A loose group separates in depth as it leaves the branch. The airborne
// part is parameterized by release time so a late gust can lift it again.
function eddy(p: Brush, t: number) {
  const period = 19.3;
  const age = t + 4.6 + tips[0][1] * 0.013;
  const n = Math.floor(age / period);
  // The last few needles can still be falling at the next release.
  for (let cycle = n - 1; cycle <= n; cycle++) {
    const id = cycle * 31 + tips[0][0];
    const start = age - cycle * period - 2.77 * hash(id + 4);
    if (start >= 0 && start < 12) drift(p, t, id, start);
  }
}

function drift(p: Brush, t: number, id: number, start: number) {
  const [x, y, a, l] = tips[Math.floor(hash(id) * tips.length)];
  const wind = breeze(t, x);
  for (let i = 0; i < 6; i++) {
    const k = id + i * 83;
    const depth = hash(k + 19);
    const u = (start - hash(k + 5) * 1.46) / (6.7 + 3.62 * hash(k + 12));
    if (u <= 0 || u >= 1) continue;
    const phase = u * (9 + 7 * depth) + hash(k) * 6.28;
    const lift = sin(PI * u);
    const distance = u * (602 + 461 * depth);
    const px =
      x + l * cos(a) + (distance + lift * (64 * cos(phase) + 32 * wind));
    const py =
      y +
      l * sin(a) +
      u * (222 + 232 * hash(k + 32)) +
      lift * (43 * sin(phase) - 76 * depth - 44 * wind);
    const spin = phase * 1.31 + cos(phase) + 0.52 * wind;
    p.save();
    p.globalAlpha =
      Math.min(1, u * 11, (1 - u) * 6) *
      (0.58 + 0.39 * depth);
    p.translate(px, py);
    p.rotate(spin + 0.5 * cos(phase));
    blade(
      p,
      Math.floor(hash(k + 24) * 3),
      (5 + 10 * depth ** 2) * (1 + 0.22 * lift),
      (0.94 + 0.25 * depth) * cos(phase * 1.47),
    );
    p.restore();
  }
}

type Bank = [
  x: number,
  y: number,
  width: number,
  lean: number,
  colour: string,
  edge: string,
];
const reeds: Bank[] = [
  [0, 604, 156, 135, "#0c1a27", "#345452"],
  [192, 607, 109, 77, "#101928", "#3c6358"],
  [1553, 610, 182, 124, "#0d1f27", "#496952"],
];

export function foliage(p: Brush, t: number) {
  for (const tip of tips) sprig(p, t, tip);
  eddy(p, t);
  for (const [x, y, width, lean, base, edge] of reeds) {
    for (let j = 0; j < 32; j++) {
      const k = x + j * 53;
      const root = x + width * hash(k + 7);
      const wave = breeze(t, root) + 0.26 * sin(root * 0.053 - t * 2.3);
      const length = lean * (0.46 + hash(k) * 0.76);
      const angle = 0.71 + 0.35 * hash(k + 3) + 0.23 * wave;
      const dx = length * sin(angle),
        dy = length * cos(angle);
      const mid = dx * (0.26 + 0.13 * wave);
      const w = length * (0.016 + 0.032 * hash(k + 24));
      p.globalAlpha = 0.83;
      p.fillStyle = j % 5 ? base : edge;
      p.beginPath();
      p.moveTo(root, y);
      p.quadraticCurveTo(root + mid, y - dy * 0.88, root + dx, y - dy);
      p.quadraticCurveTo(root + mid + w, y - dy * 0.8, root + w, y);
      p.fill();
    }
  }
}
