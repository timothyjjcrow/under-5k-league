"use client";

import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode,
} from "react";
import { Button } from "@/components/ui";
import { useViewTab } from "@/components/view-tabs";
import type { MatchStream } from "@/lib/match-stream";
import { REVEAL_EVENT } from "@/lib/section-events";
import type { SimInput } from "@/lib/simulator";

/**
 * "What if" on Schedule: pick scores for the series still to play and watch
 * the table and the bracket follow. Everything is worked out in the browser
 * from the fixtures the page already sent, so a pick costs the server
 * nothing. The address carries the picks, so a scenario can still be shared.
 */
export type WhatIfData = {
  input: SimInput;
  streams: MatchStream[];
  /** The reader's own team, followed until they pick another. */
  viewerTeamId: string | null;
  /** Regular-season or tiebreaker series are still open to picks. */
  table: boolean;
  /** Show "Who should I root for?" under the projected table. */
  rooting: boolean;
};

/** The picks exactly as the address spells them. */
export type WhatIfQuery = { focus: string; p?: string; b?: string };

type Model = WhatIfQuery & { on: boolean };

const Ctx = createContext<{
  data: WhatIfData;
  model: Model;
  turn: (on: boolean) => void;
  go: (path: string) => void;
} | null>(null);

const Board = dynamic(() => import("./board"), {
  ssr: false,
  loading: () => <p role="status" className="p-4 text-sm text-muted">Working out the scores…</p>,
});

function readQuery(params: URLSearchParams, fallback: string): Model {
  const focus = params.get("whatif");
  return {
    on: focus !== null, focus: focus && focus !== "1" ? focus : focus ? "1" : fallback,
    p: params.get("p") ?? undefined, b: params.get("b") ?? undefined,
  };
}

const addressKey = (params: URLSearchParams) =>
  JSON.stringify(["whatif", "p", "b"].map((key) => params.get(key)));

export function WhatIfProvider({ data, children }: { data: WhatIfData | null; children: ReactNode }) {
  const params = useSearchParams();
  const own = data?.viewerTeamId ?? "1";
  const [model, setModel] = useState(() => readQuery(params, own));
  // The router hears about each pick a moment after it is made. Only an
  // address written elsewhere (a link to someone's scenario) replaces picks.
  const written = useRef<string[]>([]);
  const key = addressKey(params);
  const seen = useRef(key);
  useEffect(() => {
    if (seen.current === key) return;
    seen.current = key;
    const at = written.current.indexOf(key);
    if (at >= 0) {
      written.current.splice(0, at + 1);
      return;
    }
    setModel(readQuery(new URLSearchParams(window.location.search), own));
  }, [key, own]);

  const write = useCallback((next: Model) => {
    setModel(next);
    const url = new URL(window.location.href);
    const before = addressKey(url.searchParams);
    const { on, focus, p, b } = next;
    for (const [name, value] of Object.entries({ whatif: focus, p, b })) {
      if (on && value) url.searchParams.set(name, value);
      else url.searchParams.delete(name);
    }
    const after = addressKey(url.searchParams);
    if (before === after) return;
    written.current.push(after);
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  }, []);
  const turn = useCallback((on: boolean) => write({ ...model, on }), [model, write]);
  const go = useCallback((path: string) => {
    write({ ...readQuery(new URL(path, window.location.origin).searchParams, "1"), on: true });
  }, [write]);

  const value = useMemo(() => data && { data, model, turn, go }, [data, model, turn, go]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** The switch, where the season still has something to pick. */
export function WhatIfButton({ view, children = "What if?" }: { view: "table" | "bracket"; children?: ReactNode }) {
  const ctx = useContext(Ctx);
  if (!ctx || (view === "table" && !ctx.data.table)) return null;
  return (
    <Button type="button" variant="secondary" size="sm" data-what-if className="min-h-11" onClick={() => ctx.turn(true)}>
      {children}
    </Button>
  );
}

/** One view's official content, swapped for the board while What if is on. */
export function WhatIfView({ view, children }: { view: "table" | "bracket"; children: ReactNode }) {
  const ctx = useContext(Ctx);
  const [tab] = useViewTab();
  const [node, setNode] = useState<HTMLElement | null>(null);
  const shown = !!ctx && ctx.model.on && (view === "bracket" || ctx.data.table);
  const turn = ctx?.turn;
  useEffect(() => {
    if (!node || !turn) return;
    // A link to a part of the official table switches back to it.
    const official = () => {
      node.hidden = false;
      turn(false);
    };
    node.addEventListener(REVEAL_EVENT, official);
    return () => node.removeEventListener(REVEAL_EVENT, official);
  }, [node, turn]);
  return (
    <>
      <div ref={setNode} hidden={shown} className="space-y-5">{children}</div>
      {ctx && shown && tab === view && (
        <Board data={ctx.data} query={ctx.model} view={view} onChange={ctx.go} onClose={() => ctx.turn(false)} />
      )}
    </>
  );
}
