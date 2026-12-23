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
    p.fillStyle = shadow ? "#241c3b" : "#482532";
    p.beginPath();
    p.moveTo(-5, 0);
    p.lineTo(-5, -180);
    p.lineTo(5, -180);
    p.lineTo(5, -173);
    p.lineTo(40, -172);
    p.quadraticCurveTo(48, -80, 26, -43);
    p.lineTo(5, -46);
    p.lineTo(5, 0);
    p.fill();
    if (shadow) continue;
    p.save();
    p.clip();
    p.fillStyle = "#b66b43";
    p.fillRect(-5, -180, 3, 172);
    p.fillStyle = "#6f3531";
    p.fillRect(-2, -180, 4, 172);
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
      p.fillStyle = "#83402e54";
      p.beginPath();
      p.moveTo(8, y + 14);
      p.lineTo(x - 2, y + 11 - 4 * seed(j));
      p.lineTo(x, y + 17);
      p.fill();
      p.fillStyle = "#fbb269";
      p.fillRect(-2, y, 5, 1.6);
    }
    // Counter-rotate the sun direction as each sail clears the roof.
    const angle = 0.7 - a - (i + 1) * PI / 2;
    const dx = 162 * cos(angle);
    const dy = 162 * sin(angle);
    const light = p.createLinearGradient(-dx, -dy, dx, dy);
    light.addColorStop(0, "#fff3ac64");
    light.addColorStop(0.41, "#fdd68216");
    light.addColorStop(0.76, "#91233c09");
    light.addColorStop(1, "#63294c55");
    p.fillStyle = light;
    p.fillRect(-5, -180, 52, 181);
    p.restore();
  }
  p.restore();
}

export function mill(p: Brush, t: number) {
  // Gradual acceleration gives the heavy timber rotor some inertia.
  const gust = t + 0.82 * sin(0.24 * t) + 0.49 * sin(0.38 * t + 1.3);
  const a = 0.73 + 0.25 * gust;
  birds(p, t, 845, 1200, 0);
  // The slanted shadow travels only across the stone face.
  p.save();
  p.beginPath();
  p.moveTo(1142, 226);
  p.quadraticCurveTo(1265, 173, 1387, 226);
  p.lineTo(1405, 397);
  p.lineTo(1125, 419);
  p.closePath();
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
  p.fillStyle = "#ffca77";
  for (let i = 0; i < 4; i++) {
    const theta = a + (PI / 2) * i;
    p.beginPath();
    p.arc(13 * cos(theta), 13 * sin(theta), 1.7, 0, PI * 2);
    p.fill();
  }
  p.restore();
  // Two cottages have fires lit. Puffs share the wind that turns the mill.
  const smoke = clouds()[2];
  for (const [x, y] of [
    [922, 387],
    [1693, 322],
  ])
    for (let j = 0; j < 6; j++) {
      const f = fract(t * 0.167 + j / 6 + seed(x));
      const drift = 65 + 31 * breeze(t - f * 2, x);
      p.globalAlpha = 0.38 * sin(PI * f);
      p.drawImage(
        smoke,
        x - 6 + drift * f * f,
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

function sway(t: number, i: number) {
  return 0.044 * sin(t * 0.58 + i) + 0.023 * cos(t * 0.77 + i);
}

function balloon(
  p: Brush,
  t: number,
  x: number,
  y: number,
  size: number,
  i: number,
) {
  const opacity = p.globalAlpha;
  p.save();
  p.translate(x, y);
  p.scale(size, size);
  p.rotate(sway(t, i));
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
  // Woven basket below the dark lip of the burner.
  p.fillStyle = "#82392b";
  p.fillRect(-15, 125, 30, 17);
  p.fillStyle = "#f49a48";
  p.fillRect(-13, 125, 17, 14);
  p.fillRect(-18, 123, 36, 4);
  p.fillStyle = "#67343599";
  p.fillRect(-15, 127, 30, 3);
  for (let j = -11; j < 15; j += 6) p.fillRect(j, 129, 1.6, 12);
  p.fillStyle = "#ffd878aa";
  p.fillRect(-17, 123, 24, 1.6);
  p.fillRect(-14, 134, 22, 1.5);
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
  // The crown catches high light while the flame glows through the
  // tapered throat. Keep the same silhouette as the eight silk panels.
  p.save();
  p.beginPath();
  p.moveTo(-10, -96);
  p.bezierCurveTo(-118, -86, -98, 7, -18, 86);
  p.lineTo(18, 86);
  p.bezierCurveTo(98, 7, 118, -86, 10, -96);
  p.clip();
  const sun = p.createRadialGradient(-43, -54, 10, -23, -34, 112);
  sun.addColorStop(0, "#fff2ad8c");
  sun.addColorStop(0.55, "#ffa3470f");
  sun.addColorStop(0.78, "#76244533");
  sun.addColorStop(1, "#34163880");
  p.fillStyle = sun;
  p.fillRect(-90, -98, 180, 192);
  p.globalCompositeOperation = "lighter";
  p.globalAlpha = opacity * fire * 0.67;
  halo(p, 0, 93, 93, "#ff9734");
  p.restore();
  p.fillStyle = "#772739";
  p.fillRect(-11, -99, 22, 5);
  p.globalAlpha = opacity * (0.33 + 0.56 * fire);
  halo(p, 0, 93, 34, "#ffbe47");
  p.restore();
}

// Farther envelopes drift more slowly. Stagger their altitude and
// departure so the fleet never marches along the same horizon.
const flights = [
  [204, 0.56, 258, 0.17],
  [169, 0.72, 188, 0.24],
  [129, 0.28, 321, 0.32],
] as const;

export function relay(p: Brush, t: number) {
  const air = t + 0.58 * sin(t * 0.43);
  falls(p, t, 763, 514, 34, 11, 8);
  falls(p, t, 898, 559, 45, 9, -6);
  mist(p, t, 857, 443, 386);
  for (let i = 0; i < flights.length; i++) {
    const [duration, start, altitude, size] = flights[i];
    const f = fract(air / duration + start);
    p.save();
    p.globalAlpha = Math.min(1, f * 8, (1 - f) * 8) * (0.46 + size);
    balloon(
      p,
      t,
      1210 - 880 * f,
      altitude + 20 * sin(air * 0.15 + i),
      size,
      i + 1,
    );
    p.restore();
  }
  // Keep the line attached to the wicker rim as the basket turns.
  // The rope bows more in a lull and straightens under tension. For a
  // shallow quadratic arc, excess length is 2 * bow² / (3 * span).
  const turn = sway(t, 0);
  const y = 219 + 13 * sin(t * 0.45) + 18 * cos(t * 0.17);
  const anchorX = 1419;
  const anchorY = 315;
  const rimY = y + 13 * sin(turn) + 128 * cos(turn);
  const dy = rimY - anchorY;
  const bow = 63 + 26 * breeze(t, anchorX) + 12 * cos(air * 0.26);
  const span = 225 - (2 * bow ** 2) / (3 * 225);
  const dx = Math.sqrt(span ** 2 - dy ** 2);
  const rimX = anchorX - dx;
  const x = rimX - 13 * cos(turn) + 128 * sin(turn);
  p.lineWidth = 1.65;
  p.strokeStyle = "#703232ae";
  p.beginPath();
  p.moveTo(rimX, rimY);
  p.quadraticCurveTo(
    rimX + dx / 2 + bow * dy / span,
    rimY - dy / 2 + bow * dx / span,
    anchorX,
    anchorY,
  );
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
  const swing = t * 2.52 + 0.41 * cos(t * 0.59);
  const tilt = 0.06 * surge + (0.046 + 0.16 * surge) * sin(swing);
  p.rotate(tilt);
  p.fillStyle = "#201f21";
  p.fillRect(-5, 0, 10, 56);
  p.fillStyle = "#614530";
  p.fillRect(2, 7, 2, 46);
  const brass = p.createRadialGradient(9 + tilt * 11, 49, 1, 1, 55, 19);
  brass.addColorStop(0, "#ffe190");
  brass.addColorStop(0.37, "#d89547");
  brass.addColorStop(0.83, "#763322");
  brass.addColorStop(1, "#3e2226");
  p.fillStyle = brass;
  p.beginPath();
  p.arc(0, 56, 19, 0, PI * 2);
  p.fill();
  p.strokeStyle = "#f6c56b";
  p.lineWidth = 2;
  p.beginPath();
  p.moveTo(-18, 56);
  p.quadraticCurveTo(2, 63, 18, 56);
  p.stroke();
  // Lag propagates down the braided cord to the loose silk strands.
  for (let i = 0; i < 17; i++) {
    p.strokeStyle = ["#86202d", "#cc391b", "#ec6f2e", "#b81e2d"][i % 4];
    p.lineWidth = 3;
    p.beginPath();
    // The wind blows from the same direction as the rain. Integrate
    // along each thread so a gust bends the tassel without stretching it.
    let x = i - 8;
    let y = 83;
    const step = (72 + 19 * seed(i + 1)) / 12;
    p.moveTo(x, y);
    for (let k = 1; k <= 12; k++) {
      const u = k / 12;
      const wave = 0.36 * sin(swing - 3.2 * u) + 0.16 * sin(i + t * 4.1 - 4 * u);
      const angle = 0.015 * (i - 8) + (wave - 0.57 * surge) * u;
      x += step * sin(angle);
      y += step * cos(angle);
      p.lineTo(x, y);
    }
    p.stroke();
  }
  p.fillStyle = "#731824";
  p.fillRect(-12, 71, 24, 10);
  p.fillStyle = "#d33921";
  p.fillRect(0, 72, 9, 8);
  p.fillStyle = brass;
  p.fillRect(-11, 80, 22, 6);
  p.fillStyle = "#f6bc62";
  p.fillRect(-5, 80, 15, 4);
}
