"use client";

import { useState, useSyncExternalStore } from "react";
import { buttonClasses } from "@/components/ui";

const subscribe = () => () => {};

// Group on the viewer's clock, just like the timestamps on the games. Using
// the league's day here can land a player on the night before their game.
export function DateJump({ results }: { results: { id: string; ts: number }[] }) {
  const local = useSyncExternalStore(subscribe, () => true, () => false);
  const [selected, setSelected] = useState("");
  // Render the controls at their final height before hydration. Inserting
  // an extra row later moves the grade disclosures under a user's pointer.
  const formatter = new Intl.DateTimeFormat(undefined, {
    month: "short", day: "numeric", year: "numeric",
  });
  const dates = new Map<string, string>();
  for (const { id, ts } of local ? results : []) {
    const day = formatter.format(ts);
    if (!dates.has(day)) dates.set(day, id);
  }
  const anchor = selected.replace(/^group-/, "");
  const target = results.some(({ id }) => id === anchor) ? anchor : "";
  return (
    <form
      className="flex min-w-0 flex-1 items-center gap-2 sm:max-w-xs"
      onSubmit={(event) => {
        event.preventDefault();
        const row = document.getElementById(target);
        if (!row) return;
        window.location.hash = target;
        row.focus({ preventScroll: true });
        row.scrollIntoView({ block: "start", behavior: "instant" });
      }}
    >
      <select
        aria-label="Jump to a date on this page"
        disabled={!local}
        value={target ? selected : ""}
        onChange={(event) => setSelected(event.target.value)}
        className="h-11 min-w-0 flex-1 rounded-lg border border-line bg-surface-2 px-2 text-base sm:text-sm"
      >
        <option value="">Jump to…</option>
        {Array.from(dates, ([date, id]) => <option key={id} value={id}>{date}</option>)}
        <optgroup label="Games on this page">
          {results.map(({ id }, i) => i % 10 === 0 ? (
            <option key={id} value={`group-${id}`}>Games {i + 1}–{Math.min(i + 10, results.length)}</option>
          ) : null)}
        </optgroup>
      </select>
      <button disabled={!target} className={buttonClasses("secondary", "sm", "min-h-11 max-sm:px-2")}>
        Jump
      </button>
    </form>
  );
}
