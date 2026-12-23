type Brush = CanvasRenderingContext2D;
const { sin, cos } = Math;

const vermilion = ["#9f3732", "#db4932", "#f6773d", "#ffdda0"];
const ochre = ["#af5528", "#e78a2b", "#fcb641", "#fff0b4"];

// Gusts reach the west kite first, then roll over the ridge. Let the
// shorter lines respond sooner than the long one above the valley.
function gust(t: number) {
  const swell = sin(0.56 * t + 1.03 * sin(0.233 * t) + 0.46 * cos(t * 0.07));
  return (0.5 + 0.5 * swell) ** 3 * (0.76 + 0.24 * cos(0.37 * t));
}

// Follow the two hems from the bridle to the loose ends. Integrating the
// angle keeps the strips the same length as they twist in the wind.
function streamer(
  pen: Brush,
  t: number,
  side: number,
  wind: number,
  trailing: number,
  color: string,
) {
  const roll = t * 2.65 + sin(0.49 * t) + side * 0.62 + 0.43 * wind;
  const step = side < 0 ? 2.44 : 2.22;
  let x = 15 * side;
  let y = 26;
  const edge: number[] = [];
  pen.beginPath();
  for (let j = 0; j <= 48; j++) {
    const u = j / 48;
    const wave = 9 * u - roll;
    const force = wind + u * (trailing - wind);
    const angle =
      0.34 +
      0.37 * force +
      side * 0.16 +
      (0.58 - force * 0.12) * sin(wave) +
      0.34 * u * sin(19 * u - t * 4.43 + side * 1.78);
    const width = (2.65 - 1.72 * u) * (0.8 + 0.31 * cos(2 * wave));
    const dx = sin(angle);
    const dy = cos(angle);
    edge.push(x + dy * width, y - dx * width);
    pen.lineTo(x - dy * width, y + dx * width);
    x += step * dx;
    y += step * dy;
  }
  for (let i = edge.length - 2; i >= 0; i -= 2)
    pen.lineTo(edge[i], edge[i + 1]);
  pen.fillStyle = color;
  pen.fill();
}

// Cut paper. Each wing catches a different amount of sunlight.
const panels = [
  "M0 -31L-33 -2L-23 1L-15 33L0 11L15 33L23 1L33 -2Z",
  "M0 -31L-33 -2L-22 1L-15 33L0 11Z M0 11L23 1L15 33Z",
  "M0 -31L33 -2L21 -6L0 5Z M-33 -2L-21 -6L-14 14L-23 1Z",
  "M0 -24L-22 -6L-12 -10L0 -17L18 -8Z M-8 1L0 -8L8 1L0 6Z M-17 11L-10 13L-15 20Z M11 13L19 9L15 19Z M-29 -3L-19 -5L-17 4L-20 -4Z M0 -29L21 -11L9 -20Z M2 1L18 -6L15 -6Z",
];
let cloth: Path2D[] | undefined;

function kite(
  pen: Brush,
  t: number,
  x: number,
  y: number,
  tetherX: number,
  ground: number,
  size: number,
  palette: string[],
  beat: number,
) {
  const air = t - (x - 1050) / 330;
  const wind = gust(air);
  const lift = gust(air - 0.65);
  const turn = sin(0.64 * beat + 0.66 * sin(beat * 0.36));
  const breeze = sin(beat * 0.31 + 1.6 * cos(beat * 0.147));
  const swing =
    (23 * breeze + 12 * turn + 14 * lift) / (1 + Math.abs(tetherX - x) / 154);
  const px = x + swing;
  // The line is tied to a peg just above the grass. The kite swings
  // on a fixed length of line. When lift falls, the spare line bows.
  const tetherY = ground - 17;
  const span = Math.hypot(tetherX - x, tetherY - y);
  const bow = 7 + 19 * (1 - lift) + 4 * cos(beat * 0.91);
  const slack = (2 * bow ** 2) / (3 * span);
  const length = span + 1 - slack;
  const py = tetherY - Math.sqrt(length ** 2 - (tetherX - px) ** 2);
  const bank = -0.46 - 0.23 * turn - 0.09 * wind + 0.06 * sin(beat * 1.24);
  pen.save();
  pen.fillStyle = "#875133";
  pen.fillRect(tetherX - 1.9, ground - 21, 3.8, 22);
  pen.fillStyle = "#ffc565";
  pen.fillRect(tetherX - 1.8, ground - 21, 1.5, 20);
  pen.fillStyle = palette[0];
  pen.fillRect(tetherX - 3, tetherY - 1.5, 6, 3);
  pen.fillStyle = "#b7662877";
  pen.beginPath();
  pen.ellipse(tetherX + 8, ground, 11, 1.5, -0.06, 0, 2 * Math.PI);
  pen.fill();
  pen.strokeStyle = "#24385178";
  pen.lineWidth = size;
  pen.beginPath();
  pen.moveTo(tetherX, tetherY);
  pen.quadraticCurveTo(
    (px + tetherX) / 2 + (bow * (tetherY - py)) / length,
    (py + tetherY) / 2 + (bow * (px - tetherX)) / length,
    px,
    py,
  );
  pen.stroke();
  pen.translate(px, py);
  pen.rotate(bank);
  const roll = cos(beat * 0.61 + 0.6 * wind);
  pen.scale(size * (0.94 + 0.13 * roll), size);
  const tail = gust(air - 1.27) - 0.38 * cos(0.64 * beat);
  streamer(pen, beat, 1, wind, tail, palette[1]);
  streamer(pen, beat, -1, wind, tail, palette[0]);
  cloth ??= panels.map((path) => new Path2D(path));
  for (let i = 0; i < cloth.length; i++) {
    pen.globalAlpha = i === 1 ? 0.78 + 0.22 * roll : 1;
    pen.fillStyle = palette[i];
    pen.fill(cloth[i]);
  }
  pen.restore();
}

// Only the tips stand out from the painted bank. The same gust that lifts
// the streamers combs these tufts of grass towards the pass.
const tufts = [
  [779, 588, 1.24],
  [917, 528, 0.72],
  [1126, 485, 0.54],
  [1230, 430, 0.46],
  [1598, 429, 0.49],
  [1575, 540, 0.97],
  [1725, 528, 1.17],
];
const straw = ["#bd7429", "#f9b732", "#ffdc6b", "#ffe59b"];

export function kites(pen: Brush, t: number) {
  pen.save();
  pen.globalAlpha = 0.82;
  for (const [x, y, scale] of tufts) {
    const air = t - (x - 1050) / 330;
    const sway = gust(air) + 0.18 * sin(2.3 * air);
    for (let i = 0; i < 8; i++) {
      const u = x + (i - 4) * 11 * scale;
      const v = y + scale * (6 * cos(4 * i) - i * 2);
      const bend = sway + 0.16 * sin(air * 4.2 + 2 * i);
      const tip = u + scale * (25 + i * 2 + 11 * bend);
      const top = v - scale * (28 + 9 * cos(i) - 9 * bend);
      pen.fillStyle = straw[i % 4];
      pen.beginPath();
      pen.moveTo(u, v);
      pen.quadraticCurveTo((u + tip) / 2, top, tip, top);
      pen.quadraticCurveTo((u + tip) / 2 + 4 * scale, top + 5 * scale, u, v);
      pen.fill();
    }
  }
  pen.restore();
  kite(pen, t, 1540, 183, 1502, 391, 0.54, vermilion, t * 0.75 + 14.1);
  kite(pen, t, 1098, 206, 1293, 410, 0.76, ochre, t * 0.82 + 3.5);
  kite(pen, t, 1315, 200, 1341, 404, 1.11, vermilion, t);
}
