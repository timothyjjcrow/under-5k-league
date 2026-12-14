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
// The gathering has two much shorter pairs, lit from below by the braziers.
const sashes = [
  [678, 331, -532, 16, -0.78, "#38686e"],
  [1100, 371, 630, 18, -0.73, "#be3a26"],
] as const;
const posts = [
  [126, 341, 431, 18, 0.78, "#385674"],
  [206, 437, 326, 17, 0.81, "#932a42"],
  [972, 198, 150, 9, 0.85, "#4c96ac"],
  [1615, 149, 181, 10, 1, "#b2373d"],
  [838, 261, 56, 6, -0.34, "#ba3444"],
] as const;

const swags = [
  [1064, 222, 1148, 214, 6, "#b33440"],
  [1169, 218, 1251, 220, 6, "#47899d"],
  [1428, 199, 1502, 193, 6, "#b5394b"],
  [1059, 377, 1211, 394, 7, "#3888a1"],
  [1439, 358, 1529, 335, 7, "#ad3445"],
  [1531, 338, 1652, 285, 6, "#327388"],
] as const;

export function flags(
  pen: Brush,
  place: LandscapeName,
  t: number,
  night: number,
) {
  if (place === "relay") return windsock(pen, t);
  if (place === "ridge") return capes(pen, t);
  if (place !== "match" && place !== "arena") return;
  if (place === "arena") {
    for (const [x, y, end, endY, width, base] of swags) {
      pen.save();
      pen.translate(x, y);
      cloth(pen, t + x * 0.009, breeze(t, x), {
        length: end - x,
        slope: (endY - y) / (end - x),
        width,
        base,
        cut: "swag",
        night,
      });
      pen.restore();
    }
  }
  const ribbons = place === "match" ? sashes : posts;
  for (const [x, y, reach, width, slope, base] of ribbons) {
    pen.save();
    pen.translate(x, y);
    pen.scale(Math.sign(reach), 1);
    const wind = breeze(t, x);
    const phase = t + x * 0.009;
    if (place === "match") {
      cloth(pen, phase - 0.56, wind, {
        length: Math.abs(reach) * 0.91,
        width: width * 0.4,
        base: reach < 0 ? "#5a9798" : "#d95b38",
        cut: "ribbon",
        slope: slope + 0.29,
        night,
      });
    }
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
