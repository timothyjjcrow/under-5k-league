import { sunlight, weather } from "./weather";
import { travellers } from "./travellers";
import { tides } from "./tides";
import { flags } from "./flags";
import { forge } from "./forge";
import { isles } from "./isles";
import { foliage } from "./foliage";
import { harbor, harborForeground, skyBehindRigging } from "./harbor";
import { beacon } from "./beacon";
import { library, moth } from "./library";
import { summit } from "./summit";
import { grove, trail, heartwood } from "./gardens";
import { mill, bells, relay } from "./wind";
import { kites } from "./kites";
import { narrows } from "./narrows";
import { observatory } from "./observatory";
import { tournament } from "./arena";
import { caravan } from "./caravan";
import { standards } from "./standards";
import { birds, halo, sky } from "./sky";
import { current, falls, mist, reflection, ripples } from "./water";

export type LandscapeName = keyof typeof paintings;
type Brush = CanvasRenderingContext2D;
const { sin, cos, PI } = Math;
const fraction = (n: number) => n - Math.floor(n);
const seed = (i: number) => fraction(sin(i * 137.54) * 3987.123);
const aqua = "#6affff";
const amber = "#ff7a27";

function bridge(pen: Brush, t: number) {
  // Spells travel from opposite ends of the bridge. Offset cast times
  // keep the impacts small and irregular, with a short trail and sparks.
  for (let i = 0; i < 4; i++) {
    const cycle = t / (4.1 + i * 0.39) + i * 0.637 + 0.31 * sin(t * 0.181 + i);
    if (seed(Math.floor(cycle) + i * 151) > 0.85) continue;
    const p = fraction(cycle) * 2.35;
    if (p > 1.35) continue;
    const side = i % 2 ? -1 : 1;
    const color = side < 0 ? aqua : amber;
    const hit = 1046 + 60 * (seed(17 * i + Math.floor(cycle)) - 0.5);
    const length = 155 + seed(i + 4) * 37;
    const height = 19 + seed(i + 9 + Math.floor(cycle)) * 54;
    for (let j = 0; j <= 18; j++) {
      const f = p - j / 96;
      if (f < 0 || f > 1) continue;
      const x = hit + side * length * (1 - f);
      const y = 347 + 8 * (1 - f) - 4 * height * f * (1 - f);
      pen.globalAlpha = (1 - j / 19) ** 2 * 0.88;
      pen.fillStyle = color;
      pen.fillRect(x, y, 3, 1.6);
      if (j === 0) halo(pen, x, y, 9, color);
    }
    if (p >= 1) {
      const age = (p - 1) / 0.35;
      pen.globalAlpha = 0.85 * (1 - age);
      halo(pen, hit, 347, 12 + age * 39, color);
      // A broken echo on the water below the arch.
      pen.save();
      pen.translate(1040 + (hit - 1046) * 0.37, 374);
      pen.scale(1, 0.22);
      pen.globalAlpha *= 0.48;
      halo(pen, 0, 0, 16 + 10 * age, color);
      pen.restore();
      for (let k = 0; k < 12; k++) {
        pen.fillStyle = color;
        pen.fillRect(
          hit + (seed(k) - 0.5) * age * 77,
          347 - 75 * seed(k + 20) * age + 39 * age * age,
          2,
          3,
        );
      }
    }
  }
}

function valley(pen: Brush, t: number, night: number) {
  sky(pen, t, 1110, 99, night, 46);
  birds(pen, t, 1060, 649, night);
  standards(pen, t, night);
  mist(pen, t, 772, 290, 298);
  mist(pen, t, 1223, 458, 396);
  pen.globalCompositeOperation = "lighter";
  for (const x of [889, 1211]) {
    pen.globalAlpha = 0.5 + 0.14 * sin(t * 5 + x) + 0.08 * sin(t * 12.3);
    halo(pen, x, 350, 27, amber);
  }
  current(pen, t, "upstream", night);
  current(pen, t, "valley", night);
  bridge(pen, t);
}

function guardians(pen: Brush, t: number) {
  falls(pen, t, 697, 431, 135, 14, 17);
  falls(pen, t, 1096, 454, 110, 11, -20);
  mist(pen, t, 930, 549, 570);
  // The wind tugs scraps of dyed silk into the ravine from both sides.
  for (const left of [true, false]) {
    const side = left ? 1 : -1;
    const x = left ? 718 : 1129;
    const y = left ? 174 : 168;
    const breath =
      0.5 + 0.5 * cos(t * (1.03 + side * 0.09) + side + 1.2 * sin(t * 0.23));
    pen.save();
    pen.globalAlpha = 0.36 + 0.46 * breath;
    halo(pen, x, y, 52 + 13 * breath, left ? "#31d6e5" : "#ff712a");
    halo(pen, x, y, 26, left ? "#cbfffb" : "#fffaa4");
    pen.restore();
    // The eddy below each guardian lifts one group of threads at a
    // time. A new drift starts only after the old thread has faded.
    const updraft = 0.64 + 0.22 * sin(t * 0.49 + side) + 0.12 * cos(t * 0.82);
    for (let i = 1; i <= 22; i++) {
      const cycle =
        (t + 0.74 * sin(t * 0.67 + side)) * (0.07 + seed(i + x) * 0.096) +
        seed(i + x);
      const f = fraction(cycle);
      const id = x + i + 29 * Math.floor(cycle);
      const phase = t * (1.3 + 0.85 * seed(id + 15)) + id;
      const lift = sin(PI * f);
      const drift =
        290 * f - 102 + 98 * (seed(id + 77) - 0.5) + 47 * cos(phase * 0.67);
      const u = x + side * (drift + lift * 55 * (updraft - 0.5));
      const v =
        341 +
        74 * seed(id + 31) -
        f * (276 + 129 * seed(id + 81)) +
        20 * sin(phase);
      pen.save();
      pen.translate(u, v);
      pen.rotate(-side * 0.55 + sin(phase) * 1.12);
      pen.scale(0.72 + seed(id), 1.3 * cos(phase * 1.6));
      pen.globalAlpha = (0.36 + 0.61 * updraft) * lift;
      pen.fillStyle = left
        ? i % 3
          ? "#297479"
          : "#65e1d0"
        : i % 3
          ? "#ba3822"
          : "#f69034";
      pen.beginPath();
      pen.moveTo(-5, 1);
      pen.quadraticCurveTo(-1, -4, 6, 0);
      pen.lineTo(2, 2);
      pen.fill();
      pen.restore();
    }
  }
}

function landing(pen: Brush, t: number) {
  sky(pen, t, 1134, 127, 1, 39);
  falls(pen, t, 1168, 219, 159, 31, -31);
  mist(pen, t, 965, 398, 340);
  mist(pen, t, 1135, 380, 164);
  pen.globalCompositeOperation = "lighter";
  // A faint curtain of light follows the painted fold of the aurora.
  // Paint the same narrow gradient under a different transform per stroke.
  const band = pen.createLinearGradient(0, -1, 0, 0);
  band.addColorStop(0, "#51aacc00");
  band.addColorStop(0.9, "#5cffbd");
  band.addColorStop(1, "#57dba500");
  pen.fillStyle = band;
  // Follow the S-shaped band above the lake. Uneven overlapping strokes
  // avoid regular stripes and keep the two bright folds softly moving.
  for (let i = 0; i < 74; i++) {
    const u = (i + seed(i)) / 74;
    const fold = u * 6.4 + 0.28 * sin(t * 0.24) + 0.17 * cos(t * 0.43);
    const x = 421 + 410 * u + 106 * sin(fold) + 8 * cos(23 * u - t * 0.38);
    const y = 164 - 161 * u + 7 * sin(12 * u - t * 0.29);
    const height = 63 + 23 * sin(u * 17 + t * 0.42) + 18 * seed(i + 17);
    const width = 11 + 22 * seed(i + 1);
    pen.save();
    pen.globalAlpha =
      sin(PI * u) *
      (0.034 + 0.021 * cos(25 * u - t * 0.73) + 0.018 * seed(i + 3));
    pen.transform(1, 0, -21 - 9 * cos(fold + 0.49), height, x, y);
    pen.fillRect(-width * 0.5, -1, width, 1);
    pen.restore();
  }
  for (const [x, y, radius, color] of [
    [935, 379, 26, "#ffb13f"],
    [1162, 379, 27, "#ffb83f"],
    [1299, 330, 59, "#ff531e"],
    [1411, 337, 73, "#ff902b"],
    [1541, 352, 43, "#ff992a"],
  ] as const) {
    pen.globalAlpha = 0.31 + 0.1 * cos(x + t * 3.1) + 0.04 * sin(t * 6.8);
    halo(pen, x, y, radius, color);
    reflection(pen, t, x - 2, 467, 0.5 * radius, x > 1500 ? 68 : 108, color);
  }
  // Short paired firefly flashes. Their paths meander independently
  // along the shore and the glow contracts as each light goes out.
  for (let i = 1; i <= 33; i++) {
    const drift = t * (0.29 + 0.24 * seed(i * 7)) + i;
    const x = 603 + seed(i) * 968 + 52 * sin(drift) + 9 * cos(drift * 3.25);
    const y =
      319 + seed(i + 65) * 106 + 17 * cos(drift * 1.63) + 8 * sin(drift * 2.74);
    const cycle = t * (0.104 + 0.084 * seed(i + 44)) + seed(i + 113);
    const f = fraction(cycle);
    const echo = 0.23 + 0.1 * seed(i + 37 * Math.floor(cycle));
    const glow = Math.max(
      0,
      1 - Math.abs(f - 0.18) * 6,
      0.76 - Math.abs(f - 0.18 - echo) * 6,
    );
    if (!glow) continue;
    pen.globalAlpha = glow * glow * (3 - 2 * glow);
    halo(pen, x, y, 3 + 3.5 * glow, "#fff781");
  }
  ripples(pen, t);
}

function crossing(pen: Brush, t: number) {
  pen.save();
  pen.translate(0, 43);
  birds(pen, t, 1100, 588, 0);
  pen.restore();
  falls(pen, t, 451, 255, 80, 7, 10);
  falls(pen, t, 802, 223, 51, 4, 3);
  falls(pen, t, 753, 402, 86, 8, 5);
  falls(pen, t, 1407, 378, 153, 11, -19);
  mist(pen, t, 730, 239, 373);
  mist(pen, t, 1380, 511, 445);
  current(pen, t, "crossing");
  caravan(pen, t);
  // A breeze out of the flowering canopy carries petals in small waves.
  // The nearer petals catch more of the gust and briefly show their backs.
  const gust = 0.65 * sin(t * 0.37) + 0.35 * sin(t * 0.82);
  for (let i = 1; i <= 45; i++) {
    const cycle = (t + gust) * (0.047 + 0.043 * seed(i + 371)) + seed(i);
    const u = fraction(cycle);
    const id = i + 47 * Math.floor(cycle);
    const depth = seed(id + 34);
    const phase = id + t * (1.23 + seed(id + 11)) + 0.56 * gust;
    const flutter = cos(phase * 1.39);
    const size = 2 + 4.8 * depth;
    pen.save();
    pen.translate(
      241 +
        414 * seed(id + 12) +
        u * (874 + 163 * depth) +
        (22 + depth * 29) * cos(phase * 0.69),
      u * (378 + 311 * seed(id + 9)) +
        (24 + 26 * depth) * sin(phase * 0.85) -
        gust * depth * 46,
    );
    pen.globalAlpha = Math.min(0.58 + depth * 0.4, u * 8, 6 * (1 - u));
    pen.rotate(phase + 0.6 * sin(phase));
    pen.scale(size * flutter, size);
    pen.fillStyle = i % 3 ? (flutter > 0 ? "#d95766" : "#f3888c") : "#ffe0ca";
    pen.beginPath();
    pen.moveTo(0, 1);
    pen.bezierCurveTo(-1, -0.1, -0.46, -1.36, 0, -0.77);
    pen.bezierCurveTo(0.54, -1.27, 0.83, -0.16, 0, 1);
    pen.fill();
    pen.restore();
  }
}

function draftHall(pen: Brush, t: number) {
  pen.globalCompositeOperation = "lighter";
  const flicker = sin(t * 1.2 + 0.62 * cos(t * 0.71));
  pen.globalAlpha =
    0.225 + 0.065 * cos(t * 2.55 + flicker) + 0.04 * sin(t * 5.7);
  halo(pen, 1300 + 15 * flicker, 226 - 13 * flicker, 226, "#ff9e25");
  pen.globalAlpha *= 0.43;
  halo(pen, 1130, 437, 446, "#ffa243");
  // Draw each plume as a single, translucent brushstroke. Small curls
  // travel upward and widen as the steam catches the draft by the window.
  const steam = pen.createLinearGradient(0, 319, 0, 174);
  steam.addColorStop(0, "#ffebce00");
  steam.addColorStop(0.09, "#ffebce32");
  steam.addColorStop(0.35, "#fffaec20");
  steam.addColorStop(1, "#fffaec00");
  pen.fillStyle = steam;
  const breeze = 24 * sin(t * 0.31) - 16 * cos(t * 0.58);
  for (let strand = 0; strand < 3; strand++) {
    pen.globalAlpha = 0.74 + 0.23 * sin(t * 1.1 + strand * 3);
    pen.beginPath();
    for (let j = 0; j <= 72; j++) {
      const u = 1 - Math.abs(j - 36) / 36;
      const phase =
        u * 9 - t * 1.55 + strand * 1.87 + 0.87 * sin(t * 0.51 + u * 3);
      const x =
        1468 +
        15 * strand +
        u * (27 * sin(phase) + 16 * cos(u * 5 - t * 1.34) - 18 + breeze);
      const width = (0.9 + u * 6) * (1 + 0.56 * cos(phase * 1.65));
      pen.lineTo(x + (j < 36 ? -width : width), 319 - u * 145);
    }
    pen.fill();
  }
  pen.fillStyle = "#ffdc9a";
  for (let i = 1; i <= 53; i++) {
    const cycle = t * (0.022 + 0.036 * seed(i + 4)) + seed(i);
    const f = fraction(cycle);
    const id = i + 59 * Math.floor(cycle);
    const depth = seed(id + 37);
    const size = 0.86 + 1.77 * depth;
    const phase = id + t * (0.47 + 0.37 * depth);
    pen.globalAlpha =
      sin(f * PI) ** 2 * (0.31 + 0.23 * depth + 0.21 * sin(phase * 1.71));
    pen.fillRect(
      580 + 963 * seed(id + 39) + 22 * cos(phase) + breeze * f,
      305 - 271 * f + 13 * sin(phase * 1.39),
      size,
      size,
    );
  }
  moth(pen, t, 1300, 214);
}

function ridge(pen: Brush, t: number) {
  mist(pen, t, 880, 360, 531);
  kites(pen, t);
}
function orchard(pen: Brush, t: number) {
  mist(pen, t, 727, 376, 448);
  reflection(pen, t, 1265, 467, 57, 90, "#ffe792");
  reflection(pen, t, 1326, 473, 48, 91, "#ffc762");
  narrows(pen, t);
}

// The renderer and the painting share coordinates. A narrow portrait crop
// often needs a different anchor from the one used by a wide header.
function painting(
  title: string,
  section: string,
  file: string,
  paint: (pen: Brush, t: number, night: number) => void,
  position: string,
  portrait: string,
) {
  return { title, section, file, paint, position, portrait };
}

export const paintings = {
  home: painting(
    "Stone River",
    "Home",
    "stone-river",
    valley,
    "59% 12%",
    "63% 12%",
  ),
  ridge: painting(
    "Kite Ridge",
    "Players",
    "ridge",
    ridge,
    "72% 45%",
    "77% 45%",
  ),
  crossing: painting(
    "The Red Pass",
    "Schedule",
    "red-pass",
    crossing,
    "68% 40%",
    "68% 40%",
  ),
  match: painting(
    "The Guardians",
    "Matches",
    "guardians",
    guardians,
    "51.5% 15%",
    "39.5% 15%",
  ),
  arena: painting(
    "Sunwing Arena",
    "Team profiles",
    "sunwing",
    tournament,
    "69% 0%",
    "90% 0%",
  ),
  orchard: painting(
    "Amber Narrows",
    "Pick’em",
    "orchard",
    orchard,
    "71% 52%",
    "59% 52%",
  ),
  draft: painting(
    "The Council Table",
    "Draft room",
    "council",
    draftHall,
    "71% 39%",
    "77% 39%",
  ),
  inhouse: painting(
    "Moonlit Landing",
    "Inhouse",
    "landing",
    landing,
    "67% 28%",
    "67% 28%",
  ),
  harbor: painting(
    "Fleet Harbor",
    "Teams",
    "harbor",
    harbor,
    "70% 56%",
    "74% 56%",
  ),
  grove: painting(
    "Springwater Court",
    "Player profiles",
    "grove",
    grove,
    "71% 44%",
    "75.5% 44%",
  ),
  mill: painting(
    "Windmill Field",
    "Scrims",
    "mill",
    mill,
    "70% 43%",
    "74% 43%",
  ),
  relay: painting(
    "Cloud Post",
    "Standins",
    "relay",
    relay,
    "68% 39%",
    "70.5% 39%",
  ),
  isles: painting(
    "Sky Gardens",
    "Fantasy",
    "isles",
    isles,
    "74% 38%",
    "78% 38%",
  ),
  beacon: painting(
    "The Signal Tower",
    "News",
    "beacon",
    beacon,
    "74% 36%",
    "78% 36%",
  ),
  forge: painting(
    "The Ember Forge",
    "Hero stats",
    "forge",
    forge,
    "73% 44%",
    "77% 44%",
  ),
  library: painting(
    "Golden Ledger",
    "Records",
    "library",
    library,
    "71% 83%",
    "75% 83%",
  ),
  heartwood: painting(
    "Heartwood",
    "Seasons",
    "heartwood",
    heartwood,
    "73% 38%",
    "78% 38%",
  ),
  summit: painting(
    "Victory Peak",
    "Hall of Fame",
    "summit",
    summit,
    "72% 52%",
    "75.5% 52%",
  ),
  trail: painting(
    "Wayfarer’s Gate",
    "League guide",
    "trail",
    trail,
    "72% 42%",
    "76.5% 42%",
  ),
  bells: painting("Rain Bell", "Rules", "bells", bells, "73% 52%", "77.5% 52%"),
  archive: painting(
    "Winter Observatory",
    "Leaders",
    "archive",
    observatory,
    "69% 38%",
    "73% 38%",
  ),
};

export function paintScene(
  pen: Brush,
  place: LandscapeName,
  t: number,
  night: number,
  teamHue?: number,
) {
  pen.save();
  if (place === "harbor") skyBehindRigging(pen);
  weather(pen, place, t, night);
  pen.restore();
  pen.save();
  sunlight(pen, place, t);
  pen.restore();
  pen.save();
  tides(pen, place, t, night);
  pen.restore();
  pen.save();
  paintings[place].paint(pen, t, night);
  pen.restore();
  pen.save();
  travellers(pen, place, t, night, teamHue);
  pen.restore();
  pen.save();
  if (place === "harbor") harborForeground(pen, t);
  flags(pen, place, t, night, teamHue);
  pen.restore();
  pen.save();
  foliage(pen, place, t, night);
  pen.restore();
}
