import { createHash } from "node:crypto";
import { MATCH_PHASE, MATCH_STATUS } from "./constants";
import {
  DOUBLE_BRACKET, doubleRoundName, doubleSlotReset, isDoubleSlot,
} from "./double-elimination";
import { bracketShapeProblem, type PlayoffFieldProjection } from "./playoff-field";
import { bracketRounds, bracketSkeleton, matchRoundLabel, roundName } from "./schedule";
import { parseFormatConfig } from "./season-format";
import { possibleSeriesScores } from "./series-outcomes";
import type { SimInput, SimMatch, SimScore } from "./simulator";

export type SimSide = {
  teamId: string | null;
  /** Stays visible when the feeder has a winner, e.g. Winner of semifinal 2. */
  label: string;
  from: string | null;
};

export type SimBracketRow = {
  slot: string;
  round: number;
  roundLabel: string;
  label: string;
  home: SimSide;
  away: SimSide;
  bestOf: number;
  matchId: string | null;
  official: SimScore | null;
  live: SimScore | null;
  /** A prediction belongs to a specific ordered pair of teams in this slot. */
  key: string | null;
  options: SimScore[];
  pick: SimScore | null;
  winnerId: string | null;
  loserId: string | null;
};

export type SimBracket = {
  double: boolean;
  /** Whether the draw uses the reset rule. Only a forced reset gets a row. */
  reset: boolean;
  rows: SimBracketRow[];
  championId: string | null;
  blocker: string | null;
  provisional: boolean;
};

/**
 * The teams with a playoff series still to finish, for the simulator's team
 * list. A team your picks knock out stays; an official loss with no series
 * after it doesn't. Null when nobody is out yet, there is no draw, or the
 * champion is decided.
 */
export function teamsStillIn(rows: readonly SimBracketRow[]): Set<string> | null {
  if (!rows.some((row) => row.official)) return null;
  const open = rows.filter((row) => !row.official);
  if (!open.length) return null;
  return new Set(open.flatMap((row) => [row.home.teamId, row.away.teamId]).filter((id) => id !== null));
}

/**
 * A round nobody has reached: every side is still to come from an earlier
 * game. A tied seed waits on the table, not on a game, so the opening round
 * never counts, and a phone that folds these rounds still shows a bracket.
 */
export function awaitingEarlierGames(round: readonly Pick<SimBracketRow, "home" | "away">[]): boolean {
  return round.every((row) => [row.home, row.away].every((side) => !side.teamId && side.from !== null));
}

export function bracketPickKey(slot: string, home: string, away: string): string {
  return createHash("sha256").update(JSON.stringify([slot, home, away])).digest("hex").slice(0, 16);
}

type Slot = Pick<SimBracketRow, "slot" | "round" | "roundLabel" | "label"> & {
  index: number;
  code: string;
  final: boolean;
  from: readonly [string, string] | null;
};

/** The opening pairings come from the official schedule or projected seeds.
 * Beyond round one, track both sides independently so a played series can
 * already populate its half of the next round while the other half waits. */
function draw(size: number, double: boolean, reset: boolean): Slot[] {
  if (double) {
    return DOUBLE_BRACKET.map(({ code, round, label, from }) => {
      const index = DOUBLE_BRACKET.filter((s) => s.round === round).findIndex((s) => s.code === code);
      return {
        slot: `R${round}M${index}:${code}${reset ? "!" : ""}`, index, code, round,
        roundLabel: doubleRoundName(round), label, from: round === 0 ? null : from,
        final: code === "GF" || code === "RESET",
      };
    });
  }
  const rounds = bracketRounds(size);
  const slots: Slot[] = [];
  for (let round = 0; round < rounds; round++) {
    const final = round === rounds - 1;
    for (let index = 0; index < size / 2 ** (round + 1); index++) {
      const slot = `R${round}M${index}`;
      const first = `W:R${round - 1}M`;
      const phase = final ? MATCH_PHASE.FINAL : MATCH_PHASE.PLAYOFF;
      const name = matchRoundLabel({ phase, bracketSlot: slot, week: 0 }, rounds);
      slots.push({
        slot, index, code: slot, round, roundLabel: roundName(round, rounds),
        label: final ? name : `${name} ${index + 1}`,
        from: round === 0 ? null : [first + index * 2, first + (index * 2 + 1)],
        final,
      });
    }
  }
  return slots;
}

function play(
  slot: Slot, home: SimSide, away: SimSide, bestOf: number,
  match: SimMatch | null, picks: ReadonlyMap<string, SimScore>,
): SimBracketRow {
  const score = match ? { homeScore: match.homeScore, awayScore: match.awayScore } : null;
  const official = match?.status === MATCH_STATUS.COMPLETED ? score : null;
  const live = !official && (match?.status === MATCH_STATUS.LIVE || score?.homeScore || score?.awayScore)
    ? score : null;
  const key = !official && !match?.forfeit && home.teamId && away.teamId
    ? bracketPickKey(slot.slot, home.teamId, away.teamId) : null;
  const options = key ? (possibleSeriesScores({ bestOf, ...live }, true) ?? [])
    .filter((s) => s.homeScore !== s.awayScore) : [];
  const wanted = key ? picks.get(key) : null;
  const pick = options.find((s) =>
    s.homeScore === wanted?.homeScore && s.awayScore === wanted?.awayScore) ?? null;
  const predicted = pick && (pick.homeScore > pick.awayScore ? home.teamId : away.teamId);
  const winnerId = official && match ? match.winnerTeamId : predicted;
  const loserId = winnerId && (winnerId === home.teamId ? away.teamId : home.teamId);
  return {
    slot: slot.slot, round: slot.round, label: slot.label, roundLabel: slot.roundLabel,
    home, away, bestOf, matchId: match?.id ?? null, official, live,
    key, options, pick, winnerId, loserId,
  };
}

export function simulateBracket(
  input: SimInput, field: PlayoffFieldProjection, picks: ReadonlyMap<string, SimScore>,
): SimBracket {
  const { season, matches } = input;
  const fixtures = matches.filter((m) => m.phase === MATCH_PHASE.PLAYOFF || m.phase === MATCH_PHASE.FINAL)
    .map((m) => ({ ...m, bracketSlot: m.bracketSlot ?? null }));
  const published = fixtures.length > 0;
  const format = parseFormatConfig(season.formatConfig);
  const settings = format.kind === "CUSTOM" ? format.knobs.doubleElimination : undefined;
  const double = published ? fixtures.some((m) => isDoubleSlot(m.bracketSlot)) : !!settings;
  const reset = published ? doubleSlotReset(fixtures[0].bracketSlot) : !!settings?.reset;
  const open = matches.some((m) => m.phase === MATCH_PHASE.REGULAR && m.status !== MATCH_STATUS.COMPLETED);
  // The league's published draw is authoritative, including for historical
  // seasons whose original seeding cannot be reconstructed from today's rules.
  const scheduled = bracketSkeleton(fixtures).rounds;
  const size = published ? (scheduled[0]?.slots.length ?? 0) * 2 : field.bracketSize;
  const invalid = "The published bracket is incomplete or inconsistent. Check the official schedule.";
  function blocked(blocker: string): SimBracket {
    return { double, reset, blocker, rows: [], championId: null, provisional: true };
  }
  if (!published) {
    if (format.kind === "UNREADABLE") return blocked("This season’s playoff format is unavailable.");
    if (field.tiebreakers.error) return blocked("The standings and tiebreaker draw need review.");
    if (double && (size !== 8 || field.groups?.length !== 2)) {
      return blocked("Double elimination needs eight eligible teams in two groups.");
    }
    if (size < 2) return blocked("At least two eligible teams are needed for playoffs.");
    const problem = bracketShapeProblem(field);
    if (problem) return blocked(problem);
  }
  // Legacy one-table seasons keep the largest power-of-two draw they
  // could fill, including a 16 or 32-team tree before groups existed.
  if (![2, 4, 8, 16, 32].includes(size) || (double && size !== 8)) return blocked(invalid);

  const tied = new Set(field.seedingDeadHeatTeamIds);
  const uncertain = !published && (!field.tiebreakers.resolved || tied.size > 0);
  function seed(id: string): SimSide {
    const name = field.seedLabelByTeam.get(id);
    const label = name && /^[0-9]+$/.test(name) ? "Seed " + name : name;
    if (uncertain && (!tied.size || tied.has(id))) {
      return { teamId: null, label: (open ? "Tied" : "Tiebreaker") + (label ? " · " + label : ""), from: null };
    }
    return { teamId: id, label: !label || tied.has(id) ? "Published draw" : label, from: null };
  }

  const teamIds = new Set(input.teams.map((t) => t.id));
  const starters = new Set<string>();
  const feeds = new Map<string, SimSide>();
  const rows: SimBracketRow[] = [];
  let championId: string | null = null;
  let forcedReset = false;
  let seen = 0;
  for (const slot of draw(size, double, reset)) {
    if (slot.code === "RESET" && !forcedReset) continue;
    const match = scheduled[slot.round]?.slots[slot.index] ?? null;
    if (match) {
      seen++;
      if ((double || match.bracketSlot) && match.bracketSlot !== slot.slot) return blocked(invalid);
      // When a reset is published, the first grand final loses its FINAL
      // designation and the reset takes it, as in playoff-service.
      const titleMatch = slot.final && !(slot.code === "GF" && scheduled[6]?.slots[0]);
      if (titleMatch !== (match.phase === MATCH_PHASE.FINAL)) return blocked(invalid);
    }
    let home: SimSide;
    let away: SimSide;
    if (slot.from) {
      home = feeds.get(slot.from[0])!;
      away = feeds.get(slot.from[1])!;
      if (match && (match.homeTeamId !== home.teamId || match.awayTeamId !== away.teamId)) return blocked(invalid);
    } else {
      const pairing = field.pairings[slot.index];
      const a = published ? match?.homeTeamId : pairing?.home;
      const b = published ? match?.awayTeamId : pairing?.away;
      if (!a || !b || !teamIds.has(a) || !teamIds.has(b) || a === b || starters.has(a) || starters.has(b)) {
        return blocked(invalid);
      }
      starters.add(a);
      starters.add(b);
      home = seed(a);
      away = seed(b);
    }
    const bestOf = match?.bestOf ?? (slot.final ? season.finalBestOf : season.playoffBestOf);
    const row = play(slot, home, away, bestOf, match, picks);
    if (row.official && (!row.winnerId ||
      (row.winnerId !== home.teamId && row.winnerId !== away.teamId))) return blocked(invalid);
    rows.push(row);
    feeds.set("W:" + slot.code, { teamId: row.winnerId, label: "Winner of " + slot.label, from: slot.slot });
    feeds.set("L:" + slot.code, { teamId: row.loserId, label: "Loser of " + slot.label, from: slot.slot });
    if (slot.final) {
      forcedReset = slot.code === "GF" && reset && !!row.winnerId && row.winnerId === away.teamId;
      championId = forcedReset ? null : row.winnerId;
    }
  }
  if (seen !== fixtures.length) return blocked(invalid);
  return {
    double, reset, rows, championId, provisional: !published && (open || uncertain),
    blocker: !uncertain ? null : open
      ? "Some seeds are tied. Pick the remaining regular series to separate them."
      : "A tiebreaker must decide the remaining seeds before those matchups are known.",
  };
}
