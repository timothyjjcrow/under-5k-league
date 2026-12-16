import type { CareerView } from "./career-data";
import { isVoidTenure } from "./profile-seasons";
import type { RivalIdentity, RivalPeer } from "./rivalries";

type CaptainTeam = {
  id: string;
  seasonId: string;
  captain: RivalIdentity;
  rosterTenures: {
    teamId: string | null;
    seasonId: string;
    endReason: string | null;
    isCaptainAtJoin: boolean | null;
    user: RivalIdentity | null;
  }[];
};

export type CaptainHistory = {
  captain: RivalIdentity;
  teams: { id: string; name: string; season: string; earlier: boolean }[];
  peer: RivalPeer | null;
  laterMeeting: { gameId: string; matchId: string } | null;
};

/** A team record identifies its listed captain. A retained captain designation
 * also identifies a previous one. Neither gives a game-by-game leadership log.
 * Use appearances for the teams and actual game sides for shared records. */
export function seasonCaptains(
  view: Pick<CareerView, "player" | "teams" | "games" | "seasonId">,
  peers: readonly RivalPeer[],
  teams: readonly CaptainTeam[],
): CaptainHistory[] {
  const byTeam = new Map(teams.map(t => [t.id, t]));
  const byPeer = new Map(peers.map(p => [p.id, p]));
  const history = new Map<string, CaptainHistory>();

  for (const row of view.teams) {
    if (!row.teamId || row.games < 1 || (view.seasonId && row.seasonId !== view.seasonId)) continue;
    const team = byTeam.get(row.teamId);
    if (!team || team.seasonId !== row.seasonId) continue;
    const captains = [team.captain];
    for (const tenure of team.rosterTenures) {
      if (tenure.isCaptainAtJoin && tenure.user && !isVoidTenure(tenure) &&
        tenure.seasonId === team.seasonId && tenure.teamId === team.id) captains.push(tenure.user);
    }
    for (const captain of captains) {
      if (captain.id === view.player.id) continue;
      const entry: CaptainHistory = history.get(captain.id) ?? {
        captain, teams: [], peer: byPeer.get(captain.id) ?? null, laterMeeting: null,
      };
      if (!entry.teams.some(t => t.id === team.id)) {
        entry.teams.push({ id: team.id, name: row.teamName, season: row.seasonName, earlier: captain.id !== team.captain.id });
      }
      history.set(captain.id, entry);
    }
  }

  // Only call out a later meeting if it followed the last shared game as
  // teammates. A missing teammate timestamp prevents establishing that order.
  const lastAlly = new Map<string, number>();
  const lastRival = new Map<string, { gameId: string; matchId: string; time: number }>();
  for (const { game, parsed, stat } of view.games) {
    if (view.seasonId && game.match.seasonId !== view.seasonId) continue;
    for (const line of parsed) {
      const id = line.userId;
      if (!id || !history.has(id)) continue;
      if (line.isRadiant === stat.isRadiant) {
        lastAlly.set(id, Math.max(lastAlly.get(id) ?? 0, game.startTime > 0 ? game.startTime : Infinity));
      } else if (game.startTime > (lastRival.get(id)?.time ?? 0)) {
        lastRival.set(id, { gameId: game.id, matchId: game.matchId, time: game.startTime });
      }
    }
  }
  for (const [id, entry] of history) {
    const ally = lastAlly.get(id);
    const rival = lastRival.get(id);
    if (ally && rival && rival.time > ally) {
      entry.laterMeeting = { gameId: rival.gameId, matchId: rival.matchId };
    }
  }
  return [...history.values()];
}
