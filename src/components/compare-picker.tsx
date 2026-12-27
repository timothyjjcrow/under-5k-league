"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Avatar, buttonClasses, textLink } from "@/components/ui";
import { usePlayerPins } from "@/components/team-pins";
import { comparePlayerMatches } from "@/lib/compare";
import { cn } from "@/lib/utils";

type Option = { id: string; name: string; avatar: string | null };

const FIELD =
  "block h-11 w-full rounded-lg border border-line bg-surface-2/50 px-3 text-base text-fg outline-none focus:border-accent/60 sm:text-sm";

/**
 * One side of the comparison: a box to type a name in, with the players under
 * it. Empty, it lists everyone (saved players first), so it still browses
 * like the menu it replaced. Up and Down move, Enter picks, Escape closes.
 */
function PlayerBox({ label, value, players, saved, inputRef, onChoose }: {
  label: string;
  value: Option | null;
  /** Everyone this side can pick (the other side's player is left out). */
  players: Option[];
  saved: readonly string[];
  inputRef: React.RefObject<HTMLInputElement | null>;
  onChoose: (id: string) => void;
}) {
  const id = useId();
  const list = useRef<HTMLUListElement>(null);
  // null while closed, when the box shows the chosen player's name.
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const open = query !== null;
  const matches = open ? comparePlayerMatches(players, query, saved) : [];
  const current = matches[active];

  useEffect(() => {
    if (open) list.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  function type(next: string | null) {
    setQuery(next);
    setActive(0);
  }
  function pick(player: Option) {
    type(null);
    onChoose(player.id);
  }

  return (
    <div
      className="relative min-w-0 flex-1 basis-56"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) type(null);
      }}
    >
      <label htmlFor={id} className="text-xs text-muted">{label}</label>
      <div className="relative mt-1">
        {!open && value ? (
          <span aria-hidden className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center">
            <Avatar name={value.name} src={value.avatar} size={26} />
          </span>
        ) : null}
        <input
          ref={inputRef}
          id={id}
          type="text"
          role="combobox"
          autoComplete="off"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-activedescendant={current ? `${id}-${current.id}` : undefined}
          placeholder={value ? value.name : "Type a name…"}
          value={query ?? value?.name ?? ""}
          onFocus={() => type("")}
          onClick={() => { if (!open) type(""); }}
          onChange={(event) => type(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Escape" && open) {
              event.preventDefault();
              type(null);
            } else if (event.key === "Enter" && open) {
              event.preventDefault();
              if (current) pick(current);
            } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              if (!open) type("");
              else if (matches.length) {
                const step = event.key === "ArrowDown" ? 1 : -1;
                setActive((active + step + matches.length) % matches.length);
              }
            }
          }}
          className={cn(FIELD, !open && value && "pl-11")}
        />
      </div>
      {open ? (
        <div className="league-popover absolute inset-x-0 top-full z-20 mt-1 overflow-hidden rounded-xl border border-line bg-surface-3 shadow-lg shadow-black/30">
          <ul
            ref={list}
            id={`${id}-list`}
            role="listbox"
            aria-label={`${label} matches`}
            className="max-h-[min(45dvh,20rem)] overflow-y-auto overscroll-contain p-1"
          >
            {matches.map((player, index) => (
              <li
                key={player.id}
                id={`${id}-${player.id}`}
                role="option"
                data-player={player.id}
                aria-selected={index === active}
                // Keep the focus in the box, so its blur can't close the list
                // before the click lands.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => pick(player)}
                className={cn(
                  "flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg px-3 text-sm text-fg hover:bg-surface-2",
                  index === active && "bg-accent/15 text-accent",
                )}
              >
                <span aria-hidden><Avatar name={player.name} src={player.avatar} size={26} /></span>
                <span className="min-w-0 flex-1 truncate">{player.name}</span>
                {saved.includes(player.id) ? (
                  <span role="img" aria-label="Saved" className="text-accent">★</span>
                ) : null}
              </li>
            ))}
          </ul>
          {matches.length === 0 ? (
            <p className="px-3 pb-3 text-sm text-muted [overflow-wrap:anywhere]">
              {`No player matches “${query.trim()}”.`}
            </p>
          ) : null}
        </div>
      ) : null}
      <span className="sr-only" role="status">
        {open && query.trim() ? `${matches.length} ${matches.length === 1 ? "match" : "matches"}` : ""}
      </span>
    </div>
  );
}

/**
 * The comparison's two players. Choosing the second (or changing either once
 * both are set) opens the matchup at once. Without scripts the plain GET form
 * in the <noscript> does the same job.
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
  const boxes = { a: useRef<HTMLInputElement>(null), b: useRef<HTMLInputElement>(null) };
  const [pair, setPair] = useState({ a: defaultA, b: defaultB });
  const { pinned } = usePlayerPins(seasonId ?? "");
  const saved = seasonId ? pinned : [];
  const ready = pair.a && pair.b && pair.a !== pair.b;

  function open({ a, b }: typeof pair) {
    if (!a || !b || a === b) return;
    // A signed-in player can have both sides prefilled before a matchup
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

  function choose(side: "a" | "b", id: string) {
    const next = { ...pair, [side]: id };
    setPair(next);
    // Straight to the other box while it is still empty; otherwise put the
    // keyboard away so the matchup shows.
    const other = side === "a" ? "b" : "a";
    if (!next[other]) boxes[other].current?.focus();
    else boxes[side].current?.blur();
    open(next);
  }

  const sides = [
    ["a", "Player A", pair.a, pair.b],
    ["b", "Player B", pair.b, pair.a],
  ] as const;

  return (
    <div>
      <div className="flex flex-wrap items-end gap-3">
        {sides.map(([side, label, value, other]) => (
          <PlayerBox
            key={side}
            label={label}
            value={players.find((player) => player.id === value) ?? null}
            players={players.filter((player) => player.id !== other)}
            saved={saved}
            inputRef={boxes[side]}
            onChoose={(id) => choose(side, id)}
          />
        ))}
        {ready ? (
          <button
            type="button"
            className={textLink("min-h-11 text-sm font-medium")}
            onClick={() => open({ a: pair.b, b: pair.a })}
          >
            Swap players
          </button>
        ) : null}
      </div>
      <noscript>
        <form method="get" action="/players/compare" className="mt-3 flex flex-wrap items-end gap-3">
          {sides.map(([name, label, value]) => (
            <label key={name} className="min-w-0 flex-1 basis-48 text-xs text-muted">
              {`${label} (list)`}
              <select name={name} required defaultValue={value} className={`${FIELD} mt-1`}>
                <option value="" disabled>Pick a player…</option>
                {players.map((player) => (
                  <option key={player.id} value={player.id}>{player.name}</option>
                ))}
              </select>
            </label>
          ))}
          <button type="submit" className={buttonClasses("accent")}>Compare</button>
        </form>
      </noscript>
    </div>
  );
}
