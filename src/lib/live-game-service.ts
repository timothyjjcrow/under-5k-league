import { INHOUSE_DUEL_STATUS, INHOUSE_STATUS, MATCH_STATUS } from "./constants";
import { effectiveDotaAccountId, type DotaAccountIdentity } from "./dota-account";
import { parseLobbyLeagueId } from "./dota-lobby";
import {
  duelHomeIsRadiant,
  homeIsRadiant,
  keepGoldSample,
  LIVE_GAME_REFRESH_MS,
  LIVE_GAME_STALE_MS,
  liveGameView,
  liveGameWindow,
  liveInhouseView,
  NOTHING_LIVE,
  readLiveGames,
  type GoldSample,
  type LiveAnswer,
  type LiveFixture,
  type ValveLiveGame,
} from "./live-game";
import { prisma } from "./prisma";
import { singleActiveSeason } from "./season";

// Live scores for the series and inhouse games being played right now, from Valve's list of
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
  answer: LiveAnswer;
  /** Radiant's lead over time, by Dota match: the page shows an old one. */
  gold: Map<string, GoldSample[]>;
  pending: Promise<void> | null;
};

// Route handlers and pages load this module separately; the store is shared.
const STORE = Symbol.for("ggd2l.liveGames");

function store(): Store {
  const holder = globalThis as typeof globalThis & { [STORE]?: Store };
  return (holder[STORE] ??= { askedAt: 0, answeredAt: 0, answer: NOTHING_LIVE, gold: new Map(), pending: null });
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

/**
 * The inhouse games and 1v1s under way, by lobby or 1v1 id, with each player's
 * user id where a series has a name. The ticket is shared by both leagues, so
 * only its players say whose a game is.
 */
async function liveInhouse(): Promise<{ leagueId: number; lobbies: LiveFixture[]; duels: LiveFixture[] } | null> {
  const leagueId = parseLobbyLeagueId(process.env.DOTA_INHOUSE_LEAGUE_ID);
  if (!leagueId) return null;
  const user = { select: { id: true, steamId: true, dotaAccountIdV2: true, legacyDotaAccountId: true } };
  const [lobbies, duels] = await Promise.all([
    prisma.inhouseLobby.findMany({
      where: { status: INHOUSE_STATUS.IN_PROGRESS },
      select: { id: true, radiantTeam: true, players: { select: { team: true, user } } },
    }),
    prisma.inhouseDuel.findMany({
      where: { status: INHOUSE_DUEL_STATUS.PLAYING },
      select: { id: true, radiantUser: user, direUser: user },
    }),
  ]);
  if (!lobbies.length && !duels.length) return null;
  const ids = (people: ({ id: string } & DotaAccountIdentity)[]) => new Map(people.flatMap((person) => {
    const account = effectiveDotaAccountId(person);
    return account ? [[account, person.id] as const] : [];
  }));
  return {
    leagueId,
    lobbies: lobbies.map((lobby) => {
      const side = (radiant: boolean) =>
        ids(lobby.players.filter((p) => p.team && (p.team === lobby.radiantTeam) === radiant).map((p) => p.user));
      return { matchId: lobby.id, home: side(true), away: side(false) };
    }),
    duels: duels.map((duel) => ({ matchId: duel.id, home: ids([duel.radiantUser]), away: ids([duel.direUser]) })),
  };
}

/** Null when Valve didn't answer: never the same as "nothing is on". */
async function askValve(key: string, leagueIds: readonly number[]): Promise<ValveLiveGame[] | null> {
  try {
    const res = await fetch(`${LIVE_GAMES_URL}?key=${key}`, {
      cache: "no-store", signal: AbortSignal.timeout(LIVE_GAMES_TIMEOUT_MS),
    });
    return res.ok ? readLiveGames(await res.json(), leagueIds) : null;
  } catch {
    // The URL holds the key, so nothing about the failure is logged.
    return null;
  }
}

async function refresh(state: Store, key: string, nowMs: number): Promise<void> {
  const [open, inhouse] = await Promise.all([liveFixtures(nowMs), liveInhouse()]);
  const tickets = [open, inhouse].flatMap((part) => (part ? [part.leagueId] : []));
  const live = tickets.length ? await askValve(key, tickets) : [];
  if (!live) return;
  const gold = new Map(live.map((game) => [game.dotaMatchId, keepGoldSample(state.gold.get(game.dotaMatchId) ?? [], game)]));
  const views = (leagueId: number | undefined, fixtures: readonly LiveFixture[], sides = homeIsRadiant) =>
    fixtures.flatMap((fixture) => live.flatMap((game) => {
      const view = game.leagueId === leagueId
        ? liveGameView(game, fixture, gold.get(game.dotaMatchId)!, sides)
        : null;
      return view ? [[fixture.matchId, view] as const] : [];
    }));
  const answer: LiveAnswer = {
    games: Object.fromEntries(views(open?.leagueId, open?.fixtures ?? [])),
    inhouse: Object.fromEntries([
      ...views(inhouse?.leagueId, inhouse?.lobbies ?? []),
      ...views(inhouse?.leagueId, inhouse?.duels ?? [], duelHomeIsRadiant),
    ].map(([id, view]) => [id, liveInhouseView(view)])),
  };
  state.gold = gold;
  state.answer = answer;
  state.answeredAt = nowMs;
}

/** The last answer, if it is still worth showing. Asks nobody. */
export function peekLiveGames(nowMs = Date.now()): LiveAnswer {
  const state = store();
  return nowMs - state.answeredAt <= LIVE_GAME_STALE_MS ? state.answer : NOTHING_LIVE;
}

/** What is being played now. Every caller shares one refresh. */
export async function getLiveGames(nowMs = Date.now()): Promise<LiveAnswer> {
  const key = process.env.STEAM_API_KEY;
  if (!key) return NOTHING_LIVE;
  const state = store();
  if (!state.pending && nowMs - state.askedAt >= LIVE_GAME_REFRESH_MS) {
    state.askedAt = nowMs;
    state.pending = refresh(state, key, nowMs)
      .catch(() => console.error("[live-games] could not read who is playing"))
      .finally(() => { state.pending = null; });
  }
  await state.pending;
  return peekLiveGames(nowMs);
}
