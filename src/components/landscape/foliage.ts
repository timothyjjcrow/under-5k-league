import type { LandscapeName } from "./scene";
import { breeze } from "./weather";

type Brush = CanvasRenderingContext2D;
const { sin, cos, PI } = Math;
const hash = (i: number) => {
  const v = sin(i * 59.712) * 4788.35;
  return v - Math.floor(v);
};

const colours = {
  pine: ["#142038", "#243246", "#526050", "#ac8b51"],
  cedar: ["#102b39", "#193b48", "#406465", "#9aa76d"],
  lilac: ["#674689", "#9b5baa", "#d87ada", "#ffbcee"],
  cherry: ["#d75571", "#ef7990", "#ffb3aa", "#fff1d2"],
  maple: ["#9a2a22", "#df4215", "#ff7620", "#ffba36"],
  gold: ["#a7410a", "#e67904", "#ffab14", "#ffe072"],
  jade: ["#1f4453", "#32615b", "#567c4a", "#d2bc51"],
};
type Kind = keyof typeof colours;
type Twig = [x: number, y: number, bearing: number, length: number];
type Crown = [kind: Kind, flow: number, tips: Twig[]];
// Each anchor sits inside a painted bough. Small sprigs are flexible at
// their ends, with a lag between the twig bending and the leaf turning.
const trees: Partial<Record<LandscapeName, Crown>> = {
  home: [
    "pine",
    1,
    [
      [400, 95, 0.3, 78],
      [277, 220, 0.3, 43],
      [1573, 388, 2.87, 63],
    ],
  ],
  arena: [
    "pine",
    1,
    [
      [604, 112, 0.26, 78],
      [420, 213, 0.12, 70],
    ],
  ],
  inhouse: [
    "cedar",
    1,
    [
      [398, 62, 0.48, 106],
      [441, 263, 0.54, 112],
      [1448, 45, 2.81, 84],
    ],
  ],
  harbor: [
    "jade",
    1,
    [
      [411, 119, 0.31, 83],
      [628, 24, 0.24, 81],
    ],
  ],
  isles: [
    "jade",
    1,
    [
      [433, 138, 0.14, 77],
      [524, 56, 0.23, 114],
      [1272, 144, 2.98, 48],
    ],
  ],
  beacon: [
    "pine",
    1,
    [
      [254, 143, 0.31, 66],
      [142, 94, 0.1, 93],
      [1718, 130, 2.57, 66],
    ],
  ],
  ridge: [
    "pine",
    1,
    [
      [725, 57, 0.17, 112],
      [627, 122, 0.23, 74],
      [249, 280, 0.46, 78],
    ],
  ],
  bells: [
    "cedar",
    1,
    [
      [679, 128, 0.31, 115],
      [575, 174, 0.4, 108],
      [229, 120, 0.35, 94],
    ],
  ],
  summit: [
    "pine",
    1,
    [
      [714, 62, 0.27, 106],
      [510, 187, 0.31, 85],
    ],
  ],
  grove: [
    "cherry",
    -1,
    [
      [869, 199, 2.61, 105],
      [1030, 212, 2.63, 92],
      [1180, 174, 2.47, 79],
      [1414, 206, 2.63, 83],
      [1714, 110, 1.24, 85],
    ],
  ],
  orchard: [
    "maple",
    -1,
    [
      [1319, 171, 2.88, 102],
      [1450, 233, 2.35, 64],
      [1147, 299, 2.7, 114],
      [1644, 72, 2.31, 71],
      [674, 116, 0.42, 70],
    ],
  ],
  crossing: [
    "cherry",
    1,
    [
      [393, 41, 0.3, 60],
      [553, 44, 0.43, 75],
      [278, 78, 0.15, 61],
    ],
  ],
  trail: [
    "lilac",
    -1,
    [
      [456, 142, 1.66, 113],
      [767, 37, 1.63, 119],
      [1033, 25, 1.66, 82],
      [1114, 131, 1.83, 90],
      [1521, 170, 1.45, 105],
      [1492, 136, 1.48, 62],
    ],
  ],
  heartwood: [
    "gold",
    -1,
    [
      [756, 274, 2.63, 96],
      [899, 255, 2.5, 114],
      [754, 161, 2.86, 87],
      [1153, 208, 2.94, 96],
      [1612, 234, 0.61, 83],
      [1698, 194, 0.16, 72],
    ],
  ],
};
let leaf: Path2D | undefined,
  facet: Path2D | undefined,
  maple: Path2D | undefined;
function blade(
  p: Brush,
  kind: Kind,
  index: number,
  length: number,
  roll: number,
) {
  leaf ??= new Path2D("M0 0Q.32 -.42 .66 -.21L.61 -.15 1 -.09Q.54 .37 0 0Z");
  facet ??= new Path2D("M0 0Q.49 .05 1 -.09Q.54 .37 0 0Z");
  p.scale(length, length * roll);
  const palette = colours[kind];
  if (kind === "maple" || kind === "gold") {
    maple ??= new Path2D(
      "M0 0L.31 -.13 .28 -.38 .47 -.33 .58 -.6 .61 -.19 .96 -.26 .9 -.12 1.17 -.05 .72 .09 .85 .34 .63 .3 .55 .51 .41 .21 .3 .26Z",
    );
    p.fillStyle = palette[index];
    p.fill(maple);
    p.fillStyle = palette[index + 1];
    p.fill(facet);
    return;
  }
  p.fillStyle = palette[index];
  p.fill(leaf);
  p.fillStyle = palette[index + 1];
  p.fill(facet);
}

function sprig(p: Brush, t: number, tip: Twig, kind: Kind, flow: number) {
  const [x, y, angle, l] = tip;
  const gust = breeze(t, x);
  const hang = kind === "lilac";
  const floral = hang || kind === "cherry";
  const pine = kind === "pine" || kind === "cedar";
  const count = pine ? 24 : 18;
  const arc = hang ? 0.24 : 0.18;
  const a =
    angle - flow * (hang ? 0.12 : 0) + arc * (gust + 0.19 * sin(t * 3.24 + x));
  p.save();
  p.translate(x, y);
  p.rotate(a);
  p.globalAlpha = 0.78;
  p.lineWidth = hang ? 1.45 : 1.1;
  p.strokeStyle = colours[kind][0];
  p.beginPath();
  p.moveTo(0, 0);
  p.quadraticCurveTo(l * 0.42, 0, l, l * 0.14 * gust);
  p.stroke();
  for (let j = 0; j < count; j++) {
    const u = (j + 0.9 * hash(j * x) + 0.5) / (count + 1);
    const id = x + j * 3;
    const r = hash(id) * 0.61 + 0.56;
    const twist = sin(t * (2.6 + r) + id) + gust;
    p.save();
    p.translate(
      l * u,
      0.14 * gust * l * u * u + (0.5 - hash(id + 15)) * l * 0.091,
    );
    p.rotate(
      (j % 2 ? 1 : -1) * (0.39 + 0.96 * hash(id + 11)) +
        0.27 * gust * u +
        0.14 * twist,
    );
    blade(
      p,
      kind,
      hash(id + 65) > 0.47 ? 1 : 0,
      (floral ? 0.19 : pine ? 0.24 : 0.2) * r * l * (1.21 - 0.54 * u),
      (0.81 + 0.32 * sin(twist + 0.7)) * (floral ? 1.64 : pine ? 0.52 : 1),
    );
    p.restore();
  }
  p.restore();
}

// A loose group separates in depth as it leaves the branch. The airborne
// part is parameterized by release time so a late gust can lift it again.
function eddy(p: Brush, t: number, [kind, flow, tips]: Crown, night: number) {
  const broad =
    kind === "cherry" ||
    kind === "maple" ||
    kind === "lilac" ||
    kind === "gold";
  const period = broad ? 13.7 : 19.3;
  const age = t + 4.6 + tips[0][1] * 0.013;
  const n = Math.floor(age / period);
  const id = n * 31 + tips[0][0];
  const [x, y, a, l] = tips[Math.floor(hash(id) * tips.length)];
  const start = age - n * period - 2.77 * hash(id + 4);
  if (start < 0 || start > 12) return;
  const wind = breeze(t, x);
  for (let i = 0; i < (broad ? 10 : 6); i++) {
    const k = id + i * 83;
    const depth = hash(k + 19);
    const u = (start - hash(k + 5) * 1.46) / (6.7 + 3.62 * hash(k + 12));
    if (u <= 0 || u >= 1) continue;
    const phase = u * (9 + 7 * depth) + hash(k) * 6.28;
    const lift = sin(PI * u);
    const distance = u * (602 + 461 * depth);
    const px =
      x + l * cos(a) + flow * (distance + lift * (64 * cos(phase) + 32 * wind));
    const py =
      y +
      l * sin(a) +
      u * (222 + 232 * hash(k + 32)) +
      lift * (43 * sin(phase) - 76 * depth - 44 * wind);
    const spin = phase * 1.31 + cos(phase) + 0.52 * wind;
    const size = (8 + 22 * depth ** 2) * (1 + 0.3 * lift);
    p.save();
    p.globalAlpha =
      Math.min(1, u * 11, (1 - u) * 6) *
      (0.58 + 0.39 * depth) *
      (1 - 0.4 * night);
    p.translate(px, py);
    p.rotate(spin + 0.5 * cos(phase));
    blade(
      p,
      kind,
      Math.floor(hash(k + 24) * 3),
      size,
      (0.94 + 0.25 * depth) * cos(phase * 1.47),
    );
    p.restore();
  }
}

type Bank = [
  x: number,
  y: number,
  width: number,
  lean: number,
  colour: string,
  edge: string,
];
const reeds: Partial<Record<LandscapeName, Bank[]>> = {
  home: [
    [16, 592, 274, 122, "#292436", "#967655"],
    [1284, 607, 154, 128, "#261e2e", "#ab7d57"],
    [1516, 621, 204, 115, "#222034", "#6c6654"],
  ],
  inhouse: [
    [0, 604, 156, 135, "#0c1a27", "#345452"],
    [192, 607, 109, 77, "#101928", "#3c6358"],
    [1553, 610, 182, 124, "#0d1f27", "#496952"],
  ],
  ridge: [
    [979, 608, 337, 107, "#b56921", "#ffcf4d"],
    [1507, 607, 211, 116, "#bb6718", "#ffd34c"],
  ],
  arena: [
    [710, 609, 157, 88, "#35263f", "#9a5664"],
    [1559, 623, 195, 103, "#251932", "#7d4f60"],
  ],
  orchard: [[0, 613, 211, 137, "#0c202f", "#737254"]],
};

export function foliage(
  p: Brush,
  place: LandscapeName,
  t: number,
  night: number,
) {
  const tree = trees[place];
  if (tree) {
    const [kind, flow, tips] = tree;
    for (const tip of tips) sprig(p, t, tip, kind, flow);
    eddy(p, t, tree, night);
  }
  for (const [x, y, width, lean, base, edge] of reeds[place] ?? []) {
    for (let j = 0; j < 32; j++) {
      const k = x + j * 53;
      const root = x + width * hash(k + 7);
      const wave = breeze(t, root) + 0.26 * sin(root * 0.053 - t * 2.3);
      const length = lean * (0.46 + hash(k) * 0.76);
      const angle = 0.71 + 0.35 * hash(k + 3) + 0.23 * wave;
      const dx = length * sin(angle),
        dy = length * cos(angle);
      const mid = dx * (0.26 + 0.13 * wave);
      const w = length * (0.016 + 0.032 * hash(k + 24));
      p.globalAlpha = 0.83;
      p.fillStyle = j % 5 ? base : edge;
      p.beginPath();
      p.moveTo(root, y);
      p.quadraticCurveTo(root + mid, y - dy * 0.88, root + dx, y - dy);
      p.quadraticCurveTo(root + mid + w, y - dy * 0.8, root + w, y);
      p.fill();
    }
  }
}
