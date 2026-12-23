import { birds } from "./sky";
import { falls, mist } from "./water";

type Brush = CanvasRenderingContext2D;
const { PI, sin, cos } = Math;
const fraction = (x: number) => x - Math.floor(x);
const hash = (id: number) => fraction(43758.54 * sin(id * 11.39));

export function isles(pen: Brush, t: number) {
  pen.save();
  falls(pen, t, 1403, 281, 250, 23, 8);
  mist(pen, t, 1383, 533, 352);
  mist(pen, t, 865, 366, 407);
  mist(pen, t, 551, 334, 398);
  // Swifts cross the open air between the islands below the canopy.
  pen.save();
  pen.translate(90, 77);
  pen.scale(0.8, 0.8);
  birds(pen, t, 1200, 850, 0);
  pen.restore();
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
