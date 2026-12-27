import { notFound } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { headers } from "next/headers";
import { MATCH_LIST_ORDER } from "@/lib/schedule";
import { singleSearchParam } from "@/lib/search-params";
import { parseFormatConfig } from "@/lib/season-format";
import { resolveSeasonScope } from "@/lib/season-scope";
import { projectScenario, simulationCodec } from "@/lib/simulator";

/** Both the rooting guide and simulator follow the same season and validated
 * hypotheses. Keep each projection scoped to its request and read-only. */
export async function loadSimulationView(params: Record<string, string | string[] | undefined>) {
  function read(key: string, max = 128) {
    const raw = singleSearchParam(params[key]);
    if (raw === null || (raw && (raw.length > max || !/^[A-Za-z0-9_.-]+$/.test(raw)))) notFound();
    return raw;
  }
  const requested = read("team");
  const p = read("p", 4096);
  const b = read("b", 650);
  const seasonId = read("season");
  // This crawler followed thousands of picks on the EU site in a few
  // hours. Skip the projection even for URLs queued before robots.txt
  // changed. The canonical pages and social previews remain available.
  if ((p || b) && /\bmeta-externalagent\b/i.test((await headers()).get("user-agent") ?? "")) {
    return { description: "Open the league simulator to try your own picks.", seasonName: undefined } as const;
  }
  const [season, viewer] = await Promise.all([resolveSeasonScope(seasonId), requested ? null : getSessionUser()]);
  const empty = (description: string) => ({ description, seasonName: season?.name } as const);
  if (!season || !["REGULAR_SEASON", "PLAYOFFS", "COMPLETE"].includes(season.status)) {
    return empty("The simulator opens when the regular season starts.");
  }
  if (parseFormatConfig(season.formatConfig).kind === "UNREADABLE") {
    return empty("The saved format could not be read. Ask an admin to check the season settings.");
  }
  const [teams, matches, mine] = await Promise.all([
    prisma.team.findMany({ where: { seasonId: season.id },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      select: { id: true, name: true, logoUrl: true, withdrawn: true, groupKey: true } }),
    prisma.match.findMany({
      where: { seasonId: season.id }, orderBy: MATCH_LIST_ORDER,
      select: {
        id: true, week: true, scheduledAt: true, phase: true, status: true, bracketSlot: true,
        bestOf: true, homeTeamId: true, awayTeamId: true, homeScore: true, awayScore: true,
        winnerTeamId: true, forfeit: true,
      },
    }),
    viewer && !requested ? prisma.teamMember.findFirst({
      where: { userId: viewer.id, seasonId: season.id }, select: { teamId: true },
    }) : null,
  ]);
  if (teams.length < 2 || !matches.length) return empty("This season needs published fixtures first.");
  const byId = new Map(teams.map((team) => [team.id, team]));
  if (requested && !byId.has(requested)) notFound();
  const focus = requested ?? (mine && !byId.get(mine.teamId)?.withdrawn ? mine.teamId : null)
    // Once the playoffs start, open on a team that still has a series to play.
    ?? matches.find((m) => (m.phase === "PLAYOFF" || m.phase === "FINAL") && m.status !== "COMPLETED")?.homeTeamId
    ?? teams.find((t) => !t.withdrawn)?.id ?? null;
  const input = { teams, matches, season };
  const { href, read: decode } = simulationCodec(input);
  const parsed = decode(p, b);
  const view = projectScenario(input, { focus, results: parsed.results, bracket: parsed.bracket });
  return { input, byId, focus, href, view, stale: parsed.stale || view.dropped };
}
