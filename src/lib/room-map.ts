/** Public drawing vocabulary. Coordinates are integer units on a 1,000-square
 * board at every display size. Never accept arbitrary SVG, CSS or path data. */
export type MapPoint = [number, number];
export const mapTools = {
  arrow: "Arrow", pen: "Draw", ward: "Observer", sentry: "Sentry", rally: "Gather", danger: "Danger",
} as const;
export const mapColors = {
  Gold: "#ffe079", Sky: "#73d9ff", Mint: "#6cf5b7", Coral: "#ff887e", Violet: "#d1b0ff",
} as const;
export type MapMark = {
  kind: keyof typeof mapTools;
  color: keyof typeof mapColors;
  points: MapPoint[];
  note: string;
};
export type RoomMap = { marks: MapMark[] };
export const mapLimits = { marks: 64, note: 80, stroke: 384, total: 7600 } as const;

export function emptyMap(): RoomMap {
  return { marks: [] };
}

function shape(input: unknown, fields: string[]): input is Record<string, unknown> {
  return typeof input === "object" && input !== null && !Array.isArray(input)
    && Object.getPrototypeOf(input) === Object.prototype
    && Object.keys(input).length === fields.length && fields.every(key => Object.hasOwn(input, key));
}

function axis(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 1000;
}

function validNote(note: unknown): note is string {
  // Permit emoji, but reject isolated surrogates, control bytes and bidi overrides.
  return typeof note === "string" && note.length <= mapLimits.note &&
    !/[\p{Cc}\p{Cs}\u2028-\u202e\u2066-\u2069]/u.test(note);
}

export function parseRoomMap(raw: unknown): RoomMap | null {
  if (!shape(raw, ["marks"]) || !Array.isArray(raw.marks) || raw.marks.length > mapLimits.marks) return null;
  let count = 0;
  const map = emptyMap();
  for (const item of raw.marks) {
    if (!shape(item, ["kind", "color", "points", "note"])) return null;
    const { kind, color, points, note } = item;
    if (typeof kind !== "string" || !Object.hasOwn(mapTools, kind)
      || typeof color !== "string" || !Object.hasOwn(mapColors, color)
      || !validNote(note) || !Array.isArray(points)) return null;
    if (kind === "pen" ? points.length < 2 || points.length > mapLimits.stroke
      : points.length !== (kind === "arrow" ? 2 : 1)) return null;
    count += points.length;
    if (count > mapLimits.total) return null;
    const copy: MapPoint[] = [];
    for (const p of points) {
      if (!Array.isArray(p) || p.length !== 2 || !axis(p[0]) || !axis(p[1])) return null;
      const last = copy.at(-1);
      if (last && last[0] === p[0] && last[1] === p[1]) return null;
      copy.push([p[0], p[1]]);
    }
    map.marks.push({ kind: kind as MapMark["kind"], color: color as MapMark["color"], points: copy, note });
  }
  return map;
}

/** Append a drag sample. Thin long strokes uniformly instead of dropping the
 * tail, so the endpoint under the pointer is always the endpoint that saves. */
export function extendMark(mark: MapMark, next: MapPoint, final = false): MapMark {
  const { points, kind } = mark;
  if (kind === "arrow") {
    const start = points[0];
    return { ...mark, points: start[0] === next[0] && start[1] === next[1] ? [start] : [start, next] };
  }
  if (kind !== "pen") return { ...mark, points: [next] };
  const last = points.at(-1)!;
  const dist = Math.hypot(next[0] - last[0], next[1] - last[1]);
  if (!dist || (!final && dist < 4)) return mark;
  if (points.length < mapLimits.stroke) return { ...mark, points: [...points, next] };
  // Keep every other sample, plus both ends. A loop can revisit the previous
  // kept point, so coalesce neighbors after sampling.
  const thinned: MapPoint[] = [];
  for (let i = 0; i < points.length; i += 2) {
    const kept = thinned.at(-1);
    if (!kept || kept[0] !== points[i][0] || kept[1] !== points[i][1]) thinned.push(points[i]);
  }
  const end = thinned.at(-1)!;
  if (end[0] === next[0] && end[1] === next[1]) thinned.push(last);
  return { ...mark, points: [...thinned, next] };
}

function distanceToSegment([x, y]: MapPoint, [a, b]: MapPoint, [u, v]: MapPoint) {
  const dx = u - a, dy = v - b;
  const t = Math.min(1, Math.max(0, ((x - a) * dx + (y - b) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - a - dx * t, y - b - dy * t);
}

/** Equal distances favor the mark drawn last. A tap in open space never
 * silently erases a distant annotation. */
export function nearestMark(marks: readonly MapMark[], point: MapPoint, radius: number): number {
  let index = -1;
  let nearest = radius;
  for (let i = 0; i < marks.length; i++) {
    const { points } = marks[i];
    for (let j = 0; j < points.length; j++) {
      const d = distanceToSegment(point, points[j], points[j + 1] ?? points[j]);
      if (d <= nearest) { index = i; nearest = d; }
    }
  }
  return index;
}
