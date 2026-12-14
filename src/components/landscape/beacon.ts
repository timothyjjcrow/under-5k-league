import { birds, halo } from "./sky";
import { mist } from "./water";

type Brush = CanvasRenderingContext2D;
const { sin, cos } = Math;
const seed = (n: number) => {
  const v = 17451.351 * sin(n * 17.73);
  return v - Math.floor(v);
};

// Project the rotating lantern into the plane of the headland. The cone
// shortens and broadens towards the viewer. A warm afterglow takes its
// place as the lens turns away behind the stonework.
function lens(pen: Brush, t: number) {
  const angle = 0.354 * t - 1.34 + 0.021 * sin(t * 0.71);
  const side = sin(angle);
  const depth = cos(angle);
  const flare = Math.max(0, depth) ** 9;
  const visible = Math.min(1, Math.max(0, 1 + 1.35 * depth));
  const glow = 0.68 + 0.05 * sin(t * 1.7) + 0.035 * sin(t * 3.7);

  pen.save();
  pen.translate(1327 + 12 * side, 213);
  pen.globalCompositeOperation = "lighter";
  const reach = 812 * side * (1 + 0.3 * depth);
  if (Math.abs(reach) > 1 && visible > 0) {
    const end = 68 * depth + side * 13;
    const light = pen.createLinearGradient(0, 0, reach, end);
    light.addColorStop(0, "#ffce76");
    light.addColorStop(0.27, "#ffbb72bd");
    light.addColorStop(0.75, "#ffaf9944");
    light.addColorStop(1, "#ffad9300");
    pen.fillStyle = light;
    // Stagger the edges a little as sea mist drifts across the beam.
    for (let i = 0; i < 7; i++) {
      const width = (64 + 41 * depth) * (0.65 + i * 0.106);
      const shift = 3 * sin(i * 4.3 + t * 0.74);
      pen.globalAlpha = 0.063 * visible * Math.min(1, Math.abs(side) * 3.5);
      pen.beginPath();
      pen.moveTo(0, -7);
      pen.lineTo(reach, end - width + shift);
      pen.lineTo(reach, end + width + shift);
      pen.lineTo(0, 8);
      pen.fill();
    }
  }
  pen.globalAlpha = glow * (0.43 + 0.38 * visible);
  halo(pen, 0, 0, 51 + 82 * flare, "#ff9a36");
  pen.globalAlpha = 0.32 * visible + 0.56 * flare;
  halo(pen, 0, 0, 22 + 25 * flare, "#ffe79a");
  pen.restore();
}

// A new wave breaks just before the last veil of spray has settled. Keep
// the small spindrift separate from the heavier water on its way back down.
function breaker(pen: Brush, t: number, x: number, y: number, height: number) {
  const tide = t * (0.23 + seed(x) * 0.086) + 0.08 * sin(t * 0.39) + x;
  const surge = Math.floor(tide);
  pen.save();
  pen.fillStyle = "#fff3d8";
  for (let lap = surge - 1; lap <= surge; lap++) {
    const age = tide - lap;
    const crest = height * (0.64 + 0.44 * seed(lap));
    for (let i = 0; i < 52; i++) {
      const key = lap * 67 + i;
      const u = (age - 0.31 * seed(key)) / (0.56 + 0.31 * seed(key + 2));
      if (u <= 0 || u >= 1) continue;
      const lift = 4 * u * (1 - u);
      const size = 0.9 + 2.7 * seed(key + 43);
      const dy = crest * (0.12 + 0.88 * seed(key + 15));
      const dx = (0.1 + seed(key + 20)) * height;
      const px = x + 51 * (seed(key + 3) - 0.5) + dx * u;
      const py = y - lift * dy;
      const streak = (1 - 2 * u) * 0.15 * dy;
      pen.globalAlpha = lift * (0.89 - 0.34 * u);
      pen.beginPath();
      pen.moveTo(px - size, py + streak);
      pen.lineTo(px, py - size);
      pen.lineTo(px + 0.036 * dx, py - streak);
      pen.lineTo(px + 0.41 * size, py + size);
      pen.fill();
    }
  }
  pen.restore();
}

export function beacon(pen: Brush, t: number) {
  mist(pen, t, 700, 432, 688);
  mist(pen, t, 1160, 467, 249);
  breaker(pen, t, 1029, 496, 89);
  breaker(pen, t - 0.53, 1193, 525, 122);
  breaker(pen, t - 1.36, 1313, 562, 57);
  lens(pen, t);
  pen.save();
  pen.translate(0, 75);
  birds(pen, t + 6.4, 1024, 967, 0.16);
  pen.restore();
}
