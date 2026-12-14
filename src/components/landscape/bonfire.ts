import { halo } from "./sky";

type Brush = CanvasRenderingContext2D;
const { PI, sin, cos } = Math;
const cycle = (x: number) => x - Math.floor(x);

// Flat planes of folded paper, lit from below. Construct the paths only
// when the arena is first painted, never during server rendering.
const paper = [
  ["#ae5958", "M-10 -10L0 -14L10 -10L8 10L1 13L-8 11Z"],
  ["#c46455", "M-10 -10L0 -14L1 9L-8 11Z"],
  ["#e88156", "M-9 -2L-2 -6L3 -2L5 -4L9 0L8 10L1 13L-8 11Z"],
  ["#ffba69", "M-8 6L-3 1L-1 4L2 2L8 8L8 10L1 13L-8 11Z"],
  ["#ffdfa1", "M-8 11L0 8L8 10L1 13Z"],
  ["#af5848", "M-2 11L0 8L2 11Z"],
];
let folds: Path2D[] | undefined;

// Launch point, flight phase, scale. Lanterns at the far end of the
// stands drift more slowly and lose some colour in the haze.
const flights = [
  [1197, 0.81, 0.23],
  [1156, 0.13, 0.34],
  [1243, 0.37, 0.62],
  [1275, 0.55, 0.52],
  [1332, 0.23, 0.72],
  [1301, 0.7, 1.02],
];

// The same gust bends the flames, then reaches the lanterns above the ring.
function wind(t: number) {
  return 0.6 * sin(0.37 * t + 1.2 * sin(0.139 * t)) + 0.4 * cos(0.83 * t);
}

function lanterns(pen: Brush, t: number) {
  folds ??= paper.map(([, d]) => new Path2D(d));
  for (const [x, phase, size] of flights) {
    // Stagger launches and change the route only between flights.
    const flight = t / (35 - 12 * size) + phase + 0.065 * sin(0.17 * t + x);
    const age = cycle(flight);
    const id = x + 2.4 * Math.floor(flight);
    const breeze = wind(t - 3 * age);
    const sway = sin(t * (0.42 + size * 0.17) + id);
    const drift = (136 + 39 * cos(id)) * age + 19 * breeze + 9 * sway;
    const light = Math.min(1, age * 9, (1 - age) * 8) * (0.59 + 0.35 * size);
    const scale = size * (1 + 0.09 * sin(id) - 0.12 * age);
    pen.save();
    pen.translate(x + drift, 248 - 279 * age ** 1.16 + 4 * cos(t * 0.53 + id));
    pen.rotate(0.08 + 0.11 * sway + 0.1 * breeze);
    pen.scale(scale * (0.96 + 0.07 * cos(0.47 * t + id)), scale);
    pen.globalAlpha = light * (0.46 + 0.11 * sin(4.3 * t + id));
    halo(pen, 0, 7, 22, "#fb9c63");
    pen.globalAlpha = light;
    for (let j = 0; j < folds.length; j++) {
      pen.fillStyle = paper[j][0];
      pen.fill(folds[j]);
    }
    pen.restore();
  }
}

// Centers of the painted braziers on the approach and around the stands.
// The wind travels from the left edge of the ring up the hillside.
const braziers = [
  [1203, 501, 1],
  [1448, 463, 0.7],
  [1342, 436, 0.36],
  [1390, 423, 0.41],
  [850, 305, 0.49],
  [951, 371, 0.42],
  [1171, 245, 0.34],
  [1410, 231, 0.33],
  [1510, 228, 0.35],
  [1648, 246, 0.32],
  [1668, 326, 0.42],
] as const;

function hillside(pen: Brush, t: number) {
  pen.save();
  pen.globalCompositeOperation = "lighter";
  for (const [x, y, scale] of braziers) {
    const phase = t * (6.8 + 0.71 * sin(x)) + y;
    const lift = wind(t - (x - 850) / 367);
    const light =
      0.4 + 0.1 * sin(phase) + 0.06 * sin(phase * 1.7) + lift * 0.09;
    pen.save();
    pen.translate(x, y);
    pen.scale(scale, scale);
    pen.globalAlpha = light;
    halo(pen, 3, -10, 56, "#ff7d32");
    pen.fillStyle = "#ffd181";
    for (let j = -1; j <= 1; j++) {
      const sway = phase + j * 1.9;
      const h = 29 - 9 * Math.abs(j) + 5 * sin(sway) + 3 * cos(sway * 1.73);
      const u = j * 8;
      pen.beginPath();
      pen.moveTo(u - 6, 0);
      pen.quadraticCurveTo(
        u - 5 + 6 * cos(sway),
        -8,
        u + h * (0.52 + 0.41 * lift) + 4 * sin(sway),
        -h,
      );
      pen.quadraticCurveTo(u + 3 + 6 * sin(sway), -11, u + 6, -1);
      pen.fill();
    }
    pen.restore();
  }
  pen.restore();
}

let logs: Path2D | undefined;
const fireColors = ["#db603fcc", "#f78a46e8", "#ffcf7bfa"];

function fire(pen: Brush, t: number) {
  pen.translate(1288, 329);
  const breeze = wind(t);
  const gust =
    0.28 + 0.17 * breeze + 0.06 * sin(t * 1.91) + 0.04 * sin(t * 3.67);
  const flare = (0.5 + 0.5 * sin(t * 1.17 + 1.3 * cos(t * 0.67))) ** 4;
  pen.globalCompositeOperation = "lighter";
  pen.globalAlpha =
    0.43 + flare * 0.14 + 0.05 * sin(5.13 * t) + 0.04 * sin(11 * t);
  halo(pen, 5, -25, 111, "#ff8237");
  // A flare lights the ground in perspective, then dies back to a faint glow.
  pen.save();
  pen.scale(1, 0.32);
  pen.globalAlpha = 0.1 + flare * 0.17 + 0.025 * sin(t * 4.9);
  halo(pen, -4, 19, 204, "#ff9b49");
  pen.restore();
  pen.globalCompositeOperation = "source-over";
  pen.globalAlpha = 1;
  // The front logs still show through the gaps at the foot of the flame.
  logs ??= new Path2D(
    "M-56 0L-19 -4L-14 0L1 -18L12 -1L19 -4L56 0L220 -260H-56Z",
  );
  pen.clip(logs);

  // Broad strokes behind narrower, hotter ones. Each kink travels up
  // through a stroke before the wind catches its tip.
  for (let i = 0; i < 15; i++) {
    const layer = Math.floor(i / 5);
    const offset = ((i % 5) - 2) * (11 - layer * 2.5);
    const phase = t * (6.4 + 0.46 * sin(i * 2)) + i * 2.45;
    const h =
      (103 - 24 * layer - Math.abs(offset) * 2.2) *
      (0.94 + 0.17 * flare + 0.14 * sin(phase) + 0.08 * sin(t * 9 + i));
    const width = 11 - layer * 1.5 + 5 * cos(i * 3) ** 2;
    pen.fillStyle = fireColors[layer];
    pen.beginPath();
    for (let j = -12; j <= 12; j++) {
      const v = 1 - Math.abs(j) / 12;
      const y = h * v;
      const drift = y * gust + offset * v * 0.39 + 9 * v * sin(phase - v * 7);
      const edge =
        (1 - v) *
        width *
        (1 + 0.25 * cos(j * 3 + i + t * 8) + 0.1 * sin(phase - v * 9));
      pen.lineTo(offset + drift + (j > 0 ? edge : -edge), -y);
    }
    pen.fill();
  }
  for (let i = 0; i < 21; i++) {
    const age = cycle(i * 0.618 + t * (0.36 + 0.11 * sin(i)));
    const y = 39 + age * (97 + 42 * cos(i * 7 + t * 0.25));
    const x =
      y * (0.34 + 0.17 * wind(t - age)) + 32 * sin(i * 17) + 8 * sin(i + t * 2);
    pen.globalAlpha = sin(age * PI) * 0.85;
    pen.fillStyle = i % 2 ? "#ffb465" : "#f5824b";
    pen.beginPath();
    pen.ellipse(
      x,
      -y,
      0.95,
      2.6 + sin(i),
      0.32 + 0.4 * cos(t * 3 + i),
      0,
      PI * 2,
    );
    pen.fill();
  }
}

export function tournament(pen: Brush, t: number) {
  pen.save();
  pen.globalCompositeOperation = "source-over";
  hillside(pen, t);
  lanterns(pen, t);
  fire(pen, t);
  pen.restore();
}
