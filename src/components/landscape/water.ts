import { clouds } from "./sky";

type Brush = CanvasRenderingContext2D;
const { sin, cos, PI } = Math;
const fraction = (n: number) => n - Math.floor(n);
const seed = (i: number) => fraction(sin(i * 137.54) * 3987.123);

// Each pair of handles follows a painted bend. Leave a gap for the bridge,
// and widen the strokes as the water approaches the viewer.
type Bend = [number, number, number, number, number, number];
function channel(x: number, y: number, bends: Bend[]) {
  const path = [{ x, y }];
  for (const [cx, cy, dx, dy, ex, ey] of bends) {
    for (let i = 1; i <= 36; i++) {
      const u = i / 36;
      const v = 1 - u;
      path.push({
        x: x * v ** 3 + 3 * cx * v * v * u + 3 * dx * v * u * u + ex * u ** 3,
        y: y * v ** 3 + 3 * cy * v * v * u + 3 * dy * v * u * u + ey * u ** 3,
      });
    }
    x = ex;
    y = ey;
  }
  // Interpolate along the tangent, too, so even slow turns stay smooth.
  return path.map(({ x, y }, i) => {
    const before = path[Math.max(0, i - 1)];
    const after = path[Math.min(path.length - 1, i + 1)];
    const dx = after.x - before.x;
    const dy = after.y - before.y;
    // Measure the tangent in the water plane, then foreshorten the
    // vertical component again. The normal stays smooth on tight bends.
    const distance = Math.hypot(dx, dy * 4);
    return { x, y, along: dx / distance, down: dy / distance };
  });
}

const rivers = {
  upstream: channel(1126, 221, [
    [1161, 225, 1173, 232, 1118, 238],
    [1089, 242, 1025, 249, 1025, 256],
    [1025, 262, 1111, 264, 1097, 266],
    [1086, 268, 1067, 274, 1067, 278],
    [1067, 283, 1136, 288, 1136, 296],
    [1136, 304, 991, 315, 991, 332],
    [991, 338, 1004, 340, 1028, 345],
  ]),
  valley: channel(1063, 366, [
    [1061, 378, 1013, 381, 1013, 392],
    [1013, 403, 1144, 411, 1144, 438],
    [1144, 465, 918, 488, 918, 529],
    [918, 564, 1105, 576, 1133, 608],
  ]),
  crossing: channel(1028, 416, [
    [1046, 420, 1082, 423, 1082, 433],
    [1082, 446, 940, 459, 940, 477],
    [940, 500, 1155, 507, 1155, 540],
    [1155, 571, 1065, 586, 1054, 608],
  ]),
};

// Longer ribbons of warm and cool water wind around the actual bends.
// Both ends taper. Sample the centreline continuously so a fast eddy
// never jumps from one vertex to the next on the outside of a turn.
export function streams(
  pen: Brush,
  t: number,
  place: "home" | "crossing",
  night: number,
) {
  const pass = place === "crossing";
  const path = pass ? rivers.crossing : rivers.valley;
  const highlight = pass
    ? "#ffffdf"
    : `rgb(${255 - 106 * night} ${234 + 10 * night} ${158 + 97 * night})`;
  const shadow = pass
    ? "#148b90"
    : `rgb(${192 - 165 * night} ${59 + 60 * night} ${65 + 95 * night})`;
  pen.save();
  for (let i = 0; i < 29; i++) {
    const clock = t * (0.038 + 0.021 * seed(i + 34)) + seed(i + 17);
    const u = fraction(clock);
    const id = 71 * Math.floor(clock) + i;
    const spread = 0.033 + 0.08 * seed(id + 37);
    const drift = seed(id + 31) - 0.5;
    const glare = 0.5 + 0.5 * sin(t * 1.9 + 4 * cos(t * 0.29 + id) + id);
    const size = (1.2 + 3.5 * seed(id + 15) + 1.4 * glare) * (0.65 + u);
    pen.globalAlpha =
      (i % 3 ? 0.24 + 0.21 * glare : 0.21) * Math.min(1, u * 10, (1 - u) * 8);
    pen.fillStyle = i % 3 ? highlight : shadow;
    pen.beginPath();
    for (let j = 0; j <= 28; j++) {
      const f = 1 - Math.abs(j - 14) / 14;
      const s =
        Math.min(1, Math.max(0, u + spread * (f - 0.5))) * (path.length - 1);
      const index = Math.min(path.length - 2, Math.floor(s));
      const a = path[index],
        b = path[index + 1];
      const dx = b.x - a.x,
        dy = b.y - a.y;
      // Keep each thread in its own lane instead of swinging the whole
      // lane across the river as the tangent reverses on a hairpin.
      const lane = drift * (12 + 39 * u) + 1.6 * sin(f * 6 + id + 1.42 * t);
      const r = s - index;
      const along = a.along + (b.along - a.along) * r;
      const down = a.down + (b.down - a.down) * r;
      // A long stroke shortens at the turn. Narrow it in proportion.
      const side = (j < 14 ? -1 : 1) * sin(PI * f) * size * (0.32 + 0.68 * along * along);
      const x = a.x + dx * r + lane + side * down * 4;
      const y = a.y + dy * r - side * along * 0.25;
      pen.lineTo(x, y);
    }
    pen.fill();
  }
  pen.restore();
}

// The tapered glints travel along the river, slowing at each turn. Brush
// width and colour change continuously with depth and the time of day.
export function current(
  pen: Brush,
  t: number,
  reach: keyof typeof rivers,
  night = 0,
) {
  const path = rivers[reach];
  const far = reach === "upstream";
  const color =
    reach === "crossing"
      ? "#e3fff5"
      : `rgb(${255 - 129 * night} ${213 + 23 * night} ${147 + 108 * night})`;
  pen.save();
  pen.fillStyle = color;
  for (let i = 0; i < (far ? 44 : 78); i++) {
    const clock =
      t * (far ? 0.011 : 0.017) * (1 + 0.82 * seed(i + 82)) +
      seed(i + path.length);
    const u = fraction(clock);
    const id = i + path.length + 83 * Math.floor(clock);
    const s = u * (path.length - 1);
    const index = Math.floor(s);
    const a = path[index],
      b = path[index + 1];
    const depth = far ? 0.11 + u ** 3 * 0.34 : 0.5 + 0.68 * u;
    const lane = seed(id) - 0.5;
    const f = fraction(s);
    const x = a.x + (b.x - a.x) * f + depth * lane * (far ? 12 : 45);
    const y =
      a.y + (b.y - a.y) * f + depth * (seed(id + 57) - 0.5) * (far ? 3 : 12);
    const strength =
      sin(id + t * (0.8 + 0.4 * seed(id + 7)) + 0.7 * cos(0.4 * t + i)) ** 2;
    const length = depth * (3 + 10 * strength);
    // Flatten the glint on bends, where the eye sees across the current.
    const dx = length * (a.along + (b.along - a.along) * f);
    const dy = length * (a.down + (b.down - a.down) * f);
    pen.globalAlpha =
      (0.12 + strength * 0.56) * Math.min(1, 15 * u, 15 * (1 - u));
    pen.beginPath();
    pen.moveTo(x - dx, y - dy);
    pen.quadraticCurveTo(x, y + 2.2 * depth, x + dx, y + dy);
    pen.lineTo(x - 0.4 * dx, y - depth - 0.4 * dy);
    pen.fill();
  }
  pen.restore();
}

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
