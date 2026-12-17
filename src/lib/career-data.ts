import { cache } from "react";
import type { Achievement } from "./achievements";
import { careerBests, careerStats, type CareerStats } from "./career-stats";
import { MATCH_STATUS } from "./constants";
import { loadPlayerActivity, type PlayerActivity, type SignupActivity } from "./player-activity";
import { getPlayerGameFacts } from "./player-game-history";
import { getRosterHistory } from "./player-roster-history";
import { prisma } from "./prisma";
import { profileGameFolds, profileGameRows, type ProfileGameRow } from "./profile-games";
import { loadProfileSeasonRows } from "./profile-season-history";
import { isVoidTenure, type ProfileSeasonRow } from "./profile-seasons";
import type { PlayerRecord } from "./records";

const team = { select: { id: true, name: true, logoUrl: true } } as const;
const fixture = {
  seasonId: true, phase: true, week: true, status: true, homeTeam: team, awayTeam: team,
  season: { select: { name: true, createdAt: true } },
} as const;
type Team = { id: string; name: string; logoUrl: string | null };
type Season = { id: string; name: string };
export type CareerGame = Awaited<ReturnType<typeof getPlayerGameFacts>>[number] & {
  match: {
    seasonId: string; phase: string; week: number; status: string;
    homeTeam: Team; awayTeam: Team; season: { name: string; createdAt: Date };
  };
};
export type CareerRow = ProfileGameRow<CareerGame>;
export type CareerData = {
  activity?: PlayerActivity;
  player: { id: string; name: string; avatarUrl: string | null };
  seasonRows: ProfileSeasonRow[];
  teamLogos: Map<string, string | null>;
  games: CareerRow[];
  seasons?: Season[];
  draftSales: { seasonId: string; teamId: string; price: number }[];
};
export type CareerView = {
  /** Independent of the selected league season. */
  activity?: PlayerActivity;
  player: CareerData["player"];
  seasonId: string | null;
  label: string;
  teams: ProfileSeasonRow[];
  games: CareerRow[];
  stats: CareerStats;
  badges: Achievement[];
  bests: PlayerRecord[];
  titles: number;
};

export function careerPath(id: string, seasonId?: string | null) {
  return "/players/" + encodeURIComponent(id) + "/career" +
    (seasonId ? "?" + new URLSearchParams({ season: seasonId }) : "");
}

/** A later captaincy can change the profile's role label without changing the sale.
 * Never infer an auction price from a captain's budget or an undone purchase. */
export function careerSales(
  tenures: readonly Pick<Awaited<ReturnType<typeof getRosterHistory>>[number],
    "teamId" | "seasonId" | "acquisitionKind" | "price" | "endReason">[],
  rows: readonly ProfileSeasonRow[],
): CareerData["draftSales"] {
  const sales = tenures.flatMap((t) => {
    if (!t.teamId || isVoidTenure(t) || t.acquisitionKind !== "AUCTION" ||
      !rows.some(row => row.seasonId === t.seasonId && row.teamId === t.teamId)) return [];
    return [{ seasonId: t.seasonId, teamId: t.teamId, price: t.price }];
  });
  for (const row of rows) {
    if (row.role?.kind === "drafted" && row.teamId &&
      !sales.some(s => s.seasonId === row.seasonId && s.teamId === row.teamId)) {
      sales.push({ seasonId: row.seasonId, teamId: row.teamId, price: row.role.price });
    }
  }
  return sales;
}

export function careerSeasons(data: CareerData): Season[] {
  if (data.seasons) return data.seasons;
  const names = new Map(data.seasonRows.map(r => [r.seasonId, r.seasonName]));
  for (const { game } of data.games) names.set(game.match.seasonId, game.match.season.name);
  return Array.from(names, ([id, name]) => ({ id, name }));
}

/** Public, read-only history. Reuse the participant reader's trusted payloads.
 * Only join the associated fixture headers, never send raw games to the browser.
 * The profile's season rows decide which tenures and titles are public. */
export const loadCareer = cache(async (id: string, context?: "current" | SignupActivity): Promise<CareerData | null> => {
  if (!id || id.length > 128) return null;
  const player = await prisma.user.findUnique({ where: { id }, select: { id: true, name: true, avatar: true } });
  if (!player) return null;
  const [facts, rosterHistory, activity, covers] = await Promise.all([
    getPlayerGameFacts(id),
    getRosterHistory(id),
    context ? loadPlayerActivity(id, context === "current" ? undefined : context) : undefined,
    prisma.standinAssignment.findMany({
      where: { standinUserId: id, match: { status: MATCH_STATUS.COMPLETED } },
      select: { teamId: true, matchId: true, match: { select: fixture } },
    }),
  ]);
  const ids = [...new Set(facts.map(g => g.matchId))];
  const matches = ids.length ? await prisma.match.findMany({
    where: { id: { in: ids } }, select: { id: true, ...fixture },
  }) : [];
  const byId = new Map(matches.map(m => [m.id, m]));
  const games = facts.flatMap(game => {
    const match = byId.get(game.matchId);
    return match ? [{ ...game, match }] : [];
  });
  const { rows, teamLogos } = await loadProfileSeasonRows(id, { games, rosterHistory, covers });
  const played = profileGameRows(id, games);
  if (!rows.length && !played.length) return null;
  const data: CareerData = {
    player: { id, name: player.name, avatarUrl: player.avatar },
    activity, seasonRows: rows, teamLogos, games: played, draftSales: careerSales(rosterHistory, rows),
  };
  const dates = new Map(rosterHistory.map(t => [t.seasonId, t.seasonCreatedAt.getTime()]));
  for (const m of [...matches, ...covers.map(c => c.match)]) dates.set(m.seasonId, m.season.createdAt.getTime());
  data.seasons = careerSeasons(data).sort((a, b) =>
    (dates.get(b.id) ?? 0) - (dates.get(a.id) ?? 0) || a.id.localeCompare(b.id));
  return data;
});

export const careerView = cache((data: CareerData, seasonId?: string): CareerView | null => {
  const season = seasonId ? careerSeasons(data).find(s => s.id === seasonId) : null;
  if (seasonId && !season) return null;
  const games = seasonId ? data.games.filter(r => r.game.match.seasonId === seasonId) : data.games;
  const teams = seasonId ? data.seasonRows.filter(t => t.seasonId === seasonId) : data.seasonRows;
  return {
    activity: data.activity, player: data.player, seasonId: seasonId ?? null, label: season?.name ?? "Career",
    teams, games, stats: careerStats(games), badges: profileGameFolds(data.player.id, games).badges,
    bests: careerBests(data.player.id, games),
    titles: new Set(teams.filter(t => t.champion).map(t => t.seasonId)).size,
  };
});
