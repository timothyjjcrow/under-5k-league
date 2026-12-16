import { describe, expect, it } from "vitest";
import { emptyMap, extendMark, mapLimits, mapTools, nearestMark, parseRoomMap, type MapMark, type MapPoint } from "./room-map";

const pin: MapMark = { kind: "ward", color: "Gold", points: [[150, 300]], note: "Watch the rune 👀" };
const arrow: MapMark = { kind: "arrow", color: "Mint", points: [[250, 550], [500, 550]], note: "" };
const line: MapMark = { kind: "pen", color: "Coral", points: [[0, 0], [10, 500], [10, 1000]], note: "Block this path" };

describe("private map format", () => {
  it("accepts a fresh board and copies the full ordered drawing", () => {
    expect(parseRoomMap(emptyMap())).toEqual({ marks: [] });
    const marks = [pin, arrow, line, ...(["sentry", "rally", "danger"] as const).map(kind => ({ ...pin, kind }))];
    expect(new Set(marks.map(m => m.kind))).toEqual(new Set(Object.keys(mapTools)));
    const parsed = parseRoomMap({ marks })!;
    expect(parsed).toEqual({ marks });
    expect(parsed.marks[0]).not.toBe(pin);
    expect(parsed.marks[0].points[0]).not.toBe(pin.points[0]);
  });

  it("requires the exact schema for the board, every mark and every coordinate", () => {
    for (const raw of [null, {}, [], 0, { marks: {} }, { marks: [], owner: "elsewhere" },
      { marks: new Array(1) }, { marks: [pin, null] }, { marks: [{ ...pin, html: "" }] },
      { marks: [{ kind: "ward", color: "Gold", points: [[2, 2]] }] },
      JSON.parse('{"marks":[],"__proto__":{}}')]) {
      expect(parseRoomMap(raw)).toBeNull();
    }
    for (const kind of ["constructor", "valueOf", "__proto__", "erase", "zoom", "url(x)", 2, {}, null]) {
      expect(parseRoomMap({ marks: [{ ...pin, kind }] })).toBeNull();
      expect(parseRoomMap({ marks: [{ ...pin, color: kind }] })).toBeNull();
    }
    for (const points of [null, [], [[2]], [[3, 1, 2]], [[null, null]], [["1", 1]], [[0, -1]],
      [[1001, 2]], [[4, NaN]], [[Infinity, 3]], [[1.2, 3]], [[2, 5], [10, 10]]]) {
      expect(parseRoomMap({ marks: [{ ...pin, points }] })).toBeNull();
    }
    for (const note of ["x".repeat(81), 9, null, "x\ny", "hi\u0000", "hello\u202ex", "\ud800"]) {
      expect(parseRoomMap({ marks: [{ ...pin, note }] })).toBeNull();
    }
    expect(parseRoomMap({ marks: [{ ...arrow, points: line.points }] })).toBeNull();
    for (const m of [line, arrow]) {
      expect(parseRoomMap({ marks: [{ ...m, points: pin.points }] })).toBeNull();
      expect(parseRoomMap({ marks: [{ ...m, points: [[2, 2], [2, 2]] }] })).toBeNull();
    }
  });

  it("rejects oversized strokes and boards, keeping even maximum-width notes within the payload limit", () => {
    const stroke = (n: number) => ({ ...line, note: "漢".repeat(mapLimits.note),
      points: Array.from({ length: n }, (_, i) => [1000, i % 2 ? 999 : 1000]) });
    expect(parseRoomMap({ marks: [stroke(mapLimits.stroke + 1)] })).toBeNull();
    expect(parseRoomMap({ marks: Array(mapLimits.marks + 1).fill(pin) })).toBeNull();
    const per = Math.floor(mapLimits.total / mapLimits.marks);
    const marks = Array.from({ length: mapLimits.marks }, (_, i) => stroke(per + Number(i < mapLimits.total % mapLimits.marks)));
    expect(parseRoomMap({ marks })?.marks).toHaveLength(mapLimits.marks);
    expect(Buffer.byteLength(JSON.stringify({ marks }))).toBeLessThan(128 * 1024);
    marks[marks.length - 1] = stroke(per + 1);
    expect(parseRoomMap({ marks })).toBeNull();
  });
});

describe("map pointer and keyboard geometry", () => {
  it("keeps the start of each route, moves pins and follows the pointer at the end", () => {
    expect(extendMark(pin, [3, 4]).points).toEqual([[3, 4]]);
    expect(extendMark(arrow, [425, 425]).points).toEqual([[250, 550], [425, 425]]);
    expect(extendMark(arrow, [250, 550]).points).toHaveLength(1);
    expect(extendMark(line, [11, 1000])).toBe(line);
    expect(extendMark(line, [11, 1000], true).points.at(-1)).toEqual([11, 1000]);
    expect(extendMark(line, [10, 1000], true)).toBe(line);
  });

  it("keeps long and looping drags valid after thinning", () => {
    for (const period of [2, 4, 997]) {
      let result: MapMark = { ...line, points: [[0, 0]] };
      for (let i = 1; i <= 2000; i++) {
        const point: MapPoint = [i % period, i % 2 ? 20 : 0];
        result = extendMark(result, point);
        if (i % 127 === 0) {
          expect(result.points[0]).toEqual([0, 0]);
          expect(result.points.at(-1)).toEqual(point);
          expect(result.points.length).toBeLessThanOrEqual(mapLimits.stroke);
          expect(parseRoomMap({ marks: [result] })).not.toBeNull();
        }
      }
    }
  });

  it("erases near paths and pins, respects finite endpoints and prefers the topmost equal hit", () => {
    const marks = [line, arrow, pin, { ...pin, color: "Sky" } as MapMark];
    expect(nearestMark(marks, [0, 720], 20)).toBe(0);
    expect(nearestMark(marks, [408, 550], 2)).toBe(1);
    expect(nearestMark(marks, [156, 291], 15)).toBe(3);
    expect(nearestMark(marks, [544, 550], 12)).toBe(-1);
    expect(nearestMark([], [0, 0], 20)).toBe(-1);
  });
});
