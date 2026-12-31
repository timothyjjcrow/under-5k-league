import { competitionRanks } from "./leader-ranking";
import { MATCH_STATUS } from "./constants";
import { doubleSlotCode, doubleSlotReset, isDoubleSlot } from "./double-elimination";
import { predictionOpen } from "./pickem";
import { bracketSkeleton } from "./schedule";
import { bracketDraw } from "./sim-bracket";

// The whole-bracket Pick'em and the playoff five, two games that both close
// at the first playoff series. Pure: playoff-games-service.ts reads and saves.

export const PLAYOFF_GAME = { FIVE: "FIVE", BRACKET: "BRACKET" } as const;
export type PlayoffGame = (typeof PLAYOFF_GAME)[keyof typeof PLAYOFF_GAME];

export type PlayoffGameMatch = {
  id: string;
  phase: string;
  bracketSlot: string | null;
  status: string;
  homeTeamId: string;
  awayTeamId: string;
  winnerTeamId: string | null;
  scheduledAt: Date | null;
};

/** One series of the draw: its opening teams, or the series that fill it. */
export type BracketSeries = {
  code: string;
  label: string;
  roundLabel: string;
  round: number;
  final: boolean;
  points: number;
  home: string | null;
  away: string | null;
  /** "W:R0M0" is that series' winner and "L:UQF1" its loser. */
  from: readonly [string, string] | null;
};

/** Picked winners by series code. */
export type BracketPicks = Record<string, string>;

/** 1 for an opening series, 2 for each after it, 4 for the champion. */
export const BRACKET_POINTS = { OPENING: 1, LATER: 2, CHAMPION: 4 } as const;

/**
 * Both games close together: at the first playoff kickoff, or as soon as any
 * series is live or finished. A series with no time yet doesn't close them.
 */
export function playoffGamesOpen(matches: readonly PlayoffGameMatch[], now = new Date()): boolean {
  return matches.length > 0 && matches.every((match) => predictionOpen(match, now));
}

/** The first kickoff, epoch ms; null while none has a time. */
export function playoffGamesLock(matches: readonly PlayoffGameMatch[]): number | null {
  const times = matches.flatMap((match) => match.scheduledAt?.getTime() ?? []);
  return times.length ? Math.min(...times) : null;
}

/**
 * The published draw as series to call, or null for a bracket without slots
 * (seasons from before them). A grand final reset isn't a series of its own:
 * calling the grand final calls the champion.
 */
export function bracketSeries(matches: readonly PlayoffGameMatch[]): BracketSeries[] | null {
  const openers = bracketSkeleton([...matches]).rounds[0]?.slots ?? [];
  if (!openers.length || openers.some((match) => !match?.bracketSlot)) return null;
  const slot = openers[0]!.bracketSlot;
  const double = isDoubleSlot(slot);
  return bracketDraw(openers.length * 2, double, double && doubleSlotReset(slot))
    .filter((series) => series.code !== "RESET")
    .map((series) => ({
      code: series.code, label: series.label, roundLabel: series.roundLabel, round: series.round,
      final: series.final, from: series.from,
      points: series.final ? BRACKET_POINTS.CHAMPION : series.round === 0 ? BRACKET_POINTS.OPENING : BRACKET_POINTS.LATER,
      home: series.from ? null : openers[series.index]!.homeTeamId,
      away: series.from ? null : openers[series.index]!.awayTeamId,
    }));
}

export type FilledSeries = BracketSeries & { pick: string | null };

/**
 * The bracket as someone called it: each later series holds the teams their
 * earlier picks sent there. A pick for a team that can't be in that series is
 * dropped, so changing one pick clears what hung on it.
 */
export function fillBracket(series: readonly BracketSeries[], picks: BracketPicks): FilledSeries[] {
  const feeds = new Map<string, string | null>();
  return series.map((slot) => {
    const home = slot.from ? feeds.get(slot.from[0]) ?? null : slot.home;
    const away = slot.from ? feeds.get(slot.from[1]) ?? null : slot.away;
    const wanted = Object.hasOwn(picks, slot.code) ? picks[slot.code] : null;
    const pick = wanted !== null && (wanted === home || wanted === away) ? wanted : null;
    feeds.set(`W:${slot.code}`, pick);
    feeds.set(`L:${slot.code}`, pick === null ? null : pick === home ? away : home);
    return { ...slot, home, away, pick };
  });
}

/** The picks a filled bracket kept, and whether every series has one. */
export function keptPicks(filled: readonly FilledSeries[]): { picks: BracketPicks; complete: boolean } {
  const picks = Object.fromEntries(filled.flatMap((slot) => (slot.pick ? [[slot.code, slot.pick]] : [])));
  return { picks, complete: filled.length > 0 && filled.every((slot) => slot.pick !== null) };
}

/** Who won each finished series, by series code. */
export function bracketResults(matches: readonly PlayoffGameMatch[]): Map<string, string> {
  const winners = new Map<string, string>();
  let owesReset = false;
  for (const match of matches) {
    if (match.status !== MATCH_STATUS.COMPLETED || !match.winnerTeamId || !match.bracketSlot) continue;
    const code = doubleSlotCode(match.bracketSlot) ?? match.bracketSlot;
    winners.set(code, match.winnerTeamId);
    // The lower finalist winning the grand final only forces the reset.
    if (code === "GF" && doubleSlotReset(match.bracketSlot) && match.winnerTeamId === match.awayTeamId) owesReset = true;
  }
  const reset = winners.get("RESET");
  if (reset) winners.set("GF", reset);
  else if (owesReset) winners.delete("GF");
  winners.delete("RESET");
  return winners;
}

/** Teams with no series left to win: one loss, or two in double elimination. */
export function teamsOut(matches: readonly PlayoffGameMatch[]): Set<string> {
  const lives = matches.some((match) => isDoubleSlot(match.bracketSlot)) ? 2 : 1;
  const losses = new Map<string, number>();
  const champion = bracketResults(matches).get("GF");
  for (const match of matches) {
    if (match.status !== MATCH_STATUS.COMPLETED || !match.winnerTeamId) continue;
    const loser = match.winnerTeamId === match.homeTeamId ? match.awayTeamId : match.homeTeamId;
    losses.set(loser, (losses.get(loser) ?? 0) + 1);
    if (champion && champion !== loser && doubleSlotCode(match.bracketSlot) === "GF") losses.set(loser, lives);
  }
  return new Set([...losses].filter(([, count]) => count >= lives).map(([id]) => id));
}

export type BracketStanding = {
  userId: string;
  place: number;
  points: number;
  correct: number;
  decided: number;
  championId: string | null;
};

/** Most points first; equal points share a place. */
export function bracketStandings(
  series: readonly BracketSeries[],
  entries: readonly { userId: string; picks: BracketPicks }[],
  results: ReadonlyMap<string, string>,
): BracketStanding[] {
  const rows = entries.map(({ userId, picks }) => {
    const filled = fillBracket(series, picks);
    const right = filled.filter((slot) => slot.pick !== null && results.get(slot.code) === slot.pick);
    return {
      userId,
      points: right.reduce((sum, slot) => sum + slot.points, 0),
      correct: right.length,
      decided: series.filter((slot) => results.has(slot.code)).length,
      championId: filled.find((slot) => slot.final)?.pick ?? null,
    };
  }).sort((a, b) => b.points - a.points || a.userId.localeCompare(b.userId));
  const places = competitionRanks(rows.map((row) => row.points));
  return rows.map((row, i) => ({ ...row, place: places[i] }));
}

/** A saved entry's JSON, or empty when it can't be read. */
export function parseBracketPicks(raw: string): BracketPicks {
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  } catch {
    return {};
  }
}

export function parseFivePicks(raw: string): string[] {
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}
