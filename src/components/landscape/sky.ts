/* Coordinates in the shared 1800 × 600 painting space. The artwork stays
 * completely still. Only the sky, light on the landscape and wildlife move. */
type Brush = CanvasRenderingContext2D;
const { sin, cos, PI } = Math;
const turn = 2 * PI;
const fraction = (x: number) => x - Math.floor(x);
const hash = (i: number) => fraction(43758.5453 * sin(i * 127.1));
const ease = (x: number) => x * x * (3 - 2 * x);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

// Noise lattice shared by all three cloud colours.
const lattice = Array.from({ length: 197 * 45 }, (_, i) => hash(i));

export function noise(x: number, y: number) {
  const key = Math.floor(x) + Math.floor(y) * 197;
  const u = ease(fraction(x));
  return mix(
    mix(lattice[key], lattice[key + 1], u),
    mix(lattice[key + 197], lattice[key + 198], u),
    ease(fraction(y)),
  );
}

// Bake wisps once. Shorter waves break up the edge lit by the setting sun.
// Use small translucent sprites rather than running noise over a full frame.
let wisps: HTMLCanvasElement[] | undefined;
export function clouds() {
  return (wisps ??= ["warm", "cool", "mist"].map((tone) => {
    const stamp = document.createElement("canvas");
    stamp.width = 420;
    stamp.height = 90;
    const pen = stamp.getContext("2d");
    if (!pen) return stamp;
    const pixels = pen.createImageData(stamp.width, stamp.height);
    const data = pixels.data;
    for (let y = 0, i = 0; y < stamp.height; y++) {
      for (let x = 0; x < stamp.width; x++, i += 4) {
        const u = x / stamp.width;
        const v = y / stamp.height;
        const density =
          0.52 * noise(4 * u + 25, v * 4) +
          0.28 * noise(11 * u, v * 7) +
          0.14 * noise(30 * u, v * 17) +
          0.06 * noise(120 * u, v * 43);
        const edge = (u - 0.5) ** 2 * 2 + (v - 0.5) ** 2 * 2;
        const light = Math.min(1, v * 0.82 + 0.75 - density);
        data[i] = tone === "warm" ? 151 + 175 * light : 83 + 146 * light;
        data[i + 1] = tone === "warm" ? 51 + 177 * light : 109 + 141 * light;
        data[i + 2] = tone === "warm" ? 95 + 75 * light : 175 + 97 * light;
        data[i + 3] =
          255 * (density - edge - (tone === "mist" ? 0.15 : 0.31)) * 2.9;
      }
    }
    pen.putImageData(pixels, 0, 0);
    return stamp;
  }));
}

export function halo(
  pen: Brush,
  x: number,
  y: number,
  r: number,
  color: string,
) {
  const light = pen.createRadialGradient(x, y, 0, x, y, r);
  light.addColorStop(0, color);
  light.addColorStop(0.34, color + "74");
  light.addColorStop(1, color + "00");
  pen.fillStyle = light;
  pen.fillRect(x - r, y - r, r * 2, r * 2);
}

export function shootingStar(pen: Brush, t: number, x: number, moon: number) {
  // Each minute-long window gets a different start, fall and bearing.
  // The whole streak fades within its window, even if the tab was hidden.
  if (moon > 0.5) {
    const window = Math.floor(t / 61);
    const key = window * 7 + x;
    const age =
      (t - window * 61 - 7 - 43 * hash(key)) / (0.8 + 0.56 * hash(key + 1));
    if (age > 0 && age < 1) {
      const dx = (hash(key + 2) < 0.6 ? -1 : 1) * (122 + 110 * hash(key + 3));
      const dy = 66 + 47 * hash(key + 4);
      const u = x + 590 * (hash(key + 5) - 0.5) + dx * (age - 0.5);
      const v = 4 + dy * age;
      const trail = (0.32 + 0.13 * hash(key + 6)) * Math.min(1, age * 3);
      const endX = u - dx * trail;
      const endY = v - dy * trail;
      const tail = pen.createLinearGradient(u, v, endX, endY);
      tail.addColorStop(0, "#e4fbff");
      tail.addColorStop(1, "#6ba1ff00");
      pen.globalAlpha = sin(age * PI) * (moon - 0.5) * 1.4;
      pen.strokeStyle = tail;
      pen.lineWidth = 1.7;
      pen.beginPath();
      pen.moveTo(u, v);
      pen.lineTo(endX, endY);
      pen.stroke();
      halo(pen, u, v, 6, "#c0f8ff");
    }
  }
}

export function sky(
  pen: Brush,
  t: number,
  x: number,
  y: number,
  moon: number,
  radius: number,
  skyline: Path2D,
) {
  pen.save();
  if (moon > 0) {
    pen.save();
    pen.clip(skyline);
    pen.fillStyle = "#cffaff";
    for (let i = 1; i <= 145; ++i) {
      const glint = 0.58 + 0.33 * sin(t * (0.6 + hash(i)) + i);
      const size = 0.65 + hash(8 * i) ** 4 * 1.7;
      const u = x + 1140 * (hash(i) - 0.5);
      const v = hash(i + 246) * 128;
      pen.globalAlpha = moon * glint;
      pen.fillRect(u, v, size, size);
      if (size > 1.9) {
        pen.globalAlpha *= 0.38 * glint;
        halo(pen, u + 1, v + 1, 6, "#b7dfff");
        pen.fillStyle = "#cffaff";
      }
    }
    shootingStar(pen, t, x, moon);
    pen.restore();
  }
  // The two lights crest at different heights and recede into haze at dusk.
  const lift = sin(t * 0.029 + 0.71 * sin(t * 0.018));
  const sx = x + 32 * sin(t * 0.021);
  const sy = y + 9 * lift + 39 * sin(moon * PI) - 24 * moon;
  // Slits of light through the high cloud. Their edges spread as they fall
  // over the mountain haze, leaving the bridge silhouettes untouched.
  if (moon < 1) {
    pen.save();
    pen.translate(sx, sy);
    pen.globalCompositeOperation = "lighter";
    for (let i = 0; i < 6; i++) {
      const shift = sin(t * 0.157 + i) + 0.48 * sin(t * 0.379 + i * 11);
      const angle = 0.57 + (i - 3) * 0.18 + 0.06 * shift;
      const length = 219 + 49 * sin(i * 21 + t * 0.23);
      const width = 8 + 25 * hash(i + 47);
      pen.save();
      pen.rotate(angle);
      const shaft = pen.createLinearGradient(0, 26, 0, length);
      shaft.addColorStop(0, "#ffdd7300");
      shaft.addColorStop(0.34, "#fff3a6");
      shaft.addColorStop(1, "#ffb76400");
      pen.fillStyle = shaft;
      pen.globalAlpha = (1 - moon) * (0.029 + 0.016 * shift);
      for (let j = 1; j <= 3; j++) {
        const spread = width * (0.33 * j);
        pen.beginPath();
        pen.moveTo(-4, 26);
        pen.lineTo(-spread, length);
        pen.lineTo(spread * 0.4, length);
        pen.lineTo(4, 26);
        pen.fill();
      }
      pen.restore();
    }
    pen.restore();
  }
  pen.globalCompositeOperation = "lighter";
  const intensity = 0.29 + 0.03 * cos(t * 0.33) + 0.02 * sin(t * 0.64);
  for (const cool of [false, true]) {
    const weight = cool ? moon : 1 - moon;
    if (!weight) continue;
    pen.globalAlpha = intensity * weight;
    halo(pen, sx, sy, radius * 4.7, cool ? "#6cdbff" : "#ff8737");
    halo(pen, sx, sy, radius * 1.8, cool ? "#99eaff" : "#fff2ad");
  }
  pen.globalCompositeOperation = "source-over";
  pen.globalAlpha = 1 - sin(moon * PI);
  const disc = pen.createLinearGradient(sx, sy - radius, sx, sy + radius);
  disc.addColorStop(0, "#fffffa");
  disc.addColorStop(1, moon > 0.5 ? "#9ee5ff" : "#ffea9b");
  pen.fillStyle = disc;
  pen.beginPath();
  pen.arc(sx, sy, radius, 0, turn);
  pen.fill();
  if (moon > 0.5) {
    pen.save();
    pen.clip();
    pen.globalAlpha *= 0.45;
    const terrain = clouds()[2];
    pen.drawImage(
      terrain,
      87,
      8,
      78,
      74,
      sx - radius,
      sy - radius,
      2 * radius,
      2 * radius,
    );
    const shade = pen.createRadialGradient(
      sx - radius * 0.35,
      sy - radius * 0.4,
      0,
      sx,
      sy,
      radius,
    );
    shade.addColorStop(0, "#acefff00");
    shade.addColorStop(0.88, "#459bd97f");
    shade.addColorStop(1, "#369ae300");
    pen.fillStyle = shade;
    pen.fill();
    pen.restore();
  }
  // Soft highlights in the wisps as they cross the solar disc.
  if (moon < 1) {
    pen.globalAlpha = (1 - moon) * 0.43;
    halo(pen, sx, sy, radius * 1.55, "#fff7c9");
  }
  pen.clip(skyline);
  const [warm, cool] = clouds();
  for (let i = 0; i < 8; i++) {
    // Vary the next cloud only when its predecessor has faded to zero.
    const start = i * 0.374 + 0.48;
    const clock =
      (t + 3 * sin(t * 0.07)) * (0.009 + 0.006 * hash(i + 8)) + start;
    const f = fraction(clock);
    const key = i + 19 * (Math.floor(clock) - Math.floor(start));
    const u = x - 780 + f * 1560;
    const v = y - 18 - 104 * hash(key) + 10 * sin(key + t * 0.13);
    const width = 350 + 310 * hash(key + 4) + 42 * cos(t * 0.19 + key);
    const alpha = sin(PI * f) ** 2;
    // Thin wisps curl and shear in the same prevailing wind.
    pen.save();
    pen.translate(u, v);
    pen.transform(
      1,
      0.028 * sin(t * 0.11 + key),
      0.38 * sin(t * 0.12 + i),
      1,
      0,
      0,
    );
    pen.globalAlpha = (1 - moon) * alpha * 0.49;
    if (moon < 1) pen.drawImage(warm, -width / 2, 0, width, 45 + (i % 3) * 19);
    pen.globalAlpha = moon * alpha * 0.43;
    if (moon > 0) pen.drawImage(cool, -width / 2, 0, width, 48 + (i % 3) * 15);
    pen.restore();
  }
  pen.restore();
}

// Project the swift's two wings from a three-quarter view. The inner wing
// leads the primaries through each stroke. Both shorten in perspective as
// they rise, and fold slightly on the way back up.
function swift(pen: Brush, t: number, id: number, roll: number) {
  const lift = sin(t * 0.53 + id);
  const drift = t * (1.14 + 0.58 * hash(id + 31)) + id * 4 + 0.85 * lift;
  const burst = ease(
    Math.max(0, Math.min(1, 2.5 * sin(drift) - 0.75 - 0.52 * lift)),
  );
  const beat = t * (2.7 + 0.8 * hash(id)) * turn + id * 2 + 0.8 * sin(drift);
  const fold = burst * (1 - cos(beat)) * 0.5;
  const bank = 0.64 + 0.13 * sin(t * 0.96 + id * 1.7) + 0.22 * roll;
  const yaw = 0.67 + 0.08 * lift;
  const shoulder = 0.49 * burst * sin(beat) - 0.045;
  const feather = 0.68 * burst * sin(beat - 0.68) + 0.06;
  const spread = 10.6 - 1.8 * fold;

  // Counter the downstroke with a small lift of the breast. The tail
  // fans out when banking and trails the body into the turn.
  pen.translate(0, -0.54 * shoulder);
  const fan = 1.9 + 0.51 * roll;
  pen.beginPath();
  pen.moveTo(7, -0.35);
  pen.lineTo(5.6, -0.8);
  pen.quadraticCurveTo(3.4, -2.9, -2.1, -1.05);
  pen.lineTo(-8.7, -fan);
  pen.lineTo(-5.5, 0.2);
  pen.lineTo(-8.2, fan + 0.4);
  pen.quadraticCurveTo(-3.2, 1.35, 0.8, 1.67);
  pen.quadraticCurveTo(4.6, 1.65, 5.7, 0.1);
  pen.closePath();
  pen.fill();
  for (const side of [-1, 1]) {
    const arm = bank + side * shoulder;
    const hand = bank + side * feather;
    const wristX = side * 6 * cos(arm) * yaw - fold;
    const wristY = side * 6 * sin(arm);
    const tipX = wristX + side * spread * cos(hand) * yaw - 5.5 - 2 * fold;
    const tipY = wristY + side * spread * sin(hand);
    pen.beginPath();
    pen.moveTo(2.6, -0.3);
    pen.quadraticCurveTo(wristX + 4.9, wristY - 1.8, tipX, tipY);
    pen.quadraticCurveTo(wristX + 0.4, wristY - 0.35, -2.1, 0.2);
    pen.fill();
  }
}

// Only the current and previous arrivals can be in view. Key the route
// to the arrival so that the stragglers finish their turn undisturbed.
function flock(
  pen: Brush,
  t: number,
  center: number,
  range: number,
  night: number,
  far: boolean,
) {
  const interval = far ? 28.7 : 21.3;
  const clock = t + (far ? 11 : 12);
  const latest = Math.floor(clock / interval);
  for (let pass = latest - 1; pass <= latest; pass++) {
    const key = center + pass * 24 + (far ? 12 : 0);
    const elapsed = clock - pass * interval - 5 * hash(key);
    const duration = (far ? 21 : 15) + 5 * hash(key + 1);
    const count = 1 + Math.floor((far ? 3 : 4) * hash(key + 2));
    const direction = hash(key + 3) < (far ? 0.8 : 0.2) ? -1 : 1;
    const altitude = (far ? 88 : 52) + 20 * hash(key + 4);
    const spread = 1.28 + 0.62 * hash(key + 5);
    const bend = 10 + 9 * hash(key + 6);
    for (let i = 0; i < count; i++) {
      const id = key + 7 + i;
      const phase = (elapsed - i * spread - 0.72 * hash(id)) / duration;
      if (phase <= 0 || phase >= 1) continue;
      const angle = phase * turn + key;
      const eddy = angle * 2 + i * 0.6;
      const drift = t * 1.18 + id;
      // The lead bird dives and banks first. Its companions follow the
      // same curve a little later, at slightly different distances.
      const plunge = (far ? 7 : 18) * (0.7 + 0.6 * hash(key + 18));
      const arc = phase * PI;
      const roll = sin(angle + 0.5 + 0.3 * hash(id));
      const x =
        center +
        direction *
          (range * (phase - 0.5) + 7 * sin(drift) - 12 * sin(phase * turn));
      const y =
        altitude +
        24 * (hash(id + 31) - 0.5) +
        bend * sin(angle) +
        plunge * sin(arc) ** 2 +
        6 * sin(eddy) +
        3 * sin(drift);
      // Pitch the body along its flight path through the dip.
      const slope =
        (turn *
          (bend * cos(angle) + 12 * cos(eddy) + plunge * sin(arc) * cos(arc)) +
          duration * 3.54 * cos(drift)) /
        (range + duration * 8.26 * cos(drift) - 12 * turn * cos(phase * turn));
      const size = (far ? 0.52 : 0.82) + hash(id + 13) * (far ? 0.2 : 0.38);
      pen.save();
      pen.globalAlpha =
        ease(Math.min(1, phase * 8, (1 - phase) * 8)) *
        ((far ? 0.63 : 0.94) - night * 0.26);
      pen.translate(x, y);
      const depth = 1 + (far ? 0.08 : 0.22) * sin(arc + 0.61 * hash(id));
      pen.scale(size * direction * depth, size * depth);
      pen.rotate(-0.06 + Math.atan(slope));
      swift(pen, t, id, roll);
      pen.restore();
    }
  }
}

export function birds(
  pen: Brush,
  t: number,
  center: number,
  range: number,
  night: number,
) {
  pen.save();
  pen.fillStyle = "#191832";
  flock(pen, t, center, range, night, true);
  flock(pen, t, center, range, night, false);
  pen.restore();
}
