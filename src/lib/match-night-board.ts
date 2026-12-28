// Rules for Home's match-night board: which series are "tonight", what state
// each is in, the order they read in and the words around them. Pure, so the
// component only draws what these decide.

import { MATCH_STATUS } from "./constants";
import { STREAM_EARLY_MS, STREAM_NIGHT_MS } from "./match-stream";
import { byKickoff } from "./schedule";

type NightMatch = {
  id: string;
  status: string;
  week: number;
  scheduledAt: Date | null;
};

/** Kickoffs further apart than this belong to different nights. */
const NIGHT_GAP_MS = 6 * 3_600_000;

/** Dated series in kickoff order, split where a night ends. */
function nightsOf<T extends NightMatch>(matches: readonly T[]): T[][] {
  const nights: T[][] = [];
  let last = -Infinity;
  for (const m of matches.filter((m) => m.scheduledAt).sort(byKickoff)) {
    const at = m.scheduledAt!.getTime();
    if (at - last > NIGHT_GAP_MS) nights.push([]);
    nights[nights.length - 1].push(m);
    last = at;
  }
  // A night of one keeps the Week card (or the final's face-off): it says as
  // much, and shows the rest of the week too.
  return nights.filter((rows) => rows.length > 1);
}

const undecided = (m: NightMatch) => m.status !== MATCH_STATUS.COMPLETED;

/**
 * Tonight's series, or null when the Week card should stand. A night runs
 * from an hour before its first open kickoff until its last result, and gives
 * up on a missing result after eight hours: the hours a series can be
 * streamed for.
 */
export function matchNight<T extends NightMatch>(
  matches: readonly T[],
  nowMs: number,
): T[] | null {
  // The later night wins: this afternoon's missing result never hides tonight.
  return nightsOf(matches).findLast((rows) =>
    rows.some((m) => {
      const at = m.scheduledAt!.getTime();
      return undecided(m) && at <= nowMs + STREAM_EARLY_MS && at > nowMs - STREAM_NIGHT_MS;
    })) ?? null;
}

/**
 * When the next night's board goes up, for a page left open on the Week
 * card. Null with no such night on the schedule.
 */
export function nextNightOpensAt(
  matches: readonly NightMatch[],
  nowMs: number,
): number | null {
  for (const rows of nightsOf(matches)) {
    const first = rows.find(undecided)?.scheduledAt;
    const opens = first && first.getTime() - STREAM_EARLY_MS;
    if (opens && opens > nowMs) return opens;
  }
  return null;
}

export type BoardState = "live" | "started" | "soon" | "final";

/**
 * A series is LIVE in the database only once its first game is in, so a
 * series whose kickoff has passed says just that ("started"), unless a
 * verified stream shows it is being played.
 */
export function boardState(
  match: Pick<NightMatch, "status" | "scheduledAt">,
  streamed: boolean,
  nowMs: number,
): BoardState {
  if (match.status === MATCH_STATUS.COMPLETED) return "final";
  if (match.status === MATCH_STATUS.LIVE || streamed) return "live";
  return match.scheduledAt && match.scheduledAt.getTime() <= nowMs ? "started" : "soon";
}

const RANK: Record<BoardState, number> = { live: 1, started: 2, soon: 3, final: 4 };

/** The viewer's own series first, then live, started, later ones, finals. */
export function orderBoard<T extends { state: BoardState; mine: boolean }>(
  rows: readonly T[],
): T[] {
  const rank = (row: T) => RANK[row.state] - (row.mine ? 10 : 0);
  // Array.prototype.sort is stable: ties keep kickoff order.
  return [...rows].sort((a, b) => rank(a) - rank(b));
}

const BOARD_SHOWN = 4;

/**
 * How many rows stand open; the rest fold under "Show N more". Nothing being
 * played, and never the viewer's own series, is folded.
 */
export function boardShown(rows: readonly { state: BoardState; mine: boolean }[]): number {
  const playing = rows.filter((r) => r.mine || r.state === "live" || r.state === "started").length;
  const shown = Math.max(BOARD_SHOWN, playing);
  // A fold that hides one row costs as much height as the row.
  return rows.length - shown <= 1 ? rows.length : shown;
}

/** "2 live · 1 started · 1 final · 3 to come", never broken inside a count. */
export function boardCounts(rows: readonly { state: BoardState }[]): string {
  const words: [BoardState, string][] = [
    ["live", "live"], ["started", "started"], ["final", "final"], ["soon", "to come"],
  ];
  return words.flatMap(([state, word]) => {
    const n = rows.filter((r) => r.state === state).length;
    return n ? [`${n} ${word}`.replaceAll(" ", "\u00a0")] : [];
  }).join(" · ");
}

/** "Tonight", or "Today" for a slate that starts before 5 PM league time. */
export function nightWord(first: Date, timeZone: string): "Tonight" | "Today" {
  const hour = Number(new Intl.DateTimeFormat("en-US", {
    timeZone, hour: "numeric", hourCycle: "h23",
  }).format(first));
  return hour >= 17 || hour < 5 ? "Tonight" : "Today";
}

/** The game being played, or null when the score can't say. */
export function currentGame(
  match: { homeScore: number; awayScore: number; bestOf: number },
  state: BoardState,
): number | null {
  if (state !== "live" || match.bestOf < 2) return null;
  const game = match.homeScore + match.awayScore + 1;
  return game <= match.bestOf ? game : null;
}
