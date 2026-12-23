import { MATCH_STATUS, SEASON_STATUS } from "./constants";
import { isPlayoffPhase, matchResultsOpen } from "./league-lifecycle";
import { STREAM_NIGHT_MS } from "./match-stream";
import { formatLeagueMatchTime } from "./match-time";
import { prisma } from "./prisma";
import { seriesStalled } from "./schedule";
import { getActiveSeason } from "./season";
import { OVERLAY_MATCH_ID } from "./stream-overlay-page";
import { normalizeTeamLogoUrl } from "./team-logo";

type OverlaySide = { id: string; name: string; logoUrl: string | null };
export type OverlayFixture = {
  id: string;
  home: OverlaySide;
  away: OverlaySide;
  label: string;
  live: boolean;
};

/** The public match links, including past series for replay casts. Never
 * load rosters, stream selections or the individual overlay payloads here. */
export async function getOverlayFixtures(): Promise<OverlayFixture[]> {
  const season = await getActiveSeason();
  if (!season || (
    season.status !== SEASON_STATUS.REGULAR_SEASON &&
    season.status !== SEASON_STATUS.PLAYOFFS &&
    season.status !== SEASON_STATUS.COMPLETE
  )) return [];

  const where = { seasonId: season.id };
  const [teams, matches] = await Promise.all([
    prisma.team.findMany({ where, select: { id: true, name: true, logoUrl: true } }),
    prisma.match.findMany({
      where,
      select: {
        id: true, homeTeamId: true, awayTeamId: true, phase: true,
        status: true, scheduledAt: true, completedAt: true, forfeit: true,
      },
    }),
  ]);

  const sides = new Map<string, OverlaySide>();
  for (const { id, name, logoUrl } of teams) {
    const logo = normalizeTeamLogoUrl(logoUrl ?? "");
    sides.set(id, { id, name, logoUrl: "logoUrl" in logo ? logo.logoUrl : null });
  }

  const now = Date.now();
  const rows = matches.flatMap((match) => {
    const { id, phase, status, scheduledAt, completedAt } = match;
    if (!OVERLAY_MATCH_ID.test(id) || id === "league" || id === "channel") return [];
    const home = sides.get(match.homeTeamId);
    const away = sides.get(match.awayTeamId);
    if (!home || !away || home === away) return [];

    // Completed regular series stay available in the playoffs, and all
    // completed rounds stay available until this season is archived.
    if (status === MATCH_STATUS.COMPLETED) {
      const regular = matchResultsOpen(SEASON_STATUS.REGULAR_SEASON, phase);
      if (!regular && (!isPlayoffPhase(phase) || season.status === SEASON_STATUS.REGULAR_SEASON)) return [];
      const date = scheduledAt ?? completedAt;
      const label = date ? `Finished · ${formatLeagueMatchTime(date, "date")}` : "Finished";
      const time = -((completedAt ?? scheduledAt)?.getTime() ?? 0);
      return [{ rank: 3, time, fixture: { id, home, away, label, live: false } }];
    }
    if (status !== MATCH_STATUS.SCHEDULED && status !== MATCH_STATUS.LIVE) return [];
    if (match.forfeit || !matchResultsOpen(season.status, phase)) return [];

    // A kickoff inside tonight's casting window gets priority, but only the
    // match's own state can say it is live. This says nothing about Twitch.
    const stalled = seriesStalled(match, now);
    const live = status === MATCH_STATUS.LIVE && !stalled;
    const label = live ? "Live" : stalled ? "Unfinished"
      : scheduledAt ? formatLeagueMatchTime(scheduledAt, "short") : "Time TBD";
    const offset = scheduledAt ? scheduledAt.getTime() - now : null;
    const tonight = offset != null && offset <= 0 && offset > -STREAM_NIGHT_MS;
    const rank = live ? 0 : tonight ? 1 : offset != null && offset > 0 ? 2 : 4;
    const time = offset == null ? Infinity : Math.abs(offset);
    return [{ rank, time, fixture: { id, home, away, label, live } }];
  });

  return rows.sort((a, b) =>
    a.rank - b.rank || a.time - b.time || a.fixture.id.localeCompare(b.fixture.id),
  ).map(({ fixture }) => fixture);
}
