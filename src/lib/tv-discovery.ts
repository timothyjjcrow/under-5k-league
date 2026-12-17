import type { MatchStream, MatchStreams, StreamKind } from "./match-stream";

/** Public mini index for decorations and links. The TV page still checks
 * eligibility before offering a player. Never serialize plans or preferences. */
export type TvListing = { login: string; userId: string | null; matchId: string | null };

export function liveTvListings({ streams, players }: Pick<MatchStreams, "streams" | "players">): TvListing[] {
  return [
    ...streams.map(({ login, userId, match }) => ({ login, userId: userId ?? null, matchId: match.id })),
    ...players.map(({ login, userId }) => ({ login, userId, matchId: null })),
  ];
}

export function tvPath(matchId: string | null, login?: string) {
  const params = new URLSearchParams();
  if (matchId) params.set("match", matchId);
  if (login) params.set("channel", login);
  return params.size ? "/watch?" + params : "/watch";
}

export function tvAngleRank(kind?: StreamKind) {
  return kind === "commentary" ? 2 : kind === "pov" ? 4 : 3;
}

/** Keep the first airing order of the series. Commentary is a natural
 * starting point, with the other perspectives one tap away. */
export function groupBroadcasts(streams: MatchStream[]) {
  const groups = new Map<string, MatchStream[]>();
  for (const stream of streams) {
    const id = stream.match.id;
    const group = groups.get(id);
    if (group) group.push(stream);
    else groups.set(id, [stream]);
  }
  return Array.from(groups.values(), group =>
    group.sort((a, b) => tvAngleRank(a.kind) - tvAngleRank(b.kind)));
}
