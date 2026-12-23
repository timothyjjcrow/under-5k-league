"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Card, textLink } from "@/components/ui";
import { PracticeRosters } from "@/components/practice-rosters";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import type { PracticeData } from "@/lib/practice-data";
import { practiceFit } from "@/lib/practice-fit";
import { newAuction, practiceStep, practiceTeams } from "@/lib/practice-engine";
import { configure, beforeSale, defaultPlan, practicePost, readSession, saveSession, type Plan, type PracticeHistory } from "@/lib/practice-session";
import type { Auction, PracticeAction, PracticeRoster } from "@/lib/practice-types";
import { Floor, Sales } from "./floor";
import { Setup } from "./setup";
import { Pool } from "./pool";

function Share({ mine, season }: { mine: PracticeRoster; season: PracticeData["selected"] }) {
  const [copied, setCopied] = useState(false);
  const [fallback, setFallback] = useState("");
  async function copy() {
    const url = new URL("/draft/practice?season=" + encodeURIComponent(season.id), window.location.origin);
    const message = practicePost(mine, season.name, url.href);
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
      setFallback("");
    } catch { setFallback(message); }
  }
  return (
    <div className="space-y-2">
      <Button type="button" data-practice-copy onClick={copy}>{copied ? "Copied for Discord" : "Copy my roster for Discord"}</Button>
      {fallback && <textarea aria-label="Practice draft for Discord" className="block w-full min-w-0 bg-bg p-2"
        readOnly value={fallback} rows={8} onFocus={e => e.target.select()} />}
    </div>
  );
}

export function Practice({ data }: { data: PracticeData }) {
  const key = "practice:v1:" + LEAGUE_CONFIG.region + ":" + data.selected.id;
  const [history, setHistory] = useState<PracticeHistory | null>(null);
  const [skipSummary, setSkipSummary] = useState("");
  const floor = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (skipSummary) {
      floor.current?.focus({ preventScroll: true });
      floor.current?.scrollIntoView({ block: "nearest" });
    }
  }, [skipSummary]);
  const [settingUp, setup] = useState(false);
  const [storage, setStorage] = useState<"checking" | "ready" | "stale" | "off">("checking");

  useEffect(() => {
    const restore = window.setTimeout(() => {
      try {
        const raw = window.sessionStorage.getItem(key);
        const saved = readSession(data, raw);
        if (saved) {
          const { undo, redo, ...snapshot } = saved;
          setHistory({ ...snapshot, past: undo ? [undo] : [], future: redo ? [redo] : [] });
        }
        setStorage(!saved && raw ? "stale" : "ready");
      } catch { setStorage("off"); }
    }, 0);
    return () => clearTimeout(restore);
  }, [data, key]);

  function commit(next: PracticeHistory) {
    setSkipSummary("");
    setHistory(next);
    try {
      const raw = saveSession(next);
      if (!raw) {
        window.sessionStorage.removeItem(key);
        setStorage("off");
        return;
      }
      window.sessionStorage.setItem(key, raw);
      setStorage("ready");
    } catch { setStorage("off"); }
  }

  function start(plan: Plan) {
    const config = configure(data, plan);
    if (!config) return;
    commit({ plan, current: newAuction(config), past: [], future: [], targets: [] });
    setup(false);
  }

  if (storage === "checking") return <p role="status" className="text-sm text-muted">Loading practice room…</p>;
  const config = history && configure(data, history.plan);
  if (!history || !config || settingUp) return (
    <>
      {storage === "stale" && <p className="text-sm text-muted">Your saved session no longer matches this player pool. Start a new run.</p>}
      <Setup data={data} initial={history?.plan ?? defaultPlan(data)} start={start}
        cancel={history && config ? () => setup(false) : undefined} />
    </>
  );
  const { current, past, future, targets } = history;
  const teams = practiceTeams(config, current);
  const mine = teams.find(t => t.id === config.humanId)!;
  const fit = practiceFit(mine, config.teamSize);
  const need = teams.reduce((sum, t) => sum + config.teamSize - t.members.length, 0);

  const advance = (next: Auction) => {
    if (next === current) return;
    commit({ ...history, current: next, past: [...past.slice(-79), current], future: [] });
  };
  const act = (action: PracticeAction) => {
    const next = practiceStep(config, current, action);
    advance(next);
    if (action.type === "skip" && next !== current) {
      const passed = next.sales.length - current.sales.length;
      const player = next.lot && config.pool.find(p => p.id === next.lot?.playerId);
      const stop = player ? player.name + " is on your shortlist." : next.done ? "Draft complete." : "Your turn to nominate.";
      setSkipSummary("Passed on " + passed + (passed === 1 ? " nomination. " : " nominations. ") + stop);
    }
  };
  const toggle = (id: string) => {
    const list = targets.includes(id) ? targets.filter(v => v !== id) : [...targets, id];
    commit({ ...history, targets: list });
  };
  const toFloor = () => document.getElementById("practice-floor")?.scrollIntoView({ block: "start" });
  return (
    <div className="space-y-4" data-practice-room>
      <Card className="space-y-3 p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs text-muted">{data.selected.name} · Seed {config.seed} · {current.sales.length} sold</p>
            <h2 className="text-xl font-semibold">{mine.name}</h2>
            <p className="text-sm tabular-nums">
              {mine.remaining} gold · {mine.members.length}/{config.teamSize} players · Max bid {fit.ceiling}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" data-practice-undo disabled={!past.length}
              onClick={() => commit({ ...history, past: past.slice(0, -1), current: past.at(-1)!, future: [current, ...future] })}>Undo</Button>
            <Button type="button" variant="secondary" data-practice-redo disabled={!future.length}
              onClick={() => commit({ ...history, past: [...past, current], current: future[0], future: future.slice(1) })}>Redo</Button>
            <Button type="button" variant="secondary" onClick={() => setup(true)}>New run</Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-soft pt-2 text-sm">
          <div className="flex flex-wrap gap-x-3">
            <a href="#practice-teams" className={textLink("inline-flex min-h-11 items-center")}>Compare teams ↓</a>
            <a href="#practice-sales" className={textLink("inline-flex min-h-11 items-center")}>Sales ↓</a>
          </div>
          {!current.done && <Button type="button" data-practice-finish onClick={() => { act({ type: "finish" }); toFloor(); }}>
            Simulate the rest
          </Button>}
        </div>
        <p className="text-xs text-muted">{storage === "off" ? "Couldn’t save this draft in your browser. Reloading may lose changes." :
          "Saved in this tab. Reloading keeps your draft, shortlist and up to one step of undo and redo."}</p>
      </Card>
      <div role="status" className="sr-only">{skipSummary}</div>
      <div id="practice-floor" ref={floor} role="region" aria-label="Auction floor" tabIndex={-1} className="scroll-mt-28 space-y-4">
        {current.done ? (
          <Card className="space-y-2 p-4" data-practice-complete>
            <h2 className="text-xl font-semibold">Practice complete</h2>
            <p className="text-sm text-muted">{need ? "No more eligible bids. Open seats across the league · " + need : "Every roster is full."}
              {" "}Your lineup covers {fit.covered} of {fit.target} positions. Compare teams below or rewind a sale to try again.</p>
            <div className="flex flex-wrap items-start gap-2">
              <Share mine={mine} season={data.selected} />
              <Button type="button" variant="secondary" data-practice-retry
                onClick={() => { advance(newAuction(config)); toFloor(); }}>
                Retry with my shortlist
              </Button>
            </div>
          </Card>
        ) : (
          <>
            <Floor key={JSON.stringify([current.sales.length, current.lot?.playerId, current.lot?.bids.length])}
              current={current} config={config} mine={mine} targets={targets} act={act} ceiling={fit.ceiling} />
            <Pool config={config} state={current} team={mine} ceiling={fit.ceiling} act={act} targets={targets} toggle={toggle} />
          </>
        )}
      </div>
      <div className="scroll-mt-28" id="practice-teams">
        <PracticeRosters teams={teams} teamSize={config.teamSize} humanId={config.humanId} done={current.done} />
      </div>
      <div className="scroll-mt-28" id="practice-sales">
        <Sales current={current} config={config} rewind={i => { advance(beforeSale(current, i)); toFloor(); }} />
      </div>
    </div>
  );
}
