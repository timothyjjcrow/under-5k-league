// Which step of the next match My Team opens: check in, the lineup, the time,
// then the lobby and result. Pure; the page reads the facts and draws them.

import { MATCH_NIGHT_LEAD_MS } from "./match-captain-jumps";

export const TEAM_STEPS = ["checkin", "lineup", "time", "lobby"] as const;
export type TeamStepKey = (typeof TEAM_STEPS)[number];

export type TeamStepState =
  /** Something here waits on this viewer. */
  | "waiting"
  | "done"
  /** Nothing to do yet. */
  | "later";

export type TeamStepFacts = {
  /** Null while check-in is closed, or for a player someone covers. */
  checkin: { answered: boolean; missing: number } | null;
  /** Standin work waiting on this viewer; null when the step has no controls. */
  lineupWaiting: number | null;
  /** Null when the match can no longer move. */
  time: { waiting: boolean; pending: boolean } | null;
  /** Results can be recorded for this match now. */
  lobbyOpen: boolean;
  live: boolean;
  kickoffMs: number | null;
  nowMs: number;
  captain: boolean;
};

/**
 * One step opens at most, so the page shows the thing to do and nothing else.
 * A live series is about its lobby. Before that the first step waiting on the
 * viewer opens, in the order a week runs; with nothing waiting, the lobby
 * opens on match night, and a captain missing answers sees who to chase.
 */
export function teamMatchSteps(facts: TeamStepFacts): {
  open: TeamStepKey | null;
  state: Record<TeamStepKey, TeamStepState>;
} {
  const { checkin, time, live, kickoffMs, nowMs } = facts;
  const matchNight = live || (kickoffMs !== null && nowMs >= kickoffMs - MATCH_NIGHT_LEAD_MS);
  const lobby = facts.lobbyOpen && matchNight;
  const state: Record<TeamStepKey, TeamStepState> = {
    checkin: !checkin ? "later" : !checkin.answered ? "waiting" : checkin.missing ? "later" : "done",
    lineup: facts.lineupWaiting ? "waiting" : "done",
    time: time?.waiting ? "waiting" : kickoffMs !== null && !time?.pending ? "done" : "later",
    // A player only reads the lobby; its captain sets it up and reports.
    lobby: lobby && facts.captain ? "waiting" : "later",
  };
  if (live) return { open: facts.lobbyOpen ? "lobby" : null, state };
  const waiting = TEAM_STEPS.find((key) => state[key] === "waiting");
  if (waiting) return { open: waiting, state };
  if (lobby) return { open: "lobby", state };
  // No kickoff yet: agreeing one is the captain's next job.
  if (facts.captain && time && kickoffMs === null) return { open: "time", state };
  return { open: facts.captain && checkin?.missing ? "checkin" : null, state };
}
