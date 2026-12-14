"use client";

import { useState } from "react";
import { Avatar, PlayerLink } from "@/components/ui";
import { captainsInLine, type RollCallLineView, type RollCallPlayer } from "@/lib/roll-call";
import { cn } from "@/lib/utils";
import { NameFilter, useNameFilter } from "./name-filter";

type Entry = { player: RollCallPlayer; done: boolean; place?: number };
type Group = { title: string; entries: Entry[]; empty?: string; captains?: boolean };
type Roster = { line: RollCallLineView | null; locked: RollCallPlayer[]; waiting: RollCallPlayer[] };

function rollCallGroups({ line, locked, waiting }: Roster) {
  const groups: Group[] = [];
  // Assign places before searching. A filtered player keeps their actual
  // place in line, including when they are past the last draft spot.
  const inDraft = line ? line.order.slice(0, line.seats) : locked;
  groups.push({
    title: line ? "In the draft" : "Locked in",
    entries: inDraft.map((player, i) => ({ player, done: true, place: line ? i + 1 : undefined })),
    empty: "Nobody yet. Be the first.",
  });
  if (line && line.order.length > line.seats) {
    groups.push({
      title: `Past the ${line.seats} spots · free agents`,
      entries: line.order.slice(line.seats).map((player, i) => ({
        player, done: false, place: line.seats + i + 1,
      })),
    });
  }
  const captains = line?.captains ?? [];
  if (captains.length) {
    groups.push({
      title: captainsInLine(captains.filter((c) => c.in).length, captains.length),
      entries: captains.map((c) => ({ player: c.player, done: c.in })),
      captains: true,
    });
  }
  const captainIds = new Set(captains.map((c) => c.player.id));
  groups.push({
    title: "Not yet",
    entries: waiting.filter((p) => !captainIds.has(p.id)).map((player) => ({ player, done: false })),
    empty: captains.length ? "All other players have answered." : "Everyone signed up is in.",
  });
  return groups;
}

export function RollCallDirectory({ viewerId, ...roster }: Roster & { viewerId: string | null }) {
  const filter = useNameFilter();
  const groups = rollCallGroups(roster);
  const entries = groups.flatMap((group) => group.entries);
  const visible = entries.length > 5 && filter.active ? groups.map((group) => ({
    ...group,
    entries: group.entries.filter(({ player }) =>
      filter.mine ? player.id === viewerId : filter.matches(player.name),
    ),
  })).filter((g) => g.entries.length > 0) : groups;
  const count = visible.reduce((total, group) => total + group.entries.length, 0);
  return (
    <>
      {entries.length > 5 ? (
        <NameFilter
          filter={filter}
          label="Find a player"
          mineLabel={entries.some((e) => e.player.id === viewerId) ? "My spot" : undefined}
          result={count
            ? `Showing ${count} of ${entries.length} players`
            : "No players found. Try a different name."}
        />
      ) : null}
      {visible.map((group) => (
        <RollCallGroup key={group.title} group={group} viewerId={viewerId} filtered={filter.active} />
      ))}
    </>
  );
}

const PREVIEW = 8;
function RollCallGroup({ group, viewerId, filtered }: {
  group: Group; viewerId: string | null; filtered: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const { entries, title, empty, captains } = group;
  const foldable = entries.length > PREVIEW && !filtered;
  const shown = foldable && !expanded ? entries.slice(0, PREVIEW) : entries;
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
      <h3 className="flex flex-wrap items-center gap-x-2 text-xs font-semibold uppercase tracking-wider text-muted">
        {title}
        {!captains ? (
          <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] tabular-nums">
            {entries.length}
          </span>
        ) : null}
      </h3>
      {foldable ? (
        <button
          type="button"
          aria-expanded={expanded}
          aria-label={`${expanded ? "Show fewer" : "Show all " + entries.length} · ${title}`}
          className="min-h-9 rounded px-1.5 text-xs font-medium text-info hover:underline"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Show fewer" : `Show all ${entries.length}`}
        </button>
      ) : null}
      {entries.length === 0 ? (
        <p className="col-span-full text-sm text-muted">{empty}</p>
      ) : (
        <ul className="col-span-full flex flex-wrap gap-2">
          {shown.map((entry) => (
            <li key={entry.player.id} className="min-w-0 max-w-full">
              <PlayerChip {...entry} viewerId={viewerId} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** One player's chip: avatar, name, a tick when in, and a place in line. */
function PlayerChip({
  player,
  viewerId,
  done,
  place,
}: {
  player: RollCallPlayer;
  viewerId: string | null;
  done: boolean;
  place?: number;
}) {
  return (
    <PlayerLink
      userId={player.id}
      className={cn(
        "flex min-w-6 max-w-full items-center gap-1.5 rounded-full border py-1 pl-1 pr-2.5 hover:no-underline",
        done
          ? "border-success/30 bg-success/10 text-fg hover:border-success/60"
          : "border-line bg-surface-2/40 text-muted hover:border-muted/60",
        player.id === viewerId && "ring-2 ring-accent/70",
      )}
    >
      <Avatar name={player.name} src={player.avatar} size={22} />
      {place != null ? (
        <span className="shrink-0 text-xs font-semibold tabular-nums text-muted">
          {place}.
        </span>
      ) : null}
      <span className="min-w-0 truncate text-sm">{player.name}</span>
      {done ? (
        <span aria-hidden className="shrink-0 text-xs text-success">
          ✓
        </span>
      ) : null}
    </PlayerLink>
  );
}
