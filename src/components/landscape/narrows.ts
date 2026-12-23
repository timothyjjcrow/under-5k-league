import { halo } from "./sky";

type Brush = CanvasRenderingContext2D;
const { sin, cos, PI } = Math;
const fraction = (v: number) => v - Math.floor(v);
const noise = (n: number) => fraction(sin(n * 29.7) * 2712.52);

// Concentric ripples spread where a maple leaf touches the water.
function eddy(pen: Brush, x: number, y: number, r: number, strength: number) {
  pen.strokeStyle = "#ffebb1";
  pen.lineWidth = 1.7;
  pen.save();
  pen.globalAlpha *= strength;
  pen.beginPath();
  pen.ellipse(x, y, r, r * 0.17, 0, 0.24, PI * 1.23);
  pen.moveTo(x + 3 - r * 0.67, y);
  pen.ellipse(x + 3, y, r * 0.67, r * 0.12, 0, PI, PI * 1.95);
  pen.stroke();
  pen.restore();
}

// Small paper lanterns drift out from the boathouse. A row of broken
// highlights follows each one, staying level while the paper rocks.
function lanterns(pen: Brush, t: number) {
  for (let i = 0; i < 6; i++) {
    const cycle = t / (107 + i * 4.7) + i / 6;
    const u = fraction(cycle);
    const id = i + Math.floor(cycle) * 6;
    const phase = t * 1.24 + id * 7.2;
    const swell = sin(phase) + 0.44 * sin(phase * 1.71);
    const x = 1310 - 861 * u + 12 * sin(6 * u + id);
    const y = 452 + 59 * u + 36 * noise(id) + 1.5 * swell;
    const light = 0.86 + 0.08 * sin(phase * 3.7) + 0.05 * cos(phase * 6.9);
    const opacity = Math.min(1, u * 13, (1 - u) * 7);
    pen.save();
    pen.translate(x, y);
    const size = 0.52 + (y - 452) * 0.006;
    pen.scale(size, size);
    pen.fillStyle = "#ffce79";
    for (let j = 0; j < 12; j++) {
      const depth = j / 12;
      const wave = sin(phase * 1.6 - j) + 0.5 * cos(phase * 1.3 + j * 1.7);
      const width = (11 + 3.5 * wave) * (1 - depth);
      pen.globalAlpha = opacity * light * (1 - depth) * 0.8;
      pen.fillRect(wave * (1 + 3 * depth) - width / 2, 2 + j * 2.5, width, 1.5);
    }
    pen.rotate(0.05 * swell);
    pen.globalAlpha = opacity * light;
    halo(pen, 0, -8, 31, "#ff931e");
    pen.globalAlpha = opacity;
    pen.fillStyle = "#703125";
    pen.fillRect(-11, -3, 22, 4);
    pen.fillStyle = i % 2 ? "#da4820" : "#f08729";
    pen.fillRect(-8, -20, 16, 17);
    pen.fillStyle = "#ffdf84";
    pen.fillRect(-6, -18, 9, 14);
    pen.fillStyle = "#ffab45";
    pen.fillRect(4, -18, 3, 14);
    pen.globalAlpha = opacity * light;
    halo(pen, -1, -10, 7, "#fff5b7");
    pen.restore();
  }
}

let maple: Path2D | undefined;
const leaves = ["#c93812", "#ea6724", "#ffb13d", "#b53014"];
export function narrows(pen: Brush, t: number) {
  for (const x of [1134, 1160, 1276, 1325]) {
    pen.globalAlpha = 0.28 + 0.09 * cos(t * 2 + x);
    halo(pen, x, 332, 41, "#ffb734");
  }
  maple ??= new Path2D(
    "M0 7L-1 2L-7 1L-4 -1L-6 -5L-2 -3L0 -9L2 -3L6 -5L4 -1L7 1L1 2Z",
  );
  pen.globalAlpha = 1;
  for (let i = 0; i < 59; i++) {
    const rate = 0.033 + noise(i + 82) * 0.051;
    const age = fraction(noise(i) + t * rate);
    const size = 0.33 + noise(i + 34) ** 2;
    // Flatten and slow as the leaf lands on the surface.
    const floating = Math.max(0, (age - 0.83) / 0.17);
    const lift = Math.min(1, Math.max(0, (0.83 - age) * 9));
    const fallTime = t - (floating * 0.17) / rate;
    const phase = fallTime * (0.8 + noise(i + 11)) + i;
    const wind = 41 * sin(0.09 * fallTime) + 56 * sin(0.26 * fallTime);
    const x =
      (i % 3 ? 1140 : 50) +
      noise(i + 21) * 560 +
      wind +
      53 * sin(phase) -
      156 * age;
    const y =
      (474 + noise(i + 81) * 103) * Math.min(1, age / 0.83) +
      18 * sin(phase * 1.7) * lift;
    pen.save();
    pen.globalAlpha = Math.min(1, age * 9, (1 - age) * 12);
    if (floating && i % 3) {
      eddy(pen, x, y, 36 * floating * size, 0.59 * sin(PI * floating));
    }
    pen.translate(x, y);
    pen.scale(size, size * (0.21 + lift * 0.79));
    pen.rotate(phase * 0.82);
    pen.scale(1, 1 - 0.8 * (1 - cos(phase * 1.67)) * lift);
    pen.fillStyle = leaves[i % 4];
    pen.fill(maple);
    pen.restore();
  }
  lanterns(pen, t);
}
