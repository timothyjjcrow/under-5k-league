import { clouds } from "./sky";

type Brush = CanvasRenderingContext2D;
const { sin, cos, PI } = Math;
const fraction = (n: number) => n - Math.floor(n);
const seed = (i: number) => fraction(sin(i * 137.54) * 3987.123);

// Wisps rise in the spray, then shear and dissolve at different speeds.
export function mist(
  pen: Brush,
  t: number,
  x: number,
  y: number,
  width: number,
) {
  const fog = clouds()[2];
  pen.save();
  for (let i = 0; i < 4; i++) {
    const cycle = t * (0.034 + 0.02 * seed(x + i)) + i * 0.25;
    const u = fraction(cycle);
    const id = x + i + 5 * Math.floor(cycle);
    const drift = 0.19 * (u - 0.5) + 0.045 * sin(t * 0.28 + x);
    const bank = width * (0.68 + seed(id) * 0.32 + u * 0.21);
    const lift = 56 + 28 * u;
    pen.globalAlpha = (0.19 + 0.08 * seed(id + 74)) * sin(PI * u);
    pen.drawImage(
      fog,
      x + width * (drift + 0.62 * (seed(id + 12) - 0.5)) - bank / 2,
      y - 10 - lift * u * 0.61 + 6 * sin(t * 0.37 + i),
      bank,
      lift,
    );
  }
  pen.restore();
}

// Trace accelerated, tapering streaks over the lip. Horizontal velocity
// stays roughly constant while gravity stretches each stroke down the cliff.
export function falls(
  pen: Brush,
  t: number,
  x: number,
  y: number,
  height: number,
  width: number,
  slant: number,
) {
  pen.save();
  pen.fillStyle = "#e4fff7";
  const speed = 8.5 / Math.sqrt(height);
  const plume = 0.5 + 0.5 * sin(x + t * 1.47 + 0.8 * cos(t * 0.43));
  // Follow both ends of a streak down the same arc. The leading edge
  // peels away first, stretching the sheet until it dissolves in mist.
  const strands = Math.ceil(width) + 14;
  for (let i = 0; i < strands; i++) {
    const sheet = i % 4 === 0;
    const clock = t * speed * (0.7 + 0.21 * seed(i + x)) + seed(i + y);
    const id = i + x + strands * Math.floor(clock);
    const u = fraction(clock);
    const span = (sheet ? 0.29 : 0.08) + 0.11 * seed(id + 2);
    const head = Math.min(1, (1 + span) * u);
    const tail = Math.max(0, (1 + span) * u - span);
    const side = width * (0.8 * seed(i + x + 54) + 0.2 * seed(id) - 0.5);
    const reach = slant + side * 0.35;
    const x0 = x + side + reach * tail;
    const y0 = y + height * tail * (0.2 + 0.8 * tail);
    const x1 = x + side + reach * head;
    const y1 = y + height * head * (0.2 + 0.8 * head);
    // Use the velocity at the tail to curve both sides of the sheet.
    const cx = (x0 + x1) * 0.5;
    const cy = y0 + height * (0.1 + 0.8 * tail) * (head - tail);
    const radius = sheet ? width * 0.26 : 0.6 + 1.4 * seed(id + 14);
    pen.globalAlpha =
      (sheet ? 0.19 : 0.33) * (0.74 + 0.48 * plume) * sin(PI * u);
    pen.beginPath();
    pen.moveTo(x0, y0);
    pen.quadraticCurveTo(cx + radius, cy, x1, y1);
    pen.quadraticCurveTo(cx - radius, cy, x0, y0);
    pen.fill();
  }
  pen.restore();
}

// Long reflected highlights break apart under the same train of ripples
// across the lake. A second swell catches a narrower line of lantern light.
export function reflection(
  pen: Brush,
  t: number,
  x: number,
  y: number,
  width: number,
  height: number,
  color: string,
) {
  pen.save();
  pen.fillStyle = color;
  for (let i = 0; i < 32; i++) {
    const cycle = t * (0.047 + 0.027 * seed(i + x)) + seed(x + 2 * i);
    const d = fraction(cycle);
    const id = x + i + 41 * Math.floor(cycle);
    const v = y + height * d;
    const wave = sin(v * 0.21 - 2.7 * t + x * 0.01 + 0.45 * sin(0.55 * t + id));
    const swell = cos(0.1 * v - 0.89 * t - x * 0.035 + 0.62 * sin(0.29 * t));
    const u =
      x + width * (seed(id + 94) - 0.5) * (0.62 + d) + 7 * wave + 4 * swell;
    const shimmer = (0.5 + 0.32 * wave + 0.18 * swell) ** 2;
    const length = (4 + 11 * d) * (0.39 + shimmer);
    const depth = 1 + d * 1.8;
    pen.globalAlpha = sin(PI * d) * (0.15 + 0.74 * shimmer);
    pen.beginPath();
    pen.moveTo(u - length, v);
    pen.quadraticCurveTo(u + length * 0.31, v - depth, u + length, v);
    pen.quadraticCurveTo(u - length * 0.42, v + depth, u - length, v);
    pen.fill();
    // A neighbouring slope catches a fading sliver of the same light.
    if (shimmer > 0.38) {
      pen.globalAlpha *= 0.86 * (shimmer - 0.38);
      const edge = u + length * swell;
      const row = v + depth * 2.15;
      pen.beginPath();
      pen.moveTo(edge - length * 0.48, row);
      pen.quadraticCurveTo(edge, row - 2 * depth, edge + length * 1.3, row);
      pen.lineTo(edge + length * 0.4, row + depth * 0.6);
      pen.fill();
    }
  }
  pen.restore();
}

// A fish breaks the surface every so often, leaving two faint crescents.
// Only the open stretch of water beyond the moored boat is deep enough.
export function ripples(pen: Brush, t: number) {
  pen.save();
  pen.strokeStyle = "#86d9ca";
  pen.fillStyle = "#aefff0";
  for (let i = 1; i <= 3; i++) {
    const cycle = t / (6.1 + 1.37 * i) + 0.39 * i;
    const id = i + 4 * Math.floor(cycle);
    const age = fraction(cycle) * (5 + 1.22 * i);
    const x = 731 + 418 * seed(id + 63) + age * 2.2;
    const y = 477 + 52 * seed(id);
    if (age < 0.38) {
      pen.globalAlpha = sin((PI * age) / 0.38) * 0.75;
      pen.fillRect(x, y - 93 * age * (0.38 - age), 2, 2);
    }
    for (let ring = 0; ring < 2; ring++) {
      const u = (age - ring * 0.32) / (2.5 + 1.1 * seed(id + 90));
      if (u <= 0 || u >= 1) continue;
      const radius = (50 + 32 * seed(id + 5)) * u;
      pen.lineWidth = 1.1 + 0.6 * u;
      pen.globalAlpha = 0.53 * (1 - u) ** 1.5 * Math.min(1, u * 9);
      pen.beginPath();
      pen.ellipse(x, y, radius, radius * 0.14, 0, 0.3, 2.7);
      pen.stroke();
      pen.globalAlpha *= 0.61;
      pen.beginPath();
      pen.ellipse(x + u, y, radius, radius * 0.14, 0, 3.4, 6.2);
      pen.stroke();
    }
  }
  pen.restore();
}
