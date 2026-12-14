import { halo } from "./sky";

type Brush = CanvasRenderingContext2D;
const { sin, cos, PI } = Math;
const fraction = (v: number) => v - Math.floor(v);
const noise = (n: number) => fraction(sin(n * 29.7) * 2712.52);
const ink = "#181f2a";

// The ripples stay on the water while the boat pitches above them.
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

// Reflections break up into shorter, fainter strokes towards the foreground.
// The warm colours follow the canopy and the little swinging lantern.
function wake(pen: Brush, t: number, lamp: number) {
  pen.save();
  const opacity = pen.globalAlpha;
  for (let i = 0; i < 24; i++) {
    const f = i / 24;
    const wave = sin(t * 1.83 + f * 14) + cos(t * 2.56 - f * 26);
    const x = (3 + f * 6) * wave;
    const y = 1 + f * 70 + 1.4 * wave;
    const w = (1 - f) * (57 + 28 * noise(i + 5));
    pen.globalAlpha = opacity * (1 - f) ** 1.6 * 0.79;
    pen.fillStyle = "#14303a";
    pen.fillRect(x - w, y, 2 * w, 2 + noise(i) * 4);
    if (i > 6) {
      pen.fillRect(x - 55, y, 11 + 2 * wave, 2);
      pen.fillStyle = "#df9240";
      pen.fillRect(x + 6, y, 10 + 19 * noise(i), 2.7);
    }
    pen.fillStyle = "#ffd16a";
    pen.fillRect(lamp + x - 5, y, 5 + 9 * noise(i + 7), 1.7);
  }
  // Split bow wave. Smaller swells peel off and fade behind the stern.
  pen.strokeStyle = "#ffeec1";
  pen.lineCap = "round";
  for (let j = 0; j < 12; j++) {
    const u = fraction(t * 0.125 + j * 0.618);
    const x = 85 - 255 * u;
    const sign = j % 2 ? 1 : -1;
    const y = sign * (3 + 22 * u ** 1.4);
    pen.globalAlpha = opacity * Math.min(1, 13 * u) * (1 - u) ** 0.87;
    pen.lineWidth = 1.3 + 1.4 * noise(j);
    pen.beginPath();
    pen.moveTo(x, y);
    pen.quadraticCurveTo(x + 5, y, x + 16 + 8 * sin(j + t * 1.4), y - sign * 2);
    pen.stroke();
  }
  pen.restore();
}

function rower(pen: Brush, phase: number) {
  // During the pull the blade is planted, then it lifts clear on the return.
  // Both hands stay fixed to the shaft as the ferryman shifts his weight.
  const pull = sin(phase);
  const reach = cos(phase);
  const hip = -49;
  const shoulder = hip + 4 + 7 * cos(phase + 0.26);
  const x = -52 + 18 * reach;
  const y = 3 + 9 * pull;
  const angle = 0.43 - 0.32 * reach;
  const dx = sin(angle);
  const dy = -cos(angle);
  pen.fillStyle = ink;
  pen.beginPath();
  pen.moveTo(hip - 11, -15);
  pen.lineTo(hip - 5, -35);
  pen.lineTo(shoulder - 9, -47);
  pen.lineTo(shoulder + 1, -55);
  pen.lineTo(shoulder + 8, -52);
  pen.lineTo(hip + 7, -34);
  pen.lineTo(hip + 10, -16);
  pen.fill();
  pen.beginPath();
  pen.arc(shoulder + 1, -60, 6, 0, PI * 2);
  pen.fill();
  pen.fillStyle = "#a9592d";
  pen.beginPath();
  pen.moveTo(shoulder - 16, -59);
  pen.lineTo(shoulder + 1, -72);
  pen.lineTo(shoulder + 17, -61);
  pen.fill();
  pen.strokeStyle = "#ffd384";
  pen.lineWidth = 1.6;
  pen.beginPath();
  pen.moveTo(shoulder + 1, -71);
  pen.lineTo(shoulder + 17, -61);
  pen.stroke();
  pen.fillStyle = "#ad4520";
  pen.fillRect(hip - 5, -37, 12, 3);
  pen.strokeStyle = ink;
  pen.lineWidth = 5;
  pen.lineCap = "round";
  pen.beginPath();
  for (const d of [39, 59]) {
    const hand = x + d * dx;
    pen.moveTo(shoulder, -49);
    pen.quadraticCurveTo((shoulder + hand) / 2 - 4, -31, hand, y + d * dy);
  }
  pen.stroke();
  pen.save();
  pen.translate(x, y);
  pen.rotate(angle);
  pen.fillStyle = "#482d27";
  pen.fillRect(-1.5, -65, 3, 63);
  pen.fillRect(-3.5, -14, 7, 14);
  pen.fillStyle = "#f0b16a";
  pen.fillRect(0.5, -64, 1.1, 50);
  pen.restore();
  if (y > 0) eddy(pen, x, y - 1, 11, Math.min(0.8, y * 0.1));
  const age = fraction(phase / (2 * PI));
  eddy(pen, -34 - 74 * age, 5 + 7 * age, 2 + 31 * age, 0.57 * sin(age * PI));
}

// At either bank the boat disappears into the shadows. On the return
// passage the depth of the route determines the apparent size of the ferry.
function ferry(pen: Brush, t: number) {
  const journey = (t + 3 * sin(t * 0.042)) / 103 + 0.5;
  const trip = Math.floor(journey);
  const u = fraction(journey);
  const direction = trip % 2 ? -1 : 1;
  const phase = t * 1.53 + 0.18 * sin(t * 0.46) + 0.12 * sin(t * 1.11);
  const depth = noise(trip + 1);
  const x = 985 + direction * ((u - 0.5) * 1280 - 1.6 * cos(phase));
  const y = 467 + 29 * depth + 15 * sin(u * PI) + 1.6 * sin(1.39 * t);
  const scale = 0.73 + 0.25 * depth;
  const lamp = 72 + 2.8 * sin(t * 2.53) + 1.8 * sin(phase - 0.85);
  pen.save();
  pen.translate(x, y);
  pen.scale(direction * scale, scale);
  pen.globalAlpha = Math.min(1, 9 * u, 9 * (1 - u));
  wake(pen, t, lamp);
  pen.rotate(0.013 * sin(2.58 * t) + 0.012 * sin(phase - 0.5));
  pen.fillStyle = ink;
  pen.beginPath();
  pen.moveTo(-98, -27);
  pen.quadraticCurveTo(-55, -11, 77, -20);
  pen.lineTo(112, -33);
  pen.lineTo(74, -1);
  pen.lineTo(-67, 0);
  pen.fill();
  pen.strokeStyle = "#c67536";
  pen.lineWidth = 2.5;
  pen.beginPath();
  pen.moveTo(-94, -24);
  pen.quadraticCurveTo(-16, -5, 91, -21);
  pen.stroke();
  // Woven canopy and ribs.
  pen.fillStyle = "#662e20";
  pen.beginPath();
  pen.moveTo(-22, -17);
  pen.lineTo(-19, -43);
  pen.quadraticCurveTo(11, -65, 52, -45);
  pen.lineTo(68, -20);
  pen.fill();
  pen.fillStyle = "#dc9248";
  pen.beginPath();
  pen.moveTo(-21, -44);
  pen.quadraticCurveTo(13, -60, 52, -45);
  pen.lineTo(63, -31);
  pen.lineTo(-27, -30);
  pen.fill();
  pen.strokeStyle = "#ac5425";
  pen.lineWidth = 1.7;
  pen.beginPath();
  for (let j = -2; j <= 3; j++) {
    const x = 10 + j * 12;
    pen.moveTo(x, -51 + 0.6 * j * j);
    pen.lineTo(x + 1.8 * j, -30);
  }
  pen.moveTo(71, -58);
  pen.lineTo(lamp, -46);
  pen.stroke();
  pen.fillStyle = ink;
  pen.fillRect(-16, -38, 16, 21);
  pen.fillRect(42, -47, 3, 28);
  pen.fillRect(79, -60, 3, 45);
  pen.fillRect(68, -60, 12, 3);
  pen.fillStyle = "#d94420";
  pen.fillRect(lamp - 6, -53, 12, 15);
  pen.fillStyle = "#ffc265";
  pen.fillRect(lamp - 3, -52, 6, 11);
  halo(pen, lamp, -47, 22 + 2 * sin(t * 3.7), "#ffad3d");
  rower(pen, phase);
  pen.restore();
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
  ferry(pen, t);
}
