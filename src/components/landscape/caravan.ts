// Ink silhouettes in the same 1800 × 600 space as the bridge painting.
type Brush = CanvasRenderingContext2D;
const ink = "#192635";
const stride = 20;
const { sin, cos, PI } = Math;

// Cache the cutouts, keeping Path2D out of server rendering.
function cutout(d: string) {
  let path: Path2D;
  return (pen: Brush, color = ink) => {
    pen.fillStyle = color;
    path ??= new Path2D(d);
    pen.fill(path);
  };
}

const cloak = cutout(
  "M3 -25 Q-2 -25 -4 -18 L-11 -6 L-6 -9 L-8 -6 L4 -7 L2 -18 L6 -15 L10 -18 L6 -17 Z M0 -24 L1 -30 L5 -30 L4 -24 Z",
);
const hat = cutout("M-4 -28 L3 -33 L10 -29 L3 -28 Z");
const yak = cutout(
  "M-16 -13 Q-14 -23 0 -21 Q9 -26 16 -19 L20 -18 L23 -13 L21 -11 L17 -13 L13 -8 L12 -10 L10 -8 L8 -11 Q0 -8 -5 -10 L-8 -8 L-10 -10 L-13 -8 Z",
);
const horns = cutout(
  "M17 -17 Q11 -19 15 -24 Q13 -20 17 -20 Q23 -19 20 -24 Q25 -19 19 -17 Z",
);
const pack = cutout("M-9 -23 L-7 -26 L6 -27 L8 -24 L7 -14 L-8 -13 Z");
const buckle = cutout("M-9 -22 L8 -23 L7 -21 L-9 -20 Z");
const straps = cutout("M-6 -26 H-4 V-13 H-6 Z M3 -27 H5 V-14 H3 Z");

// Travel backwards at road speed while planted. Only swing the foot
// forwards once it has lifted. A yak's hock bends away from the knee.
function step(pen: Brush, phase: number, hip: number, bend: number) {
  const f = phase - Math.floor(phase);
  const swing = Math.max(0, (f - 0.6) / 0.4);
  const lift = sin(swing * PI);
  const reach = f < 0.6 ? 0.3 - f : -0.3 * cos(swing * PI);
  const x = hip + reach * stride;
  const y = -1 - 3 * lift;
  pen.beginPath();
  pen.moveTo(hip, -12);
  pen.lineTo((hip + x) / 2 + bend * (1 + 2 * lift), y / 2 - 5);
  pen.lineTo(x, y);
  pen.lineTo(x + 1.4, y);
  pen.stroke();
}

const dyes = [
  ["#bf4836", "#ea7647"],
  ["#1f626e", "#69bdb5"],
  ["#aa5728", "#f3af59"],
] as const;
type Dye = (typeof dyes)[number];

function standard(pen: Brush, t: number, dye: Dye) {
  pen.lineWidth = 1.25;
  pen.beginPath();
  pen.moveTo(7, -2);
  pen.lineTo(15, -65);
  pen.stroke();
  // Two split ends share the same wave near the staff, unraveling in the wind.
  const gust = 5 * sin(t * 0.61) + 3 * sin(t * 1.25);
  for (let ribbon = 0; ribbon < 2; ribbon++) {
    pen.beginPath();
    for (let i = 0; i <= 32; i++) {
      const f = 1 - Math.abs(i / 16 - 1);
      const wave =
        2.8 * sin(12 * f - t * 4 + ribbon * f) + 1.4 * cos(18 * f - t * 5);
      pen.lineTo(
        14 - f * (56 - 12 * ribbon + gust),
        -62 +
          f * (17 + wave - gust) +
          ribbon * (4 + 4 * f) +
          (i > 16 ? 4.5 - 3 * f : 0),
      );
    }
    pen.fillStyle = dye[ribbon];
    pen.fill();
  }
}

function porter(pen: Brush, phase: number, banner?: Dye) {
  const sway = sin(phase * 2 * PI);
  step(pen, phase, 0, 1);
  step(pen, phase + 0.5, -1, 1);
  pen.translate(0, 1.4 * sway * sway);
  if (banner) standard(pen, phase * 1.1, banner);
  else {
    pen.lineWidth = 1.25;
    pen.beginPath();
    pen.moveTo(10, -20);
    pen.lineTo(10 + 4 * sway, -2 - 2 * sway);
    pen.stroke();
  }
  cloak(pen);
  hat(pen, "#cd7042");
}

function packYak(pen: Brush, phase: number, dye: Dye) {
  const sway = sin(phase * 2 * PI);
  // Each forefoot follows the hindfoot on the same side by a quarter cycle.
  for (let side = 0; side < 2; side++) {
    step(pen, phase + side / 2, -11 + side * 2, -1);
    step(pen, phase + side / 2 + 0.75, 10 + side * 2, 1);
  }
  pen.translate(0, 0.9 * sway * sway);
  pen.beginPath();
  pen.moveTo(-12, -18);
  pen.quadraticCurveTo(-18, -17, -19 + 2 * sway, -8);
  pen.lineTo(-22 + 3 * sway, -6);
  pen.stroke();
  yak(pen);
  horns(pen);
  pack(pen, dye[0]);
  buckle(pen, dye[1]);
  straps(pen);
}

const trains = [
  [
    [-123, "banner"],
    [-94, "porter"],
    [-42, "yak"],
    [10, "yak"],
    [62, "yak"],
    [106, "banner"],
    [133, "porter"],
  ],
  [
    [-60, "porter"],
    [-16, "yak"],
    [37, "banner"],
  ],
  [
    [-76, "banner"],
    [-49, "porter"],
    [0, "yak"],
    [53, "yak"],
    [92, "porter"],
  ],
  [
    [-43, "porter"],
    [-15, "porter"],
    [27, "banner"],
    [55, "porter"],
  ],
] as const;

function variation<T>(choices: readonly T[], group: number) {
  const n = 43758.5453 * sin(group * 127.1);
  return choices[Math.floor((n - Math.floor(n)) * choices.length)];
}

export function caravan(pen: Brush, t: number) {
  // Distance drives both progress and footsteps, even as the pace changes.
  const travel = 18 * t + 10 * sin(t * 0.17) + 17 * sin(t * 0.064);
  // Introduce each company before its leader enters the mist and keep
  // the previous one until even its last traveller has cleared the gate.
  const spacing = 700;
  const latest = Math.floor((travel + 570 + 205) / spacing);
  for (let group = latest - 1; group <= latest; group++) {
    const center = 1200 + travel - spacing * group + 48 * sin(group * 3.93);
    const train = variation(trains, group);
    const dye = variation(dyes, group * 7);
    const spread = 1 + 0.1 * sin(group * 1.59);
    for (let i = 0; i < train.length; i++) {
      const [offset, role] = train[i];
      const x = center + offset * spread;
      if (x <= 630 || x >= 1480) continue;
      const d = x - 1200;
      // Match the deck’s slight curve and use its slope to keep hooves planted.
      const y = 290 - 0.091 * d - 0.000023 * d * d;
      pen.save();
      pen.globalCompositeOperation = "source-over";
      const fade = Math.min(1, (x - 630) / 90, (1480 - x) / 55);
      pen.globalAlpha = fade * fade * (3 - 2 * fade);
      pen.transform(1, -0.091 - 0.000046 * d, 0, 1, x, y);
      pen.strokeStyle = ink;
      pen.lineWidth = 2.1;
      pen.lineCap = "round";
      const phase = travel / stride + i * 0.36 + group * 0.29;
      if (role === "yak") packYak(pen, phase, dye);
      else porter(pen, phase, role === "banner" ? dye : undefined);
      pen.restore();
    }
  }
}
