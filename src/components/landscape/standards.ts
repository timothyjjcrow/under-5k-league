import { breeze } from "./weather";

type Brush = CanvasRenderingContext2D;
const { sin, cos, min } = Math;
const tattered = [
  [99, -1],
  [94, -0.84],
  [96, -0.68],
  [88, -0.62],
  [90, -0.51],
  [81, -0.36],
  [77, -0.11],
  [84, 0.03],
  [80, 0.11],
  [94, 0.44],
  [90, 0.49],
  [100, 0.85],
  [92, 0.8],
  [96, 1],
];
const chevron = [
  [-6, -0.63],
  [6, 0],
  [-6, 0.62],
  [-3, 0.17],
  [0, 0],
  [-3, -0.14],
  [-5, 0.15],
];
type Cut = "standard" | "pennant" | "ribbon" | "cape" | "windsock" | "swag" | "banner";

// Width along the cut, before the cloth catches the wind.
function profile(cut: Cut, u: number) {
  switch (cut) {
    case "banner":
      return 1 - 0.13 * sin(Math.PI * u);
    case "standard":
      return 0.48 + 0.47 * min(1, 7 * u);
    case "pennant":
      return 1 - 0.74 * u;
    case "ribbon":
      return (0.15 + 0.85 * min(1, 5 * u)) * (1 - 0.63 * u * u);
    case "cape":
      return 0.58 + 0.42 * min(1, 4 * u) - 0.48 * u * u;
    case "swag":
      return sin(Math.PI * u);
    case "windsock":
      return 1 - 0.57 * u;
  }
}

export function cloth(
  pen: Brush,
  t: number,
  wind: number,
  {
    length,
    width,
    base,
    cut,
    slope,
    night = 0,
  }: {
    length: number;
    width: number;
    base: string;
    cut: Cut;
    slope: number;
    night?: number;
  },
) {
  const x = [0],
    y = [0],
    w = [width * profile(cut, 0)];
  // A gust lifts the loose end. Smaller waves catch up with the main
  // fold out at the tips. The longer scarves are heavier and slower.
  const long = cut === "ribbon" || cut === "swag";
  const cape = cut === "cape";
  const banner = cut === "banner";
  const speed = banner
    ? 0.72 + 0.42 * (1 - length / 160)
    : long ? 0.79 : cut === "pennant" ? 1.3 : 1;
  const phase = t * speed + 0.73 * sin(t * 0.113) + 1.49 * sin(t * 0.051);
  const gust =
    (0.47 + 0.17 * wind + 0.1 * sin(0.83 * phase)) *
    (long ? 0.62 : cut === "pennant" || cape ? 0.57 : banner ? 0.74 : 1);
  const response = cape ? 0.7 : cut === "pennant" ? 0.92 : 1.4;
  const roll = 2.63 * phase + 1.24 * sin(0.71 * phase) + 0.62 * sin(0.31 * t);
  const ripple = 4.87 * phase + 1.74 * sin(0.67 * phase);
  const lift = 0.14 * wind + 0.095 * sin(0.53 * phase + cos(t * 0.173));
  const flutter = 7.75 * phase + 1.43 * cos(1.16 * t);
  const waves = long ? 10 : 7;
  // Integrate the direction of successive equal-length strips. Keep
  // the hoist pinned and the fabric inextensible even in a strong gale.
  for (let i = 1; i <= 100; i++) {
    const u = i / 100;
    if (cut === "swag") {
      // Both corners are tied. The dip between them lifts on the gust.
      x[i] = length * u;
      y[i] =
        slope * x[i] +
        sin(Math.PI * u) *
          (length * 0.155 +
            width *
              (0.56 * sin(8 * u - roll) +
                0.23 * sin(12 * u - ripple) -
                wind * 0.7));
    } else {
      const bend =
        cut === "standard"
          ? slope - 0.45 * u
          : slope * (1 - u) ** 2 + (cape ? 0.04 : 0);
      const a =
        bend -
        lift * u * response +
        gust * sin(u * waves - roll) +
        0.22 * u * sin(14 * u - ripple) +
        0.23 * u * u * sin(25 * u - flutter);
      x[i] = x[i - 1] + length * 0.01 * cos(a);
      y[i] = y[i - 1] + length * 0.01 * sin(a);
    }
    w[i] =
      width *
      profile(cut, u) *
      (1 +
        min(1, 6 * u) *
          (0.115 * sin(9 * u - roll) + 0.078 * sin(15 * u - ripple)));
  }
  function point(i: number, v: number) {
    pen.lineTo(x[i], y[i] + v * w[i]);
  }
  pen.save();
  pen.beginPath();
  const torn = cut !== "windsock" && cut !== "swag" && !banner;
  const end = torn ? 94 : 100;
  for (let i = 0; i <= end; i++)
    point(i, -1 + (long ? 0.07 : 0.03) * sin(i * 2));
  if (banner) point(73, 0);
  else if (torn) for (const [i, v] of tattered) point(i, v);
  for (let i = torn ? 93 : 100; i >= 0; i--)
    point(i, 1 - (long ? 0.09 : 0.04) * sin(i));
  pen.closePath();
  pen.fillStyle = base;
  pen.fill();
  pen.clip();
  if (banner) {
    // The four points echo the inlay on the floor. Stitch the ornament
    // and edge binding into the weave so both catch the light of each fold.
    pen.fillStyle = "#ffe2a1";
    pen.beginPath();
    for (const side of [-1, 1]) {
      point(36, 0.76 * side);
      point(36 + 5 * side, 0.22 * side);
      point(36 + 24 * side, 0);
      point(36 + 5 * side, -0.22 * side);
    }
    if (length >= 80) {
      pen.moveTo(x[36], y[36] - 0.29 * w[36]);
      point(41, 0);
      point(36, 0.29);
      point(31, 0);
    }
    pen.fill("evenodd");
    for (const side of [-1, 1]) {
      pen.beginPath();
      point(0, side * 0.92);
      for (let i = 1; i <= 99; i += 2) point(i, side * 0.92);
      point(69, 0);
      pen.strokeStyle = "#ffc46b";
      pen.lineWidth = width * 0.085;
      pen.stroke();
    }
  } else if (cut === "standard") {
    pen.fillStyle = "#ffcd79";
    for (const at of [34, 50, 66]) {
      pen.beginPath();
      for (const [u, v] of chevron) point(at + u, v);
      pen.fill();
    }
  } else if (cut === "pennant" || cut === "windsock") {
    pen.fillStyle = cut === "windsock" ? "#fff1c5" : "#ffbc35";
    for (const at of [9, 41, 73]) {
      pen.beginPath();
      for (let i = 0; i <= 13; i++) point(at + i, -1.1);
      for (let i = 17; i >= 4; i--) point(at + i, 1.1);
      pen.fill();
    }
  }
  // Edge wear and fine broken strokes follow the moving weave.
  pen.lineWidth = min(width * 0.13, 1.7);
  const rim = long || cape ? "#ffdb9568" : "#ffe69eb0";
  for (let j = 0; j < (length < 80 ? 6 : 42); j++) {
    const start = (j * 23) % 81;
    const v = j === 0 ? -0.94 : sin(j * 4.66);
    pen.beginPath();
    for (let i = start; i < start + (j === 0 ? 97 : 3 + (j % 15)); i++)
      point(i, v + 0.02 * cos(i));
    pen.strokeStyle = j === 0 ? rim : j % 3 ? "#ffdda32b" : "#291c3636";
    pen.stroke();
  }
  const folds = pen.createLinearGradient(0, 0, x[100], 0);
  for (let i = 0; i <= 100; i += 5) {
    const light =
      (long ? 0.68 : 1) *
        (0.76 + 0.63 * gust) *
        sin(waves * 0.01 * i - roll - 0.7) +
      0.37 * sin(0.14 * i - ripple);
    folds.addColorStop(
      Math.max(0, min(1, x[i] / x[100])),
      light < 0
        ? "rgba(16,19,45," + -0.44 * light + ")"
        : "rgba(255,190,112," + 0.26 * light + ")",
    );
  }
  pen.fillStyle = folds;
  pen.fillRect(0, -length, length, 2 * length);
  if (night) {
    pen.fillStyle = "#092554";
    pen.globalAlpha = night * 0.54;
    pen.fillRect(0, -length, length, 2 * length);
  }
  pen.restore();
}

// Rope loops through the opening in the stone. A short, dark fold
// gathers the separate pieces of cloth into one knot at the edge.
function knot(pen: Brush, left: boolean, night: number) {
  pen.globalAlpha = 1 - 0.5 * night;
  const hole = left ? 5 : 10;
  pen.beginPath();
  pen.moveTo(1, -7);
  pen.quadraticCurveTo(-12, -3, -16, hole);
  pen.quadraticCurveTo(-15, hole + 5, 2, 8);
  pen.lineWidth = 3.2;
  pen.strokeStyle = "#38203a";
  pen.stroke();
  pen.strokeStyle = "#e2844e";
  pen.lineWidth = 1.4;
  pen.stroke();
  pen.fillStyle = left ? "#14374a" : "#7d222e";
  pen.fillRect(-1, -10, 5, 20);
  pen.fillStyle = "#ffe39d";
  pen.fillRect(-1, -7, 6, 1.5);
  pen.fillRect(-1, 5, 6, 1.5);
}

export function standards(pen: Brush, t: number, night: number) {
  for (const left of [true, false]) {
    pen.save();
    const x = left ? 591 : 1464;
    pen.translate(x, left ? 110 : 132);
    pen.scale(left ? -1 : 1, 1);
    const phase = left ? t : t + 1.27 + 0.84 * sin(0.193 * t);
    const wind = breeze(t, x);
    cloth(pen, phase + 0.21, wind, {
      length: 181,
      width: 10,
      base: left ? "#193c50" : "#862534",
      cut: "ribbon",
      slope: 0.98,
      night,
    });
    cloth(pen, phase, wind, {
      length: 232,
      width: 21,
      base: left ? "#13717a" : "#cd3e28",
      cut: "standard",
      slope: 0.25,
      night,
    });
    knot(pen, left, night);
    pen.restore();
  }
}
