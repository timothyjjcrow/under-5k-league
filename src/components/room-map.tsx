"use client";

import { useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import {
  emptyMap, extendMark, mapColors, mapLimits, mapTools, nearestMark, parseRoomMap,
  type MapMark, type MapPoint, type RoomMap,
} from "@/lib/room-map";
import { RoomMapField } from "./room-map-field";
import { address, MapSymbol, markDescription, RoomMapMark, type MapTool } from "./room-map-marks";
import { buttonClasses } from "./ui";

const tools = { ...mapTools, erase: "Erase", zoom: "Zoom" };
const hints = {
  arrow: "Drag from the starting point toward the destination.",
  pen: "Drag to sketch a route or circle an area.",
  ward: "Tap to place an observer ward.",
  sentry: "Tap to place a sentry ward.",
  rally: "Tap where everyone should gather.",
  danger: "Tap to flag an area to avoid.",
  erase: "Tap a mark to remove it.",
  zoom: "Tap where you want a closer look.",
};
const defaultInk: Record<MapMark["kind"], MapMark["color"]> = {
  arrow: "Gold", pen: "Gold", ward: "Gold", sentry: "Sky", rally: "Mint", danger: "Coral",
};
const action = buttonClasses("secondary", "sm", "min-h-11");
const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, Math.round(n)));

function Grid() {
  return (
    <g pointerEvents="none" aria-hidden="true" fill="#fff" fontWeight="700" fontSize="28"
      textAnchor="middle" paintOrder="stroke" stroke="#0e1b2b" strokeWidth="6">
      {Array.from({ length: 8 }, (_, i) => (
        <g key={i}>
          {i > 0 && <path strokeDasharray="8 8" stroke="#fff" opacity=".45" strokeWidth="2" fill="none"
            d={"M" + (i * 125) + " 0v1000M0 " + (i * 125) + "h1000"} />}
          <text x={i * 125 + 62} y="32">{String.fromCharCode(65 + i)}</text>
          <text x="18" y={i * 125 + 71}>{i + 1}</text>
        </g>
      ))}
    </g>
  );
}

type Gesture = {
  mark: MapMark;
  pointer: number | null;
  base: string;
};

type History = {
  key: string; undo: RoomMap[]; redo: RoomMap[]; editing?: number;
};

export function RoomMapEditor({ value, onChange }: { value: RoomMap; onChange: (next: RoomMap) => void }) {
  const help = useId();
  const keys = useId();
  const [tool, setTool] = useState<MapTool>("arrow");
  const [color, setColor] = useState<MapMark["color"]>("Gold");
  const [grid, setGrid] = useState(false);
  const [cursor, setCursor] = useState<MapPoint>([500, 500]);
  const [focus, setFocus] = useState<MapPoint | null>(null);
  const [keyboard, setKeyboard] = useState(false);
  const [message, announce] = useState("");
  const [confirmClear, setConfirmClear] = useState<string | null>(null);
  const [history, setHistory] = useState<History | null>(null);
  const [preview, setPreview] = useState<Gesture | null>(null);
  // Several pointer events can arrive before the next paint. Keep their raw
  // samples here. Only a finished mark goes to the parent and its autosave.
  const gesture = useRef<Gesture | null>(null);
  const key = useMemo(() => JSON.stringify(value), [value]);
  const { marks } = value;
  // A teammate's edit invalidates this tab's previous undo chain and any
  // in-progress gesture. A save acknowledgement with identical data doesn't.
  const steps: History = history?.key === key ? history : { key, undo: [], redo: [] };
  const frame = focus ? 500 : 1000;
  const [left, top] = focus ?? [0, 0];

  function sketch(next: Gesture | null) {
    gesture.current = next;
    setPreview(next);
  }

  function commit(next: RoomMap, text: string, editing?: number) {
    setConfirmClear(null);
    if (!parseRoomMap(next)) {
      announce(editing != null ? "That note contains unsupported characters." :
        "Map full. Remove an earlier drawing to make room for this one.");
      return;
    }
    const continuing = editing != null && editing === steps.editing;
    setHistory({ key: JSON.stringify(next), editing, redo: [],
      undo: continuing ? steps.undo : [...steps.undo.slice(-19), value] });
    announce(text);
    onChange(next);
  }

  function step(forward: boolean) {
    const { undo, redo } = steps;
    const target = (forward ? redo : undo).at(-1);
    if (!target) return;
    sketch(null);
    setConfirmClear(null);
    setHistory({
      key: JSON.stringify(target),
      undo: forward ? [...undo, value] : undo.slice(0, -1),
      redo: forward ? redo.slice(0, -1) : [...redo, value],
    });
    announce(forward ? "Change restored." : "Change undone.");
    onChange(target);
  }

  function choose(next: MapTool) {
    sketch(null);
    announce("");
    setConfirmClear(null);
    if (next === "zoom" && focus) {
      setFocus(null);
      return;
    }
    setTool(next);
    if (next !== "erase" && next !== "zoom") setColor(defaultInk[next]);
  }

  function remove(index: number) {
    sketch(null);
    if (index < 0) { announce("No mark here. Try closer to a line or pin."); return; }
    commit({ marks: marks.filter((_, i) => i !== index) }, "Removed mark " + (index + 1) + ".");
  }

  function start(point: MapPoint, pointer: number | null, radius: number) {
    announce("");
    setConfirmClear(null);
    if (tool === "zoom") {
      setFocus([clamp(point[0] - 250, 0, 500), clamp(point[1] - 250, 0, 500)]);
      setTool("arrow");
      return;
    }
    if (tool === "erase") { remove(nearestMark(marks, point, radius)); return; }
    if (marks.length >= mapLimits.marks) { announce("Map full. Remove a mark to make room."); return; }
    const mark: MapMark = { kind: tool, color, note: "", points: [point] };
    if (pointer === null && tool !== "arrow" && tool !== "pen") {
      finish({ base: key, pointer, mark }, point);
    } else {
      sketch({ base: key, pointer, mark });
    }
  }

  function move(point: MapPoint, pointer: number | null) {
    const active = gesture.current;
    if (!active || active.pointer !== pointer || active.base !== key) return;
    const mark = extendMark(active.mark, point);
    if (mark !== active.mark) sketch({ ...active, mark });
  }

  function finish(active: Gesture, point: MapPoint) {
    sketch(null);
    if (active.base !== key) { announce("The plan changed. Draw the mark again."); return; }
    const mark = extendMark(active.mark, point, true);
    if ((mark.kind === "arrow" || mark.kind === "pen") && mark.points.length < 2) {
      announce("Choose a different end point or use a pin for one spot."); return;
    }
    commit({ marks: [...marks, mark] }, "Added mark " + (marks.length + 1) + ". " + markDescription(mark));
  }

  function position(event: PointerEvent<SVGSVGElement>): MapPoint {
    const rect = event.currentTarget.getBoundingClientRect();
    return [
      clamp(left + (event.clientX - rect.left) * frame / rect.width, left, left + frame),
      clamp(top + (event.clientY - rect.top) * frame / rect.height, top, top + frame),
    ];
  }

  function pointerStart(event: PointerEvent<SVGSVGElement>) {
    if (event.button !== 0 || !event.isPrimary) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = position(event);
    setCursor(point);
    setKeyboard(false);
    sketch(null);
    const width = event.currentTarget.getBoundingClientRect().width;
    start(point, event.pointerId, Math.max(28, 15 * frame / width));
  }

  function boardKey(event: KeyboardEvent<SVGSVGElement>) {
    if (event.key === "Escape" && gesture.current) {
      sketch(null);
      announce("Drawing cancelled.");
      event.preventDefault();
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey || gesture.current?.pointer != null) return;
    const distance = event.shiftKey ? 5 : 25;
    const [x, y] = cursor;
    const offsets: Record<string, MapPoint> = {
      ArrowLeft: [-distance, 0], ArrowRight: [distance, 0], ArrowUp: [0, -distance], ArrowDown: [0, distance],
    };
    if (Object.hasOwn(offsets, event.key)) {
      const [dx, dy] = offsets[event.key];
      const point: MapPoint = [clamp(x + dx, left, left + frame), clamp(y + dy, top, top + frame)];
      setCursor(point);
      move(point, null);
      announce(address(point) + ", " + point.join(" by "));
    } else if (event.key === "Enter" || event.key === " ") {
      if (!event.repeat) {
        if (gesture.current) finish(gesture.current, cursor);
        else start(cursor, null, 32);
      }
    } else if (event.key === "Delete" || event.key === "Backspace") {
      if (!event.repeat) remove(nearestMark(marks, cursor, 32));
    } else return;
    event.preventDefault();
    setKeyboard(true);
  }

  return (
    <div data-room-map className="@container min-w-0 space-y-3">
      <div role="group" aria-label="Map tools" className="flex flex-wrap gap-1.5">
        {(Object.keys(tools) as MapTool[]).map(kind => (
          <button type="button" key={kind} data-map-tool={kind} aria-pressed={tool === kind || (kind === "zoom" && !!focus)}
            className={buttonClasses(tool === kind ? "accent" : "secondary", "sm", "min-h-11 grow px-2")}
            onClick={() => choose(kind)}>
            <MapSymbol kind={kind} />
            {kind === "zoom" && focus ? "Full map" : tools[kind]}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div role="group" aria-label="Drawing color" className="flex flex-wrap">
          {Object.entries(mapColors).map(([name, hex]) => (
            <button type="button" key={name} data-map-color={name} aria-label={name} aria-pressed={name === color}
              className="grid size-11 place-items-center rounded-lg aria-pressed:bg-surface-2"
              onClick={() => { sketch(null); setColor(name as MapMark["color"]); }}>
              <span className="flex size-7 items-center justify-center rounded-full font-bold text-[#091627]"
                style={{ backgroundColor: hex }} aria-hidden="true">{name === color && "✓"}</span>
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" className={action} aria-pressed={grid} onClick={() => setGrid(!grid)}>
            {grid ? "Hide grid" : "Grid"}
          </button>
          <button type="button" className={action} data-map-undo disabled={!steps.undo.length} onClick={() => step(false)}>Undo</button>
          <button type="button" className={action} data-map-redo disabled={!steps.redo.length} onClick={() => step(true)}>Redo</button>
        </div>
      </div>
      <p className="text-sm text-muted" id={help}>{hints[tool]} {focus && "Zoomed in 2×."}</p>
      <div className="grid min-w-0 items-start gap-4 @[48rem]:grid-cols-[minmax(0,1fr)_minmax(16rem,32%)]">
        <div className="mx-auto w-full min-w-0 max-w-[48rem] space-y-2">
          <svg data-map-board tabIndex={0} role="application" aria-label="Tactical drawing board" aria-describedby={help + " " + keys}
            viewBox={[left, top, frame, frame].join(" ")}
            className="block aspect-square w-full touch-none select-none overflow-hidden rounded-xl bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent"
            style={{ cursor: tool === "zoom" ? "zoom-in" : "crosshair" }}
            onFocus={event => setKeyboard(event.currentTarget.matches(":focus-visible"))}
            onBlur={() => { setKeyboard(false); if (gesture.current?.pointer === null) sketch(null); }}
            onKeyDown={boardKey} onPointerDown={pointerStart}
            onPointerMove={event => {
              if (gesture.current?.pointer === event.pointerId) move(position(event), event.pointerId);
            }}
            onPointerUp={event => {
              const active = gesture.current;
              if (active?.pointer === event.pointerId) finish(active, position(event));
            }}
            onPointerCancel={event => { if (gesture.current?.pointer === event.pointerId) sketch(null); }}
            onLostPointerCapture={event => { if (gesture.current?.pointer === event.pointerId) sketch(null); }}>
            <RoomMapField />
            {grid && <Grid />}
            {marks.map((mark, i) => <RoomMapMark key={i} mark={mark} number={i + 1} />)}
            {preview?.base === key && <RoomMapMark mark={preview.mark} />}
            {keyboard && <g aria-hidden="true" pointerEvents="none" transform={"translate(" + cursor.join(" ") + ")"}>
              <circle r="30" fill="none" stroke="#080e17" strokeWidth="9" />
              <circle r="30" fill="none" stroke="white" strokeWidth="5" />
              <circle r="5" fill="white" stroke="black" strokeWidth="2" />
            </g>}
          </svg>
          <p className="text-xs text-muted">Schematic · Triangles mark camps, diamonds mark runes and masks mark boss pits.</p>
          <details className="text-sm">
            <summary className="min-h-11 cursor-pointer py-3 font-medium">Keyboard controls</summary>
            <p className="text-muted" id={keys}>Move with the arrow keys. Hold Shift for finer steps. Press Enter to place a pin or to start and finish a line. Delete removes the nearest mark. Escape cancels a drawing.</p>
          </details>
        </div>
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">Map calls <span className="text-sm font-normal tabular-nums text-muted">{marks.length}/{mapLimits.marks}</span></h3>
            <button type="button" className={action} disabled={!marks.length} data-map-clear
              onClick={() => setConfirmClear(key)}>Clear map</button>
          </div>
          {confirmClear === key && (
            <div className="space-y-2 rounded-lg border border-line p-3 text-sm">
              <p>Remove all marks and their notes from this plan?</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={action} onClick={() => setConfirmClear(null)}>Cancel</button>
                <button type="button" className={buttonClasses("danger", "sm", "min-h-11")} data-map-confirm
                  onClick={() => { sketch(null); commit(emptyMap(), "Map cleared."); }}>Clear marks</button>
              </div>
            </div>
          )}
          <p role="status" className="text-sm text-muted">{message}</p>
          {!marks.length ? <p className="text-sm text-muted">Add a mark, then write a short call beside its number.</p> : (
            <ol reversed className="max-h-[36rem] space-y-2 overflow-y-auto p-1">
              {marks.map((mark, index) => (
                <li key={index} className="space-y-1 rounded-xl border border-line-soft bg-surface-2/50 p-2">
                  <div className="flex flex-wrap items-center justify-between gap-x-2">
                    <span className="flex min-h-11 items-center gap-2 text-sm">
                      <span style={{ backgroundColor: mapColors[mark.color] }}
                        className="grid size-7 shrink-0 place-items-center rounded-full font-bold text-[#091627]">{index + 1}</span>
                      {markDescription(mark)}
                    </span>
                    <button type="button" aria-label={"Remove mark " + (index + 1)}
                      className={buttonClasses("ghost", "sm", "min-h-11 px-2")} onClick={() => remove(index)}>Remove</button>
                  </div>
                  <input aria-label={"Note for mark " + (index + 1)} data-map-note={index + 1} placeholder="Add a call…"
                    className="min-h-11 w-full min-w-0 rounded-lg border border-line bg-surface-2 px-2 text-base"
                    maxLength={mapLimits.note} value={mark.note}
                    onChange={event => {
                      const note = event.target.value;
                      const next = marks.map((m, i) => i === index ? { ...m, note } : m);
                      commit({ marks: next }, "", index);
                    }} />
                </li>
              )).reverse()}
            </ol>
          )}
        </div>
      </div>
    </div>
  );
}
