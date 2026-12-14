import { breeze } from "./weather";
import { birds, clouds, halo } from "./sky";
import { falls, mist } from "./water";

type Brush = CanvasRenderingContext2D;
const { sin, cos, PI } = Math;
const fract = (n: number) => n - Math.floor(n);
const seed = (n: number) => fract(sin(n * 89.8) * 38943.29);

function sails(p: Brush, a: number, shadow: boolean) {
  p.save();
  p.rotate(a);
  p.scale(0.9, 0.9);
  for (let i = 0; i < 4; i++) {
    p.rotate(PI / 2);
    p.fillStyle = shadow ? "#16152d" : "#482532";
    p.fillRect(-5, -180, 10, 186);
    p.beginPath();
    p.moveTo(3, -172);
    p.lineTo(40, -171);
    p.quadraticCurveTo(48, -80, 26, -43);
    p.lineTo(4, -47);
    p.fill();
    if (shadow) continue;
    p.fillStyle = "#b66b43";
    p.fillRect(-5, -180, 3, 172);
    // Dyed canvas stretches between the wooden battens.
    for (let j = 0; j < 7; j++) {
      const y = -171 + 18 * j;
      const x = 39 - 0.29 * j * j;
      p.fillStyle = j === 1 || j === 5 ? "#bf4030" : "#ffe7ac";
      p.beginPath();
      p.moveTo(5, y);
      p.lineTo(x, y + 1);
      p.quadraticCurveTo(x + 2, y + 11, x - 2, y + 17);
      p.lineTo(5, y + 15);
      p.fill();
      p.fillStyle = "#ae523e6a";
      p.fillRect(5, y, 5, 16);
      p.fillStyle = "#fff7dc87";
      p.fillRect(11, y + 3, x - 14, 1.6);
    }
  }
  p.restore();
}

export function mill(p: Brush, t: number) {
  const gust = t + 0.84 * sin(0.38 * t) + 0.27 * sin(0.93 * t);
  const a = 0.73 + 0.25 * gust;
  birds(p, t, 845, 1200, 0);
  // The slanted shadow travels only across the stone face.
  p.save();
  p.beginPath();
  p.moveTo(1148, 214);
  p.lineTo(1388, 214);
  p.lineTo(1400, 394);
  p.lineTo(1131, 409);
  p.clip();
  p.translate(1297, 289);
  p.globalAlpha = 0.31;
  sails(p, a, true);
  p.restore();
  p.save();
  p.translate(1264, 237);
  sails(p, a, false);
  for (const [r, color] of [
    [20, "#492436"],
    [16, "#d77b37"],
    [10, "#722f2c"],
    [6, "#ffe5a6"],
  ] as const) {
    p.fillStyle = color;
    p.beginPath();
    p.arc(0, 0, r, 0, PI * 2);
    p.fill();
  }
  p.restore();
  // Two cottages have fires lit. Puffs share the wind that turns the mill.
  const smoke = clouds()[2];
  for (const [x, y] of [
    [922, 387],
    [1619, 345],
  ])
    for (let j = 0; j < 6; j++) {
      const f = fract(t * 0.167 + j / 6 + x);
      p.globalAlpha = 0.38 * sin(PI * f);
      p.drawImage(
        smoke,
        x - 6 + 65 * f * f,
        y - 91 * f,
        14 + 69 * f,
        18 + 30 * f,
      );
    }
  p.globalAlpha = 1;
  for (let i = 1; i <= 122; i++) {
    const x = 1800 * seed(i);
    const y = 592 - 160 * (x / 1800) + seed(i + 5) * 136;
    const sway = 0.64 * sin(0.024 * x - gust * 2.6) + breeze(t, x) * 0.73;
    const dx = 24 + 12 * sway,
      h = 18 + seed(i + 7) * 34 - 6 * sway;
    p.strokeStyle = i % 3 ? "#7a962f" : "#c7bb47";
    p.lineWidth = 2.15;
    p.beginPath();
    p.moveTo(x, y);
    p.quadraticCurveTo(x + 6, y - h * 0.64, x + dx, y - h);
    p.stroke();
    if (i % 4 === 0) {
      p.fillStyle = "#ffce28";
      p.beginPath();
      p.ellipse(x + dx, y - h, 7, 3, -0.67, 0, 2 * PI);
      p.fill();
    }
  }
}

function balloon(
  p: Brush,
  t: number,
  x: number,
  y: number,
  size: number,
  i: number,
) {
  const sway = 0.044 * sin(t * 0.58 + i) + 0.023 * cos(t * 0.77 + i);
  p.save();
  p.translate(x, y);
  p.scale(size, size);
  p.rotate(sway);
  const fire = Math.pow(0.5 + 0.5 * cos(t * 1.08 + i + sin(0.48 * t)), 4);
  p.fillStyle = "#5e3440";
  p.fillRect(-21, 86, 42, 11);
  p.strokeStyle = "#67363d";
  p.lineWidth = 2.2;
  for (const side of [-1, 1]) {
    p.beginPath();
    p.moveTo(side * 46, 49);
    p.lineTo(side * 12, 128);
    p.moveTo(side * 14, 93);
    p.lineTo(side * 9, 128);
    p.stroke();
  }
  p.fillStyle = "#82392b";
  p.fillRect(-15, 125, 30, 17);
  p.fillStyle = "#f49a48";
  p.fillRect(-13, 125, 17, 14);
  p.fillRect(-18, 123, 36, 4);
  p.fillStyle = "#622543";
  p.fillRect(-8, 116, 16, 8);
  p.fillStyle = "#ffba39";
  p.beginPath();
  p.moveTo(-6, 116);
  p.lineTo(0, 110 - 20 * fire);
  p.lineTo(5, 116);
  p.fill();
  // Lunes curve around the envelope. Clip the painted trim to each gore.
  const palette =
    i === 0
      ? [
          "#dc5a2e",
          "#fb8137",
          "#ffdd89",
          "#e0432a",
          "#bc2c27",
          "#ffb960",
          "#a51f32",
          "#78213e",
        ]
      : [
          "#4e838a",
          "#51acf0",
          "#fff6b4",
          "#249fb6",
          "#126293",
          "#ffcd7d",
          "#2a5f85",
          "#214361",
        ];
  for (let j = 0; j < 8; j++) {
    const edge = (n: number) => sin(((n - 4) * PI) / 8);
    const left = edge(j),
      right = edge(j + 1);
    p.beginPath();
    p.moveTo(10 * left, -96);
    p.bezierCurveTo(left * 118, -86, left * 98, 7, left * 18, 86);
    p.lineTo(right * 18, 86);
    p.bezierCurveTo(right * 98, 7, right * 118, -86, right * 10, -96);
    p.closePath();
    p.fillStyle = palette[j];
    p.fill();
    p.strokeStyle = palette[j];
    p.lineWidth = 1.6;
    p.stroke();
    p.save();
    p.clip();
    p.fillStyle = j < 4 ? "#ffe29a" : "#ffa045";
    p.beginPath();
    p.moveTo(-86, -41);
    p.quadraticCurveTo(0, -8, 86, -41);
    p.lineTo(86, -46);
    p.quadraticCurveTo(0, -13, -86, -46);
    p.fill();
    p.beginPath();
    p.moveTo(-82, -4);
    p.quadraticCurveTo(0, 44, 82, -4);
    p.lineTo(82, 2);
    p.quadraticCurveTo(0, 52, -82, 2);
    p.fill();
    p.restore();
  }
  p.fillStyle = "#772739";
  p.fillRect(-11, -99, 22, 5);
  p.globalAlpha = 0.33 + 0.56 * fire;
  halo(p, 0, 93, 34, "#ffbe47");
  p.restore();
}

export function relay(p: Brush, t: number) {
  const air = t + 0.58 * sin(t * 0.43);
  falls(p, t, 763, 514, 34, 11, 8);
  falls(p, t, 898, 559, 45, 9, -6);
  mist(p, t, 857, 443, 386);
  for (let i = 1; i <= 3; i++) {
    const f = fract(t / (132 + 18 * i) + i * 0.294);
    p.save();
    p.globalAlpha = Math.min(1, f * 8, (1 - f) * 8) * 0.82;
    balloon(
      p,
      t,
      1210 - 880 * f,
      254 + i * 25 + 29 * sin(air * 0.15 + i),
      0.135 + 0.065 * i,
      i,
    );
    p.restore();
  }
  // Drifting on moorings just short of the wooden landing.
  const x = 1207 + 35 * sin(0.132 * air) + 17 * cos(t * 0.26);
  const y = 219 + 13 * sin(t * 0.45) + 18 * cos(t * 0.17);
  p.lineWidth = 1.25;
  p.strokeStyle = "#89483e9c";
  p.beginPath();
  p.moveTo(x + 8, y + 132);
  p.quadraticCurveTo(1331, 398 + 9 * sin(t), 1428, 329);
  p.stroke();
  balloon(p, t, x, y, 1, 0);
}

export function bells(p: Brush, t: number) {
  mist(p, t, 741, 440, 525);
  const surge =
    0.5 + 0.32 * sin(t * 0.61 + sin(t * 0.25)) + 0.18 * breeze(t, 1200);
  // Diagonal sheets of rain in the valley beyond the dry portico.
  p.save();
  p.beginPath();
  p.rect(0, 0, 1800, 600);
  p.moveTo(1220, 0);
  p.lineTo(1430, 0);
  p.lineTo(1475, 163);
  p.lineTo(1567, 380);
  p.lineTo(1479, 440);
  p.lineTo(1132, 438);
  p.lineTo(1069, 387);
  p.lineTo(1149, 223);
  p.closePath();
  p.rect(1667, 0, 133, 600);
  p.clip("evenodd");
  p.strokeStyle = "#e7fbff";
  for (let i = 1; i < 160; i++) {
    const z = seed(i),
      f = fract(t * (0.48 + z * 0.48) + seed(4 * i));
    const x = 1810 * seed(i + 125) - 57 * f - 17 * surge,
      y = f * 630;
    p.lineWidth = 1 + z;
    p.globalAlpha = (0.26 + 0.24 * surge) * z * sin(PI * f);
    p.beginPath();
    p.moveTo(x, y);
    p.lineTo(x - 1.8 - surge, y + 5 + z * 16);
    p.stroke();
  }
  p.restore();
  const light = Math.max(0, cos(t * 0.57 + 0.53 * sin(0.46 * t))) ** 4;
  p.globalAlpha = 0.22 + 0.41 * light;
  halo(p, 1457, 283, 84, "#ffb048");
  p.globalAlpha = 1;
  p.translate(1318, 375);
  const sway = (0.072 + 0.17 * surge) * sin(t * 2.52 + 0.52 * cos(t * 0.59));
  p.rotate(sway);
  p.fillStyle = "#32272b";
  p.fillRect(-6, 0, 12, 56);
  p.fillStyle = "#b8692a";
  p.beginPath();
  p.arc(0, 56, 19, 0, PI * 2);
  p.fill();
  p.fillStyle = "#f7c466";
  p.fillRect(-18, 48, 35, 6);
  // Lag propagates down the braided cord to the loose silk strands.
  for (let i = 0; i < 17; i++) {
    p.strokeStyle = ["#932b30", "#ec5327", "#fa923f", "#b81e2d"][i % 4];
    p.lineWidth = 3;
    p.beginPath();
    for (let k = 0; k <= 9; k++) {
      const u = k / 9;
      const sweep = sin(2.52 * t - 3 * u) * u * 17 + 43 * u * u * surge;
      p.lineTo(
        sweep + (i - 8) * (1 + u) + 5 * u * sin(i + t * 4.1),
        71 + u * (83 + 19 * seed(i + 1)),
      );
    }
    p.stroke();
  }
  p.fillStyle = "#731824";
  p.fillRect(-12, 71, 24, 10);
  p.fillStyle = "#f6bc62";
  p.fillRect(-11, 80, 22, 6);
}
