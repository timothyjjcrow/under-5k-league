import { memo } from "react";
import { mapColors, mapTools, type MapMark, type MapPoint } from "@/lib/room-map";

export type MapTool = MapMark["kind"] | "erase" | "zoom";

const symbols = {
  arrow: "M4 20 20 4M7 4H20V17",
  pen: "M3 18C6 3 11 1 9 11S15 17 19 7M4 22Q12 18 20 21",
  ward: "M1 12Q12 -4 23 12Q12 28 1 12ZM9 12A3 3 0 1 0 15 12A3 3 0 1 0 9 12",
  sentry: "M5 12A7 7 0 1 1 19 12A7 7 0 1 1 5 12M12 1V7M12 17V23M1 12H7M17 12H23M11 12H13",
  rally: "M3 3L9 9M3 9H9V3M21 21L15 15M21 15H15V21M3 21L9 15M3 15H9V21M21 3L15 9M21 9H15V3",
  danger: "M12 2 23 21H1ZM12 9V13M12 17V17.2",
  erase: "M3 14L15 2 22 9 10 21H9ZM8 9L15 16M9 21H22",
  zoom: "M2 10A8 8 0 1 0 18 10A8 8 0 1 0 2 10M16 16L22 22M10 6V14M6 10H14",
};

export function MapSymbol({ kind, size = 18 }: { kind: MapTool; size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
      <path d={symbols[kind]} />
    </svg>
  );
}

export function address([x, y]: MapPoint) {
  return String.fromCharCode(65 + Math.min(7, Math.floor(x / 125))) + (1 + Math.min(7, Math.floor(y / 125)));
}

function arrowTip([x, y]: MapPoint, [u, v]: MapPoint) {
  const angle = Math.atan2(v - y, u - x);
  const d = Math.min(44, Math.hypot(u - x, v - y) * .6);
  const back = (a: number) => [Math.round(u - d * Math.cos(a)), Math.round(v - d * Math.sin(a))].join(",");
  return back(angle - .54) + " " + u + "," + v + " " + back(angle + .54);
}

const clamped = (p: number) => Math.max(22, Math.min(978, p));
const dark = "#081126";

/** Numeric labels match the editable play list. The notes themselves only
 * render below/beside the map, so long calls can't cover another route. */
export const RoomMapMark = memo(function RoomMapMark({ mark, number }: { mark: MapMark; number?: number }) {
  const { points, kind } = mark;
  const ink = mapColors[mark.color];
  const [x, y] = points[0];
  const pin = kind !== "arrow" && kind !== "pen";
  const line = points.map(point => point.join(",")).join(" ");
  const tip = kind === "arrow" && points[1] ? arrowTip(points[0], points[1]) : null;
  const bx = clamped(pin ? x + (x > 934 ? -32 : 32) : x);
  const by = clamped(pin ? y + (y < 66 ? 32 : -32) : y);
  return (
    <g data-map-mark={number} pointerEvents="none" aria-hidden="true" opacity={number ? 1 : .8}>
      {pin ? (
        <g transform={"translate(" + x + " " + y + ")"} color={ink}>
          <circle r="34" fill={dark} stroke={dark} strokeWidth="4" />
          <circle r="30" fill={dark} stroke={ink} strokeWidth="5" />
          <g transform="translate(-19 -19)"><MapSymbol kind={kind} size={38} /></g>
        </g>
      ) : (
        <g fill="none" strokeLinecap="round" strokeLinejoin="round">
          <polyline points={line} stroke={dark} strokeWidth="18" />
          {tip && <polyline points={tip} stroke={dark} strokeWidth="18" />}
          <polyline points={line} stroke={ink} strokeWidth="10" />
          {tip && <polyline points={tip} stroke={ink} strokeWidth="10" />}
          {!number && <circle r="11" cx={x} cy={y} fill={ink} stroke={dark} strokeWidth="4" />}
        </g>
      )}
      {number && (
        <g transform={"translate(" + bx + " " + by + ")"}>
          <circle r="20" fill={ink} stroke={dark} strokeWidth="4" />
          <text textAnchor="middle" y="9" fill={dark} fontSize={number > 9 ? 22 : 26} fontWeight="800">
            {number}
          </text>
        </g>
      )}
    </g>
  );
});

export function markDescription(mark: MapMark) {
  const start = address(mark.points[0]);
  const end = address(mark.points.at(-1)!);
  return mapTools[mark.kind] + " · " + start + (start !== end ? " → " + end : "");
}
