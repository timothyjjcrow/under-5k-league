import { halo } from "./sky";
import { mist, reflection } from "./water";

type Brush = CanvasRenderingContext2D;
const { sin, cos, PI } = Math;
const fract = (n: number) => n - Math.floor(n);
const seed = (id: number) => fract(35801 * sin(id * 113.57));

const colors = {
  grove: ["#ffb0be", "#fff2df", "#ff8ea0"],
  trail: ["#f6b1f3", "#c480d7", "#ffe0f0"],
  heartwood: ["#ffd65c", "#ef8620", "#ac3f14"],
};

// Falling petals and their landings share a clock. The splash moves
// with the current after the wind stops influencing the petal.
function drift(p: Brush, t: number, place: keyof typeof colors) {
  const pond = place === "grove";
  const leaf = place === "heartwood";
  const wind = t + 1.3 * sin(t * 0.39) + 0.32 * sin(0.81 * t);
  for (let i = 1; i <= 48; i++) {
    const step = t * (0.051 + seed(i + 50) * 0.057) + seed(i);
    const id = i + 53 * Math.floor(step);
    const f = fract(step);
    const u = Math.min(1, f / 0.78);
    const depth = seed(id + 12);
    const phase = 75 * depth + 13 * u;
    const y = pond ? 454 + 131 * depth : 432 + depth * 160;
    const start = leaf
      ? 680 + seed(id + 31) * 990
      : pond
        ? 920 + seed(id + 31) * 820
        : id % 3
          ? 1060 + seed(id + 31) * 519
          : 150 + seed(id + 31) * 805;
    const offset =
      (leaf ? -410 : -190) * u + 33 * sin(phase) + 20 * sin(phase * 1.91);
    const x = start + offset + (1 - u) * 47 * sin(wind * 0.8 + u * 3);
    if (u === 1) {
      if (!pond) continue;
      const age = (f - 0.78) / 0.22;
      p.strokeStyle = "#fffacd";
      p.globalAlpha = (1 - age) ** 2 * 0.76;
      p.lineWidth = 1.55;
      p.beginPath();
      p.ellipse(x - age * 4, y, 2 + age * 43, 0.5 + age * 7, 0, 0, 2 * PI);
      p.stroke();
      continue;
    }
    const size = (leaf ? 4 : 3) + depth * 5;
    p.save();
    p.globalAlpha =
      Math.min(1, u * 9, (1 - u) * (pond ? 34 : 5)) * (0.56 + 0.43 * depth);
    p.translate(x, 65 + (y - 65) * u + 11 * sin(phase * 1.6) * sin(PI * u));
    p.rotate(0.84 * sin(phase) + phase * 0.55);
    p.scale(size, size * (0.12 + 0.8 * Math.abs(sin(phase * 1.45))));
    p.fillStyle = colors[place][i % 3];
    p.beginPath();
    p.moveTo(-1, 0);
    p.quadraticCurveTo(0.1, -1.13, 1, -0.18);
    if (!leaf) p.lineTo(0.64, 0.05);
    p.quadraticCurveTo(0.7, 1.05, -1, 0);
    p.fill();
    p.restore();
  }
  p.globalAlpha = 1;
}

// Paint below the pond's moving surface. The heading is the tangent of
// the changing oval, including the drift of the current at either end.
export function koi(p: Brush, t: number) {
  for (let i = 0; i < 3; i++) carp(p, t, i);
}

function carp(p: Brush, t: number, i: number) {
  const speed = 0.126 - 0.017 * i;
  const a = t * speed + 2.1 * i + 0.11 * sin(0.34 * t + i);
  const da = speed + 0.0374 * cos(0.34 * t + i);
  const r = 276 - 39 * i + 18 * sin(0.23 * t + i);
  const dr = 4.14 * cos(0.23 * t + i);
  const depth = 45 - 5 * i;
  const dx = dr * cos(a) - r * da * sin(a);
  const dy = depth * da * cos(a) + 0.87 * cos(0.29 * t + i);
  const beat = 3.6 * t + i + 0.8 * sin(1.35 * t);
  const bend = 5 * sin(beat);
  const tail = 13 * sin(beat - 0.83);
  p.save();
  p.translate(
    1103 + cos(a) * r,
    514 + sin(a) * depth + 3 * sin(0.29 * t + i),
  );
  const scale = 1.07 - i * 0.13;
  p.scale(scale, scale * 0.47);
  p.rotate(Math.atan2(dy / 0.47, dx));
  const light = 0.55 + 0.19 * cos(a * 2.2 + i);
  p.globalAlpha = light * 0.75;
  p.fillStyle = i === 1 ? "#194956" : "#dd5a2a";
  p.beginPath();
  p.moveTo(-28, bend - 2);
  p.quadraticCurveTo(-39, bend, -53, tail - 11);
  p.quadraticCurveTo(-43, tail, -53, tail + 10);
  p.quadraticCurveTo(-40, bend, -28, bend + 2);
  p.fill();
  for (const side of [-1, 1]) {
    const reach = side * (16 + 2 * sin(beat + side));
    p.beginPath();
    p.moveTo(16, 0);
    p.quadraticCurveTo(12, reach * 1.36, -6, reach);
    p.lineTo(-1, 0);
    p.fill();
  }
  p.globalAlpha = light;
  p.fillStyle = i === 1 ? "#14374a" : "#ffebc1";
  p.beginPath();
  p.moveTo(-38, bend);
  p.bezierCurveTo(-20, bend - 7, 24, -23, 33, -1);
  p.bezierCurveTo(28, 17, -9, 11, -38, bend);
  p.fill();
  p.fillStyle = i === 1 ? "#61999a" : "#ed541b";
  for (const x of [19, -4]) {
    p.beginPath();
    p.ellipse(x, x > 0 ? 0 : bend * 0.28, 9, x > 0 ? 8 : 6, -0.32, 0, PI * 2);
    p.fill();
  }
  p.restore();
}

export function grove(p: Brush, t: number) {
  mist(p, t, 757, 338, 535);
  reflection(p, t, 1277, 443, 158, 142, "#fff4be");
  reflection(p, t, 779, 447, 229, 137, "#a9fff2");
  p.globalAlpha = 0.48 + 0.16 * sin(0.93 * t + 0.5 * sin(t * 0.7));
  halo(p, 1220, 186, 110, "#fff6c2");
  p.globalAlpha = 1;
  drift(p, t, "grove");
}

export function trail(p: Brush, t: number) {
  mist(p, t, 537, 399, 498);
  p.globalAlpha = 0.24 + 0.09 * sin(0.64 * t);
  halo(p, 1308, 254, 105, "#ffeba8");
  p.globalAlpha = 1;
  drift(p, t, "trail");
  // Side-lit butterflies spiral through the opening. The nearer pair
  // of wings catch light at a different angle to the far pair.
  for (let i = 0; i < 8; i++) {
    const a = t * (0.37 + i * 0.024) + i * 17;
    const wing = t * (10.4 + i * 0.37) + 0.7 * sin(3 * t + i);
    p.save();
    p.translate(
      1242 + cos(a) * (119 + 13 * i) + 74 * sin(a * 1.76),
      309 + 94 * sin(a * 0.9) + 36 * sin(2.42 * a) + 4 * sin(wing),
    );
    // Lean into the sweep across the trail, easing upright at each turn.
    p.rotate(-0.54 * sin(a) + 0.41 * cos(a * 1.76));
    const s = 0.54 + 0.1 * i;
    p.scale(s, s);
    p.fillStyle = "#552844";
    p.fillRect(-1, -5, 2, 12);
    for (const dir of [-1, 1]) {
      p.save();
      p.scale(dir * (0.52 + 0.46 * sin(wing + 0.31 * dir)), 1);
      p.fillStyle = "#743044";
      p.beginPath();
      p.moveTo(0, 1);
      p.bezierCurveTo(6, -14, 23, -16, 15, -1);
      p.quadraticCurveTo(17, 11, 2, 5);
      p.fill();
      p.fillStyle = i % 2 ? "#ffac3e" : "#fff1ae";
      p.beginPath();
      p.moveTo(1, 0);
      p.quadraticCurveTo(17, -14, 13, -2);
      p.lineTo(2, 1);
      p.quadraticCurveTo(17, 2, 9, 6);
      p.fill();
      p.restore();
    }
    p.restore();
  }
}

export function heartwood(p: Brush, t: number) {
  mist(p, t, 680, 398, 430);
  p.globalAlpha = 0.56 + 0.27 * sin(0.82 * t + 0.6 * sin(0.39 * t));
  halo(p, 1246, 129, 100, "#fff9c1");
  p.globalAlpha = 1;
  drift(p, t, "heartwood");
  // Project the hawk's forward and span axes separately. Its wings
  // shorten in profile and open up as it turns toward the viewer.
  const a = 0.185 * t + 0.12 * sin(0.51 * t);
  const scale = 0.72 + 0.24 * cos(a);
  p.translate(800 + 384 * sin(a), 342 + 48 * cos(a) + 14 * sin(1.7 * a));
  p.scale(scale, scale);
  const pitch = -0.34 * sin(a) + 0.1 * cos(1.7 * a);
  const bank = 0.31 * cos(a) - 0.46 + 0.13 * sin(2.3 * a);
  const lift = ((1 + cos(a * 3 + sin(t * 0.19))) / 2) ** 9;
  const beat = t * 5.4 + 0.31 * sin(t * 1.81);
  const point = (x: number, y: number, h = 0): [number, number] => [
    x * cos(a) + y * sin(a),
    x * pitch + y * bank - h,
  ];
  p.fillStyle = "#392640";
  p.beginPath();
  p.moveTo(...point(7, 0, 3));
  p.lineTo(...point(-20, -6, 1));
  p.quadraticCurveTo(...point(-24, 0), ...point(-20, 6, -1));
  p.lineTo(...point(7, 0, -3));
  p.fill();
  p.beginPath();
  const length = Math.hypot(cos(a), pitch);
  p.ellipse(0, 0, 10 * length + 2, 3.8, Math.atan2(pitch, cos(a)), 0, 2 * PI);
  p.fill();
  p.beginPath();
  p.arc(...point(11, 0, 1), 3, 0, 2 * PI);
  p.fill();
  // Brief groups of strokes separated by long glides. The outer
  // feathers follow the wrist a fraction of a beat later.
  const wrist = 4 + 7 * lift * sin(beat);
  const tip = 3 + 16 * lift * sin(beat - 0.5);
  for (const side of [1, -1]) {
    p.beginPath();
    p.moveTo(...point(9, 0, 2));
    p.quadraticCurveTo(...point(12, 20 * side, wrist + 4), ...point(0, 42 * side, tip));
    p.lineTo(...point(0, 36 * side, tip));
    p.lineTo(...point(-4, 43 * side, tip));
    p.lineTo(...point(-5, 36 * side, tip));
    p.lineTo(...point(-10, 41 * side, tip));
    p.quadraticCurveTo(...point(-10, 17 * side, wrist - 2), ...point(-5, 0, -2));
    p.fill();
  }
}
