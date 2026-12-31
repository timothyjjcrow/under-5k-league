// Home's "Waiting on you" card: every answer the viewer owes, as rows. Pure:
// waiting-list-service.ts gathers the facts with the rules the bell and the
// My Team already use, this words and orders them, and
// components/home/waiting-card.tsx draws them.

import { captainTodoHref, type CaptainTodo } from "./captain-todos";
import { CAPTAINS_ANCHOR, captainsHref } from "./captains";
import { WEEK_REMINDER } from "./constants";
import type { PlayoffGame } from "./bracket-pickem";
import { MATCH_ANCHOR, matchAnchorPath } from "./match-anchors";

export type WaitingKind =
  | "checkin"
  | "result"
  | "lock-in"
  | "new-time"
  | "standin-request"
  | "uncovered"
  | "team-checkins"
  | "picks"
  | "playoff-games";

/** The list's order: the viewer's own seat first, side games last. */
const ORDER: readonly WaitingKind[] = [
  "checkin",
  "result",
  "lock-in",
  "new-time",
  "standin-request",
  "uncovered",
  "team-checkins",
  "picks",
  "playoff-games",
];

export type WaitingRow = {
  key: string;
  kind: WaitingKind;
  /** The match it is about; null for a row that spans several. */
  matchId: string | null;
  title: string;
  /** One muted line under the title. */
  detail: string;
  /** Kickoffs or offered times, printed after the detail on the viewer's clock. */
  times: number[];
  href: string;
  /** The button's words. */
  cta: string;
};

/** What a row needs to know about its match. */
export type WaitingMatch = { roundLabel: string; opponentName: string };

const vs = (m: WaitingMatch) => `${m.roundLabel} vs ${m.opponentName}`;

/** One captain's to-do (`captainTodos`) as a row. */
export function captainTodoRow(
  row: WaitingMatch & { matchId: string; todo: CaptainTodo },
): WaitingRow {
  const { matchId, todo } = row;
  const base = {
    key: `${todo.kind}:${matchId}`,
    matchId,
    detail: vs(row),
    times: [] as number[],
    href: captainTodoHref(
      todo.kind,
      matchId,
      matchAnchorPath(matchId, MATCH_ANCHOR.reschedule),
    ),
  };
  switch (todo.kind) {
    case "uncovered": {
      const seats = todo.names.length + todo.emptySeats;
      return {
        ...base,
        kind: "uncovered",
        title:
          seats === 1 && todo.names.length === 1
            ? `${todo.names[0]} needs a standin`
            : `${seats} ${seats === 1 ? "seat needs a standin" : "seats need standins"}`,
        detail:
          todo.offers > 0
            ? `${base.detail} · ${todo.offers} can play`
            : base.detail,
        cta: todo.offers > 0 ? "Pick one" : "Find one",
      };
    }
    case "standin-request":
      return {
        ...base,
        kind: "standin-request",
        title: todo.count === 1 ? "Standin request" : `${todo.count} standin requests`,
        detail:
          todo.count === 1
            ? `${todo.requesterName} wants ${todo.standinName} · ${base.detail}`
            : base.detail,
        cta: "Answer",
      };
    case "answer-ready-check":
      return {
        ...base,
        kind: "new-time",
        title: "New time proposed",
        times: [...todo.times],
        cta: "Answer",
      };
    case "lock-in":
      return {
        ...base,
        kind: "lock-in",
        title: "New time ready to lock in",
        times: [todo.timeMs],
        cta: "Lock it in",
      };
  }
}

/** The captain's teammates who still owe a check-in, or null for none. */
export function teamCheckinsRow(
  input: (WaitingMatch & { matchId: string; waiting: readonly string[] }) | null,
): WaitingRow | null {
  // The captain's own check-in is a row of its own.
  const others = input?.waiting.filter((name) => name !== "you").length ?? 0;
  if (!input || others === 0) return null;
  return {
    key: `team-checkins:${input.matchId}`,
    kind: "team-checkins",
    matchId: input.matchId,
    title: `${others} ${others === 1 ? "teammate hasn't" : "teammates haven't"} checked in`,
    detail: vs(input),
    times: [],
    href: captainsHref({}, CAPTAINS_ANCHOR.needsYou),
    cta: "Remind",
  };
}

/** Picks due within a day, for someone who plays Pick'em; null for none. */
export function picksRow(input: {
  due: readonly { id: string; lockMs: number }[];
}): WaitingRow | null {
  const first = [...input.due].sort(
    (a, b) => a.lockMs - b.lockMs || a.id.localeCompare(b.id),
  )[0];
  if (!first) return null;
  const count = input.due.length;
  return {
    key: "picks",
    kind: "picks",
    matchId: null,
    title: `${count} ${count === 1 ? "pick" : "picks"} to make`,
    detail: count === 1 ? "Locks at kickoff" : "The first locks at kickoff",
    times: [first.lockMs],
    href: `/pickem#pick-${encodeURIComponent(first.id)}`,
    cta: "Pick",
  };
}

/** The playoff five and the bracket, for someone who plays side games. */
export function playoffGameRows(input: {
  /** The ones they haven't entered (openPlayoffGames). */
  games: readonly PlayoffGame[];
  /** The first playoff kickoff, epoch ms. */
  lockMs: number | null;
}): WaitingRow[] {
  return input.games.map((game) => ({
    key: `playoff-games:${game}`,
    kind: "playoff-games",
    matchId: null,
    title: game === "BRACKET" ? "Call the playoff bracket" : "Pick your playoff five",
    detail: "Locks at the first playoff series",
    times: input.lockMs === null ? [] : [input.lockMs],
    href: game === "BRACKET" ? "/pickem?view=bracket" : "/fantasy?view=playoffs",
    cta: game === "BRACKET" ? "Call it" : "Pick",
  }));
}

/** Reading order: by kind, then the soonest time, then a stable key. */
export function orderWaiting(rows: readonly WaitingRow[]): WaitingRow[] {
  const at = (r: WaitingRow) => r.times[0] ?? Infinity;
  return [...rows].sort(
    (a, b) =>
      ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) ||
      // Two rows with no time are level: Infinity - Infinity is NaN.
      (at(a) === at(b) ? 0 : at(a) - at(b)) ||
      a.key.localeCompare(b.key),
  );
}

/**
 * The viewer's check-in is waiting on them: no answer yet, and kickoff is
 * inside the day the bell and Discord remind in. Any earlier and the card
 * would sit there all week; the next-match panel has the same buttons then.
 */
export function checkinWaiting(input: {
  kickoffMs: number | null | undefined;
  answered: boolean;
  nowMs: number;
}): boolean {
  const { kickoffMs, answered, nowMs } = input;
  return (
    !answered &&
    kickoffMs != null &&
    kickoffMs >= nowMs &&
    kickoffMs - nowMs <= WEEK_REMINDER.AHEAD_HOURS * 3_600_000
  );
}

/** The match a site link is about, or null. */
export function matchIdOfHref(href: string): string | null {
  const id = /^\/matches\/([^/#?]+)/.exec(href)?.[1];
  return id ? decodeURIComponent(id) : null;
}

/** "1 thing" / "3 things". */
export function waitingCountLabel(count: number): string {
  return `${count} ${count === 1 ? "thing" : "things"}`;
}

/** How many rows show before the rest fold under "Show N more". */
export const WAITING_SHOWN = 4;
