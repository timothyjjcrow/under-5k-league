"use client";

import { useState } from "react";
import Link from "@/components/app-link";
import { Button, textLink } from "@/components/ui";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { readSavedScenario, type SavedScenario } from "@/lib/scenario-comparison";

function Snapshot({ label, value }: { label: string; value: SavedScenario }) {
  return (
    <div className="min-w-0 rounded-lg bg-surface-2 p-3 [overflow-wrap:anywhere]">
      <p className="text-xs font-semibold text-accent">{label} · {value.count} {value.count === 1 ? "pick" : "picks"}</p>
      <h3 className="mt-1 font-semibold">{value.team}</h3>
      <p>{value.status}</p>
      {value.finish && <p className="text-muted">{value.finish}</p>}
      {value.champion && <p className="mt-1 font-medium">{value.champion}</p>}
    </div>
  );
}

export function ScenarioComparison({ seasonId, current }: { seasonId: string; current: SavedScenario }) {
  const key = "scenario:v1:" + LEAGUE_CONFIG.region + ":" + seasonId;
  const [saved, setSaved] = useState<SavedScenario | null>(null);
  const [temporary, setTemporary] = useState(false);
  const same = saved && saved.path === current.path;
  function save(value: SavedScenario | null) {
    setSaved(value);
    try {
      if (value) window.sessionStorage.setItem(key, JSON.stringify(value));
      else window.sessionStorage.removeItem(key);
      setTemporary(false);
    } catch { setTemporary(true); }
  }
  return (
    <details data-compare-scenarios className="rounded-lg border border-line-soft px-3 text-sm"
      onToggle={event => {
        if (event.currentTarget.open && !temporary) {
          try { setSaved(readSavedScenario(window.sessionStorage.getItem(key), seasonId)); }
          catch { setTemporary(true); }
        }
      }}>
      <summary className="cursor-pointer py-3 font-medium">Compare scenarios</summary>
      <div className="space-y-3 pb-3">
        <p className="text-xs text-muted">
          {saved ? "Try different scores below. Restoring applies the saved picks to the latest official results."
            : "Save this projection, then try another set of results to compare them side by side."}
          {" "}{temporary ? "Browser storage is unavailable. Reloading may lose changes." : "Saved in this tab only."}
        </p>
        {saved && <div aria-live="polite" className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Snapshot label="When saved" value={saved} />
          <Snapshot label="Current" value={current} />
        </div>}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <Button type="button" size="sm" variant="secondary" className="min-h-11" onClick={() => save(current)}
            disabled={!!same && saved?.finish === current.finish && saved.status === current.status && saved.champion === current.champion}>
            {saved ? "Replace saved scenario" : "Save scenario"}
          </Button>
          {saved && <>
            {!same && <Link rel="nofollow" scroll={false} href={saved.path}
              className={textLink("inline-flex min-h-11 items-center")}>Restore picks</Link>}
            <button type="button" className={textLink("min-h-11")} onClick={() => save(null)}>Clear saved scenario</button>
          </>}
        </div>
      </div>
    </details>
  );
}
