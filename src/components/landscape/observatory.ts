import { halo, shootingStar } from "./sky";

type Brush = CanvasRenderingContext2D;
const { sin, cos, PI } = Math;
const turn = 2 * PI;
const fraction = (x: number) => x - Math.floor(x);
const noise = (i: number) => fraction(17918.52 * sin(i * 43.69));

// The tilted spindle points slightly towards the viewer. Rotate the ring's
// normal around it, then project onto the sky. The signed depth swaps the
// lit and dark arcs naturally when the ring passes edge-on.
const tilt = 0.27;
const axis = Math.sqrt(1 - tilt * tilt);
function orbit(radius: number, inclination: number, angle: number) {
  const rise = sin(inclination) * cos(angle);
  const nx = sin(inclination) * sin(angle);
  const ny = tilt * rise - axis * cos(inclination);
  const depth = axis * rise + tilt * cos(inclination);
  return { radius, depth, rotation: Math.atan2(nx, -ny) };
}

function sphere(pen: Brush, t: number) {
  pen.save();
  pen.translate(1248, 266);
  pen.fillStyle = "#542b1e99";
  pen.beginPath();
  pen.ellipse(8, 142, 72, 5, 0, 0, turn);
  pen.fill();
  const brass = pen.createLinearGradient(-115, -110, 90, 125);
  for (const [at, color] of [
    [0, "#985026"],
    [0.18, "#ffce74"],
    [0.36, "#ad6332"],
    [0.6, "#ffde88"],
    [0.83, "#c47935"],
    [1, "#814023"],
  ] as const)
    brass.addColorStop(at, color);
  pen.fillStyle = brass;
  pen.strokeStyle = brass;
  pen.lineWidth = 9;
  pen.beginPath();
  pen.moveTo(-31, 139);
  pen.lineTo(-18, 130);
  pen.lineTo(-6, 108);
  pen.lineTo(6, 108);
  pen.lineTo(18, 130);
  pen.lineTo(31, 139);
  pen.fill();
  pen.fillRect(-43, 137, 86, 6);
  pen.rotate(-0.38);
  pen.beginPath();
  pen.moveTo(0, -140);
  pen.lineTo(0, 117);
  pen.stroke();
  pen.beginPath();
  pen.arc(0, -140, 9, 0, turn);
  pen.fill();
  pen.beginPath();
  pen.arc(0, 0, 116, 0, turn);
  pen.strokeStyle = "#663928";
  pen.lineWidth = 12;
  pen.stroke();
  pen.strokeStyle = brass;
  pen.lineWidth = 9;
  pen.stroke();
  for (let i = 0; i < 48; i++) {
    pen.rotate(turn / 48);
    pen.fillRect(-1.35, -112, 2.7, i % 4 ? 5 : 12);
  }

  const orbits = [
    orbit(108, 0, 0),
    orbit(98, 0.87, t * 0.163 - 1.56),
    orbit(87, 1.07, 1.45 - t * 0.126),
  ];
  const planet = 0.9 + t * 0.24;
  const planetInFront = sin(planet) >= 0;
  for (const front of [false, true]) {
    if (front) {
      pen.save();
      pen.globalCompositeOperation = "lighter";
      pen.globalAlpha = 0.49 + 0.1 * sin(t * 1.47) + 0.05 * cos(t * 0.79);
      halo(pen, 0, 0, 97, "#ff872b");
      pen.restore();
      const light = pen.createRadialGradient(-6, -7, 1, 0, 0, 23);
      light.addColorStop(0, "#fffde0");
      light.addColorStop(0.8, "#ffdd76");
      light.addColorStop(1, "#ef963e");
      pen.fillStyle = light;
      pen.beginPath();
      pen.arc(0, 0, 23, 0, turn);
      pen.fill();
      // Far side outside in, near side inside out.
      orbits.reverse();
    }
    for (const { radius, depth, rotation } of orbits) {
      const lowerHalfInFront = depth >= 0;
      const start = front === lowerHalfInFront ? 0 : PI;
      pen.beginPath();
      pen.ellipse(
        0,
        0,
        radius,
        radius * Math.abs(depth),
        rotation,
        start,
        start + PI,
      );
      pen.lineWidth = radius === 108 ? 8 : 5.5;
      pen.strokeStyle = "#5d3527";
      pen.stroke();
      pen.lineWidth -= 2;
      pen.strokeStyle = front ? brass : "#aa693d";
      pen.stroke();
      if (radius === 108 && front === planetInFront) {
        const x = radius * cos(planet);
        const y = radius * tilt * sin(planet);
        halo(pen, x, y, 22, "#8deaff");
        pen.fillStyle = "#75c5ca";
        pen.beginPath();
        pen.arc(x, y, 8, 0, turn);
        pen.fill();
        pen.fillStyle = "#defffc";
        pen.beginPath();
        pen.arc(x - 2, y - 2, 4, 0, turn);
        pen.fill();
      }
    }
  }
  pen.restore();
}

const snow = ["#d6eaff", "#e1ecf6", "#eceee4", "#f8ebcc", "#ffe6b5"];

// Distant snow falls beyond the instrument. Near flakes fall faster and
// trail a little downwind, picking up colour around each lantern.
function flurry(pen: Brush, t: number, near: boolean) {
  const gust = 73 * sin(t * 0.48) + 92 * sin(t * 0.173) + 48 * cos(t * 0.089);
  for (let i = near ? 148 : 1; i < (near ? 234 : 148); i++) {
    const depth = near ? 0.56 + 0.44 * noise(i) : 0.56 * noise(i);
    const v = fraction(noise(i + 220) + t * (0.037 + 0.09 * depth));
    const flutter = t * (0.62 + 0.64 * noise(i + 152)) + i;
    const drift = 32 * sin(flutter) + 16 * sin(0.72 * flutter + i);
    const x = noise(i + 36) * 1890 + (gust + drift - 147 * v) * depth;
    const y = 614 * v + depth * 6 * cos(flutter);
    const r = 0.64 + depth ** 3 * 1.54;
    const distance =
      x < 900 ? Math.hypot(x - 239, y - 185) : Math.hypot(x - 1758, y - 231);
    const lamp = Math.max(0, 1 - distance / 205);
    pen.fillStyle = snow[Math.round(lamp * 4)];
    pen.globalAlpha =
      Math.min(0.39 + depth * 0.36 + 0.22 * lamp, v * 12, (1 - v) * 10) *
      (0.86 + 0.14 * sin(flutter * 2.1));
    pen.beginPath();
    pen.ellipse(
      x,
      y,
      r,
      r * (1 + depth * 0.45),
      0.28 - 0.32 * cos(flutter),
      0,
      turn,
    );
    pen.fill();
  }
}

export function observatory(pen: Brush, t: number) {
  pen.fillStyle = "#dceafb";
  for (let i = 0; i < 82; i++) {
    const x = 490 + 1030 * noise(i);
    const ceiling = 39 + 0.28 * Math.max(0, 708 - x, x - 1420);
    const horizon = 269 - 0.19 * Math.max(0, 860 - x);
    const y = ceiling + (horizon - ceiling) * noise(i + 81);
    const r = 0.58 + noise(i + 239) ** 5 * 1.64;
    pen.globalAlpha = 0.58 + 0.37 * sin(t * (0.6 + noise(i + 136)) + i);
    pen.beginPath();
    pen.arc(x, y, r, 0, turn);
    pen.fill();
    if (r > 1.7) {
      halo(pen, x, y, 4 * r, "#a0e5ff");
      pen.fillStyle = "#dceafb";
    }
  }
  pen.save();
  pen.translate(0, 87);
  shootingStar(pen, t, 886, 1);
  pen.restore();
  flurry(pen, t, false);
  pen.globalAlpha = 1;
  sphere(pen, t);
  for (const [x, y] of [
    [239, 185],
    [1758, 231],
    [1645, 217],
  ]) {
    pen.globalAlpha = 0.4 + 0.07 * cos(t * 2.35 + x) + 0.052 * sin(t * 5.6 - y);
    halo(pen, x, y, 86, "#ffb342");
  }
  flurry(pen, t, true);
}
