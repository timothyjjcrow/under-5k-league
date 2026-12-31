import type { Match } from "@prisma/client";
import { loadCaptainCheckins, loadCaptainTodoRows } from "./captains-service";
import { playoffGamesLock, playoffGamesOpen } from "./bracket-pickem";
import { MATCH_PHASE, SEASON_STATUS } from "./constants";
import { openPlayoffGames } from "./playoff-games-service";
import { postAuctionWorkOpen } from "./league-lifecycle";
import { matchNotices } from "./notification-matches";
import type { NotificationKind } from "./notification-types";
import { predictionOpen } from "./pickem";
import { prisma } from "./prisma";
import type { SeasonSnapshot } from "./queries";
import { matchRoundLabel, playoffTotalRounds } from "./schedule";
import {
  captainTodoRow,
  matchIdOfHref,
  orderWaiting,
  picksRow,
  playoffGameRows,
  teamCheckinsRow,
  type WaitingMatch,
  type WaitingRow,
} from "./waiting-list";

const DAY = 86_400_000;

/**
 * Everything waiting on this viewer except the check-in Home's panel answers
 * in place (`nextMatchId`). Each rule is the one another surface already
 * uses, so the card can't disagree with it: check-ins, votes and missing
 * results are the bell's (`matchNotices`, whatever the viewer's alert
 * settings say), and a captain's duties are My Team's.
 */
export async function loadWaitingRows({
  snapshot,
  viewerId,
  teamId,
  captain,
  matches,
  nextMatchId,
  nowMs,
}: {
  snapshot: SeasonSnapshot;
  viewerId: string;
  /** The viewer's own team that hasn't withdrawn, if any. */
  teamId: string | null;
  /** They captain it (`myTeamOpen`). */
  captain: boolean;
  matches: readonly Match[];
  nextMatchId: string | null;
  nowMs: number;
}): Promise<WaitingRow[]> {
  const { season, draftStatus, teams } = snapshot;
  if (!season.isActive || !postAuctionWorkOpen(season.status, draftStatus)) return [];
  // A captain's votes are their to-dos: those also cover locking a time in.
  const kinds: NotificationKind[] = captain
    ? ["checkin", "missingResult"]
    : ["checkin", "reschedule"];
  const duties = { season, draftStatus, teamId: teamId ?? "", viewerId, nowMs };
  const [notices, todos, checkins, picks] = await Promise.all([
    matchNotices({
      userId: viewerId,
      season,
      now: nowMs,
      follows: [],
      enabled: (kind) => kinds.includes(kind),
    }),
    captain ? loadCaptainTodoRows(duties) : [],
    captain ? loadCaptainCheckins(duties) : null,
    prisma.prediction.findMany({
      where: { userId: viewerId, match: { seasonId: season.id } },
      select: { matchId: true },
    }),
  ]);

  const rounds = playoffTotalRounds([...matches]);
  const names = new Map(teams.map((t) => [t.id, t.name]));
  const describe = (id: string): WaitingMatch | null => {
    const m = matches.find((row) => row.id === id);
    if (!m) return null;
    const mine = teamId === m.awayTeamId ? m.homeTeamId : m.awayTeamId;
    return {
      roundLabel: matchRoundLabel(m, rounds),
      opponentName: names.get(mine) ?? "?",
    };
  };

  const rows: WaitingRow[] = todos.map(captainTodoRow);
  for (const notice of notices) {
    const matchId = matchIdOfHref(notice.href);
    const match = matchId ? describe(matchId) : null;
    if (!matchId || !match) continue;
    const { roundLabel } = match;
    const base = {
      key: notice.key,
      matchId,
      // The bell's own "Home vs Away": right for a booked standin too.
      detail: `${roundLabel} · ${notice.detail}`,
      times: notice.times ?? (notice.time == null ? [] : [notice.time]),
      href: notice.href,
    };
    if (notice.kind === "checkin") {
      if (matchId === nextMatchId) continue;
      rows.push({ ...base, kind: "checkin", title: "Check in for your match", cta: "Check in" });
    } else if (notice.kind === "reschedule") {
      rows.push({ ...base, kind: "new-time", title: "New time proposed", cta: "Answer" });
    } else if (notice.kind === "missingResult") {
      rows.push({ ...base, kind: "result", title: "Result still missing", times: [], cta: "Report it" });
    }
  }
  const missing = teamCheckinsRow(checkins);
  if (missing) rows.push(missing);

  // Pick'em is opt-in: it only waits on someone who has played it this season.
  if (picks.length > 0) {
    const made = new Set(picks.map((p) => p.matchId));
    const due = matches.flatMap((m) => {
      const lockMs = m.scheduledAt?.getTime();
      return lockMs != null && lockMs - nowMs <= DAY && !made.has(m.id) &&
        predictionOpen(m, new Date(nowMs))
        ? [{ id: m.id, lockMs }]
        : [];
    });
    const row = picksRow({ due });
    if (row) rows.push(row);
  }
  if (season.status === SEASON_STATUS.PLAYOFFS) {
    const bracket = matches.filter((m) => m.phase === MATCH_PHASE.PLAYOFF || m.phase === MATCH_PHASE.FINAL);
    const plays = picks.length > 0 || (playoffGamesOpen(bracket, new Date(nowMs)) &&
      (await prisma.fantasyRoster.count({ where: { seasonId: season.id, userId: viewerId } })) > 0);
    if (plays) {
      rows.push(...playoffGameRows({
        games: await openPlayoffGames(season.id, viewerId, bracket, new Date(nowMs)),
        lockMs: playoffGamesLock(bracket),
      }));
    }
  }
  return orderWaiting(rows);
}
