import { falls, mist } from "./water";

type Brush = CanvasRenderingContext2D;
const { PI, sin, cos } = Math;
const fraction = (x: number) => x - Math.floor(x);
const hash = (id: number) => fraction(43758.54 * sin(id * 11.39));

// The rays ride rising air over the falls. A stroke starts at the shoulder
// and travels to each wingtip. From above, the nearer wing foreshortens on
// the downstroke while the other catches the sun.
function wing(pen: Brush, phase: number, bank: number, side: number) {
  const root = sin(phase);
  const tip = sin(phase - 1.64);
  const reach = side * (46 + 14 * bank) - 25 * root;
  const rise = reach + side * 9 - 21 * tip;
  const sweep = 21 - side * 12 * bank + 4 * cos(phase);
  pen.fillStyle = side > 0 ? "#20365a" : "#174869";
  pen.beginPath();
  pen.moveTo(-29, 0);
  pen.bezierCurveTo(-25, 0.29 * reach, -17, 0.92 * reach, sweep, rise);
  pen.bezierCurveTo(sweep - 9, 0.86 * rise, 12, 0.32 * reach, 36, 0);
  pen.fill();
  pen.fillStyle = "#236481";
  pen.beginPath();
  pen.moveTo(-25, 0);
  pen.quadraticCurveTo(-15, reach, sweep, rise);
  pen.bezierCurveTo(1, 0.8 * rise, -1, reach * 0.21, 23, 0);
  pen.fill();
  // A broken band of turquoise rolls into sunlight over the cambered fin.
  pen.fillStyle = "#20bac1";
  pen.globalAlpha = 0.31 - 0.25 * root * side;
  pen.fill();
  pen.globalAlpha = 1;
  pen.fillStyle = "#ffc36a";
  pen.beginPath();
  pen.moveTo(-25, 0);
  pen.quadraticCurveTo(-15, reach, sweep, rise);
  pen.quadraticCurveTo(-16, 0.77 * reach, -16, 0);
  pen.fill();
  // Follow the inside edge of the gold band, including during tight turns.
  for (let i = 1; i <= 7; i++) {
    const u = 0.09 + i * 0.082;
    const x = -16 + (sweep + 16) * u * u;
    const y = 1.54 * reach * (1 - u) * u + rise * u * u;
    const width = 1 - u;
    pen.fillStyle = "#1c4a6caa";
    pen.beginPath();
    pen.moveTo(x, y);
    pen.lineTo(x + width * 14, y - side * 5);
    pen.lineTo(x + 1, y - width * side * 3);
    pen.fill();
    pen.fillStyle = i % 2 ? "#b4efda" : "#60cdd4";
    pen.beginPath();
    pen.ellipse(x + 4 * width, y, 2.9 * width, 1.1, -side * 0.42, 0, 2 * PI);
    pen.fill();
  }
}

function ray(pen: Brush, t: number, scale: number, angle: number) {
  const phase = t * 1.84 + sin(t * 0.8) + 0.56 * cos(t * 0.27);
  pen.rotate(angle);
  pen.scale(scale, scale);
  const bank = sin(t * 0.66 + 0.78 * cos(phase * 0.41));
  const trail = 18 * sin(phase - 2.1) + 19 * bank;
  const bend = 23 * sin(phase + 0.18);
  pen.fillStyle = "#243854";
  pen.beginPath();
  pen.moveTo(21, -4);
  pen.bezierCurveTo(60, 0, 85, bend, 134, trail);
  pen.bezierCurveTo(86, bend + 3, 64, 1, 21, 5);
  pen.fill();
  wing(pen, phase, bank, -1);
  wing(pen, phase, bank, 1);
  pen.beginPath();
  pen.moveTo(-26, 0);
  pen.quadraticCurveTo(-21, -7, -40, -12);
  pen.bezierCurveTo(-18, -18, 1, -14, 43, 0);
  pen.bezierCurveTo(4, 15, -14, 20, -40, 12);
  pen.quadraticCurveTo(-22, 9, -26, 0);
  pen.fillStyle = "#19365a";
  pen.fill();
  pen.fillStyle = "#4dafb4";
  pen.beginPath();
  pen.moveTo(-26, 0);
  pen.lineTo(-11, -8);
  pen.lineTo(28, 0);
  pen.lineTo(-11, 3);
  pen.fill();
  pen.fillStyle = "#ffde86";
  pen.beginPath();
  pen.moveTo(-38, -12);
  pen.quadraticCurveTo(-26, -18, -7, -12);
  pen.lineTo(-23, -13);
  pen.lineTo(-30, -12);
  pen.fill();
  for (const v of [-1, 1]) {
    pen.beginPath();
    pen.ellipse(-22, v * 10, 3.1, 1.36, 0, 0, PI * 2);
    pen.fill();
  }
}

// Each family takes a different route, with the small rays reaching the
// updraft behind their parent. Wrap only when every tail is out of view.
function flight(pen: Brush, t: number) {
  for (let i = 0; i < 2; i++) {
    const cycle = t / 56 + 0.387 + i / 2 + 0.023 * sin(t * 0.171);
    const pass = 2 * Math.floor(cycle) + i;
    const x = 2020 - 2470 * fraction(cycle);
    if (x < -420 || x > 1890) continue;
    const height = 150 + hash(pass) * 98;
    const depth = 1.18 - 0.53 * hash(pass + 11);
    for (let n = 2; n >= 0; n--) {
      const beat = t - n * 1.3 + pass * 6.8;
      const u = x + n * (94 + 9 * cos(beat * 0.7));
      const arc = u / 140 + pass;
      const y = height + 42 * sin(arc) + 7 * sin(beat * 1.9);
      const separation = n === 0 ? 0 : n === 1 ? -54 : 47;
      pen.save();
      pen.translate(u, y + separation + 16 * sin(beat * 0.41));
      const scale = depth * (n === 0 ? 1 : 0.51) * (0.88 + 0.13 * sin(arc));
      ray(pen, beat, scale, 0.31 * cos(arc) + 0.09 * cos(beat * 1.4));
      pen.restore();
    }
  }
}

export function isles(pen: Brush, t: number) {
  pen.save();
  falls(pen, t, 1403, 281, 250, 23, 8);
  mist(pen, t, 1383, 533, 352);
  mist(pen, t, 865, 366, 407);
  mist(pen, t, 551, 334, 398);
  flight(pen, t);
  // Tiny yellow leaves break free of the sunlit canopy and turn edge-on.
  for (let i = 0; i < 27; i++) {
    const clock = t * (0.053 + 0.062 * hash(i)) + hash(i + 6);
    const u = fraction(clock);
    const id = i + 41 * Math.floor(clock);
    const angle = t * 2.34 + id;
    const x = 1302 + 251 * hash(id + 33) + 270 * u + 21 * sin(angle * 0.49);
    const y =
      126 + 251 * u + 26 * sin(angle * 0.67 + 0.3 * sin(t)) - 48 * hash(id);
    pen.fillStyle = cos(angle) > 0 ? "#ffe182" : "#c58a30";
    pen.globalAlpha = sin(PI * u);
    pen.beginPath();
    pen.ellipse(
      x,
      y,
      2 + hash(id) * 2.6,
      1.7 * Math.abs(cos(angle)),
      angle,
      0,
      PI * 2,
    );
    pen.fill();
  }
  pen.restore();
}
