import { formatGameClock } from "./twitch-clip";

// Live scores: what Valve's list of league games in progress says about our
// own series. Pure: live-game-service.ts asks Valve and reads the fixtures,
// live-game.tsx draws it.

/** How often the site asks Valve, and how often an open page asks the site. */
export const LIVE_GAME_REFRESH_MS = 30_000;
/** An open page with nothing live yet asks half as often. */
export const LIVE_GAME_IDLE_MS = 60_000;
/** After Valve stops answering, the last score stands this long, then goes. */
export const LIVE_GAME_STALE_MS = 3 * 60_000;
/**
 * Dota never shows a player the other side's gold, and a player can open this
 * page mid-game: the lead shown is always at least this old.
 */
export const LIVE_GOLD_DELAY_SECONDS = 3 * 60;
/** A series can be live from just before its kickoff until its night is over. */
const LIVE_OPENS_BEFORE_MS = 30 * 60_000;
const LIVE_CLOSES_AFTER_MS = 8 * 3_600_000;

export type LivePlayer = {
  accountId: number;
  heroId: number;
  kills: number;
  deaths: number;
  assists: number;
  netWorth: number;
};
export type ValveLiveGame = {
  dotaMatchId: string;
  leagueId: number;
  /** Seconds on the clock; 0 until the horn. */
  clock: number;
  /** Everyone seated on a side, before and after the draft. */
  seats: { accountId: number; radiant: boolean; heroId: number }[];
  radiant: { kills: number; players: LivePlayer[] };
  dire: { kills: number; players: LivePlayer[] };
};

type Line = { name: string | null; heroId: number; kills: number; deaths: number; assists: number };
export type LiveSide = { kills: number; players: Line[] };
/** One series' game in progress, home side first. No gold but the old lead. */
export type LiveGame = {
  clock: number;
  drafting: boolean;
  home: LiveSide;
  away: LiveSide;
  /** Positive when home led, at `clock` seconds. */
  gold: { clock: number; homeLead: number } | null;
};
export type LiveGames = Record<string, LiveGame>;

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {};
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const count = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;

function side(value: unknown): ValveLiveGame["radiant"] {
  const raw = record(value);
  return {
    kills: count(raw.score),
    players: list(raw.players).map(record).filter((p) => count(p.account_id)).map((p) => ({
      accountId: count(p.account_id), heroId: count(p.hero_id), kills: count(p.kills),
      // Valve's own name for it is singular.
      deaths: count(p.death), assists: count(p.assists), netWorth: count(p.net_worth),
    })),
  };
}

/** Our league's games in a GetLiveLeagueGames answer; null when it isn't one. */
export function readLiveGames(body: unknown, leagueId: number): ValveLiveGame[] | null {
  const result = record(record(body).result);
  // An empty night still answers with a list; anything else is a failed read.
  if (!Array.isArray(result.games)) return null;
  return result.games.map(record).filter((game) => game.league_id === leagueId && count(game.match_id)).map((game) => {
    const board = record(game.scoreboard);
    return {
      dotaMatchId: String(count(game.match_id)),
      leagueId,
      clock: count(board.duration),
      seats: list(game.players).map(record)
        .filter((p) => count(p.account_id) && (p.team === 0 || p.team === 1))
        .map((p) => ({ accountId: count(p.account_id), radiant: p.team === 0, heroId: count(p.hero_id) })),
      radiant: side(board.radiant),
      dire: side(board.dire),
    };
  });
}

export type LiveFixture = {
  matchId: string;
  /** Dota account → the name the site shows, standins included. */
  home: ReadonlyMap<number, string>;
  away: ReadonlyMap<number, string>;
};

/**
 * Whether home is Radiant in this game of this series, or null when it isn't
 * theirs. Three known players on each side settle it: two unknown accounts a
 * side is more than a night's late changes, and no other series shares three.
 */
export function homeIsRadiant(game: ValveLiveGame, fixture: LiveFixture): boolean | null {
  const on = (team: ReadonlyMap<number, string>, radiant: boolean) =>
    game.seats.filter((seat) => seat.radiant === radiant && team.has(seat.accountId)).length;
  if (on(fixture.home, true) >= 3 && on(fixture.away, false) >= 3) return true;
  if (on(fixture.home, false) >= 3 && on(fixture.away, true) >= 3) return false;
  return null;
}

/** Radiant's net worth lead, or null unless all ten are on the board. */
export function radiantLead(game: ValveLiveGame): number | null {
  if (game.radiant.players.length !== 5 || game.dire.players.length !== 5) return null;
  const total = (players: readonly LivePlayer[]) => players.reduce((sum, p) => sum + p.netWorth, 0);
  return total(game.radiant.players) - total(game.dire.players);
}

export type GoldSample = { clock: number; lead: number };

/** Remember this reading, and drop those no page can need any more. */
export function keepGoldSample(samples: readonly GoldSample[], game: ValveLiveGame): GoldSample[] {
  const lead = radiantLead(game);
  const kept = samples.filter((s) => s.clock < game.clock);
  if (lead !== null && game.clock > 0) kept.push({ clock: game.clock, lead });
  const newestShown = kept.findLastIndex((s) => s.clock <= game.clock - LIVE_GOLD_DELAY_SECONDS);
  return kept.slice(Math.max(0, newestShown));
}

/** One series' live game as its page may show it. */
export function liveGameView(
  game: ValveLiveGame,
  fixture: LiveFixture,
  samples: readonly GoldSample[],
): LiveGame | null {
  const homeRadiant = homeIsRadiant(game, fixture);
  if (homeRadiant === null) return null;
  const view = (radiant: boolean): LiveSide => {
    const names = radiant === homeRadiant ? fixture.home : fixture.away;
    const from = radiant ? game.radiant : game.dire;
    return {
      kills: from.kills,
      players: from.players.map((p) => ({
        name: names.get(p.accountId) ?? null, heroId: p.heroId, kills: p.kills, deaths: p.deaths, assists: p.assists,
      })),
    };
  };
  const old = samples.findLast((s) => s.clock <= game.clock - LIVE_GOLD_DELAY_SECONDS);
  return {
    clock: game.clock,
    drafting: game.clock === 0,
    home: view(homeRadiant),
    away: view(!homeRadiant),
    gold: old ? { clock: old.clock, homeLead: homeRadiant ? old.lead : -old.lead } : null,
  };
}

/** The hours a series' page asks for a live score at all. */
export function liveGameWindow(kickoffMs: number): { opensAt: number; closesAt: number } {
  return { opensAt: kickoffMs - LIVE_OPENS_BEFORE_MS, closesAt: kickoffMs + LIVE_CLOSES_AFTER_MS };
}

/** "Drafting", or the clock. */
export function liveClock(game: Pick<LiveGame, "clock" | "drafting">): string {
  return game.drafting ? "Drafting" : formatGameClock(game.clock);
}

/** "+3.2k gold at 14:00", for the side that led; null when level or unknown. */
export function goldLeadText(gold: LiveGame["gold"]): { home: boolean; text: string } | null {
  if (!gold || Math.abs(gold.homeLead) < 100) return null;
  return {
    home: gold.homeLead > 0,
    text: `+${(Math.abs(gold.homeLead) / 1000).toFixed(1)}k gold at ${formatGameClock(gold.clock)}`,
  };
}
