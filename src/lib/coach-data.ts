import { type Game } from "@prisma/client";
import { fetchGamesForPlayers } from "./game-participants";
import { prisma } from "./prisma";
import { decodeGamePlayers, trustedGamePlayers } from "./player-stats";
import { parseRoles } from "./roles";
import type { CoachGame } from "./coach-types";
import { INHOUSE_COACH, inhouseCoachAppearances } from "./coach-inhouse";
import { INHOUSE_STATUS } from "./constants";
import { loadGameStories } from "./game-story-service";
import { inhousePlayedAt } from "./inhouse-history";

type Registration = { userId: string; roles: string; mmr: number };
type GameRow = Pick<Game, "id" | "matchId" | "dotaMatchId" | "players" | "durationSecs" |
  "startTime" | "radiantWin" | "radiantScore" | "direScore">;
type Seat = {
  teamId: string;
  userId: string;
  confirmedAt: Date;
  supersededAt: Date | null;
  position: number | null;
  mmr: number | null;
};

export function coachAppearances(game: GameRow, registrations: Map<string, Registration>, seats: Seat[]): CoachGame[] {
  const lines = trustedGamePlayers(decodeGamePlayers(game.players, { coach: true, durationSecs: game.durationSecs }));
  const totals = { radiant: 0, dire: 0 };
  for (const line of lines) totals[line.isRadiant ? "radiant" : "dire"] += line.kills;
  const at = game.startTime * 1000;
  // A later captain edit must never rewrite who planned to play this game.
  const active = seats.filter(s => s.confirmedAt.getTime() <= at && (!s.supersededAt || s.supersededAt.getTime() > at));
  return lines.flatMap<CoachGame>(line => {
    if (!line.userId) return [];
    const signup = registrations.get(line.userId);
    const roles = parseRoles(signup?.roles);
    const options = active.filter(s => s.userId === line.userId && s.teamId === line.teamId);
    const seat = options.length === 1 ? options[0] : undefined;
    const planned = line.plannedPosition ?? seat?.position;
    const position = line.playedPosition ?? (planned && planned > 0 && planned <= 5 ? planned :
      roles.length === 1 ? Number(roles[0]) : null);
    const mmr = [line.ratingSnapshot, seat?.mmr, signup?.mmr].find(
      (n): n is number => !!n && Number.isInteger(n) && n > 0 && n <= 100_000,
    );
    const sideKills = line.isRadiant ? totals.radiant : totals.dire;
    const score = line.isRadiant ? game.radiantScore : game.direScore;
    const kills = score > 0 ? score : sideKills;
    return [{
      id: game.id, matchId: game.matchId, dotaMatchId: game.dotaMatchId,
      startTime: game.startTime, durationSecs: game.durationSecs, userId: line.userId,
      heroId: line.heroId, won: line.isRadiant === game.radiantWin,
      position, positionSource: !position ? null : line.playedPosition ? "played" :
        planned === position ? "planned" : "signup",
      mmr: mmr ?? null, kills: line.kills, deaths: line.deaths, assists: line.assists,
      teamKills: kills > 0 && kills >= sideKills && kills >= line.kills + line.assists ? kills : null,
      gpm: line.gpm, xpm: line.xpm, lastHits: line.lastHits, heroDamage: line.heroDamage,
      towerDamage: line.towerDamage, replay: line.coachReplay ?? null,
    }];
  });
}

export async function loadCoach(userId: string, seasonId?: string) {
  const personal = await fetchGamesForPlayers([userId]);
  const matches = [...new Set(personal.map(game => game.matchId))];
  const [league, inhouse] = await Promise.all([
    matches.length ? prisma.season.findMany({
      where: { matches: { some: { id: { in: matches } } } },
      select: { id: true, name: true }, orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    }) : [],
    prisma.inhouseLobby.findFirst({
      where: { status: INHOUSE_STATUS.COMPLETED, boxScore: { contains: `"userId":${JSON.stringify(userId)}` } },
      select: { id: true },
    }),
  ]);
  // Inhouse games sit in the season list, last: league and inhouse are never
  // compared with each other.
  const seasons = inhouse ? [...league, INHOUSE_COACH] : league;
  const selected = seasonId ? seasons.find(s => s.id === seasonId) : seasons[0];
  if (!selected) return null;
  if (selected === INHOUSE_COACH) return { seasons, selected, ...await loadInhouseCoach(userId) };
  const scope = { seasonId: selected.id };
  // Peer identities and rating snapshots never leave the server. Query one
  // season, keeping archived seasons and unrelated competitions separate.
  const [games, regs, plans] = await Promise.all([
    prisma.game.findMany({
      where: { match: scope },
      select: { id: true, matchId: true, dotaMatchId: true, players: true, durationSecs: true,
        startTime: true, radiantWin: true, radiantScore: true, direScore: true },
      orderBy: [{ startTime: "desc" }, { id: "asc" }],
    }),
    prisma.registration.findMany({ where: { ...scope, status: "ACTIVE" }, select: { userId: true, roles: true, mmr: true } }),
    prisma.matchLineup.findMany({
      where: { match: scope },
      select: { matchId: true, teamId: true, confirmedAt: true, supersededAt: true,
        seats: { select: { userId: true, position: true, mmr: true } } },
    }),
  ]);
  const registrations = new Map(regs.map(r => [r.userId, r]));
  const seats = new Map<string, Seat[]>();
  for (const { matchId, seats: rows, ...plan } of plans) {
    const group = seats.get(matchId) ?? [];
    group.push(...rows.map(s => ({ ...s, ...plan })));
    seats.set(matchId, group);
  }
  const mine: CoachGame[] = [], peers: CoachGame[] = [];
  for (const game of games) {
    for (const row of coachAppearances(game, registrations, seats.get(game.matchId) ?? [])) {
      (row.userId === userId ? mine : peers).push(row);
    }
  }
  return { seasons, selected, mine, peers };
}

/** The newest finished inhouse games a review reads, everyone's. */
const INHOUSE_GAMES = 400;

async function loadInhouseCoach(userId: string) {
  const rows = await prisma.inhouseLobby.findMany({
    where: { status: INHOUSE_STATUS.COMPLETED, boxScore: { not: "[]" } },
    select: {
      id: true, winnerTeam: true, radiantTeam: true, durationSecs: true, boxScore: true, dotaMatchId: true,
      radiantScore: true, direScore: true, matchStartTime: true, startedAt: true, createdAt: true,
      players: { select: { userId: true, mmr: true } },
    },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: INHOUSE_GAMES,
  });
  const stories = await loadGameStories(rows.map((row) => row.dotaMatchId));
  const mine: CoachGame[] = [], peers: CoachGame[] = [];
  for (const row of rows) {
    const lobby = { ...row, startTime: Math.floor(inhousePlayedAt(row).getTime() / 1000) };
    for (const game of inhouseCoachAppearances(lobby, stories.get(row.dotaMatchId ?? "") ?? null)) {
      (game.userId === userId ? mine : peers).push(game);
    }
  }
  mine.sort((a, b) => b.startTime - a.startTime || a.id.localeCompare(b.id));
  return { mine, peers };
}
