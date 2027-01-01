import { MATCH_STATUS } from "./constants";
import { effectiveDotaAccountId } from "./dota-account";
import {
  keepGoldSample,
  LIVE_GAME_REFRESH_MS,
  LIVE_GAME_STALE_MS,
  liveGameView,
  liveGameWindow,
  readLiveGames,
  type GoldSample,
  type LiveFixture,
  type LiveGames,
  type ValveLiveGame,
} from "./live-game";
import { prisma } from "./prisma";
import { singleActiveSeason } from "./season";

// Live scores for the series being played right now, from Valve's list of
// league games in progress. Nothing is stored: the last answer lives in this
// process and every reader shares it, so however many pages are open Valve is
// asked at most once every LIVE_GAME_REFRESH_MS, and only while one is.
// It moves no league state: results still come from the worker's import.

const LIVE_GAMES_URL = "https://api.steampowered.com/IDOTA2Match_570/GetLiveLeagueGames/v1/";
const LIVE_GAMES_TIMEOUT_MS = 8_000;

type Store = {
  /** When the last refresh began, so a slow or failing Valve isn't asked again at once. */
  askedAt: number;
  /** When Valve last answered (or there was nothing to ask about). */
  answeredAt: number;
  games: LiveGames;
  /** Radiant's lead over time, by Dota match: the page shows an old one. */
  gold: Map<string, GoldSample[]>;
  pending: Promise<void> | null;
};

// Route handlers and pages load this module separately; the store is shared.
const STORE = Symbol.for("ggd2l.liveGames");

function store(): Store {
  const holder = globalThis as typeof globalThis & { [STORE]?: Store };
  return (holder[STORE] ??= { askedAt: 0, answeredAt: 0, games: {}, gold: new Map(), pending: null });
}

export function resetLiveGamesForTests() {
  delete (globalThis as typeof globalThis & { [STORE]?: Store })[STORE];
}

/** The ticket and the series that could be on now, with who may be in them. */
async function liveFixtures(nowMs: number): Promise<{ leagueId: number; fixtures: LiveFixture[] } | null> {
  const season = singleActiveSeason(await prisma.season.findMany({
    where: { isActive: true }, take: 2, select: { id: true, dotaLeagueId: true },
  }));
  const leagueId = Number(season?.dotaLeagueId);
  if (!season || !Number.isSafeInteger(leagueId) || leagueId <= 0) return null;
  const { opensAt, closesAt } = liveGameWindow(0);
  const person = { select: { name: true, steamId: true, dotaAccountIdV2: true, legacyDotaAccountId: true } };
  const team = { select: { members: { where: { seasonId: season.id }, select: { user: person } } } };
  const matches = await prisma.match.findMany({
    where: {
      seasonId: season.id,
      status: { not: MATCH_STATUS.COMPLETED },
      scheduledAt: { gte: new Date(nowMs - closesAt), lte: new Date(nowMs - opensAt) },
    },
    select: {
      id: true, homeTeamId: true, homeTeam: team, awayTeam: team,
      standins: { select: { teamId: true, standin: person } },
    },
  });
  if (!matches.length) return null;
  return {
    leagueId,
    fixtures: matches.map((match) => {
      const names = (side: "home" | "away") => {
        const people = [
          ...(side === "home" ? match.homeTeam : match.awayTeam).members.map((m) => m.user),
          ...match.standins.filter((s) => (s.teamId === match.homeTeamId) === (side === "home")).map((s) => s.standin),
        ];
        return new Map(people.flatMap((user) => {
          const account = effectiveDotaAccountId(user);
          return account ? [[account, user.name] as const] : [];
        }));
      };
      return { matchId: match.id, home: names("home"), away: names("away") };
    }),
  };
}

/** Null when Valve didn't answer: never the same as "nothing is on". */
async function askValve(key: string, leagueId: number): Promise<ValveLiveGame[] | null> {
  try {
    const res = await fetch(`${LIVE_GAMES_URL}?key=${key}`, {
      cache: "no-store", signal: AbortSignal.timeout(LIVE_GAMES_TIMEOUT_MS),
    });
    return res.ok ? readLiveGames(await res.json(), leagueId) : null;
  } catch {
    // The URL holds the key, so nothing about the failure is logged.
    return null;
  }
}

async function refresh(state: Store, key: string, nowMs: number): Promise<void> {
  const open = await liveFixtures(nowMs);
  const live = open ? await askValve(key, open.leagueId) : [];
  if (!live) return;
  const gold = new Map(live.map((game) => [game.dotaMatchId, keepGoldSample(state.gold.get(game.dotaMatchId) ?? [], game)]));
  const games: LiveGames = {};
  for (const fixture of open?.fixtures ?? []) {
    for (const game of live) {
      const view = liveGameView(game, fixture, gold.get(game.dotaMatchId)!);
      if (view) games[fixture.matchId] = view;
    }
  }
  state.gold = gold;
  state.games = games;
  state.answeredAt = nowMs;
}

/** The last answer, if it is still worth showing. Asks nobody. */
export function peekLiveGames(nowMs = Date.now()): LiveGames {
  const state = store();
  return nowMs - state.answeredAt <= LIVE_GAME_STALE_MS ? state.games : {};
}

/** Our series being played, by match id. Every caller shares one refresh. */
export async function getLiveGames(nowMs = Date.now()): Promise<LiveGames> {
  const key = process.env.STEAM_API_KEY;
  if (!key) return {};
  const state = store();
  if (!state.pending && nowMs - state.askedAt >= LIVE_GAME_REFRESH_MS) {
    state.askedAt = nowMs;
    state.pending = refresh(state, key, nowMs)
      .catch(() => console.error("[live-games] could not read the fixtures"))
      .finally(() => { state.pending = null; });
  }
  await state.pending;
  return peekLiveGames(nowMs);
}
