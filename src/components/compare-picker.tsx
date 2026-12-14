"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Avatar, buttonClasses, textLink } from "@/components/ui";
import { usePlayerPins } from "@/components/team-pins";

type Option = { id: string; name: string; avatar: string | null };

const SELECT =
  "block h-11 w-full rounded-lg border border-line bg-surface-2/50 px-3 text-base text-fg outline-none focus:border-accent/60 sm:h-10 sm:text-sm";

/**
 * The comparison's two player pickers. Choosing the second player (or
 * changing either once both are set) opens the matchup at once; the Compare
 * button stays for a page whose scripts haven't loaded, where the plain GET
 * form still works.
 */
export function ComparePicker({
  players,
  seasonId,
  defaultA,
  defaultB,
}: {
  players: Option[];
  seasonId: string | null;
  defaultA: string;
  defaultB: string;
}) {
  const router = useRouter();
  const search = useRef<HTMLInputElement>(null);
  const [pair, setPair] = useState({ a: defaultA, b: defaultB });
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const matches = (player: Option) => player.name.toLowerCase().includes(needle);
  const { pinned } = usePlayerPins(seasonId ?? "");
  const filtered = needle ? players.filter(matches) : seasonId ? players.filter(player => pinned.includes(player.id)) : [];
  const count = filtered.length;
  const available = filtered.filter(({ id }) => id !== pair.a && id !== pair.b);
  const empty = !pair.a ? "a" : !pair.b ? "b" : null;
  const canSwap = pair.a && pair.b && pair.a !== pair.b;

  function open({ a, b }: typeof pair) {
    if (!a || !b || a === b) return;
    // A signed-in player can have both pickers prefilled before a matchup
    // has run. Only skip navigation when those results are already present.
    const results = document.getElementById("compare-careers");
    if (results && a === defaultA && b === defaultB) {
      results.scrollIntoView({ block: "start" });
      return;
    }
    router.push(`/players/compare?${new URLSearchParams({ a, b })}`, {
      scroll: false,
    });
  }

  function choose(side: "a" | "b", id: string, fromSearch = false) {
    const next = { ...pair, [side]: id };
    setPair(next);
    setQuery("");
    if (fromSearch) {
      if (next.a && next.b) search.current?.blur();
      else search.current?.focus();
    }
    open(next);
  }

  return (
    <div className="space-y-3">
      {players.length > 12 || canSwap ? (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          {players.length > 12 ? (
            <input
              ref={search}
              type="search"
              aria-label="Filter both player lists"
              placeholder="Find a player…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === "Escape") setQuery("");
                if (event.key === "Enter" && empty && available.length === 1) {
                  event.preventDefault();
                  choose(empty, available[0].id, true);
                }
              }}
              className={`${SELECT} min-w-0 max-w-sm flex-1 basis-48`}
            />
          ) : null}
          <span className="order-last text-xs text-muted max-sm:basis-full empty:hidden sm:order-none" role="status">
            {needle
              ? count === 0
                ? "No matching players"
                : !available.length
                  ? "Already selected"
                  : `${count} ${count === 1 ? "match" : "matches"}`
              : ""}
          </span>
          {canSwap ? (
            <button
              type="button"
              className={textLink("min-h-11 text-sm font-medium")}
              onClick={() => open({ a: pair.b, b: pair.a })}
            >
              Swap players
            </button>
          ) : null}
        </div>
      ) : null}
      {available.length ? (
        <ul aria-label={needle ? "Matching players" : "Saved players"} className="divide-y divide-line rounded-lg border border-line bg-bg/50">
          {!needle && <li className="px-3 py-2 text-xs font-medium text-muted"><span aria-hidden className="text-accent">★ </span>Saved players</li>}
          {available.slice(0, 5).map((player) => (
            <li key={player.id} className="flex min-h-12 items-center gap-2 px-2">
              <span aria-hidden><Avatar name={player.name} src={player.avatar} size={28} /></span>
              <span className="min-w-0 flex-1 text-sm font-medium [overflow-wrap:anywhere]">
                {player.name}
              </span>
              {(["a", "b"] as const).map((side) => empty && side !== empty ? null : (
                <button
                  key={side}
                  type="button"
                  aria-label={`Choose ${player.name} as ${side.toUpperCase()}`}
                  className={buttonClasses("secondary", "sm", "min-h-10")}
                  onClick={() => choose(side, player.id, true)}
                >
                  {empty ? "Choose" : "Set"} {side.toUpperCase()}
                </button>
              ))}
            </li>
          ))}
        </ul>
      ) : null}
      <form
        method="get"
        action="/players/compare"
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          open(pair);
        }}
      >
        {(
          [
            ["a", "Player A", pair.a, pair.b],
            ["b", "Player B", pair.b, pair.a],
          ] as const
        ).map(([name, label, value, other]) => (
          <label key={name} className="min-w-0 flex-1 basis-48 text-xs text-muted">
            {label}
            <select
              name={name}
              required
              value={value}
              onChange={(event) => choose(name, event.target.value)}
              className={`${SELECT} mt-1`}
            >
              <option value="" disabled>
                Pick a player…
              </option>
              {/* Keep the selected value visible while narrowing the other side. */}
              {players
                .filter((player) => player.id === value || matches(player))
                .map((player) => (
                  <option
                    key={player.id}
                    value={player.id}
                    disabled={player.id === other && player.id !== value}
                  >
                    {player.name}
                  </option>
                ))}
            </select>
          </label>
        ))}
        <button type="submit" className={buttonClasses("accent")}>
          Compare
        </button>
      </form>
    </div>
  );
}
