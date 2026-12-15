import { cloth } from "./standards";
import { breeze } from "./weather";
import { reflection } from "./water";

type Brush = CanvasRenderingContext2D;
const { sin, cos, PI } = Math;
const fraction = (n: number) => n - Math.floor(n);
const seed = (n: number) => fraction(32115.73 * sin(n * 41.07));

// Sunlit underwings bank against the shadow of the sails. Each gull rises
// on the updraft beside the quay and glides back down over the channel.
function gulls(pen: Brush, t: number) {
  pen.save();
  pen.lineCap = "round";
  for (let i = 0; i < 6; i++) {
    const a = t * (0.166 + 0.055 * seed(i)) + i * 3.62;
    const depth = sin(a);
    const bank = 0.57 * depth + 0.19 * sin(1.24 * a + i);
    const scale = 0.44 + 0.14 * depth + 0.27 * seed(i + 34);
    const reach = cos(a);
    const pulse = Math.max(0, sin(a * 3 + i)) ** 2;
    const beat = (9.1 + 2.7 * seed(i + 70)) * t + i + sin(a);
    const stroke = pulse * sin(beat);
    const tip = pulse * sin(beat - 0.73);
    pen.save();
    pen.translate(
      960 + i * 60 + (300 + i * 31) * depth + 67 * sin(t * 0.13 + i),
      156 + 16 * i + 61 * reach + 19 * sin(a * 2.4),
    );
    pen.rotate(bank);
    pen.scale(scale, scale);
    // The breast rises just behind each downstroke. The wings open
    // towards us as the body foreshortens at the ends of the turn.
    pen.translate(0, -1.7 * stroke);
    pen.fillStyle = "#fff7da";
    pen.beginPath();
    pen.ellipse(0, 0, 3 + 4 * reach * reach, 2.2, -0.11 * reach, 0, 2 * PI);
    pen.fill();
    pen.beginPath();
    pen.moveTo(-2 * reach, 0);
    pen.lineTo(-12 * reach, -2.1);
    pen.lineTo(-10 * reach, 2.4);
    pen.fill();
    for (const side of [-1, 1]) {
      const span = 18 + 7 * depth ** 2 - 3 * stroke ** 2;
      const wristX = side * span * 0.44 - 2 * reach;
      const wristY = -5 + 8.5 * stroke;
      const tipX = side * span - 6 * reach;
      const tipY = 13 * tip + 1.4 * sin(a * 1.53);
      pen.fillStyle = side < 0 ? "#fff9dc" : "#f8e1bc";
      pen.beginPath();
      pen.moveTo(3 * reach, -0.6);
      pen.quadraticCurveTo(wristX, wristY - 6, tipX, tipY);
      pen.quadraticCurveTo(wristX, wristY + 2.7, -3 * reach, 1.5);
      pen.fill();
      pen.strokeStyle = "#443957";
      pen.lineWidth = 1.4;
      pen.beginPath();
      pen.moveTo(tipX, tipY);
      pen.lineTo(tipX * 0.68 + wristX * 0.32, tipY * 0.68 + wristY * 0.32 - 0.5);
      pen.stroke();
    }
    pen.restore();
  }
  pen.restore();
}

function wake(pen: Brush, t: number) {
  pen.save();
  // The hull's reflection breaks into thinner strokes than the sail.
  for (let i = 0; i < 29; i++) {
    const u = i / 29;
    const wave = sin(2.4 * t + u * 21) + 0.86 * sin(1.73 * t - u * 33);
    const x = u * 11 + (2 + 7 * u) * wave;
    const w = (i < 5 ? 63 : 29) * (1.18 - u) + 8 * seed(i);
    pen.globalAlpha = (0.53 + 0.1 * wave) * (1 - u);
    pen.fillStyle = i < 5 ? "#181d3d" : "#ffeba7";
    pen.fillRect(x - w, 2.8 * i + wave, w * 2, 2 + seed(i * 2) * 2);
  }
  pen.fillStyle = "#fffbd5";
  for (let j = 0; j < 39; j++) {
    const u = fraction(t * 0.126 + seed(j + 29));
    const side = j % 2 ? 1 : -1;
    const x = 78 - 246 * u;
    const y = (1 + 23 * u ** 1.25) * side + 1.5 * sin(t * 1.89 + j);
    pen.globalAlpha = Math.min(1, 20 * u) * (1 - u);
    pen.beginPath();
    pen.moveTo(x, y);
    pen.lineTo(x + 5, y - side * 2.5);
    pen.lineTo(x + 9 + seed(j + 1) * 18, y - side * 3);
    pen.fill();
  }
  pen.restore();
}

// The two long pennants are painted against almost clear sky. Follow
// just their painted contours with sky-coloured strokes to keep the loose
// ends from leaving a second stationary tail behind them as they rise.
// This goes beneath the moving clouds, unlike the masts and flags.
export function skyBehindRigging(pen: Brush) {
  pen.fillStyle = "#60aeed";
  pen.beginPath();
  pen.moveTo(1270, 46);
  pen.bezierCurveTo(1340, 50, 1345, 13, 1428, 19);
  pen.lineTo(1423, 24);
  pen.lineTo(1498, 27);
  pen.lineTo(1490, 36);
  pen.lineTo(1443, 40);
  pen.lineTo(1421, 34);
  pen.lineTo(1400, 40);
  pen.lineTo(1375, 41);
  pen.lineTo(1334, 57);
  pen.lineTo(1270, 68);
  pen.fill();
  const haze = pen.createLinearGradient(928, 205, 1030, 192);
  haze.addColorStop(0, "#b2b3d7");
  haze.addColorStop(0.72, "#bab6d4");
  haze.addColorStop(1, "#b3b8d7");
  pen.fillStyle = haze;
  pen.beginPath();
  pen.moveTo(929, 198);
  pen.lineTo(948, 196);
  pen.lineTo(967, 185);
  pen.lineTo(988, 184);
  pen.lineTo(1033, 192);
  pen.lineTo(1023, 201);
  pen.lineTo(971, 197);
  pen.lineTo(929, 215);
  pen.fill();
}

function pennant(
  pen: Brush,
  t: number,
  wind: number,
  x: number,
  y: number,
  length: number,
  width: number,
  base: string,
) {
  pen.save();
  pen.translate(x, y);
  cloth(pen, t, wind, { length, width, base, cut: "pennant", slope: -0.22 });
  for (const edge of [-0.76, 0.66]) {
    pen.fillStyle = "#683333";
    pen.fillRect(-2.5, width * edge, 5, 2.3);
    pen.fillStyle = "#ffcc63";
    pen.fillRect(-2.5, width * edge, 5, 1.2);
  }
  pen.restore();
}

// The rig is tied to the quay. A roll of light crosses the curved silk
// between the fixed spars, with each successive panel filling a beat later.
function rigging(pen: Brush, t: number) {
  pen.save();
  const wind = breeze(t, 1269);
  // Each row gives the ends of one spar in the painting.
  const spars = [
    [1186, 181, 1349, 59],
    [1177, 231, 1390, 125],
    [1169, 258, 1414, 191],
    [1165, 282, 1417, 255],
    [1168, 304, 1408, 292],
    [1162, 311, 1398, 325],
  ];
  for (let i = 1; i < spars.length; i++) {
    const [x, y, end, top] = spars[i - 1];
    const [lo, bottom, hi, right] = spars[i];
    const pressure = sin(1.57 * t - i * 0.42) + wind * 1.6;
    const bend = 10 * pressure;
    const light = pen.createLinearGradient(
      lo + bend,
      bottom,
      hi + bend,
      bottom - 13,
    );
    light.addColorStop(0, "#72284300");
    light.addColorStop(0.19, "#55153030");
    light.addColorStop(0.37, "#ffcb6922");
    light.addColorStop(0.55, "#63235412");
    light.addColorStop(0.75, "#ffbd492f");
    light.addColorStop(1, "#b3232a00");
    pen.fillStyle = light;
    pen.beginPath();
    pen.moveTo(x, y);
    pen.quadraticCurveTo((x + end) / 2, (y + top) / 2 - 8, end, top);
    pen.lineTo(hi, right);
    pen.quadraticCurveTo((lo + hi) / 2, (bottom + right) / 2 - 8, lo, bottom);
    pen.fill();

    // The trailing hem flexes out between the rigid batten tips.
    const mid = (end + hi) * 0.5;
    const seam = (top + right) * 0.5;
    const silk = pen.createLinearGradient(0, top, 0, right);
    silk.addColorStop(0, "#a32232");
    silk.addColorStop(0.57, i < 3 ? "#cc3131" : "#b62d35");
    silk.addColorStop(1, i < 3 || i === 5 ? "#f65620" : "#d5432b");
    pen.fillStyle = silk;
    pen.beginPath();
    pen.moveTo(end - 0.5, top + 1);
    pen.quadraticCurveTo(mid + 4 * pressure + 3, seam, hi - 1, right - 2);
    pen.lineTo(hi - 10, right - 1);
    pen.quadraticCurveTo(mid - (i < 3 ? 36 : 14), seam, end - 0.5, top + 1);
    pen.fill();
    pen.lineWidth = 1.3;
    pen.strokeStyle = "#ffc57676";
    pen.beginPath();
    pen.moveTo(end - 1.5, top + 3);
    pen.quadraticCurveTo(mid + 4 * pressure - 1, seam, hi - 1, right - 2);
    pen.stroke();
  }

  // Repaint the mast tips in front of drifting clouds.
  pen.fillStyle = "#783d29";
  pen.fillRect(1267, 44, 3.5, 46);
  pen.fillRect(927, 200, 2, 23);
  pen.fillStyle = "#f7c662";
  pen.fillRect(1267, 44, 1.4, 45);
  pen.fillRect(927, 200, 0.8, 22);
  pennant(pen, t - 0.9, breeze(t, 928), 928, 205, 119, 7, "#ed8717");
  pennant(pen, t + 0.4, breeze(t, 1113), 1113, 166, 87, 7, "#e34c18");
  pennant(pen, t - 0.2, wind, 1233, 99, 34, 6, "#e4411a");
  pennant(pen, t, wind, 1269, 56, 235, 11, "#dd3822");
  pennant(pen, t + 0.56, breeze(t, 1516), 1516, 251, 42, 4, "#5fc87e");
  pennant(pen, t + 1.13, breeze(t, 1580), 1580, 227, 75, 5, "#088c74");
  pen.restore();
}

// A small racing junk as seen below the much taller masts on the quay.
// Each batten leans into the same gust as the pennant, with a slight lag.
function sail(pen: Brush, t: number, color: string, wind: number) {
  const light = pen.createLinearGradient(-43, -98, 54, -87);
  light.addColorStop(0, "#ffeca5");
  light.addColorStop(0.41, "#fff6d7");
  light.addColorStop(0.79, "#ffdb87");
  light.addColorStop(1, "#d58342");
  pen.lineWidth = 1.3;
  pen.strokeStyle = "#964537";
  function batten(i: number) {
    const gust =
      3.8 * wind + 3.2 * sin(t * 1.27 - i * 0.17) + 2.4 * sin(t * 0.61);
    return {
      x: -41 + 1.8 * i + gust + 1.15 * i * i,
      y: -35 - 15.3 * i,
      end: 48 + 5 * sin(i * 0.74) + gust,
      top: -41 - 12 * i - i * i,
    };
  }
  for (let i = 0; i < 6; i++) {
    const lo = batten(i);
    const hi = batten(i + 1);
    pen.beginPath();
    pen.moveTo(lo.x, lo.y);
    pen.lineTo(lo.end, lo.top);
    pen.quadraticCurveTo(lo.end + 3, lo.top - 9, hi.end, hi.top);
    pen.lineTo(hi.x, hi.y);
    pen.quadraticCurveTo(hi.x - 10, lo.y - 10, lo.x, lo.y);
    pen.fillStyle = light;
    pen.fill();
    pen.stroke();
    // Rough patches of backlit silk along the shallow creases below each spar.
    for (let j = 0; j < 7; j++) {
      const f = seed(i * 45 + j) * 0.65;
      const x = hi.x + f * (hi.end - hi.x);
      const y = hi.y + f * (hi.top - hi.y);
      pen.fillStyle = j % 3 === 0 ? "#ffffedaf" : "#cc523737";
      pen.beginPath();
      pen.moveTo(x, y + 0.7);
      pen.lineTo(x + 0.3 * (hi.end - hi.x), y + 1 + 0.3 * (hi.top - hi.y));
      pen.lineTo(x - 4, y + 2.5 + seed(i + j) * 6);
      pen.fill();
    }
  }
  pen.fillStyle = "#522d2a";
  pen.fillRect(7, -172, 3, 151);
  pennant(pen, t, wind, 9, -163, 68, 7, color);
}

function boat(pen: Brush, t: number) {
  const trip = (t + 1.48 * sin(t * 0.09)) / 98 + 0.571;
  const u = fraction(trip);
  const id = Math.floor(trip);
  const scale = 0.86 + 0.22 * seed(id);
  const color = ["#c53818", "#216387", "#157b69"][id % 3];
  const x = -110 + 2140 * u;
  const y = 454 + (scale - 0.86) * 209 + 14 * sin(u * PI);
  pen.save();
  // The near rocks and pavilion posts pass in front of the hull.
  pen.beginPath();
  pen.moveTo(117, 0);
  pen.lineTo(117, 496);
  pen.lineTo(185, 533);
  pen.lineTo(226, 600);
  pen.lineTo(1800, 600);
  pen.lineTo(1800, 0);
  pen.clip();
  pen.translate(x, y);
  pen.scale(scale, scale);
  wake(pen, t);
  pen.translate(0, 1.65 * sin(t * 2.49));
  pen.rotate(0.022 * sin(1.58 * t) + 0.016 * sin(t * 2.41));
  sail(pen, t, color, breeze(t, x));
  pen.strokeStyle = "#603631";
  pen.lineWidth = 1;
  pen.beginPath();
  pen.moveTo(-69, -19);
  pen.lineTo(8, -154);
  pen.lineTo(81, -25);
  pen.stroke();
  const hull = pen.createLinearGradient(-52, -25, 92, -9);
  hull.addColorStop(0, "#372738");
  hull.addColorStop(0.49, "#211939");
  hull.addColorStop(0.84, "#523135");
  hull.addColorStop(1, "#c06233");
  pen.fillStyle = hull;
  pen.beginPath();
  pen.moveTo(-87, -25);
  pen.quadraticCurveTo(3, -6, 95, -37);
  pen.lineTo(61, 0);
  pen.lineTo(-59, 2);
  pen.fill();
  pen.fillStyle = "#b4582b8a";
  pen.beginPath();
  pen.moveTo(-64, -5);
  pen.lineTo(15, -2);
  pen.lineTo(75, -15);
  pen.lineTo(60, -4);
  pen.lineTo(31, -2);
  pen.lineTo(65, -6);
  pen.lineTo(56, 0);
  pen.fill();
  pen.strokeStyle = "#ed9f49";
  pen.lineWidth = 2.5;
  pen.beginPath();
  pen.moveTo(-72, -17);
  pen.quadraticCurveTo(6, 0, 83, -28);
  pen.stroke();
  pen.fillStyle = color;
  pen.fillRect(-47, -30, 42, 13);
  pen.fillStyle = "#392634";
  pen.beginPath();
  pen.moveTo(-54, -34);
  pen.quadraticCurveTo(-29, -30, 0, -34);
  pen.lineTo(-6, -28);
  pen.lineTo(-49, -29);
  pen.fill();
  pen.fillStyle = "#ac592b";
  for (let i = 0; i < 6; i++) pen.fillRect(14 + i * 10, -22 - 1.4 * i, 2, 6);
  pen.strokeStyle = "#6c3733";
  pen.lineWidth = 2;
  pen.beginPath();
  pen.moveTo(13, -22);
  pen.lineTo(65, -29);
  pen.lineTo(89, -39);
  pen.stroke();
  pen.fillStyle = "#ffcb61";
  for (let i = 0; i < 4; i++) pen.fillRect(-42 + i * 9, -27, 5, 6);
  pen.restore();
}

export function harbor(pen: Brush, t: number) {
  reflection(pen, t, 910, 398, 157, 170, "#ffe386");
  reflection(pen, t, 1270, 401, 220, 191, "#ff9562");
  reflection(pen, t, 1560, 402, 156, 151, "#99facc");
  reflection(pen, t, 762, 397, 412, 114, "#fffbce");
  rigging(pen, t);
  boat(pen, t);
  gulls(pen, t);
}
