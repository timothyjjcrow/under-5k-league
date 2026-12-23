import { MATCH_PHASE, MATCH_STATUS, SEASON_STATUS } from "./constants";
import { tablePlace } from "./home-slate";
import { matchResultsOpen } from "./league-lifecycle";
import { STREAM_NIGHT_MS } from "./match-stream";
import { formatLeagueMatchTime } from "./match-time";
import { projectPlayoffField } from "./playoff-field";
import { prisma } from "./prisma";
import { rootingGuideHref } from "./rooting-link";
import { getSeasonMatches } from "./queries";
import { groupPlayoffRounds, matchRoundLabel } from "./schedule";
import { getActiveSeason } from "./season";
import { standingsSections } from "./season-groups";

export type TvTeam = { id: string; name: string; logoUrl: string | null };
export type TvRow = TvTeam & {
  place: string;
  wins: number;
  draws: number;
  losses: number;
  points: number;
  withdrawn: boolean;
};
export type TvGroup = { label: string; playoffCut?: number; rows: TvRow[] };
export type TvFixture = {
  id: string;
  home: TvTeam;
  away: TvTeam;
  scheduledAt: string;
  scheduledLabel: string;
  bestOf: number;
  round: string;
};
export type TvGuide = {
  seasonId?: string;
  seasonName: string | null;
  groups: TvGroup[];
  rootingHref?: string;
  fixtures: TvFixture[];
};

/** Public league context only. A scheduled series is never evidence that a
 * broadcast is planned or live. Only getMatchStreams can supply channels. */
export async function getTvGuide(nowMs = Date.now()): Promise<TvGuide> {
  const season = await getActiveSeason();
  if (!season || season.status === SEASON_STATUS.SIGNUPS || season.status === SEASON_STATUS.DRAFT) {
    return { seasonName: season?.name ?? null, groups: [], fixtures: [] };
  }
  const [teams, matches] = await Promise.all([
    prisma.team.findMany({
      where: { seasonId: season.id },
      select: { id: true, name: true, logoUrl: true, groupKey: true, withdrawn: true },
    }),
    getSeasonMatches(season.id),
  ]);
  if (!teams.length) return { seasonName: season.name, groups: [], fixtures: [] };

  const byId = new Map(teams.map(({ id, name, logoUrl, withdrawn }) => [
    id, { crest: { id, name, logoUrl }, withdrawn },
  ]));
  // Use the schedule's actual tables, including group-local places, ties
  // and the results of extra tiebreaker games. No raw user or match rows.
  const field = projectPlayoffField(teams, matches, season);
  const groups = standingsSections(field).map(({ label, standings, playoffCut }) => ({
    label, playoffCut,
    rows: standings.map(({ teamId, played, wins, draws, losses, points }) => {
      const { crest, withdrawn } = byId.get(teamId)!;
      const rank = tablePlace(standings, teamId)!;
      const place = played ? `${rank.tied ? "=" : ""}${rank.place}` : "–";
      return { ...crest, place, wins, draws, losses, points, withdrawn };
    }),
  }));

  const { totalRounds } = groupPlayoffRounds(matches.filter(
    (m) => m.phase === MATCH_PHASE.PLAYOFF || m.phase === MATCH_PHASE.FINAL,
  ));
  // Keep the crests available through the entire sharing window. The
  // schedule has the archive, unscheduled series and rulings.
  const fixtures = matches.flatMap((m) => {
    if (!m.scheduledAt || m.scheduledAt.getTime() <= nowMs - STREAM_NIGHT_MS ||
      m.status === MATCH_STATUS.COMPLETED || m.forfeit || !matchResultsOpen(season.status, m.phase)) return [];
    const home = byId.get(m.homeTeamId)?.crest;
    const away = byId.get(m.awayTeamId)?.crest;
    if (!home || !away) return [];
    return [{
      id: m.id, home, away, scheduledAt: m.scheduledAt.toISOString(),
      // Use the same initial text during hydration. WebKit and Node can
      // choose different separators even for the same locale and zone.
      scheduledLabel: formatLeagueMatchTime(m.scheduledAt, "full"),
      bestOf: m.bestOf, round: matchRoundLabel(m, totalRounds),
    }];
  }).sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt) || a.id.localeCompare(b.id));
  const rootingHref = rootingGuideHref(season, field, matches);
  return { seasonId: season.id, seasonName: season.name, groups, fixtures, ...(rootingHref && { rootingHref }) };
}
