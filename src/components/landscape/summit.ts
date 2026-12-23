import { birds, clouds, halo } from "./sky";

type Brush = CanvasRenderingContext2D;
const { sin, cos, PI } = Math;

// A thermal parts around the bowl. Follow the length of the fabric, keeping
// its stitches fixed together as the updraft lifts the two loose tails.
function ribbon(pen: Brush, t: number, side: number, gust: number) {
  const left = side < 0;
  const phase = 2.45 * t + side * 1.3 + 0.57 * sin(t * 0.83 + side);
  const ripple = 4.5 * t + sin(t * 0.91) + side * 2.1;
  const x = [0],
    y = [0],
    widths = [6];
  const count = 52;
  const step = (left ? 259 : 227) / count;
  const shade = pen.createLinearGradient(0, 0, step * count, 0);
  for (let i = 1; i <= count; i++) {
    const u = i / count;
    const curl = u * 7.4 - phase;
    const turn = 15.7 * u - ripple;
    const theta =
      0.98 * (1 - u) ** 3 +
      0.21 -
      gust +
      u * 0.2 * sin(0.84 * t + side) +
      0.48 * sin(curl) +
      0.27 * u * sin(turn);
    x[i] = x[i - 1] + step * cos(theta);
    y[i] = y[i - 1] + step * sin(theta);
    const twist = sin(1.32 * curl - 0.95) * (0.69 + 0.62 * u);
    widths[i] = (6 + 8 * Math.min(1, 8 * u)) * cos(twist);
    if (i % 2 === 0) {
      const light = 0.8 * cos(curl - 0.24) + 0.2 * sin(turn);
      shade.addColorStop(
        Math.max(0, x[i] / (step * count)),
        light < 0
          ? "rgba(27,15,55," + -0.5 * light + ")"
          : "rgba(255,213,107," + 0.44 * light + ")",
      );
    }
  }
  pen.save();
  pen.translate(left ? 1159 : 1417, 241);
  pen.scale(side, 1);
  function edge(i: number, v: number) {
    pen.lineTo(x[i], y[i] + v * widths[i]);
  }
  pen.beginPath();
  for (let i = 0; i <= count; i++) edge(i, -1);
  edge(count - 4, 0.08);
  for (let i = count; i >= 0; i--) edge(i, 1);
  pen.closePath();
  pen.fillStyle = left ? "#0a8590" : "#d43323";
  pen.fill();
  pen.fillStyle = shade;
  pen.fill();
  pen.strokeStyle = "#ffd879";
  pen.lineWidth = 1.6;
  pen.beginPath();
  for (const v of [-0.79, 0.79]) {
    pen.moveTo(0, v * widths[0]);
    for (let i = 1; i < count - 1; i++) edge(i, v);
  }
  pen.stroke();
  pen.rotate(-0.46);
  pen.fillStyle = left ? "#095567" : "#8d242b";
  pen.fillRect(-5, -10, 10, 20);
  pen.fillStyle = left ? "#30a697" : "#fe5f32";
  pen.fillRect(-3, -10, 6, 15);
  pen.fillStyle = "#ffdc85";
  pen.fillRect(-4, -9, 2, 16);
  pen.restore();
}

export function summit(pen: Brush, t: number) {
  pen.save();
  const breeze = 0.35 + 0.25 * sin(t * 0.39) + 0.11 * sin(t + 1.4);
  const drift = t + 2.1 * sin(0.19 * t);
  const [haze] = clouds();
  for (let i = 0; i < 6; i++) {
    const u = (i * 0.38 + drift * (0.011 + i * 0.001)) % 1;
    pen.globalAlpha = sin(PI * u) ** 2 * 0.39;
    pen.drawImage(haze, 36 + 1260 * u, 305 + 32 * (i % 3), 440, 46);
  }
  pen.save();
  pen.translate(160, 146);
  pen.scale(0.7, 0.75);
  birds(pen, t, 896, 1180, 0.5);
  pen.restore();
  pen.globalAlpha = 1;
  ribbon(pen, t, -1, breeze);
  ribbon(pen, t, 1, breeze);

  // The light travels across one facet at a time, then catches the rim.
  const pulse = 0.5 + 0.5 * sin(t * 1.27 + sin(t * 0.43));
  pen.globalAlpha = 0.16 + pulse * 0.48;
  halo(pen, 1291, 273, 30, "#5ffff0");
  for (const [x, y, rate] of [
    [1286, 269, 0.71],
    [1229, 238, 0.51],
    [1259, 385, 0.44],
  ]) {
    const flash = Math.max(0, cos(rate * t + x + 0.71 * sin(t * 0.35))) ** 13;
    if (flash < 0.01) continue;
    pen.globalAlpha = flash;
    halo(pen, x, y, 25, "#fff49d");
    pen.fillStyle = "#ffffea";
    pen.beginPath();
    for (let i = 0; i < 8; i++) {
      const angle = (i * PI) / 4 + t * 0.31;
      const size = i % 2 ? 2.8 : 13 * flash;
      pen.lineTo(x + size * cos(angle), y + size * sin(angle));
    }
    pen.closePath();
    pen.fill();
  }
  pen.restore();
}
