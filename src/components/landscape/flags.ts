import type { LandscapeName } from "./scene";
import { cloth } from "./standards";
import { breeze } from "./weather";

type Brush = CanvasRenderingContext2D;

// The open hoop hangs from a bridle on the dock, in the same breeze
// that carries the distant balloons leftwards.
function windsock(pen: Brush, t: number) {
  const wind = breeze(t, 1485);
  const swing = 0.17 + 0.12 * Math.sin(t * 1.38) - 0.12 * wind;
  pen.save();
  pen.translate(1485, 227);
  pen.fillStyle = "#6d4336";
  pen.fillRect(-1.7, -6, 3.4, 110);
  pen.fillStyle = "#e3a568";
  pen.fillRect(-1.7, -6, 1, 103);
  pen.beginPath();
  pen.arc(0, -7, 3.2, 0, Math.PI * 2);
  pen.fill();
  pen.scale(-1, 1);
  pen.rotate(swing);
  pen.lineWidth = 1.2;
  pen.strokeStyle = "#754446";
  pen.beginPath();
  pen.moveTo(22, -14);
  pen.lineTo(0, 0);
  pen.lineTo(22, 14);
  pen.stroke();
  pen.translate(22, 0);
  cloth(pen, t, wind, {
    length: 105,
    width: 14,
    base: "#d84425",
    cut: "windsock",
    slope: 0,
  });
  pen.beginPath();
  pen.ellipse(0, 0, 3.4, 14, 0, 0, 2 * Math.PI);
  pen.fillStyle = "#85342b";
  pen.fill();
  pen.strokeStyle = "#ffd288";
  pen.stroke();
  pen.restore();
}

function capes(pen: Brush, t: number) {
  // Each mount sits on a painted shoulder, beneath the head silhouette.
  const walkers = [
    [1294, 389],
    [1342, 384],
    [1393, 379],
    [1442, 377],
    [1502, 374],
  ];
  for (const [i, [x, y]] of walkers.entries()) {
    pen.save();
    pen.translate(x, y);
    cloth(pen, t - 0.43 * i, breeze(t, x), {
      length: 37 - i,
      width: 8.8,
      base: i % 2 ? "#214e8b" : "#d44020",
      cut: "cape",
      slope: 0.48,
    });
    pen.restore();
  }
}

// Strands lift off the folds of the heavy stone guardians' painted sashes.
const sashes = [
  [678, 331, -532, 16, -0.78, "#38686e"],
  [1100, 371, 630, 18, -0.73, "#be3a26"],
] as const;

// Tower caps in the west gate and the smaller parapets behind the stands.
// Each flag is attached at two points to a gilded mast. The taller flag's
// heavier fabric takes longer to unfold as the gust crosses the arena.
const towers = [
  [953, 184, 144, 32],
  [859, 217, 59, 14],
  [1116, 223, 72, 15],
  [1245, 207, 44, 10],
  [1608, 206, 52, 12],
] as const;
const swags = [
  [1040, 287, 1118, 282],
  [1118, 282, 1225, 280],
  [1225, 280, 1338, 279],
  [1512, 282, 1600, 286],
] as const;

function arenaFlags(pen: Brush, t: number, hue: number) {
  const silk = "hsl(" + hue + " 66% 38%)";
  for (const [x, y, length, width] of towers) {
    const height = width * 2.35;
    const rod = width * 0.14;
    pen.save();
    pen.translate(x, y - height);
    // A warm layer of haze remains between us and the far battlements.
    if (length < 80) pen.globalAlpha = 0.86;
    cloth(pen, t - x * 0.003, breeze(t, x), {
      length, width, base: silk, cut: "banner", slope: 0.22,
    });
    pen.fillStyle = "#392535";
    pen.fillRect(-rod * 0.5, -width * 1.23, rod, height + width * 1.23);
    pen.fillStyle = "#f5aa57";
    pen.fillRect(rod * 0.12, -width * 1.23, rod * 0.38, height + width * 1.23);
    for (const tie of [-0.91, 0.91])
      pen.fillRect(-rod, width * tie, rod * 2, rod * 0.68);
    pen.translate(0, -width * 1.25);
    pen.beginPath();
    pen.moveTo(0, -rod * 2.2);
    pen.lineTo(rod, 0);
    pen.lineTo(0, rod);
    pen.lineTo(-rod, 0);
    pen.closePath();
    pen.fillStyle = "#ffcc73";
    pen.fill();
    pen.strokeStyle = "#723333";
    pen.lineWidth = rod * 0.27;
    pen.stroke();
    pen.restore();
  }
  for (const [x, y, end, endY] of swags) {
    pen.save();
    pen.translate(x, y);
    pen.globalAlpha = 0.82;
    cloth(pen, t - x * 0.003, breeze(t, x), {
      length: end - x,
      slope: (endY - y) / (end - x),
      width: 6,
      base: silk,
      cut: "swag",
    });
    pen.restore();
  }
}

export function flags(
  pen: Brush,
  place: LandscapeName,
  t: number,
  night: number,
  teamHue = 355,
) {
  if (place === "relay") return windsock(pen, t);
  if (place === "ridge") return capes(pen, t);
  if (place === "arena") return arenaFlags(pen, t, teamHue);
  if (place !== "match") return;
  for (const [x, y, reach, width, slope, base] of sashes) {
    pen.save();
    pen.translate(x, y);
    pen.scale(Math.sign(reach), 1);
    const wind = breeze(t, x);
    const phase = t + x * 0.009;
    cloth(pen, phase - 0.56, wind, {
      length: Math.abs(reach) * 0.91,
      width: width * 0.4,
      base: reach < 0 ? "#5a9798" : "#d95b38",
      cut: "ribbon",
      slope: slope + 0.29,
      night,
    });
    cloth(pen, phase, wind, {
      length: Math.abs(reach),
      width,
      base,
      cut: "ribbon",
      slope,
      night,
    });
    pen.restore();
  }
}
