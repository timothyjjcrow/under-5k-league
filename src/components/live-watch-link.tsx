"use client";

import { WatchLink } from "@/components/watch-link";
import { useTvListings } from "@/components/tv-listings";
import { tvPath } from "@/lib/tv-discovery";

/** Show broadcasters only after verification. Resolve a team through
 * its actual fixtures so a player's pub never shows up as team coverage. */
export function LiveWatchLink(props: { playerId: string } | { matchIds: string[] }) {
  const live = useTvListings();
  if (!live?.length) return null;
  const player = "playerId" in props;
  const stream = player
    ? live.find(row => row.userId === props.playerId)
    : live.find(row => row.matchId && props.matchIds.includes(row.matchId));
  if (!stream) return null;
  const label = player && !stream.matchId ? "Watch Dota 2 live" : "Watch live";
  return (
    <WatchLink href={tvPath(stream.matchId, player ? stream.login : undefined)}
      data-watch-live={player ? "player" : "match"}
      className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-md border border-danger/40 bg-danger/10 px-2.5 text-sm font-semibold text-danger-soft hover:bg-danger/20">
      <span aria-hidden>▶</span> {label}
    </WatchLink>
  );
}
