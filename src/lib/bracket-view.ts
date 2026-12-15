// Serialize playoff matches into the shape the interactive <Bracket> client
// component renders: full skeleton (TBD slots included), team names, seeds,
// and server-formatted dates (so hydration never disagrees on locale).

import { MATCH_STATUS } from "./constants";
import {
  doubleEliminationOpeners,
  doubleRoundName,
  doubleSlotReset,
  isDoubleSlot,
} from "./double-elimination";
import { formatLeagueMatchTime } from "./match-time";
import {
  bracketSkeleton,
  roundName,
  seedOrder,
  slotIndex,
  slotRound,
} from "./schedule";

export type BracketSide = {
  teamId: string;
  name: string;
  logoUrl?: string | null;
  seed: number | null;
  /** The seed's name when it isn't its number: "A1", "B4" in a group season. */
  seedLabel?: string;
};

export type BracketMatchView = {
  id: string;
  home: BracketSide | null;
  away: BracketSide | null;
  homeScore: number;
  awayScore: number;
  /** Preserved so the client can distinguish a live series from an upcoming one. */
  status: string;
  completed: boolean;
  winnerTeamId: string | null;
  /** Pre-formatted on the server. */
  when: string | null;
  /**
   * The same kickoff in the short variant, the bracket box's LocalTime
   * initial: the full one ("Sat, Oct 3, 3:00 PM Pacific") wrapped the narrow
   * box until the page loaded.
   */
  whenShort?: string | null;
  /** Epoch ms — lets the client re-render times in the viewer's timezone. */
  whenTs: number | null;
  bestOf: number;
};

export type BracketRound = {
  name: string;
  /** Present only on a double-elimination draw, whether or not it can reset. */
  doubleReset?: boolean;
  /** null = TBD placeholder — the feeder matches haven't resolved yet. */
  slots: (BracketMatchView | null)[];
};

export type MatchForBracket = {
  id: string;
  bracketSlot: string | null;
  homeTeamId: string;
  awayTeamId: string;
  homeScore: number;
  awayScore: number;
  status: string;
  winnerTeamId: string | null;
  scheduledAt: Date | null;
  bestOf: number;
};

const GRAND_FINAL_NAME = "Grand final";

export function buildBracketRounds(
  matches: MatchForBracket[],
  teamName: Map<string, string>,
  seedByTeam: Map<string, number>,
  formatWhen: (d: Date) => string,
  teamLogoUrl: Map<string, string | null> = new Map(),
  formatWhenShort: (d: Date) => string = (d) =>
    formatLeagueMatchTime(d, "short"),
  /** `bracketSeedLabels` output; a label equal to the number adds nothing. */
  seedLabelByTeam: ReadonlyMap<string, string> = new Map(),
): BracketRound[] {
  const { totalRounds, rounds } = bracketSkeleton(matches);
  const double = matches.find((m) => isDoubleSlot(m.bracketSlot));
  const side = (teamId: string): BracketSide => {
    const seed = seedByTeam.get(teamId) ?? null;
    const label = seedLabelByTeam.get(teamId);
    return {
      teamId,
      name: teamName.get(teamId) ?? "?",
      ...(teamLogoUrl.has(teamId)
        ? { logoUrl: teamLogoUrl.get(teamId) ?? null }
        : {}),
      seed,
      ...(label && label !== String(seed) ? { seedLabel: label } : {}),
    };
  };
  return rounds.map(({ round, slots }) => ({
    ...(double ? { doubleReset: doubleSlotReset(double.bracketSlot) } : {}),
    name: double
      ? doubleRoundName(round)
      : round === totalRounds - 1
        ? GRAND_FINAL_NAME
        : roundName(round, totalRounds),
    slots: slots.map((m) =>
      m
        ? {
            id: m.id,
            home: side(m.homeTeamId),
            away: side(m.awayTeamId),
            homeScore: m.homeScore,
            awayScore: m.awayScore,
            status: m.status,
            completed: m.status === MATCH_STATUS.COMPLETED,
            winnerTeamId: m.winnerTeamId,
            when: m.scheduledAt ? formatWhen(m.scheduledAt) : null,
            whenShort: m.scheduledAt ? formatWhenShort(m.scheduledAt) : null,
            whenTs: m.scheduledAt?.getTime() ?? null,
            bestOf: m.bestOf,
          }
        : null,
    ),
  }));
}

export type MirrorLayout = {
  /** Wing columns, outermost first — left[i] holds the first half of round i's slots. */
  left: BracketRound[];
  /** Same rounds' second halves; the component renders these mirrored. */
  right: BracketRound[];
  /** The grand final (null = still TBD) and its display name. */
  final: BracketMatchView | null;
  finalName: string;
};

/**
 * Split a linear round list into the classic centered tournament shape: two
 * wings converging on the grand final. Round i (2^(R-1-i) slots) contributes
 * its first half to the left wing and second half to the right — the same
 * halves the R{r}M{m} slot indexing feeds forward, so every wing pair still
 * meets its real next-round slot. A 2-team bracket is just the final.
 */
export function mirrorLayout(rounds: BracketRound[]): MirrorLayout | null {
  if (rounds.length === 0) return null;
  const last = rounds.length - 1;
  const finalRound = rounds[last];
  const left: BracketRound[] = [];
  const right: BracketRound[] = [];
  for (let r = 0; r < last; r++) {
    const { name, slots } = rounds[r];
    const half = Math.floor(slots.length / 2);
    left.push({ name, slots: slots.slice(0, half) });
    right.push({ name, slots: slots.slice(half) });
  }
  return {
    left,
    right,
    final: finalRound.slots[0] ?? null,
    // The bracket owns one public name even if a legacy/manual caller supplied
    // "Final" or title-cased "Grand Final" in its serialized round list.
    finalName: GRAND_FINAL_NAME,
  };
}

/**
 * How many columns the drawn bracket puts side by side: each earlier round
 * appears once per wing, plus the final. A 2-team bracket is the final alone
 * (one column, fits a phone); a 4-team bracket is semifinal, final,
 * semifinal (three columns, wider than a phone).
 */
export function bracketColumnCount(rounds: BracketRound[]): number {
  if (rounds[0]?.doubleReset != null) return 4;
  return rounds.length === 0 ? 0 : rounds.length * 2 - 1;
}

/**
 * Seed numbers derived from the FIRST-ROUND pairings frozen in the DB.
 * createPlayoffBracket pairs slots by `seedOrder` (R0M0 = 1 vs N, R0M1 =
 * next pair…), so the pairings themselves encode every team's seed —
 * recomputing from live standings instead would drift the labels whenever a
 * regular-season result is corrected after the bracket was made (and drop a
 * team's seed entirely if the correction moved them below the cut).
 */
export function seedsFromFirstRound(
  matches: Pick<MatchForBracket, "bracketSlot" | "homeTeamId" | "awayTeamId">[],
): Map<string, number> {
  const slotted = matches.filter((m) => m.bracketSlot);
  if (slotted.length === 0) return new Map();
  const minRound = Math.min(...slotted.map((m) => slotRound(m.bracketSlot)));
  const first = slotted
    .filter((m) => slotRound(m.bracketSlot) === minRound)
    .sort(
      (a, b) =>
        (slotIndex(a.bracketSlot) ?? 0) - (slotIndex(b.bracketSlot) ?? 0),
    );
  // The double draw deliberately keeps A on the home side of every
  // quarterfinal. Feed seed numbers through the same draw that wrote it.
  if (isDoubleSlot(first[0].bracketSlot)) {
    const draw = doubleEliminationOpeners(
      Array.from({ length: 8 }, (_, i) => String(i + 1)),
      doubleSlotReset(first[0].bracketSlot),
    );
    const frozen = new Map<string, number>();
    for (const match of first) {
      const pair = draw.find((p) => p.slot === match.bracketSlot);
      if (!pair) continue;
      frozen.set(match.homeTeamId, Number(pair.home));
      frozen.set(match.awayTeamId, Number(pair.away));
    }
    return frozen;
  }
  const order = seedOrder(first.length * 2);
  const map = new Map<string, number>();
  first.forEach((m, i) => {
    map.set(m.homeTeamId, order[2 * i]);
    map.set(m.awayTeamId, order[2 * i + 1]);
  });
  return map;
}
