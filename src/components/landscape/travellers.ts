import type { LandscapeName } from "./scene";
import { halo } from "./sky";
import { reflection } from "./water";

type Brush = CanvasRenderingContext2D;
type Role = "parasol" | "lantern" | "torch" | "porter" | "sailor" | "scout" | "champion";
type Print = [x: number, y: number, height: number];
type Walk = {
  road: Print[];
  parties: Role[][];
  cadence: number;
  lead: number;
  wait: number;
  spacing?: number;
  reverse?: boolean;
  back?: boolean;
  water?: number;
  colors?: string;
  mask?: string[];
};

const { PI, sin, cos, floor } = Math;
const mix = (a: number, b: number, f: number) => a + (b - a) * f;
const ease = (f: number) => {
  const u = Math.max(0, Math.min(1, f));
  return u * u * (3 - 2 * u);
};
const hash = (n: number) => {
  const h = 5731.73 * sin(n * 89.73);
  return h - floor(h);
};

// Author each route in footprints. On the steep paths these are the actual
// treads. Wider roads use evenly spaced footfalls between landmarks.
function path(...stops: [number, ...Print][]): Print[] {
  const prints: Print[] = [];
  let [at, x, y, h] = stops[0];
  prints.push([x, y, h]);
  for (const [end, a, b, c] of stops.slice(1)) {
    for (let i = at + 1; i <= end; i++) {
      const f = (i - at) / (end - at);
      prints.push([mix(x, a, f), mix(y, b, f), mix(h, c, f)]);
    }
    [at, x, y, h] = [end, a, b, c];
  }
  return prints;
}

// Each mask is a cutout of a foreground detail in the original painting.
// Separate overlapping rails from uprights to avoid double inversions.
const routes: Partial<Record<LandscapeName, Walk[]>> = {
  grove: [
    {
      road: Array.from({ length: 24 }, (_, i) => {
        const x = 1027 + 22 * i;
        return [x, 336 + 0.0011 * (x - 1283) ** 2, 81];
      }),
      parties: [["parasol", "porter"], ["parasol"], ["scout", "parasol"]],
      lead: 10,
      cadence: 1.48,
      wait: 9,
      spacing: 2.65,
      reverse: true,
      mask: [
        "M1042 351 C1130 307 1216 285 1284 285 Q1400 284 1529 337 L1529 346 Q1400 293 1284 294 C1216 294 1130 316 1042 360Z M1042 372 C1130 329 1210 310 1284 310 Q1400 309 1529 361 L1529 370 Q1400 318 1284 319 C1210 319 1130 338 1042 382Z",
        "M1041 407V326L1048 317H1057L1064 326V407Z M1104 405V299L1110 290H1122L1128 299L1123 405Z M1379 390V275L1385 267H1397L1402 275V390Z M1514 389V314L1520 306H1529L1535 314V389Z M1248 294H1261V340H1248Z M1174 331H1185V356H1174Z M1318 315H1329V340H1318Z M1454 340H1465V374H1454Z",
      ],
    },
  ],
  orchard: [
    {
      road: path(
        [0, 1431, 365, 43],
        [3, 1474, 362, 45],
        [7, 1530, 333, 47],
        [11, 1586, 321, 48],
        [14, 1628, 320, 48],
        [18, 1684, 331, 47],
        [22, 1740, 353, 46],
        [25, 1782, 357, 44],
      ),
      parties: [["lantern", "scout"], ["parasol"], ["porter", "porter"]],
      lead: 11,
      cadence: 1.63,
      wait: 8,
      reverse: true,
      mask: [
        "M1428 349L1472 345Q1620 255 1786 321V327Q1620 261 1472 351L1428 355Z M1428 360L1472 357Q1620 270 1786 337V343Q1620 276 1472 363L1428 365Z",
        "M1470 337H1476V382H1470Z M1513 311H1520V367H1513Z M1559 291H1565V342H1559Z M1628 284H1635V328H1628Z M1740 305H1753V359H1740Z",
      ],
    },
  ],
  inhouse: [
    {
      road: path(
        [0, 1298, 402, 39],
        [6, 1207, 410, 43],
        [13, 1092, 416, 47],
        [24, 911, 415, 47],
      ),
      parties: [["lantern"], ["lantern", "porter"]],
      lead: 12,
      cadence: 1.56,
      wait: 7,
      reverse: true,
      water: 467,
      mask: [
        "M925 372L930 370L935 357L940 370L946 372L942 375V390L937 392V418H932V392L928 390V375Z M1151 371L1158 367L1161 357L1166 367L1173 370L1169 374V388L1164 392V420H1158V392L1154 389V374Z M1255 363L1303 360V405L1255 409V401L1268 400V370L1255 371Z",
        "M937 396Q993 404 1051 406V409Q989 407 937 399Z M1111 409Q1154 403 1208 396V399Q1154 406 1111 412Z",
        "M955 396H959V420H955Z M990 398H995V420H990Z M1021 402H1025V421H1021Z M1039 405H1044V420H1039Z M1137 406H1141V419H1137Z M1196 394H1200V418H1196Z",
      ],
    },
  ],
  harbor: [
    {
      road: path([0, 1809, 365, 21], [25, 1645, 365, 19]),
      parties: [
        ["sailor", "porter"],
        ["porter"],
        ["sailor", "sailor", "porter"],
      ],
      lead: 14,
      cadence: 1.84,
      wait: 8,
      reverse: true,
      mask: [
        "M1640 320L1664 343L1659 376H1640Z M1682 359H1689V380H1682Z M1711 358H1717V380H1711Z M1732 358H1739V380H1732Z",
      ],
    },
    {
      road: path(
        [0, 1095, 321, 16],
        [11, 1154, 339, 17],
        [22, 1215, 352, 17],
        [28, 1248, 360, 17],
      ),
      parties: [["sailor"], ["sailor", "sailor"]],
      lead: 15,
      cadence: 1.69,
      wait: 9,
      reverse: true,
      mask: [
        "M1090 311Q1170 342 1250 355V373H1090Z",
        "M1123 283H1126V337H1123Z M1192 301H1196V356H1192Z",
      ],
    },
  ],
  relay: [
    {
      road: path([0, 1561, 329, 27], [16, 1417, 332, 30]),
      parties: [["porter"], ["scout", "porter"]],
      lead: 6,
      cadence: 1.73,
      wait: 8,
      reverse: true,
      mask: [
        "M1417 314Q1449 325 1485 315Q1510 326 1544 315V317Q1510 328 1485 317Q1449 327 1417 316Z",
        "M1416 312H1419V333H1416Z M1437 311H1440V333H1437Z M1483 311H1487V333H1483Z M1519 311H1522V333H1519Z",
      ],
    },
  ],
  trail: [
    {
      road: path(
        [0, 1528, 738, 134],
        [4, 1467, 600, 108],
        [5, 1453, 562, 101],
        [6, 1436, 515, 94],
        [7, 1420, 487, 88],
        [8, 1405, 458, 82],
        [9, 1391, 446, 76],
        [10, 1377, 428, 71],
        [11, 1364, 414, 66],
        [12, 1352, 397, 61],
        [13, 1341, 385, 56],
        [14, 1331, 375, 51],
        [15, 1321, 366, 46],
        [17, 1304, 361, 35],
        [22, 1273, 361, 15],
      ),
      parties: [["porter"], ["scout", "porter"], ["porter", "lantern"]],
      lead: 7,
      cadence: 1.33,
      wait: 9,
      spacing: 4.3,
      back: true,
    },
  ],
  arena: [
    {
      // From the winged gate down two flights, around the far edge of the
      // sun inlay, then up the west stair and into its smaller arch.
      road: path(
        [0, 1441, 284, 13],
        [3, 1431, 289, 16],
        [9, 1417, 316, 19],
        [17, 1402, 350, 22],
        [19, 1392, 355, 23],
        [28, 1322, 355, 23],
        [38, 1242, 359, 23],
        [49, 1154, 371, 24],
        [57, 1089, 379, 24],
        [60, 1075, 371, 23],
        [69, 1050, 333, 20],
        [71, 1039, 331, 19],
        [80, 997, 296, 16],
        [85, 983, 284, 12],
      ),
      parties: [["champion", "champion", "champion", "champion", "champion"]],
      lead: 27,
      cadence: 1.71,
      wait: 22,
      spacing: 3.45,
      mask: [
        "M1023 332L1026 329H1033V337H1026Z M1060 380L1071 377V391L1060 395Z",
      ],
    },
  ],
  home: [
    {
      road: path(
        [0, 759, 358, 17],
        [19, 875, 358, 17],
        [26, 914, 362, 16],
        [31, 942, 359, 15],
        [39, 986, 352, 14],
      ),
      parties: [
        ["scout", "scout", "scout"],
        ["scout", "porter"],
      ],
      colors: "#20b8bd",
      lead: 31,
      cadence: 1.97,
      wait: 8,
      reverse: true,
    },
    {
      road: path(
        [0, 1344, 358, 17],
        [19, 1228, 358, 17],
        [26, 1189, 362, 16],
        [31, 1161, 359, 15],
        [39, 1117, 352, 14],
      ),
      parties: [
        ["scout", "scout"],
        ["scout", "scout", "porter"],
      ],
      colors: "#f26439",
      lead: 28,
      cadence: 1.81,
      wait: 9,
      reverse: true,
    },
  ],
};

const shapes = new Map<string, Path2D>();
function shape(d: string) {
  let path = shapes.get(d);
  if (!path) {
    path = new Path2D(d);
    shapes.set(d, path);
  }
  return path;
}
const ink = "#211f32";
const sun = "#ffe3a0";
const silhouettes = [
  "M-6 -30L-5 -38L0 -42L6 -36L1 -37L-2 -30Z",
  "M-5 -35L-2 -40L-5 -41L-4 -44L0 -44L1 -41L6 -36Z",
  "M-4 -32L-7 -42L-2 -40L1 -42L5 -37Z",
  "M-6 -28L-5 -38L1 -41L5 -37L1 -37L-2 -32Z",
  "M-5 -37L-4 -40L0 -41L6 -36Z",
];
function fill(p: Brush, d: string, color = ink) {
  p.fillStyle = color;
  p.fill(shape(d));
}

function parasol(p: Brush, t: number, bob: number, cloth: string) {
  p.save();
  p.translate(7, -24);
  p.rotate(-0.31 + 0.042 * cos(t * 1.17) + 0.016 * bob);
  p.fillStyle = ink;
  p.fillRect(-0.55, -31, 1.1, 34);
  fill(p, "M-25 -20 Q-14 -28 0 -29 Q15 -28 25 -20 Q-1 -15 -25 -20", "#852937");
  fill(
    p,
    "M-25 -20 L-18 -24 Q-8 -29 0 -29 Q11 -28 18 -24 L25 -20 Q-1 -23 -25 -20",
    cloth,
  );
  fill(
    p,
    "M-25 -20 Q-15 -29 0 -29 Q13 -28 20 -23 Q9 -28 0 -28 Q-12 -28 -25 -20 M-14 -21 L0 -28 L-11 -21 M2 -21L0 -28 L4 -21 M16 -21 L0 -28 L19 -21",
    sun,
  );
  fill(
    p,
    "M-24 -20Q-17 -19 0 -27L-11 -20L0 -17L-14 -20 M0 -27L12 -20L0 -17L14 -20L24 -20",
    "#dc6951",
  );
  p.translate(-23, -20);
  p.rotate(0.36 + 0.34 * sin(t * 3.1));
  fill(p, "M-.36 0H.36V4L1 7H-1L-.36 4Z", "#d84630");
  p.restore();
}

function light(p: Brush, t: number, torch: boolean, bob: number) {
  p.save();
  p.translate(10, torch ? -29 : -23);
  p.rotate(torch ? 0.22 + 0.06 * bob : sin(t * 2.26) * 0.17 + bob * 0.12);
  p.fillStyle = ink;
  p.fillRect(-0.7, torch ? -14 : 0, 1.4, torch ? 20 : 5);
  p.translate(0, torch ? -14 : 8);
  const flicker = sin(t * 10.4) + sin(t * 17.7);
  p.globalCompositeOperation = "lighter";
  halo(p, 0, 0, 21 + flicker, torch ? "#fa5623" : "#ff982a");
  p.globalCompositeOperation = "source-over";
  if (torch) {
    p.rotate(0.33 * sin(t * 5));
    p.scale(1, 1 + flicker * 0.14);
    fill(p, "M-2 1Q-5 -3 -2 -7L-1 -5L1 -12Q1 -7 3 -4Q5 1 1 1Z", "#ff8029");
    fill(p, "M-2 0Q-2 -3 0 -6L2 -1L1 1Z", "#fffbc6");
  } else {
    fill(p, "M-3 -4H3L4 -1L3 4H-3L-4 -1Z", "#ffab35");
    fill(p, "M-2 -4L2 -4L1 4H-1Z", "#fff8b1");
    fill(p, "M-3 -5H3V-4H-3Z M-3 4H3V5H-3Z");
  }
  p.restore();
}

function walker(
  p: Brush,
  walk: Walk,
  role: Role,
  step: number,
  reverse: boolean,
  t: number,
  id: number,
  night: number,
  teamHue: number,
) {
  const { road, back } = walk;
  const end = road.length - 1;
  if (step <= 0 || step >= end) return;
  const at = (i: number) =>
    road[Math.max(0, Math.min(end, reverse ? end - i : i))];
  const i = floor(step),
    f = step - i;
  const [ax, ay, ah] = at(i - 1),
    [bx, by, bh] = at(i),
    [cx, cy, ch] = at(i + 1);
  // The centre of mass traces a quadratic through the midpoints of
  // adjacent prints, so turns and changes in gradient are continuous.
  const smooth = (a: number, b: number, c: number) =>
    0.5 * (a * (1 - f) ** 2 + c * f * f) + b * (0.5 + f * (1 - f));
  const x = smooth(ax, bx, cx);
  const y = smooth(ay, by, cy);
  const height = smooth(ah, bh, ch);
  const champion = role === "champion";
  const scale = (height / 40) * (champion ? 0.88 + 0.19 * hash(id + 7) : 1);
  const dir = back ? -1 : Math.sign(cx - ax);
  const weight = sin(step * PI),
    stride = cos(step * PI);
  const lean = back ? 1.25 * weight : 0.5 * weight;
  const bob = 0.85 * cos(step * 2 * PI) + 0.32 * sin(t * 2.14);
  const cloth = champion
    ? `hsl(${teamHue} 68% 46%)`
    : walk.colors ?? ["#dc4833", "#267a86", "#bc3b41", "#9b4c3f"][id % 4];
  const coat = ["#403050", "#153141", "#2b293a", "#203147"][id % 4];
  p.save();
  p.globalAlpha = ease(Math.min(step, end - step) / 2.65);
  if (walk.water && role === "lantern") {
    p.save();
    // Keep water's ripple seed constant as the light moves along the pier.
    p.translate(x + dir * scale * 10, walk.water);
    p.globalCompositeOperation = "lighter";
    reflection(p, t, 0, 0, 10, 70, `rgba(255,172,67,${0.43 * p.globalAlpha})`);
    p.restore();
  }
  p.translate(x, y);
  p.scale(scale * dir, scale);
  p.lineCap = "round";
  p.lineJoin = "round";
  const stick = role === "porter" && back;
  if (champion) {
    // Low sunlight casts a longer shadow once both feet reach the sand.
    const length = 7 + 22 * ease((y - 337) / 18) * ease((x - 1082) / 23);
    p.save();
    p.transform(length / 30, length / 100, 0, 1, 0, 0);
    fill(p, "M-4 0L2 -2L12 -2L18 -4L25 -3L31 0L21 2L13 1L6 2Z", "#24103758");
    p.restore();
  }

  // The supporting boot stays at an exact point in the painting. The other
  // lifts, passes and lands ahead before support switches to the other leg.
  const swing = ease((f - 0.07) / 0.86);
  const lift = sin(PI * swing);
  for (const side of [-1, 1]) {
    const planted = side === (i % 2 === 0 ? 1 : -1);
    const support = (planted ? bh : mix(ah, ch, swing)) / height;
    const footX =
      (dir * ((planted ? bx : mix(ax, cx, swing)) - x)) / scale +
      (back ? side * 1.35 * support : 0);
    const footY =
      ((planted ? by : mix(ay, cy, swing)) - y) / scale -
      1 -
      (planted ? 0 : 4.6 * lift);
    const hip = lean + (back ? side * 2 : 0);
    if (planted || lift < 0.45) {
      p.fillStyle = planted ? "#20173568" : "#20173538";
      p.beginPath();
      p.ellipse(footX, footY + 1, 6, 1.25, 0, 0, 2 * PI);
      p.fill();
    }
    if (stick && side === -1) {
      const tip = footX + 13 * support;
      const grip = lean + 9;
      const slope = (grip - tip) / (footY + 22 - bob);
      p.beginPath();
      p.moveTo(tip, footY);
      p.lineTo(grip + 7 * slope, -29 + bob);
      p.lineWidth = 1.2;
      p.strokeStyle = "#562e31";
      p.stroke();
      p.fillStyle = sun;
      p.fillRect(grip - 0.7 + 6 * slope, -28 + bob, 1.4, 1.3);
    }
    p.strokeStyle = side === 1 ? ink : "#37304a";
    p.lineWidth = 2.8;
    p.beginPath();
    p.moveTo(hip, -16 + bob);
    p.lineTo(
      (hip + footX) * 0.5 + (back ? 0 : 1.1 + (planted ? 0 : 2.8 * lift)),
      (footY - 17 + bob) * 0.5,
    );
    p.lineTo(footX, footY);
    p.lineTo(footX + (back ? 0.7 : 1.9), footY);
    p.stroke();
  }

  p.translate(lean, bob);
  p.rotate((back ? -0.025 : 0.02) * weight);
  const billow = sin(t * 3.1 + id) + 0.62 * sin(t * 5.42);
  const carry = role === "lantern" || role === "torch";
  const hat = role === "porter" || role === "lantern";
  const reach = role === "torch" ? -29 : -23;
  p.strokeStyle = ink;
  p.lineWidth = 3.7;
  p.beginPath();
  p.moveTo(-2, -28);
  p.lineTo(back ? -6 : -1 + stride * 2, -21);
  p.lineTo(back ? -7 + weight : -1 + stride * 6, -15 + stride * 2);
  p.stroke();
  // A folded travelling cloak, with the loose hem catching both stride and wind.
  p.save();
  if (back) p.transform(1, 0, 0, 0.9, 0, -3);
  p.transform(
    1,
    0,
    0.042 * billow + 0.05 * weight,
    1,
    1.13 * billow + 1.35 * weight,
    0,
  );
  fill(
    p,
    "M-4 -29Q-2 -34 4 -31L6 -24L4 -21Q5 -14 7 -10L3 -9L2 -11L1 -9Q-4 -8 -8 -11L-4 -21Z",
    coat,
  );
  fill(
    p,
    "M-4 -30L1 -29L-2 -17L-3 -11L-6 -9L-6 -11L-11 -11Q-6 -17 -4 -30Z",
    ink,
  );
  fill(
    p,
    "M-4 -30L-1 -27L-7 -12L-6 -19Z M3 -20L6 -11L3 -10L1 -12L3 -11 M-1 -20L-1 -11L-3 -11Z",
    "#cf8d6a42",
  );
  fill(
    p,
    "M-4 -30L-4 -25Q-7 -14 -11 -11L-7 -19Z M4 -23L7 -10L5 -11Z",
    "#e6ab7259",
  );
  if (champion) {
    fill(p, "M-4 -31L3 -29L0 -18L-5 -10L-10 -12L-16 -11Q-8 -21 -4 -31Z", cloth);
    fill(p, "M-3 -28L-6 -14L-10 -12L-7 -17L-14 -12Z M3 -29L0 -18L-3 -12Z", "#210e3899");
    fill(p, "M-5 -31L1 -30L-5 -28L-9 -21Z M-16 -11L-8 -14L-10 -12Z", sun);
  }
  p.restore();
  fill(p, "M3 -31L6 -26L5 -23L3 -26Z M-4 -23L5 -24L4 -22L-4 -21Z", cloth);
  fill(p, "M-3 -30L-3 -37Q0 -42 4 -38L5 -35L5.7 -34L4 -33L4 -31L2 -31L3 -28Z");
  if (!back)
    fill(p, "M2 -37L4 -37L5 -35L5.7 -34L4 -33L4 -31L2 -32Z", "#cc805a");

  p.save();
  p.translate(-2, -30);
  p.rotate(0.13 * billow);
  fill(p, "M1 0Q-5 -1 -9 4L-16 4Q-11 8 -7 6L-9 8L1 2Z", cloth);
  p.restore();
  fill(p, "M-4 -32L5 -31L4 -29L-4 -29Z", cloth);
  if (hat) {
    fill(p, "M-10 -35L0 -42L11 -36L4 -35Z", "#af5c35");
    fill(p, "M-10 -35L0 -42L11 -36L1 -40L-2 -37Z", sun);
  } else if (role === "parasol") {
    fill(p, "M-4 -34L-5 -39Q-9 -43 -4 -43L-1 -40L2 -39L4 -37Z");
    parasol(p, t, weight, cloth);
  } else if (champion) {
    fill(p, silhouettes[id % 5]);
    fill(p, "M-5 -37L-2 -41L2 -40L-2 -39Z M-5 -32L-1 -31L-5 -30Z", sun);
  } else {
    fill(p, "M-5 -35L-2 -40L2 -40L6 -36Z", role === "sailor" ? sun : cloth);
  }

  p.beginPath();
  p.moveTo(back ? 3 : 1, -28);
  p.lineTo(back ? 6 : 1 - 2.5 * stride, -22);
  if (stick) p.lineTo(9, -22);
  else if (carry) p.lineTo(10, reach);
  else if (role === "parasol") p.lineTo(7, -24);
  else p.lineTo(back ? 7 + weight : 2 - 6 * stride, -15 - 2 * stride);
  p.strokeStyle = ink;
  p.stroke();
  if (role === "porter") {
    p.save();
    p.translate(back ? -1 : -6, -24);
    fill(p, "M-5 -4Q1 -7 5 -5L6 4Q4 6 -5 6Z", "#744035");
    fill(p, "M-5 -1L-1 -2L3 1L5 4L-4 3Z M3 -2L4 1L5 0Z", "#994b34");
    fill(p, "M-6 -5L6 -6L6 -3L-6 -2Z M-1 -2L-2 5H-1L0 -2Z", "#cc8c52");
    fill(p, "M-5 -5L6 -6L5 -5L-4 -4Z", sun);
    p.restore();
  }
  if (carry) light(p, t, role === "torch", weight);
  if (night > 0.01) {
    p.globalAlpha *= night * 0.35;
    halo(p, 1, -31, 6, sun);
  }
  p.restore();
}

// Rounded starts and stops keep both stride and pace on the same clock.
function ramp(x: number) {
  if (x <= -0.5) return 0;
  if (x >= 0.5) return x;
  return 0.5 * (x + 0.5) ** 2;
}

export function travellers(
  pen: Brush,
  place: LandscapeName,
  t: number,
  night: number,
  teamHue = 353,
) {
  const walks = routes[place];
  if (!walks) return;
  for (const walk of walks) {
    const { road, parties, cadence, lead, wait, spacing = 1.9 } = walk;
    // Reserve enough time for the last walker and the longest pause.
    const gap = road.length + wait;
    const clock =
      t * cadence + lead + 0.65 * sin(t * 0.52) + 0.76 * sin(0.18 * t);
    const trip = floor(clock / gap);
    const seed = trip + lead;
    const party = parties[trip % parties.length];
    const direction = !!walk.reverse && trip % 2 === 1;
    const stop = floor(road.length * (0.35 + 0.32 * hash(seed)));
    const pause = 1 + hash(seed + 3) * 3;
    const age = clock - trip * gap;
    if (age > road.length + pause + spacing * (party.length - 1)) continue;
    pen.save();
    pen.globalCompositeOperation = "source-over";
    for (const mask of walk.mask ?? [])
      pen.clip(shape("M0 0H1800V600H0Z " + mask), "evenodd");
    for (let i = 0; i < party.length; i++) {
      const id = trip * 7 + i;
      // Offset gait but stop on double support, never with a boot aloft.
      const lag = party[i] === "champion" ? 0.52 * sin(0.43 * t + id * 1.83) : 0;
      const local = age - i * spacing + lag;
      const rest = local - stop + Math.round(i * spacing);
      const step = local - ramp(rest) + ramp(rest - pause);
      walker(pen, walk, party[i], step, direction, t + id * 2.7, id, night, teamHue);
    }
    pen.restore();
  }
}
