import { halo } from "./sky";

type Brush = CanvasRenderingContext2D;
const { sin, cos, PI } = Math;
const fraction = (x: number) => x - Math.floor(x);
const noise = (i: number) => fraction(7767.15 * sin(i * 71.4));

// Each leaf turns about the painted binding. Its near corner lifts first,
// carrying a wave back across the paper until it settles on the other side.
function leaf(pen: Brush, turn: number, folio: number, ink: number) {
  const lift = sin(PI * turn);
  const angle = PI * turn;
  function point(u: number, v: number): [number, number] {
    const bend = angle + lift * (0.71 * (0.59 - u) + 0.12 * (v - 0.5));
    const width = (186 + 41 * v) * u;
    const arch = 34 * (1 - (1 - u) ** 6) - 11 * u * u;
    return [
      1282 + width * cos(bend),
      364 + v * 123 - arch - 0.84 * width * sin(bend),
    ];
  }
  function rule(a: number, b: number, v: number) {
    pen.beginPath();
    for (let i = 0; i <= 12; i++)
      pen.lineTo(...point(a + ((b - a) * i) / 12, v));
    pen.stroke();
  }
  const turning = turn > 0 && turn < 1;
  if (turning) {
    const paper = pen.createLinearGradient(1282, 480, ...point(1, 0));
    paper.addColorStop(0, "#c98247");
    paper.addColorStop(0.23, "#f5be72");
    const light = (1 - cos(angle)) / 2;
    paper.addColorStop(0.6, `rgb(250 ${220 + light * 16} ${155 + light * 18})`);
    paper.addColorStop(1, "#fff3bc");
    pen.globalAlpha = Math.min(1, lift * 12);
    pen.fillStyle = paper;
    pen.strokeStyle = "#ffffc8";
    pen.lineWidth = 1.4;
    pen.beginPath();
    for (let i = 0; i <= 24; i++) pen.lineTo(...point(i / 24, 0));
    for (let i = 0; i <= 8; i++) pen.lineTo(...point(1, i / 8));
    for (let i = 24; i >= 0; i--) pen.lineTo(...point(i / 24, 1));
    pen.closePath();
    pen.fill();
    pen.stroke();
    pen.globalAlpha = 1;
  }
  // Painted columns with a gold margin and illuminated diamond seals.
  pen.lineWidth = 1.4;
  pen.strokeStyle = "#ba742eb5";
  rule(0.14, 0.92, 0.12);
  rule(0.14, 0.92, 0.87);
  for (let i = 0; i < 5; i++) {
    const progress = Math.min(1, ink * 5 - i);
    if (progress <= 0) continue;
    const v = 0.245 + i * 0.13;
    const id = folio * 8 + i;
    pen.fillStyle = i % 3 ? "#2a6b76c4" : "#b94520d9";
    pen.beginPath();
    pen.moveTo(...point(0.19, v - 0.05));
    pen.lineTo(...point(0.22, v));
    pen.lineTo(...point(0.19, v + 0.05));
    pen.lineTo(...point(0.16, v));
    pen.fill();
    const end = 0.25 + progress * (0.28 + 0.17 * noise(id));
    pen.strokeStyle = "#7a3e2c95";
    pen.lineWidth = 2.8;
    rule(0.25, end, v);
    if (progress < 1) {
      halo(pen, ...point(end, v), 14, "#fffdd5");
    } else {
      pen.strokeStyle = "#99613294";
      pen.lineWidth = 2.3;
      rule(0.73, 0.81 + noise(id + 121) * 0.08, v);
    }
  }
}

function lamp(pen: Brush, t: number) {
  const heat =
    0.5 + 0.27 * sin(5.86 * t) + 0.14 * sin(11.71 * t) + 0.08 * sin(t * 19.25);
  const flicker = 4 * sin(4.8 * t + sin(t * 1.43)) + 2 * cos(t * 14.3);
  pen.globalAlpha = 0.24 + 0.33 * heat;
  halo(pen, 1595, 381, 63 + heat * 45, "#ffa22a");
  pen.globalAlpha = 1;
  pen.fillStyle = "#ffffcf";
  pen.beginPath();
  pen.moveTo(1595, 398);
  pen.bezierCurveTo(1580, 385, 1596, 375, 1595 + flicker, 365 - heat * 18);
  pen.bezierCurveTo(1595, 373, 1612, 380, 1595, 398);
  pen.fill();
}

export function library(pen: Brush, t: number) {
  pen.save();
  const cycle = 0.114 * t + 0.085 * sin(t * 0.48) + 0.15;
  const n = Math.floor(cycle);
  const age = fraction(cycle);
  const u = Math.min(1, age / 0.44);
  const turn = u * u * (3 - 2 * u);
  // A newly revealed column inks itself in as the previous page lands.
  pen.globalAlpha = turn === 1 ? 1 : Math.min(1, 12 * (1 - turn));
  leaf(pen, 1, turn === 1 ? n + 1 : n, 1);
  pen.globalAlpha = Math.min(1, turn * 12);
  leaf(pen, 0, n + 1, (age - 0.26) / 0.54);
  pen.globalAlpha = 1;
  if (turn < 1) {
    pen.save();
    pen.globalAlpha = 0.25 * sin(turn * PI);
    halo(pen, 1282 + cos(turn * PI) * 95, 424, 137, "#8f4618");
    pen.restore();
    // Exchange the ink while the turning page is edge-on.
    leaf(pen, turn, turn < 0.5 ? n : n + 1, 1);
  }
  lamp(pen, t);
  moth(pen, t, 1594, 361);

  // Motes bend in the draught from the page. Panoramic crops also
  // reveal a slower current in the cooler light along the left shelves.
  const billow = sin(turn * PI);
  const sunlit = 62;
  const shelfDust = pen.canvas.width > 4 * pen.canvas.height ? 24 : 0;
  for (let i = 1; i <= sunlit + shelfDust; i++) {
    const shelves = i > sunlit;
    const speed = (shelves ? 0.45 : 1) * (0.04 + 0.07 * noise(i));
    const cycle = t * speed + noise(i + 64);
    const f = fraction(cycle);
    const id = i + 63 * Math.floor(cycle);
    const x = shelves
      ? 75 + noise(id) * 812 + 14 * sin(t * 0.31 + i) - 18 * billow * f
      : 1084 + noise(id) * 530 + 28 * sin(t * 0.65 + i) - 54 * billow * f;
    const y = shelves
      ? 510 - f * 262 + 7 * cos(0.82 * t + i)
      : 388 - f * (190 + noise(id + 17) * 226) + 11 * cos(1.28 * t + i);
    pen.globalAlpha = sin(f * PI) ** 2 * (0.58 + 0.31 * sin(t * 1.61 + id));
    const r = (shelves ? 0.6 : 1) * (0.7 + 1.8 * noise(id + 25));
    if (i % 6 === 0) halo(pen, x, y, 6 * r, shelves ? "#adcbea" : "#ffbb44");
    pen.fillStyle = shelves ? "#ccdeecaa" : "#fff6ac";
    pen.beginPath();
    pen.arc(x, y, r, 0, PI * 2);
    pen.fill();
  }
  pen.restore();
}

// A moth ventures out of the shadows, circles the light, then disappears
// for a while. Its bank follows the tangent of the turn around the lamp.
export function moth(p: Brush, t: number, x: number, y: number) {
  const period = x === 1300 ? 46.1 : 53.3;
  const clock = t + 8.9;
  const visit = Math.floor(clock / period);
  const k = visit * 19 + x;
  const age = clock - visit * period - noise(k) * 7;
  const duration = 15 + noise(k + 1) * 12;
  const u = age / duration;
  if (u <= 0 || u >= 1) return;
  // Broad, slow approaches tighten into a quicker orbit near the light.
  // Integrate sin² over the visit so neither end jumps in speed.
  const orbit = age / 2 - duration * sin(2 * PI * u) / (4 * PI);
  const rate = x === 1300 ? 0.74 : 1.02;
  const phase = k + 0.37 * age + orbit * rate + 0.12 * sin(t * 1.9);
  const radius =
    (x === 1300 ? 119 : 71) + 17 * cos(0.96 * t) + 230 * (1 - sin(PI * u));
  const dx = radius * cos(phase) + 4 * cos(4.9 * t);
  const dy =
    radius * 0.36 * sin(phase) - 36 + 26 * sin(t * 1.24) + 4 * cos(5.2 * t);
  const depth = 0.8 + 0.24 * sin(phase);
  const flutter = 0.58 + 0.41 * sin(t * 26 + 0.7 * sin(t * 4.61));
  p.save();
  p.globalCompositeOperation = "source-over";
  p.globalAlpha = Math.min(1, 9 * u, 8 * (1 - u)) * 0.95;
  p.translate(x + dx, y + dy);
  p.rotate(-0.91 * sin(phase) - 0.23 * cos(PI * u) * cos(phase) + 0.14 * cos(t * 4.6));
  p.scale(depth, depth);
  p.save();
  p.globalAlpha *= 0.26;
  halo(p, 0, 0, 24, "#ffdc82");
  p.restore();
  p.fillStyle = "#6c3825";
  p.fillRect(-1.4, -5, 2.8, 10);
  for (const side of [-1, 1]) {
    p.save();
    p.scale(side * flutter, 1);
    p.beginPath();
    p.moveTo(0, -3);
    p.quadraticCurveTo(7, -14, 15, -9);
    p.quadraticCurveTo(16, -3, 9, 1);
    p.quadraticCurveTo(13, 9, 3, 7);
    p.lineTo(0, 2);
    const light = (1 + side * sin(phase)) / 2;
    p.fillStyle = `rgb(240 ${174 + light * 77} ${97 + light * 98})`;
    p.fill();
    p.strokeStyle = "#85522f";
    p.lineWidth = 1.2;
    p.stroke();
    p.fillStyle = "#aa6035";
    p.fillRect(8, -6, 3, 2.4);
    p.restore();
  }
  p.restore();
}
