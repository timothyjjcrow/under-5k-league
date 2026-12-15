// What one knockout series decides, in one line for its match page: "The
// winner goes through to the grand final to play X; the loser is knocked
// out." Pure + tested. Read from the saved bracket slots alone: R{r}M{i}'s
// winner meets R{r}M{i^1}'s in R{r+1}M{floor(i/2)} (advancePlayoffBracket
// pairs each round's winners in slot order), so no guess about seeding.

import { MATCH_PHASE, MATCH_STATUS } from "./constants";
import {
  DOUBLE_BRACKET,
  doubleSlotCode,
  doubleSlotReset,
} from "./double-elimination";
import {
  nextPlayoffRoundName,
  playoffTotalRounds,
  slotIndex,
  slotRound,
} from "./schedule";

export type PlayoffContextMatch = {
  id: string;
  week: number;
  phase: string;
  bracketSlot: string | null;
  status: string;
  winnerTeamId: string | null;
  homeTeamId: string;
  awayTeamId: string;
};

/** Who the winner meets next: a team, the winner of a series, or unknown. */
export type NextOpponent =
  | { teamId: string }
  | { winnerOf: [string, string] }
  | { loserOf: [string, string] }
  | null;

/** The lower entrant is always away in the first grand final. This still
 * applies during the interval between saving a score and building the reset. */
export function requiresPlayoffReset(match: {
  bracketSlot?: string | null;
  winnerTeamId: string | null;
  awayTeamId: string;
}): boolean {
  return doubleSlotCode(match.bracketSlot) === "GF" &&
    doubleSlotReset(match.bracketSlot) &&
    match.winnerTeamId === match.awayTeamId;
}

/** A first loss in the upper bracket sends the team into the lower bracket.
 * A loss in a reset-enabled grand final can send both teams to the decider. */
export function loserNextRound(match: {
  bracketSlot?: string | null;
  winnerTeamId: string | null;
  awayTeamId: string;
}): string | null {
  const code = doubleSlotCode(match.bracketSlot);
  if (!code) return null;
  if (code === "GF") return requiresPlayoffReset(match) ? "Grand final reset" : null;
  return DOUBLE_BRACKET.find((slot) => slot.from.includes(`L:${code}`))?.label ?? null;
}

export type PlayoffMatchContext =
  /** An undecided grand final: the winner takes the title. */
  | { kind: "final" }
  | { kind: "reset-final"; upper: string; lower: string; resetRequired: boolean }
  /** An undecided knockout series. */
  | { kind: "ahead"; nextRound: string; opponent: NextOpponent; lowerRound?: string }
  /** A finished knockout series. */
  | {
      kind: "decided";
      nextRound: string;
      winnerTeamId: string;
      loserTeamId: string;
      lowerRound?: string;
      opponent: NextOpponent;
      /** The winner's next series, once the bracket has built it. */
      nextMatchId: string | null;
    };

/**
 * The context line for a PLAYOFF or FINAL fixture, or null when there is
 * nothing true to add: a decided grand final (the champion badge says it), a
 * tiebreaker or regular match, a legacy row without a bracket slot, or a
 * finished series with no winner.
 */
export function playoffMatchContext(
  match: PlayoffContextMatch,
  postseason: readonly PlayoffContextMatch[],
): PlayoffMatchContext | null {
  if (match.phase !== MATCH_PHASE.FINAL && match.phase !== MATCH_PHASE.PLAYOFF) return null;
  const code = doubleSlotCode(match.bracketSlot);
  if (code === "GF" && doubleSlotReset(match.bracketSlot)) {
    const resetRequired = requiresPlayoffReset(match);
    if (match.status === MATCH_STATUS.COMPLETED && !resetRequired) return null;
    return { kind: "reset-final", upper: match.homeTeamId, lower: match.awayTeamId, resetRequired };
  }
  if (match.phase === MATCH_PHASE.FINAL) {
    return match.status === MATCH_STATUS.COMPLETED ? null : { kind: "final" };
  }
  const nextRound = nextPlayoffRoundName(match, playoffTotalRounds(postseason));
  const index = slotIndex(match.bracketSlot);
  if (!nextRound || index === null) return null;
  const round = slotRound(match.bracketSlot);
  const inSlot = (slot: string) =>
    postseason.find((m) => m.id !== match.id && m.bracketSlot === slot);
  // An upper winner can skip playdays. The other entrant can come from a
  // different playday or be a *loser*, so follow the actual bracket edges.
  const destination = code && DOUBLE_BRACKET.find((s) => s.from.includes(`W:${code}`));
  const other = destination && destination.from.find((f) => f !== `W:${code}`);
  const byCode = (id: string) => postseason.find((m) => doubleSlotCode(m.bracketSlot) === id);
  const next = destination ? byCode(destination.code) : inSlot(`R${round + 1}M${Math.floor(index / 2)}`);
  const sibling = other ? byCode(other.slice(2)) : inSlot(`R${round}M${index ^ 1}`);
  const facesLoser = other?.startsWith("L:") ?? false;
  const lowerRound = loserNextRound(match);
  const drop = lowerRound ? { lowerRound } : {};

  let fromSibling: NextOpponent = null;
  if (sibling) {
    const sides: [string, string] = [sibling.homeTeamId, sibling.awayTeamId];
    const siblingWinner = seriesWinner(sibling);
    if (sibling.status !== MATCH_STATUS.COMPLETED) {
      fromSibling = facesLoser ? { loserOf: sides } : { winnerOf: sides };
    } else if (siblingWinner) {
      const loser = siblingWinner === sides[0] ? sides[1] : sides[0];
      fromSibling = { teamId: facesLoser ? loser : siblingWinner };
    }
  }

  if (match.status !== MATCH_STATUS.COMPLETED) {
    return { kind: "ahead", nextRound, opponent: fromSibling, ...drop };
  }
  const winner = seriesWinner(match);
  if (!winner) return null;
  const loser = winner === match.homeTeamId ? match.awayTeamId : match.homeTeamId;
  const winnerNext =
    next && (next.homeTeamId === winner || next.awayTeamId === winner)
      ? next
      : null;
  return {
    kind: "decided",
    nextRound,
    ...drop,
    winnerTeamId: winner,
    loserTeamId: loser,
    opponent: winnerNext
      ? {
          teamId:
            winnerNext.homeTeamId === winner
              ? winnerNext.awayTeamId
              : winnerNext.homeTeamId,
        }
      : fromSibling,
    nextMatchId: winnerNext?.id ?? null,
  };
}

/** A finished series' winner, when it is one of the two teams in it. */
function seriesWinner(match: PlayoffContextMatch): string | null {
  const winner = match.winnerTeamId;
  return match.status === MATCH_STATUS.COMPLETED &&
    (winner === match.homeTeamId || winner === match.awayTeamId)
    ? winner
    : null;
}

/** "the grand final", "the semifinals", "round 2". */
function roundPhrase(round: string): string {
  return /^Round /.test(round)
    ? round.toLowerCase()
    : `the ${round.toLowerCase()}`;
}

function versus(
  opponent: NextOpponent,
  teamName: (teamId: string) => string,
): string {
  if (!opponent) return "";
  if ("teamId" in opponent) return ` to play ${teamName(opponent.teamId)}`;
  if ("loserOf" in opponent) {
    const [a, b] = opponent.loserOf;
    return ` to play the loser of ${teamName(a)} vs ${teamName(b)}`;
  }
  const [a, b] = opponent.winnerOf;
  return ` to play the winner of ${teamName(a)} vs ${teamName(b)}`;
}

/** The context as one plain sentence, in the league's playoff wording. */
export function playoffMatchContextText(
  context: PlayoffMatchContext,
  teamName: (teamId: string) => string,
  leagueName: string,
): string {
  switch (context.kind) {
    case "final":
      return `The winner is crowned ${leagueName} champion.`;
    case "reset-final":
      return context.resetRequired
        ? `${teamName(context.lower)} forced a reset. Both teams play a deciding series for the title.`
        : `${teamName(context.upper)} take the title with a win. If ${teamName(context.lower)} win, both teams play a deciding series.`;
    case "ahead":
      if (context.lowerRound) {
        return `The winner advances to ${roundPhrase(context.nextRound)}${versus(context.opponent, teamName)}. The loser moves to ${roundPhrase(context.lowerRound)}.`;
      }
      return `The winner goes through to ${roundPhrase(context.nextRound)}${versus(context.opponent, teamName)}; the loser is knocked out.`;
    case "decided":
      if (context.lowerRound) {
        return `${teamName(context.winnerTeamId)} advanced to ${roundPhrase(context.nextRound)}${versus(context.opponent, teamName)}. ${teamName(context.loserTeamId)} moved to ${roundPhrase(context.lowerRound)}.`;
      }
      return `${teamName(context.winnerTeamId)} went through to ${roundPhrase(context.nextRound)}${versus(context.opponent, teamName)}; ${teamName(context.loserTeamId)} was knocked out.`;
  }
}
