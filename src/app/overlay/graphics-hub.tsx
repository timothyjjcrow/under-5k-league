"use client";

import { useRef, useState } from "react";
import Link from "@/components/app-link";
import { OverlayPicker } from "@/components/overlay-picker";
import { TeamCrest } from "@/components/ui";
import type { OverlayFixture } from "@/lib/overlay-fixtures";
import styles from "@/components/overlay-picker.module.css";

export function GraphicsHub({ fixtures, general, initial }: {
  fixtures: OverlayFixture[]; general: boolean; initial?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(initial);
  const [league, setLeague] = useState(general || !fixtures.length);
  const fixture = fixtures.find(f => f.id === selected) ?? fixtures[0];
  function choose(id: string, generalStream: boolean) {
    setSelected(id);
    setLeague(generalStream);
    // A refresh should bring back this series even after another one goes live.
    // Keep private source URLs and the caster's in-tab side choice out of it.
    const url = new URL(window.location.href);
    url.searchParams.set("match", id);
    if (generalStream) url.searchParams.set("general", "1");
    else url.searchParams.delete("general");
    window.history.replaceState(null, "", url);
  }
  const results = fixtures.filter(f => [f.home.name, f.away.name, f.label].join(" ").toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <div className={styles.hub}>
      <div className={styles.title}>
        <h1>Stream graphics</h1>
        {fixture && <div role="group" aria-label="Stream type" className={styles.mode}>
          <button type="button" aria-pressed={!league} onClick={() => choose(fixture.id, false)}>Match overlays</button>
          <button type="button" aria-pressed={league} onClick={() => choose(fixture.id, true)}>General stream</button>
        </div>}
      </div>
      <div className={styles.panel}>
        {!league && fixture ? <>
          <div className={styles.date}>
            <strong data-live={fixture.live}>{fixture.label}</strong>
            <button type="button" aria-haspopup="dialog" onClick={() => {
              setQuery("");
              dialog.current?.showModal();
              search.current?.focus();
            }}>Change match
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
            </button>
          </div>
          <OverlayPicker key={fixture.id} match={fixture} />
        </> : <>
          {!fixtures.length && <p className="px-4 pt-4 text-sm text-muted">No matches are available. These league graphics work on any stream.</p>}
          <OverlayPicker key="league" />
        </>}
      </div>
      <dialog ref={dialog} aria-label="Choose a match" className={styles.dialog}>
        <div className={styles.dialogHead}>
          <h2>Choose a match</h2>
          <button type="button" onClick={() => dialog.current?.close()} aria-label="Close match picker">×</button>
        </div>
        <input ref={search} type="search" aria-label="Search by team" placeholder="Search by team" value={query} onChange={e => setQuery(e.target.value)} />
        <div className={styles.results}>
          {results.map(f => <button type="button" key={f.id} aria-pressed={f.id === fixture?.id}
            onClick={() => { choose(f.id, false); dialog.current?.close(); }}>
            <span>{f.label}</span>
            {[f.home, f.away].map(team => <strong key={team.id}>
              <TeamCrest name={team.name} seed={team.id} logoUrl={team.logoUrl} size={24} />
              {team.name}
            </strong>)}
          </button>)}
          {!results.length && <p>No teams match that search.</p>}
        </div>
        <Link href="/schedule" className="block py-3 text-sm text-info">View the schedule →</Link>
      </dialog>
    </div>
  );
}
