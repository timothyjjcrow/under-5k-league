import { halo } from "./sky";
import { mist } from "./water";

type Brush = CanvasRenderingContext2D;
const { PI, sin, cos } = Math;
const fraction = (x: number) => x - Math.floor(x);
const hash = (id: number) => fraction(43758.54 * sin(id * 11.39));

// Hot streaks in three channels of molten glass. Each starts with a slow
// roll over the lip, then accelerates into a thin thread of yellow light.
function pour(
  pen: Brush,
  t: number,
  x: number,
  y: number,
  width: number,
  drop: number,
) {
  for (let i = 0; i < width; i++) {
    const clock = t * (0.29 + 0.15 * hash(x + i)) + hash(47 + i);
    const u = fraction(clock);
    const lane = (hash(i + 12 * Math.floor(clock) + x) - 0.5) * width;
    const left = x + lane + 5 * u;
    const top = y + drop * u * u;
    const stretch = drop * (0.03 + 0.14 * u) * (1 - u ** 5);
    pen.globalAlpha = 0.52 * sin(PI * u);
    pen.fillStyle = i % 4 ? "#ffdd48" : "#ff5c11";
    pen.beginPath();
    pen.moveTo(left, top);
    pen.lineTo(left + 2.8, top + stretch * 0.27);
    pen.lineTo(left + 0.7, top + stretch);
    pen.fill();
  }
}

function embers(pen: Brush, t: number, x: number, y: number, span: number) {
  for (let i = 0; i < 44; i++) {
    const clock = t * (0.19 + 0.22 * hash(i + x)) + hash(i + y);
    const u = fraction(clock);
    const id = i + x + 53 * Math.floor(clock);
    const eddy = i + t * 2.57 + 1.6 * cos(t * 0.52);
    const dx = span * (hash(id) - 0.5) + u * (14 * sin(eddy) + 55 * cos(id));
    const dy = u * (74 + 195 * hash(id + 68));
    const size = 0.7 + 2.6 * hash(id + 11) ** 2;
    pen.globalAlpha = sin(PI * u) * (0.72 + 0.26 * cos(3.1 * eddy));
    pen.fillStyle = u > 0.53 ? "#ff6933" : "#ffdf72";
    pen.beginPath();
    pen.ellipse(x + dx, y - dy, size * 0.54, size, sin(eddy), 0, 2 * PI);
    pen.fill();
  }
}

// Facets share the crystal's painted waist. Each catches the light at
// a slightly different angle, sending a glint into the bronze housing.
const waist = [
  [1203, 265],
  [1254, 261],
  [1298, 259],
  [1372, 259],
  [1425, 264],
];
function prism(pen: Brush, t: number) {
  const phase = t * 0.93 + 0.58 * sin(t * 0.87) + 1.2 * sin(t * 0.25);
  const heat = (0.5 + 0.5 * sin(phase)) ** 2;
  pen.globalCompositeOperation = "lighter";
  pen.globalAlpha = 0.21 + 0.3 * heat;
  halo(pen, 1314, 267, 235, "#f36318");
  pen.globalAlpha = 0.37 + 0.52 * heat + 0.07 * sin(7.6 * t);
  halo(pen, 1315, 402, 70, "#ff922c");
  for (let i = 0; i < waist.length - 1; i++) {
    for (const bottom of [false, true]) {
      const incidence = 0.5 + 0.5 * cos(phase - i * 1.18 + (bottom ? 2.7 : 0));
      pen.globalAlpha = 0.52 * incidence ** 4;
      pen.fillStyle = bottom ? "#ffb35a" : "#ffe287";
      pen.beginPath();
      pen.moveTo(1314, bottom ? 384 : 143);
      pen.lineTo(waist[i][0], waist[i][1]);
      pen.lineTo(waist[i + 1][0], waist[i + 1][1]);
      pen.fill();
    }
  }

  // The two beams chase one another along the inner lip. The pedestal
  // occludes the bottom of the wheel, including the moving specular edge.
  const angle = 0.58 * t + 0.49 * sin(t * 0.53);
  for (const side of [0, PI]) {
    const sweep = angle + side;
    for (let i = 0; i < 28; i++) {
      const a = sweep - 0.024 * i;
      const fade = Math.min(1, (0.81 - sin(a)) * 6);
      if (fade < 0) continue;
      pen.globalAlpha = fade * (1 - i / 28) ** 2;
      pen.strokeStyle = "#ffb444";
      pen.lineWidth = 6 - i * 0.16;
      pen.beginPath();
      pen.ellipse(1313, 286, 191, 181, 0, a - 0.025, a);
      pen.stroke();
      if (i === 0) {
        const x = 1313 + 191 * cos(a),
          y = 286 + 181 * sin(a);
        halo(pen, x, y, 55, "#ff932f");
        halo(pen, x, y, 20, "#ffe698");
      }
    }
  }
  pen.globalCompositeOperation = "source-over";
  pen.globalAlpha = 1;
}

export function forge(pen: Brush, t: number) {
  pen.save();
  // A distant plume catches light from the crater as it climbs behind the arch.
  const heat = 0.5 + 0.5 * cos(t * 0.41 + 0.87 * sin(t * 0.27));
  pen.globalAlpha = 0.19 + 0.43 * heat;
  halo(pen, 851, 51, 78, "#ffab48");
  embers(pen, t * 0.57, 851, 52, 54);
  pen.globalAlpha = 1;
  pour(pen, t, 581, 256, 23, 252);
  pour(pen, t, 756, 327, 12, 112);
  pour(pen, t, 956, 387, 5, 62);
  mist(pen, t, 748, 441, 467);
  pen.globalAlpha = 0.58 + 0.22 * sin(t * 1.63) + 0.15 * sin(t * 5.8);
  halo(pen, 645, 533, 193, "#ff782a");
  embers(pen, t, 654, 509, 175);
  prism(pen, t);
  embers(pen, t, 1314, 408, 160);
  pen.restore();
}
