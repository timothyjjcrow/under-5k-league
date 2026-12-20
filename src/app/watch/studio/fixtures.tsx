"use client";

import { useState } from "react";
import { PlanControls } from "@/components/cast-plans";
import { Countdown } from "@/components/countdown";
import { LocalTime } from "@/components/local-time";
import { StreamButton } from "@/components/stream-button";
import { Badge, Button, Card, CardBody, textLink } from "@/components/ui";
import type { CastListing } from "@/lib/cast-planning";
import { STREAM_EARLY_MS, streamKindLabel, type MatchStreams, type StreamKind } from "@/lib/match-stream";
import { hasPrimary } from "@/lib/tv-plans";
import { tvField } from "../tv-nav";

export type StudioFixture = {
  id: string;
  title: string;
  scheduledAt: number;
  initial: string;
  open: boolean;
  live: boolean;
  team: string | null;
  kind?: StreamKind;
  listing?: CastListing;
};

type Viewer = { viewerId: string; mine: NonNullable<MatchStreams["mine"]> };

export function Planning({ listing, viewerId, shareOpen, sharing = false, expanded = false }: {
  listing: CastListing;
  viewerId: string;
  shareOpen: boolean;
  sharing?: boolean;
  expanded?: boolean;
}) {
  // Keep the forms out of the page until needed. Expanding a match is local.
  const [open, setOpen] = useState(expanded);
  return (
    <details data-plan-choice={listing.matchId} open={open} onToggle={event => setOpen(event.currentTarget.open)}
      className="min-w-0 text-sm">
      <summary className="w-fit cursor-pointer py-3 font-medium text-info">
        {listing.ownKind ? "Manage my cast" : hasPrimary(listing) ? "Add a perspective or offer backup" : "Plan a cast"}
      </summary>
      {open && <div className="space-y-2 rounded-lg border border-line-soft bg-bg/40 p-3">
        {!!listing.casters.length && <ul className="text-xs text-muted">
          {listing.casters.map(({ name, kind, backup }, i) =>
            <li key={i}>{name} · {streamKindLabel(kind)}{backup && " · Backup"}</li>)}
        </ul>}
        <PlanControls listing={listing} viewerId={viewerId} shareOpen={shareOpen} sharing={sharing} />
      </div>}
    </details>
  );
}

export function StudioFixtureRow({ game, viewerId, mine, focused = false, pinned = false }: Viewer & {
  game: StudioFixture;
  focused?: boolean;
  pinned?: boolean;
}) {
  const { listing, kind, open, id } = game;
  const need = !hasPrimary(listing) && !game.live;
  return (
    <div data-stream-choice={open ? id : undefined} data-studio-match={id} className="min-w-0 text-sm [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-60 space-y-1">
          <h3 id={"studio-name-" + id} className={pinned ? "font-display text-xl font-semibold" : "font-semibold"}>{game.title}</h3>
          <p className="text-muted">
            <LocalTime ts={game.scheduledAt} variant="full" initial={game.initial} />
            {pinned && !open && <Countdown targetMs={game.scheduledAt - STREAM_EARLY_MS} eventLabel="Sharing" futureVerb="opens"
              passesAtTarget passedLabel="Sharing opens shortly" />}
          </p>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
            {kind && <Badge tone="accent">{listing?.ownBackup ? "Backup" : "Your cast"} · {streamKindLabel(kind)}</Badge>}
            {game.team && <span>{game.team}</span>}
            {game.live ? <Badge tone="danger">On TV now</Badge> : need ? <span>Needs a caster</span> : <span>Cast planned</span>}
            {!!listing?.interested && <span>· {listing.interested} interested</span>}
          </div>
        </div>
        {open && <StreamButton mine={mine} matchId={id} plannedKind={kind}
          describedBy={"studio-name-" + id} submitLabel="Share this match" />}
      </div>
      {listing && <Planning listing={listing} viewerId={viewerId} shareOpen={open}
        expanded={focused || (pinned && !open)} />}
    </div>
  );
}

export function StudioFixtures({ games, pinnedId, viewerId, mine }: Viewer & { games: StudioFixture[]; pinnedId?: string }) {
  const [scope, setScope] = useState("all");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(8);
  const needle = query.trim().toLocaleLowerCase();
  const filtered = games.filter(game =>
    (scope === "all" || (scope === "mine" ? game.kind : !game.live && !hasPrimary(game.listing))) &&
    game.title.toLocaleLowerCase().includes(needle));
  const pinned = filtered.find(game => game.id === pinnedId);
  const rows = filtered.filter(game => game.id !== pinnedId);
  if (scope === "needs") rows.sort((a, b) => (b.listing?.interested ?? 0) - (a.listing?.interested ?? 0));
  return (
    <Card id="studio-matches" className="scroll-mt-32">
      <CardBody className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-xl font-semibold">{mine.matchId ? "Switch matches or plan ahead" : "Find a match to cast"}</h2>
          {games.length > 1 && <div className="flex min-w-0 flex-wrap gap-2">
            <input type="search" aria-label="Find a team to cast" placeholder="Find a team" className={tvField + " min-w-0"}
              value={query} onChange={event => { setQuery(event.target.value); setLimit(8); }} />
            <select aria-label="Filter matches to cast" className={tvField} value={scope}
              onChange={event => { setScope(event.target.value); setLimit(8); }}>
              <option value="all">All matches</option>
              <option value="needs">Needs a caster</option>
              <option value="mine">My casts</option>
            </select>
          </div>}
        </div>
        <p className="text-sm text-muted">
          {mine.matchId ? "Switching updates your listing and permanent OBS overlay. Update your game feed and any match-specific graphics in OBS."
            : "Sharing opens one hour before kickoff. You can volunteer or sign up as backup before then."}
        </p>
        {pinned && (needle || scope !== "all") &&
          <a className={textLink("inline-flex min-h-11 items-center text-sm [overflow-wrap:anywhere]")} href="#studio-pinned">
            ↑ {pinned.title} · Pinned above
          </a>}
        {rows.length > 0 ? <ul className="divide-y divide-line-soft border-t border-line-soft">
          {rows.slice(0, limit).map(game => <li key={game.id} className="py-3 last:pb-0">
            <StudioFixtureRow game={game} viewerId={viewerId} mine={mine} />
          </li>)}
        </ul> : <p role="status" className="text-sm">{needle || scope !== "all" ? "No other matches fit those filters." : "No other scheduled matches yet."}</p>}
        {rows.length > limit && <Button variant="secondary" size="sm" onClick={() => setLimit(limit + 8)}>
          Show more matches · {rows.length - limit} left
        </Button>}
      </CardBody>
    </Card>
  );
}
