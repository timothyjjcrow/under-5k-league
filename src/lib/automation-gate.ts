import { nextFollowAlertAt } from "./follow-delivery";
import { nextPhoneAlertAt } from "./phone-alert-service";
import { twitchConfigured } from "./twitch";
import { streamMonitorWhere } from "./match-stream";
import { nextCastReminderAt } from "./cast-reminders";
import { LIVE_BOARD_STATE, readBroadcastBoard } from "./live-stream-board-layout";
import { unstable_cache } from "next/cache";
import {
  AUTO_SYNC,
  DRAFT_STATUS,
  INHOUSE,
  INHOUSE_ACTIVE_STATUSES,
  INHOUSE_DUEL_OPEN_STATUSES,
  INHOUSE_STATUS,
  MATCH_PHASE,
  MATCH_STATUS,
  SCRIM_STATUS,
  SEASON_STATUS,
  WEEK_REMINDER,
} from "./constants";
import { SCRIM_FEED_CLOSES_AFTER_MS, scrimFeedWindow } from "./scrim-window";
import { webhookIdOf } from "./discord";
import { normalizeDiscordWebhookUrl } from "./discord-webhook.mjs";
import { discordMutationsAllowed } from "./discord-mutation-policy";
import { databaseNow } from "./database-time";
import { draftReminderOpensAt, draftSetupOpen } from "./draft-setup";
import { detectIntervalSeconds, inhouseDetectWindow } from "./inhouse";
import { inhouseBoardNeedsSync } from "./inhouse-board-service";
import { duelWorkerWakeAtMs } from "./inhouse-duel";
import { inhouseBanWakeAtMs, type InhouseBanRoleRow } from "./inhouse-ban";
import { loadUnsettledInhouseBans } from "./inhouse-ban-service";
import {
  INHOUSE_REGRADE_PREFIX,
  inhouseRegradeWakeAtMs,
} from "./inhouse-regrade";
import { getGuildConfig } from "./discord-roles";
import { prisma } from "./prisma";
import { parseSingleTiebreakerSlot, parseTiebreakerStage } from "./tiebreaker-format";
import { singleEliminationPlan } from "./single-elimination";
import { doubleEliminationRound, isDoubleSlot } from "./double-elimination";
import {
  autoSyncClosesAt,
  autoSyncOpensAt,
  leagueFallbackOpensAt,
  nextRosterScanAt,
} from "./result-sync";
import {
  ANNOUNCE_FAILED_PREFIX,
  CHAMPION_ANNOUNCED_PREFIX,
  championAnnouncedKey,
  draftReminderKey,
  honorsAnnouncedKey,
  inhouseNightStartKey,
  PLAYOFF_ROUND_ANNOUNCED_PREFIX,
  RESULT_ANNOUNCED_PREFIX,
  resultAnnouncedKey,
  resultNudgeKey,
  SETTING_KEYS,
  weekReminderKey,
} from "./settings";
import { matchResultsOpen } from "./league-lifecycle";
import { resultNudgeDueAt, type NudgeFixture } from "./result-nudge";
import {
  AUTOMATION_GATE_CACHE_KEY,
  AUTOMATION_GATE_HARD_HORIZON_MS,
  AUTOMATION_GATE_TAG,
  AUTOMATION_GATE_VERSION,
} from "./automation-gate-constants";
import {
  ANNOUNCEMENT_CLAIM_PATTERN,
  ANNOUNCEMENT_CLAIM_PREFIX,
  HONORS_CLAIM_PATTERN,
  HONORS_CLAIM_PREFIX,
  HONORS_FAILED_PREFIX,
  HONORS_STALE_PREFIX,
} from "./announcement-marker";
import { LEAGUE_ANNOUNCEMENT_CLAIM_LEASE_MS } from "./league-announcement-outbox";
import {
  INHOUSE_NIGHT_START_POST_WINDOW_MS,
  parseInhouseNight,
} from "./inhouse-night";
import {
  leagueFeedRetryAtMs,
  parseLeagueFeedWait,
  type LeagueFeedWaitRow,
} from "./league-feed-wait";
import { readLeagueFeedWaitRows } from "./league-feed-wait-service";

export {
  AUTOMATION_GATE_CACHE_KEY,
  AUTOMATION_GATE_HARD_HORIZON_MS,
  AUTOMATION_GATE_TAG,
  AUTOMATION_GATE_VERSION,
} from "./automation-gate-constants";

// Mirrors CLAIM_LEASE_MS in inhouse-announcement-outbox.ts, which does not
// export it yet. Import it from there once it does, as the league lease is.
const INHOUSE_OUTBOX_CLAIM_LEASE_MS = 30_000;
const AUTOMATION_GATE_CLOCK_SKEW_MS = 60_000;
const PLAYOFF_SLOT_PATTERN = /^R(\d+)M(\d+)$/;

export const AUTOMATION_GATE_REASONS = [
  "RUNNER",
  "LEAGUE",
  "DRAFT",
  "INHOUSE",
  "LEAGUE_OUTBOX",
  "INHOUSE_OUTBOX",
  "REMINDER",
  "PLAYOFF_REPAIR",
  "TIEBREAKER_REPAIR",
  "ANNOUNCEMENT_RETRY",
  "BOARD",
  "MATCH_STREAMS",
] as const;

export type AutomationGateReason =
  (typeof AUTOMATION_GATE_REASONS)[number];

/**
 * Safe cache payload: no ids, settings, statuses, webhook material, or other
 * domain data can survive beyond this preflight request.
 */
export type AutomationGateSnapshot = {
  version: typeof AUTOMATION_GATE_VERSION;
  computedAtMs: number;
  nextWakeAtMs: number;
  hardWakeAtMs: number;
  reason: AutomationGateReason | null;
  /** Generic runner health only; safe for the public dead-man response. */
  runnerHealthy: boolean;
};

export type AutomationGateDecision =
  | { run: true; snapshot?: AutomationGateSnapshot }
  | { run: false; snapshot: AutomationGateSnapshot };

export type AutomationGateMatch = {
  id: string;
  week: number;
  phase: string;
  bracketSlot: string | null;
  status: string;
  scheduledAt: Date | null;
  autoSyncedAt: Date | null;
  autoSyncAttempts: number;
  completedAt: Date | null;
  winnerTeamId: string | null;
  homeTeamId: string;
  awayTeamId: string;
  /** Keys the result nudge's once-per-kickoff marker. */
  scheduleRevision: number;
  /** Imported games; the loader fills them for unfinished fixtures only. */
  games: NudgeFixture["games"];
};

export type AutomationGateSeason = {
  id: string;
  status: string;
  dotaLeagueId: string | null;
  championTeamId: string | null;
  draftAt: Date | null;
  draftRevision: number;
  draft: {
    status: string;
    bidEndsAt: Date | null;
    nominationEndsAt: Date | null;
  } | null;
  matches: AutomationGateMatch[];
  /**
   * Booked scrims (SCHEDULED or LIVE, with an opponent) whose feed window
   * may still be open: a ticketed season reads the league feed for them
   * (`scrimFeedWindow`). Optional so callers that predate scrims read none.
   */
  scrims?: AutomationGateScrim[];
};

export type AutomationGateScrim = {
  status: string;
  scheduledAt: Date;
};

export type AutomationGateInputs = {
  runner: {
    lastStatus: string;
    leaseExpiresAt: Date | null;
    lastFinishedAt: Date | null;
    consecutiveFailures: number;
    lastSummary: string;
  } | null;
  /** The loader takes two rows so corruption can fail open, not pick a winner. */
  seasons: AutomationGateSeason[];
  settings: Readonly<Record<string, string>>;
  leagueWebhookConfigured: boolean;
  leagueDeliveryAvailable: boolean;
  activeLobbies: Array<{
    status: string;
    acceptEndsAt: Date | null;
    voteEndsAt: Date | null;
    pickEndsAt: Date | null;
    startedAt: Date | null;
    detectedAt: Date | null;
    createdAt: Date;
  }>;
  /**
   * Games marked over (AWAITING_RESULT): no slot, so kept apart from
   * activeLobbies and its slot-count invariant, but each still has a result
   * scan and a give-up floor to wake for.
   */
  awaitingResultLobbies: Array<{
    startedAt: Date | null;
    finishedAt: Date | null;
    detectedAt: Date | null;
    createdAt: Date;
  }>;
  queue: Array<{
    joinedAt: Date;
    lastSeenAt: Date;
    idleExpiresAt: Date | null;
  }>;
  /**
   * The 1v1 mid queue and every duel a result can still land on
   * (docs/features/inhouse-duels.md). Kept apart from activeLobbies and its
   * slot-count invariant: a duel holds no 5v5 game slot. Their wake is
   * duelWorkerWakeAtMs.
   */
  duelQueue: Array<{ lastSeenAt: Date; expiresAt: Date }>;
  openDuels: Array<{
    status: string;
    createdAt: Date;
    startedAt: Date | null;
    checkedAt: Date | null;
  }>;
  /**
   * Every inhouse ban not yet settled (docs/features/inhouse.md#bans): a
   * ban's end drops it from the board and takes its Discord role off, and a
   * role still to give or take off is retried. Their wake is
   * inhouseBanWakeAtMs, with `inhouseBanRoleOn` saying whether a ban role is
   * set and the bot may write here.
   */
  inhouseBans: InhouseBanRoleRow[];
  inhouseBanRoleOn: boolean;
  /**
   * The re-grade markers of games graded before OpenDota parsed their replay
   * (inhouse-regrade.ts). Their wake is inhouseRegradeWakeAtMs.
   */
  inhouseRegrades: Array<{ key: string; value: string }>;
  repairableInhouseResult: boolean;
  leagueOutbox: Array<{
    id: string;
    status: string;
    availableAt: Date;
    claimedAt: Date | null;
    createdAt: Date;
  }>;
  inhouseOutboxes: Array<{
    id: string;
    lobbyId: string;
    sequence: number;
    status: string;
    availableAt: Date;
    claimedAt: Date | null;
    createdAt: Date;
  }>;
  /**
   * App/database clock pair sampled together when database-defaulted outbox
   * timestamps are present. Other deadlines are application-owned.
   */
  outboxClock: { databaseNowMs: number; appNowMs: number };
  /**
   * Recoverable result/champion/playoff-round markers are global, including
   * orphan rows.
   */
  globalAnnouncementMarkers: Array<{ key: string; value: string }>;
  /** Result of a fresh canonical board digest probe on cache fills. */
  boardNeedsSync: boolean;
  matchStreams?: boolean;
  castReminderAt?: number | null;
  followAlertAt?: number | null;
  phoneAlertAt?: number | null;
  /**
   * Candidate rows of the games the last league-feed pass waited on
   * (`LEAGUE_FEED_WAIT`), read only while that pass's claim still stands.
   */
  leagueFeedWaitRows: LeagueFeedWaitRow[];
};

type Candidate = { at: number; reason: AutomationGateReason };

function invariant(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Invalid automation gate state: ${message}`);
}

function validTimestamp(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function dateMs(value: Date, label: string): number {
  invariant(value instanceof Date, `${label} is not a Date`);
  const result = value.getTime();
  invariant(validTimestamp(result), `${label} is not a valid timestamp`);
  return result;
}

function optionalDateMs(value: Date | null, label: string): number | null {
  return value === null ? null : dateMs(value, label);
}

function settingTimestamp(
  settings: Readonly<Record<string, string>>,
  key: string,
): number | null {
  const raw = settings[key];
  if (raw === undefined || raw === "") return null;
  const parsed = Date.parse(raw);
  invariant(validTimestamp(parsed), `${key} is not a timestamp`);
  return parsed;
}

function nextThrottleAt(
  settings: Readonly<Record<string, string>>,
  key: string,
  intervalMs: number,
): number {
  const stampedAt = settingTimestamp(settings, key);
  return stampedAt === null ? 0 : stampedAt + intervalMs + 1;
}

function addCandidate(
  candidates: Candidate[],
  nowMs: number,
  at: number,
  reason: AutomationGateReason,
): void {
  invariant(validTimestamp(at), `${reason} deadline is invalid`);
  candidates.push({ at: Math.max(nowMs, at), reason });
}

function genericMarkerWakeAt(value: string | undefined, nowMs: number) {
  if (value === undefined || value.startsWith(ANNOUNCE_FAILED_PREFIX)) {
    return nowMs;
  }
  const claim = ANNOUNCEMENT_CLAIM_PATTERN.exec(value);
  if (claim) {
    const expiresAt = Number(claim[1]);
    invariant(validTimestamp(expiresAt), "announcement claim expiry is invalid");
    return Math.max(nowMs, expiresAt);
  }
  invariant(
    !value.startsWith(ANNOUNCEMENT_CLAIM_PREFIX),
    "announcement claim is malformed",
  );
  return null;
}

function honorsMarkerWakeAt(value: string | undefined, nowMs: number) {
  if (value === undefined) return nowMs;
  if (
    value.startsWith(HONORS_STALE_PREFIX) ||
    value.startsWith(HONORS_FAILED_PREFIX)
  ) {
    return nowMs;
  }
  const claim = HONORS_CLAIM_PATTERN.exec(value);
  if (claim) {
    const expiresAt = Number(claim[1]);
    invariant(validTimestamp(expiresAt), "honors claim expiry is invalid");
    return Math.max(nowMs, expiresAt);
  }
  // Legacy honors claims are explicitly recoverable by honors-service.
  if (value.startsWith(HONORS_CLAIM_PREFIX)) return nowMs;
  return null;
}

function outboxWakeAt(
  row: { status: string; availableAt: Date; claimedAt: Date | null },
  label: string,
  nowMs: number,
  outboxClock: AutomationGateInputs["outboxClock"],
  claimLeaseMs: number,
): number {
  invariant(
    validTimestamp(outboxClock.databaseNowMs) &&
      validTimestamp(outboxClock.appNowMs),
    "outbox clock is invalid",
  );
  const appDeadline = (databaseDeadlineMs: number) => {
    const translated =
      outboxClock.appNowMs +
      (databaseDeadlineMs - outboxClock.databaseNowMs);
    invariant(validTimestamp(translated), `${label} translated deadline is invalid`);
    return Math.max(nowMs, translated);
  };
  if (row.status === "PENDING") {
    return appDeadline(dateMs(row.availableAt, `${label}.availableAt`));
  }
  invariant(row.status === "SENDING", `${label}.status is unknown`);
  const claimedAt = optionalDateMs(row.claimedAt, `${label}.claimedAt`);
  invariant(claimedAt !== null, `${label} SENDING row has no claim`);
  return appDeadline(claimedAt + claimLeaseMs + 1);
}

function playoffNeedsAdvancement(matches: AutomationGateMatch[]): boolean {
  const playoff = matches.filter(
    (match) =>
      match.phase === MATCH_PHASE.PLAYOFF || match.phase === MATCH_PHASE.FINAL,
  );
  if (playoff.length === 0) return false;
  // A completed lower-bracket match may be alone in its round. The same
  // plan that builds it distinguishes an actionable step from a partial one.
  if (playoff.some((m) => isDoubleSlot(m.bracketSlot))) {
    return doubleEliminationRound(playoff) !== null;
  }
  const roundOf = (slot: string | null) => {
    if (!slot) return 0;
    const match = PLAYOFF_SLOT_PATTERN.exec(slot);
    return match ? Number(match[1]) : 0;
  };
  const maxRound = Math.max(...playoff.map((match) => roundOf(match.bracketSlot)));
  const latest = playoff.filter((match) => roundOf(match.bracketSlot) === maxRound);
  return (
    (latest.length > 1 || latest[0]?.phase === MATCH_PHASE.FINAL) &&
    latest.every(
      (match) =>
        match.status === MATCH_STATUS.COMPLETED &&
        !!match.winnerTeamId &&
        (match.winnerTeamId === match.homeTeamId ||
          match.winnerTeamId === match.awayTeamId),
    )
  );
}

/** A decided BO1 stage needs its next fixture, never another league week. */
function tiebreakerNeedsAdvancement(matches: AutomationGateMatch[]): boolean {
  const single = new Map<string, AutomationGateMatch[]>();
  for (const match of matches) {
    const parsed = parseSingleTiebreakerSlot(match.bracketSlot);
    if (match.phase === MATCH_PHASE.TIEBREAKER && parsed) {
      single.set(parsed.tournamentKey, [...(single.get(parsed.tournamentKey) ?? []), match]);
    }
  }
  for (const [key, fixtures] of single) {
    const metadata = parseSingleTiebreakerSlot(fixtures[0].bracketSlot)!;
    // Every nonempty tree's opening is created in one transaction. Trees are
    // ordered smallest first, so the last (largest) always has a real fixture.
    const trees = Math.max(...fixtures.map((m) => parseSingleTiebreakerSlot(m.bracketSlot)!.bracket)) + 1;
    const plan = singleEliminationPlan(metadata.draw.map(String), trees, key,
      fixtures.map((m) => ({ ...m, homeScore: 0, awayScore: 0 })));
    const existing = new Set(fixtures.map((m) => m.bracketSlot));
    if (plan.games.some((g) => !existing.has(g.key) && g.home.teamId && g.away.teamId)) return true;
  }
  const brackets = new Map<string, Map<number, AutomationGateMatch>>();
  for (const match of matches) {
    if (match.phase !== MATCH_PHASE.TIEBREAKER) continue;
    const parsed = parseTiebreakerStage(match.bracketSlot);
    if (!parsed) continue;
    const stages = brackets.get(parsed.bracketKey) ?? new Map<number, AutomationGateMatch>();
    stages.set(parsed.stage, match);
    brackets.set(parsed.bracketKey, stages);
  }
  for (const stages of brackets.values()) {
    const stage = Math.max(...stages.keys());
    const latest = stages.get(stage)!;
    if (
      latest.status !== MATCH_STATUS.COMPLETED ||
      !latest.winnerTeamId ||
      (latest.winnerTeamId !== latest.homeTeamId && latest.winnerTeamId !== latest.awayTeamId)
    ) continue;
    if (stage < 4) return true;
    // Game 4 only needs a reset when the previously undefeated team loses.
    if (stage === 4 && stages.get(2)?.winnerTeamId &&
        latest.winnerTeamId !== stages.get(2)!.winnerTeamId) return true;
  }
  return false;
}

function boardWakeAt(
  settings: Readonly<Record<string, string>>,
  nowMs: number,
  needsSync: boolean,
): number | null {
  const raw = settings[SETTING_KEYS.INHOUSE_BOARD];
  if (raw === undefined) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return nowMs;
  }
  if (!parsed || typeof parsed !== "object") return nowMs;
  const state = parsed as Record<string, unknown>;
  if (state.messageId === "") {
    // Posting reservations are intentionally admin-recovered, not retried by
    // automation. A malformed reservation remains ambiguous and fails open.
    if (state.reservedAt === null) return null;
    if (typeof state.reservedAt !== "string") return nowMs;
    const reservedAt = Date.parse(state.reservedAt);
    return validTimestamp(reservedAt) ? null : nowMs;
  }
  if (
    typeof state.webhookId !== "string" ||
    state.webhookId.length === 0 ||
    typeof state.messageId !== "string" ||
    state.messageId.length === 0 ||
    typeof state.digest !== "string"
  ) {
    return nowMs;
  }
  const failures = state.failures ?? 0;
  if (!Number.isSafeInteger(failures) || (failures as number) < 0) return nowMs;
  const lastOkAt =
    state.lastOkAt === undefined
      ? null
      : typeof state.lastOkAt === "string"
        ? Date.parse(state.lastOkAt)
        : NaN;
  if (lastOkAt !== null && !validTimestamp(lastOkAt)) return nowMs;
  if (lastOkAt !== null && lastOkAt > nowMs) return nowMs;
  if (!needsSync) return null;
  return Math.max(
    nowMs,
    nextThrottleAt(
      settings,
      SETTING_KEYS.INHOUSE_BOARD_AT,
      INHOUSE.BOARD_MIN_SECONDS * 1_000,
    ),
  );
}

function onlyBlockedLeagueDelivery(
  inputs: AutomationGateInputs,
): boolean {
  const runner = inputs.runner;
  if (
    runner?.lastStatus !== "DEGRADED" ||
    inputs.leagueDeliveryAvailable ||
    inputs.leagueOutbox.length === 0
  ) {
    return false;
  }
  try {
    const summary = JSON.parse(runner.lastSummary) as Record<string, unknown>;
    return (
      summary.issueCount === 1 &&
      summary.skippedCount === 0 &&
      Array.isArray(summary.issues) &&
      summary.issues.length === 1 &&
      summary.issues[0] === "LEAGUE_NOTIFICATION_DELIVERY_FAILED" &&
      Array.isArray(summary.skipped) &&
      summary.skipped.length === 0
    );
  } catch {
    return false;
  }
}

/**
 * Pure deadline calculation. It throws on corrupt or contradictory input so
 * the public decision boundary can fail open and run the ordinary worker.
 */
export function computeAutomationGateSnapshot(
  inputs: AutomationGateInputs,
  nowMs: number,
): AutomationGateSnapshot {
  invariant(
    validTimestamp(nowMs) &&
      nowMs <= Number.MAX_SAFE_INTEGER - AUTOMATION_GATE_HARD_HORIZON_MS,
    "now is invalid",
  );
  invariant(inputs.seasons.length <= 1, "multiple active seasons");
  invariant(
    inputs.activeLobbies.length <= INHOUSE.MAX_LIVE_GAMES,
    "more active lobbies than game slots",
  );
  const candidates: Candidate[] = [];
  let hardWakeAtMs = nowMs + AUTOMATION_GATE_HARD_HORIZON_MS;
  let runnerHealthy = false;
  const blockedLeagueDelivery = onlyBlockedLeagueDelivery(inputs);

  if (!inputs.runner) {
    addCandidate(candidates, nowMs, nowMs, "RUNNER");
  } else {
    invariant(
      Number.isSafeInteger(inputs.runner.consecutiveFailures) &&
        inputs.runner.consecutiveFailures >= 0,
      "runner failure count is invalid",
    );
    if (inputs.runner.lastStatus === "RUNNING") {
      const lease = optionalDateMs(
        inputs.runner.leaseExpiresAt,
        "runner.leaseExpiresAt",
      );
      addCandidate(candidates, nowMs, lease === null ? nowMs : lease + 1, "RUNNER");
    } else if (blockedLeagueDelivery) {
      const finishedAt = optionalDateMs(
        inputs.runner.lastFinishedAt,
        "runner.lastFinishedAt",
      );
      if (finishedAt === null) {
        addCandidate(candidates, nowMs, nowMs, "RUNNER");
      } else {
        // This work cannot succeed until configuration changes. Preserve its
        // degraded public health signal, but do not keep Neon awake retrying an
        // unchanged missing transport every minute.
        hardWakeAtMs = Math.min(
          hardWakeAtMs,
          finishedAt + AUTOMATION_GATE_HARD_HORIZON_MS,
        );
      }
    } else if (
      inputs.runner.lastStatus === "NEVER" ||
      inputs.runner.lastStatus === "FAILED" ||
      inputs.runner.lastStatus === "DEGRADED" ||
      inputs.runner.consecutiveFailures > 0
    ) {
      addCandidate(candidates, nowMs, nowMs, "RUNNER");
    } else {
      invariant(inputs.runner.lastStatus === "SUCCEEDED", "runner status is unknown");
      const finishedAt = optionalDateMs(
        inputs.runner.lastFinishedAt,
        "runner.lastFinishedAt",
      );
      if (finishedAt === null) {
        addCandidate(candidates, nowMs, nowMs, "RUNNER");
      } else {
        runnerHealthy = true;
        // A cache miss caused by a mutation or health reader cannot buy a new
        // safety horizon. Only a persisted completed pass moves this boundary.
        hardWakeAtMs = Math.min(
          hardWakeAtMs,
          finishedAt + AUTOMATION_GATE_HARD_HORIZON_MS,
        );
      }
    }
  }

  const season = inputs.seasons[0] ?? null;
  if (season) {
    invariant(
      Object.values(SEASON_STATUS).includes(
        season.status as (typeof SEASON_STATUS)[keyof typeof SEASON_STATUS],
      ),
      "season status is unknown",
    );
    if (season.draft) {
      invariant(
        Object.values(DRAFT_STATUS).includes(
          season.draft.status as (typeof DRAFT_STATUS)[keyof typeof DRAFT_STATUS],
        ),
        "draft status is unknown",
      );
    }
    for (const match of season.matches) {
      invariant(
        Object.values(MATCH_STATUS).includes(
          match.status as (typeof MATCH_STATUS)[keyof typeof MATCH_STATUS],
        ),
        "match status is unknown",
      );
      invariant(
        Object.values(MATCH_PHASE).includes(
          match.phase as (typeof MATCH_PHASE)[keyof typeof MATCH_PHASE],
        ),
        "match phase is unknown",
      );
      invariant(Number.isSafeInteger(match.week) && match.week >= 0, "match week is invalid");
      invariant(
        Number.isSafeInteger(match.autoSyncAttempts) && match.autoSyncAttempts >= 0,
        "match sync attempts are invalid",
      );
      if (match.scheduledAt) dateMs(match.scheduledAt, "match.scheduledAt");
      if (match.autoSyncedAt) dateMs(match.autoSyncedAt, "match.autoSyncedAt");
      if (match.completedAt) dateMs(match.completedAt, "match.completedAt");
    }
    for (const scrim of season.scrims ?? []) {
      invariant(
        scrim.status === SCRIM_STATUS.SCHEDULED ||
          scrim.status === SCRIM_STATUS.LIVE,
        "booked scrim status is unknown",
      );
      dateMs(scrim.scheduledAt, "scrim.scheduledAt");
    }
  }

  if (
    season &&
    (season.status === SEASON_STATUS.REGULAR_SEASON ||
      season.status === SEASON_STATUS.PLAYOFFS)
  ) {
    const leagueThrottle = nextThrottleAt(
      inputs.settings,
      SETTING_KEYS.LEAGUE_AUTO_SYNC_AT,
      AUTO_SYNC.LEAGUE_INTERVAL_SECONDS * 1_000,
    );
    const rosterThrottle = nextThrottleAt(
      inputs.settings,
      SETTING_KEYS.ROSTER_AUTO_SYNC_AT,
      AUTO_SYNC.SCAN_GAP_SECONDS * 1_000,
    );
    // A feed pass that stopped only on games still in retry backoff kept its
    // claim; reading the feed again before the earliest retry would stop on
    // the same games, so the feed's wake is that retry when it is later.
    for (const [index, row] of inputs.leagueFeedWaitRows.entries()) {
      optionalDateMs(row.nextAttemptAt, `leagueFeedWaitRows[${index}].nextAttemptAt`);
    }
    const leagueFeedRetryAt =
      leagueFeedRetryAtMs({
        wait: parseLeagueFeedWait(inputs.settings[SETTING_KEYS.LEAGUE_FEED_WAIT]),
        seasonId: season.id,
        throttleValue: inputs.settings[SETTING_KEYS.LEAGUE_AUTO_SYNC_AT],
        rows: inputs.leagueFeedWaitRows,
        nowMs,
      }) ?? 0;
    for (const match of season.matches) {
      if (match.status === MATCH_STATUS.COMPLETED || !match.scheduledAt) continue;
      const scheduledAt = dateMs(match.scheduledAt, "match.scheduledAt");
      const opensAt = autoSyncOpensAt(scheduledAt);
      const closesAt = autoSyncClosesAt(scheduledAt);
      if (nowMs > closesAt) continue;
      if (nowMs < opensAt) {
        addCandidate(candidates, nowMs, opensAt, "LEAGUE");
        continue;
      }

      if (season.dotaLeagueId?.trim()) {
        const leagueAt = Math.max(nowMs, leagueThrottle, leagueFeedRetryAt);
        if (leagueAt <= closesAt) {
          addCandidate(candidates, nowMs, leagueAt, "LEAGUE");
        }
      }

      const rosterOpensAt = !season.dotaLeagueId?.trim()
        ? opensAt
        : match.status === MATCH_STATUS.LIVE
          ? opensAt
          : leagueFallbackOpensAt(scheduledAt);
      if (rosterOpensAt > closesAt) continue;
      const syncedAt = optionalDateMs(match.autoSyncedAt, "match.autoSyncedAt");
      const matchThrottle =
        syncedAt === null
          ? 0
          : nextRosterScanAt(
              scheduledAt,
              syncedAt,
              match.autoSyncAttempts,
              nowMs,
            );
      const rosterAt = Math.max(rosterOpensAt, rosterThrottle, matchThrottle);
      if (rosterAt <= closesAt) {
        addCandidate(candidates, nowMs, rosterAt, "LEAGUE");
      }
    }
    // A booked scrim hosted with the season's ticket records from the same
    // feed, on the same throttle, for its feed window only (no roster scan).
    if (season.dotaLeagueId?.trim()) {
      for (const scrim of season.scrims ?? []) {
        const { opensAtMs, closesAtMs } = scrimFeedWindow(
          dateMs(scrim.scheduledAt, "scrim.scheduledAt"),
        );
        if (nowMs > closesAtMs) continue;
        if (nowMs < opensAtMs) {
          addCandidate(candidates, nowMs, opensAtMs, "LEAGUE");
          continue;
        }
        const leagueAt = Math.max(nowMs, leagueThrottle, leagueFeedRetryAt);
        if (leagueAt <= closesAtMs) {
          addCandidate(candidates, nowMs, leagueAt, "LEAGUE");
        }
      }
    }
  }

  if (
    season?.status === SEASON_STATUS.DRAFT &&
    season.draft?.status === DRAFT_STATUS.IN_PROGRESS
  ) {
    const deadlines = [
      optionalDateMs(season.draft.bidEndsAt, "draft.bidEndsAt"),
      optionalDateMs(season.draft.nominationEndsAt, "draft.nominationEndsAt"),
    ].filter((value): value is number => value !== null);
    addCandidate(
      candidates,
      nowMs,
      deadlines.length > 0 ? Math.min(...deadlines) : nowMs,
      "DRAFT",
    );
  }

  const presentCutoff = nowMs - INHOUSE.QUEUE_AWAY_SECONDS * 1_000;
  const present = inputs.queue.filter(
    (entry) => dateMs(entry.lastSeenAt, "queue.lastSeenAt") >= presentCutoff,
  );
  // A free game slot and ten present players: the next game forms now.
  if (
    inputs.activeLobbies.length < INHOUSE.MAX_LIVE_GAMES &&
    present.length >= INHOUSE.LOBBY_SIZE
  ) {
    addCandidate(candidates, nowMs, nowMs, "INHOUSE");
  }
  for (const [index, entry] of inputs.queue.entries()) {
    const seenAt = dateMs(entry.lastSeenAt, `queue[${index}].lastSeenAt`);
    const joinedAt = dateMs(entry.joinedAt, `queue[${index}].joinedAt`);
    const storedIdleExpiresAt = optionalDateMs(
      entry.idleExpiresAt,
      `queue[${index}].idleExpiresAt`,
    );
    // New rows share one persisted deadline. joinedAt is the rollback bridge
    // for rows written by an older binary during a rolling deployment.
    addCandidate(
      candidates,
      nowMs,
      (storedIdleExpiresAt ??
        joinedAt + INHOUSE.QUEUE_IDLE_HOURS * 3_600_000) + 1,
      "INHOUSE",
    );
    const awayAt = seenAt + INHOUSE.QUEUE_AWAY_SECONDS * 1_000 + 1;
    // Presence is display/formation eligibility, not a removal deadline. A
    // background tab retains its queue membership until the shared idle clock
    // expires. Wake once for a FUTURE away transition so the board can update;
    // an already-away player (including a backdated admin requeue) must not
    // keep the scheduler immediately due on every pass.
    if (nowMs < awayAt) {
      addCandidate(candidates, nowMs, awayAt, "INHOUSE");
    }
  }

  // Every live game's own clocks: one game waiting on a long clock must never
  // put the worker to sleep through the other's deadline.
  for (const lobby of inputs.activeLobbies) {
    invariant(INHOUSE_ACTIVE_STATUSES.includes(lobby.status as never), "lobby status is unknown");
    const lobbyDeadline = (value: Date | null, label: string) => {
      const deadline = optionalDateMs(value, label);
      addCandidate(candidates, nowMs, deadline ?? nowMs, "INHOUSE");
    };
    if (lobby.status === INHOUSE_STATUS.READY_CHECK) {
      lobbyDeadline(lobby.acceptEndsAt, "lobby.acceptEndsAt");
    } else if (lobby.status === INHOUSE_STATUS.CAPTAIN_VOTE) {
      lobbyDeadline(lobby.voteEndsAt, "lobby.voteEndsAt");
    } else if (lobby.status === INHOUSE_STATUS.DRAFTING) {
      lobbyDeadline(lobby.pickEndsAt, "lobby.pickEndsAt");
    } else {
      // READY and IN_PROGRESS are both "being played": the result scan runs
      // from either (Start is optional), on the clock inhouseDetectWindow
      // picks, and each has an abandonment floor on the clock
      // resolveAbandonedLobby reads — formation for READY, Start for
      // IN_PROGRESS. The scan's clock can be formation for an IN_PROGRESS game
      // too (a late Start), so the floor must not borrow `detect.clockMs`.
      // Never `updatedAt`: every scan's detectedAt claim bumps it.
      const createdAt = dateMs(lobby.createdAt, "lobby.createdAt");
      const startedAt = optionalDateMs(lobby.startedAt, "lobby.startedAt");
      if (lobby.status === INHOUSE_STATUS.IN_PROGRESS) {
        invariant(startedAt !== null, "in-progress lobby has no start time");
      }
      const detect = inhouseDetectWindow({
        status: lobby.status,
        createdAtMs: createdAt,
        startedAtMs: startedAt,
      });
      invariant(detect !== null, "playing lobby has no detection window");
      const detectedAt = optionalDateMs(lobby.detectedAt, "lobby.detectedAt");
      const detectAt =
        nowMs < detect.opensAtMs
          ? detect.opensAtMs
          : detectedAt === null
            ? nowMs
            : detectedAt +
              detectIntervalSeconds(nowMs - detect.intervalFromMs) * 1_000 +
              1;
      addCandidate(candidates, nowMs, detectAt, "INHOUSE");
      addCandidate(
        candidates,
        nowMs,
        lobby.status === INHOUSE_STATUS.READY
          ? createdAt + INHOUSE.ABANDON_READY_HOURS * 3_600_000 + 1
          : (startedAt ?? createdAt) +
              INHOUSE.ABANDON_IN_PROGRESS_HOURS * 3_600_000 +
              1,
        "INHOUSE",
      );
    }
  }
  // Every game marked over: its next result scan (its window is open by the
  // "Game over" press, and its backoff restarts there) and its give-up floor,
  // both on the clocks maybeAutoDetectResult and resolveAbandonedLobby read.
  for (const [index, lobby] of inputs.awaitingResultLobbies.entries()) {
    const label = `awaitingResultLobbies[${index}]`;
    const createdAt = dateMs(lobby.createdAt, `${label}.createdAt`);
    const finishedAt = optionalDateMs(lobby.finishedAt, `${label}.finishedAt`);
    invariant(finishedAt !== null, "lobby marked over has no finish time");
    const detect = inhouseDetectWindow({
      status: INHOUSE_STATUS.AWAITING_RESULT,
      createdAtMs: createdAt,
      startedAtMs: optionalDateMs(lobby.startedAt, `${label}.startedAt`),
      finishedAtMs: finishedAt,
    });
    invariant(detect !== null, "lobby marked over has no detection window");
    const detectedAt = optionalDateMs(lobby.detectedAt, `${label}.detectedAt`);
    addCandidate(
      candidates,
      nowMs,
      nowMs < detect.opensAtMs
        ? detect.opensAtMs
        : detectedAt === null
          ? nowMs
          : detectedAt +
            detectIntervalSeconds(nowMs - detect.intervalFromMs) * 1_000 +
            1,
      "INHOUSE",
    );
    addCandidate(
      candidates,
      nowMs,
      finishedAt + INHOUSE.ABANDON_AWAITING_RESULT_HOURS * 3_600_000 + 1,
      "INHOUSE",
    );
  }
  if (inputs.repairableInhouseResult) {
    addCandidate(candidates, nowMs, nowMs, "INHOUSE");
  }
  // The 1v1 duels' worker steps (runDuelWorkerSteps): every pass while a
  // duel is live (an accept clock, the bot's reads, the READY duel's lobby
  // create retry) or two present waiters could pair, else the queue expiries
  // and each open duel's scan, setup call-off and give-up clocks.
  for (const [index, entry] of inputs.duelQueue.entries()) {
    dateMs(entry.lastSeenAt, `duelQueue[${index}].lastSeenAt`);
    dateMs(entry.expiresAt, `duelQueue[${index}].expiresAt`);
  }
  for (const [index, duel] of inputs.openDuels.entries()) {
    invariant(
      INHOUSE_DUEL_OPEN_STATUSES.includes(duel.status as never),
      "duel status is unknown",
    );
    dateMs(duel.createdAt, `openDuels[${index}].createdAt`);
    optionalDateMs(duel.startedAt, `openDuels[${index}].startedAt`);
    optionalDateMs(duel.checkedAt, `openDuels[${index}].checkedAt`);
  }
  const duelWakeAt = duelWorkerWakeAtMs(
    { queue: inputs.duelQueue, duels: inputs.openDuels },
    nowMs,
  );
  if (duelWakeAt !== null) addCandidate(candidates, nowMs, duelWakeAt, "INHOUSE");

  for (const [index, ban] of inputs.inhouseBans.entries()) {
    optionalDateMs(ban.endsAt, `inhouseBans[${index}].endsAt`);
    optionalDateMs(ban.liftedAt, `inhouseBans[${index}].liftedAt`);
    optionalDateMs(ban.roleAddedAt, `inhouseBans[${index}].roleAddedAt`);
    optionalDateMs(ban.roleTriedAt, `inhouseBans[${index}].roleTriedAt`);
  }
  const banWakeAt = inhouseBanWakeAtMs(
    inputs.inhouseBans,
    nowMs,
    inputs.inhouseBanRoleOn,
  );
  if (banWakeAt !== null) addCandidate(candidates, nowMs, banWakeAt, "INHOUSE");

  const regradeWakeAt = inhouseRegradeWakeAtMs(inputs.inhouseRegrades, nowMs);
  if (regradeWakeAt !== null) {
    addCandidate(candidates, nowMs, regradeWakeAt, "INHOUSE");
  }

  if (inputs.leagueDeliveryAvailable && inputs.leagueOutbox.length > 0) {
    for (const row of inputs.leagueOutbox) {
      outboxWakeAt(
        row,
        "leagueOutbox",
        nowMs,
        inputs.outboxClock,
        LEAGUE_ANNOUNCEMENT_CLAIM_LEASE_MS,
      );
      dateMs(row.createdAt, "leagueOutbox.createdAt");
    }
    const sorted = [...inputs.leagueOutbox].sort((left, right) => {
      const byCreated =
        dateMs(left.createdAt, "leagueOutbox.createdAt") -
        dateMs(right.createdAt, "leagueOutbox.createdAt");
      return byCreated || left.id.localeCompare(right.id);
    });
    addCandidate(
      candidates,
      nowMs,
      outboxWakeAt(
        sorted[0]!,
        "leagueOutbox",
        nowMs,
        inputs.outboxClock,
        LEAGUE_ANNOUNCEMENT_CLAIM_LEASE_MS,
      ),
      "LEAGUE_OUTBOX",
    );
  }

  const inhouseHeads = new Map<
    string,
    AutomationGateInputs["inhouseOutboxes"][number]
  >();
  const inhouseSequences = new Set<string>();
  for (const row of inputs.inhouseOutboxes) {
    invariant(
      Number.isSafeInteger(row.sequence) && row.sequence >= 0,
      "inhouse outbox sequence is invalid",
    );
    const sequenceKey = `${row.lobbyId}:${row.sequence}`;
    invariant(
      !inhouseSequences.has(sequenceKey),
      "duplicate inhouse outbox sequence",
    );
    inhouseSequences.add(sequenceKey);
    outboxWakeAt(
      row,
      "inhouseOutbox",
      nowMs,
      inputs.outboxClock,
      INHOUSE_OUTBOX_CLAIM_LEASE_MS,
    );
    dateMs(row.createdAt, "inhouseOutbox.createdAt");
    const current = inhouseHeads.get(row.lobbyId);
    if (
      !current ||
      row.sequence < current.sequence ||
      (row.sequence === current.sequence &&
        (dateMs(row.createdAt, "inhouseOutbox.createdAt") <
          dateMs(current.createdAt, "inhouseOutbox.createdAt") ||
          (row.createdAt.getTime() === current.createdAt.getTime() &&
            row.id.localeCompare(current.id) < 0)))
    ) {
      inhouseHeads.set(row.lobbyId, row);
    }
  }
  for (const row of inhouseHeads.values()) {
    addCandidate(
      candidates,
      nowMs,
      outboxWakeAt(
        row,
        "inhouseOutbox",
        nowMs,
        inputs.outboxClock,
        INHOUSE_OUTBOX_CLAIM_LEASE_MS,
      ),
      "INHOUSE_OUTBOX",
    );
  }

  if (
    season &&
    inputs.leagueWebhookConfigured &&
    (season.status === SEASON_STATUS.REGULAR_SEASON ||
      season.status === SEASON_STATUS.PLAYOFFS)
  ) {
    const seenClusters = new Set<string>();
    for (const match of season.matches) {
      if (match.status !== MATCH_STATUS.SCHEDULED || !match.scheduledAt) continue;
      const kickoff = dateMs(match.scheduledAt, "match.scheduledAt");
      const cluster = `${match.week}:${kickoff}`;
      if (seenClusters.has(cluster)) continue;
      seenClusters.add(cluster);
      const opensAt = kickoff - WEEK_REMINDER.AHEAD_HOURS * 3_600_000;
      const closesAt = kickoff + WEEK_REMINDER.BEHIND_HOURS * 3_600_000;
      if (nowMs > closesAt) continue;
      if (nowMs < opensAt) {
        addCandidate(candidates, nowMs, opensAt, "REMINDER");
        continue;
      }
      const markerAt = genericMarkerWakeAt(
        inputs.settings[weekReminderKey(season.id, match.week, kickoff)],
        nowMs,
      );
      if (markerAt !== null && markerAt <= closesAt) {
        addCandidate(candidates, nowMs, markerAt, "REMINDER");
      }
    }
  }

  // The draft-night reminder (maybeAnnounceDraftNight): wake when its window
  // opens, then follow its per-revision marker like a week-reminder cluster.
  // The window closes at draftAt itself, and only while setup is open.
  if (
    season &&
    inputs.leagueWebhookConfigured &&
    season.draftAt &&
    draftSetupOpen(season.status, season.draft?.status)
  ) {
    invariant(
      Number.isSafeInteger(season.draftRevision) && season.draftRevision >= 0,
      "draft revision is invalid",
    );
    const draftAtMs = dateMs(season.draftAt, "season.draftAt");
    const opensAt = draftReminderOpensAt(draftAtMs);
    if (nowMs < opensAt) {
      addCandidate(candidates, nowMs, opensAt, "REMINDER");
    } else if (nowMs < draftAtMs) {
      const markerAt = genericMarkerWakeAt(
        inputs.settings[draftReminderKey(season.id, season.draftRevision)],
        nowMs,
      );
      if (markerAt !== null && markerAt < draftAtMs) {
        addCandidate(candidates, nowMs, markerAt, "REMINDER");
      }
    }
  }

  // The "we couldn't find your games" nudge (maybeNudgeMissingResults): wake
  // when a fixture falls due, then follow its per-kickoff marker. Same rules
  // as the worker (resultNudgeDueAt is what resultNudgeReason is built on), so
  // the gate never wakes it for a nudge it would refuse. A preview cannot post,
  // so it is not woken to fail.
  if (
    season &&
    inputs.leagueDeliveryAvailable &&
    (season.status === SEASON_STATUS.REGULAR_SEASON ||
      season.status === SEASON_STATUS.PLAYOFFS)
  ) {
    for (const match of season.matches) {
      if (!matchResultsOpen(season.status, match.phase)) continue;
      invariant(Array.isArray(match.games), "match games are missing");
      for (const game of match.games) {
        invariant(
          Number.isSafeInteger(game.startTime) &&
            Number.isSafeInteger(game.durationSecs),
          "game timing is invalid",
        );
        dateMs(game.fetchedAt, "game.fetchedAt");
      }
      const dueAt = resultNudgeDueAt(match, nowMs);
      if (dueAt === null) continue;
      invariant(
        Number.isSafeInteger(match.scheduleRevision) &&
          match.scheduleRevision >= 0,
        "match schedule revision is invalid",
      );
      const markerAt = genericMarkerWakeAt(
        inputs.settings[resultNudgeKey(match.id, match.scheduleRevision)],
        nowMs,
      );
      if (markerAt !== null) {
        addCandidate(candidates, nowMs, Math.max(dueAt, markerAt), "REMINDER");
      }
    }
  }

  if (season?.status === SEASON_STATUS.REGULAR_SEASON &&
      tiebreakerNeedsAdvancement(season.matches)) {
    addCandidate(candidates, nowMs, nowMs, "TIEBREAKER_REPAIR");
  }

  if (season?.status === SEASON_STATUS.PLAYOFFS && playoffNeedsAdvancement(season.matches)) {
    addCandidate(candidates, nowMs, nowMs, "PLAYOFF_REPAIR");
  }

  const retryThrottle = nextThrottleAt(
    inputs.settings,
    SETTING_KEYS.ANNOUNCE_RETRY_AT,
    AUTO_SYNC.LEAGUE_INTERVAL_SECONDS * 1_000,
  );
  for (const marker of inputs.globalAnnouncementMarkers) {
    invariant(
      marker.key.startsWith(RESULT_ANNOUNCED_PREFIX) ||
        marker.key.startsWith(CHAMPION_ANNOUNCED_PREFIX) ||
        marker.key.startsWith(PLAYOFF_ROUND_ANNOUNCED_PREFIX),
      "global announcement marker has an unknown key",
    );
    // Champion and playoff-round recovery deliberately preserve their marker
    // while Discord is unavailable so the post can still go out after
    // configuration returns. Retrying before then cannot make progress; the
    // webhook mutation invalidates this gate, and the hard wake covers runtime
    // env changes.
    if (
      (marker.key.startsWith(CHAMPION_ANNOUNCED_PREFIX) ||
        marker.key.startsWith(PLAYOFF_ROUND_ANNOUNCED_PREFIX)) &&
      !inputs.leagueDeliveryAvailable
    ) {
      continue;
    }
    const markerAt = genericMarkerWakeAt(marker.value, nowMs);
    if (markerAt !== null) {
      addCandidate(
        candidates,
        nowMs,
        Math.max(markerAt, retryThrottle),
        "ANNOUNCEMENT_RETRY",
      );
    }
  }

  if (season) {
    if (
      inputs.leagueWebhookConfigured &&
      (season.status === SEASON_STATUS.REGULAR_SEASON ||
        season.status === SEASON_STATUS.PLAYOFFS ||
        season.status === SEASON_STATUS.COMPLETE)
    ) {
      for (const match of season.matches) {
        if (match.status !== MATCH_STATUS.COMPLETED) continue;
        const markerValue = inputs.settings[resultAnnouncedKey(match.id)];
        if (markerValue === undefined && !match.completedAt) continue;
        const markerAt = genericMarkerWakeAt(
          markerValue,
          nowMs,
        );
        if (markerAt !== null) {
          addCandidate(
            candidates,
            nowMs,
            Math.max(markerAt, retryThrottle),
            "ANNOUNCEMENT_RETRY",
          );
        }
      }
    }

    if (
      inputs.leagueWebhookConfigured &&
      season.status === SEASON_STATUS.COMPLETE &&
      season.championTeamId &&
      (inputs.settings[championAnnouncedKey(season.id)] !== undefined ||
        season.matches.some(
          (match) =>
            match.phase === MATCH_PHASE.FINAL &&
            match.status === MATCH_STATUS.COMPLETED &&
            match.completedAt !== null &&
            match.winnerTeamId === season.championTeamId,
        ))
    ) {
      const markerAt = genericMarkerWakeAt(
        inputs.settings[championAnnouncedKey(season.id)],
        nowMs,
      );
      if (markerAt !== null) {
        addCandidate(
          candidates,
          nowMs,
          Math.max(markerAt, retryThrottle),
          "ANNOUNCEMENT_RETRY",
        );
      }
    }

    const regularByWeek = new Map<number, AutomationGateMatch[]>();
    for (const match of season.matches) {
      if (match.phase !== MATCH_PHASE.REGULAR) continue;
      const rows = regularByWeek.get(match.week) ?? [];
      rows.push(match);
      regularByWeek.set(match.week, rows);
    }
    for (const [week, matches] of regularByWeek) {
      const markerValue = inputs.settings[honorsAnnouncedKey(season.id, week)];
      // An absent marker is post-commit crash recovery. Retry it briskly for
      // one hard horizon, then leave old recovery to the hourly safety pass:
      // unchanged incomplete box scores cannot become ready by polling. An
      // explicit failed/stale/claim marker remains retryable without this cap.
      if (
        matches.length === 0 ||
        matches.some((match) => match.status !== MATCH_STATUS.COMPLETED) ||
        (markerValue === undefined &&
          !matches.some(
            (match) =>
              match.completedAt !== null &&
              dateMs(match.completedAt, "match.completedAt") >=
                nowMs - AUTOMATION_GATE_HARD_HORIZON_MS,
          ))
      ) {
        continue;
      }
      const markerAt = honorsMarkerWakeAt(
        markerValue,
        nowMs,
      );
      if (markerAt !== null) {
        addCandidate(
          candidates,
          nowMs,
          Math.max(markerAt, retryThrottle),
          "ANNOUNCEMENT_RETRY",
        );
      }
    }
  }

  // The inhouse night's start post (announceInhouseNightStart): wake at the
  // start, then follow its marker until the post window closes. Inhouse has
  // no season, so neither does this. The worker records the marker as
  // covered when there is nowhere to post, which ends the wakes.
  const night = parseInhouseNight(inputs.settings[SETTING_KEYS.INHOUSE_NIGHT]);
  if (night) {
    const closesAt = night.startsAtMs + INHOUSE_NIGHT_START_POST_WINDOW_MS;
    if (nowMs < night.startsAtMs) {
      addCandidate(candidates, nowMs, night.startsAtMs, "REMINDER");
    } else if (nowMs < closesAt) {
      const markerAt = genericMarkerWakeAt(
        inputs.settings[inhouseNightStartKey(night.id, night.startsAtMs)],
        nowMs,
      );
      if (markerAt !== null && markerAt < closesAt) {
        addCandidate(candidates, nowMs, markerAt, "REMINDER");
      }
    }
  }

  // Private kickoff reminders are independent of live streams and the
  // public league webhook. An overdue, unclaimed reminder wakes now.
  if (inputs.followAlertAt != null) addCandidate(candidates, nowMs, inputs.followAlertAt, "REMINDER");
  if (inputs.phoneAlertAt != null) addCandidate(candidates, nowMs, inputs.phoneAlertAt, "REMINDER");
  if (inputs.castReminderAt != null) {
    addCandidate(candidates, nowMs, inputs.castReminderAt, "REMINDER");
  }

  // Both selected matches and active player streams need a minute check,
  // including evenings without a scheduled game.
  if (inputs.matchStreams) addCandidate(candidates, nowMs, nowMs, "MATCH_STREAMS");

  const boardAt = boardWakeAt(inputs.settings, nowMs, inputs.boardNeedsSync);
  if (boardAt !== null) addCandidate(candidates, nowMs, boardAt, "BOARD");

  const next = candidates.reduce<Candidate | null>(
    (best, candidate) => (!best || candidate.at < best.at ? candidate : best),
    null,
  );
  return {
    version: AUTOMATION_GATE_VERSION,
    computedAtMs: nowMs,
    nextWakeAtMs: next?.at ?? Number.MAX_SAFE_INTEGER,
    hardWakeAtMs,
    reason: next?.reason ?? null,
    runnerHealthy:
      runnerHealthy &&
      !(!inputs.leagueDeliveryAvailable && inputs.leagueOutbox.length > 0),
  };
}

/** Read all state required to prove a safe sleep deadline. */
export async function loadAutomationGateSnapshot(
  nowMs = Date.now(),
): Promise<AutomationGateSnapshot> {
  const [runner, seasons, nightRow] = await Promise.all([
    prisma.automationRunState.findUnique({
      where: { key: "league-maintenance" },
      select: {
        lastStatus: true,
        leaseExpiresAt: true,
        lastFinishedAt: true,
        consecutiveFailures: true,
        lastSummary: true,
      },
    }),
    prisma.season.findMany({
      where: { isActive: true },
      orderBy: { createdAt: "desc" },
      take: 2,
      select: {
        id: true,
        status: true,
        dotaLeagueId: true,
        championTeamId: true,
        draftAt: true,
        draftRevision: true,
        draft: {
          select: {
            status: true,
            bidEndsAt: true,
            nominationEndsAt: true,
          },
        },
        matches: {
          select: {
            id: true,
            week: true,
            phase: true,
            bracketSlot: true,
            status: true,
            scheduledAt: true,
            autoSyncedAt: true,
            autoSyncAttempts: true,
            completedAt: true,
            winnerTeamId: true,
            homeTeamId: true,
            awayTeamId: true,
            scheduleRevision: true,
            // Only an unfinished fixture can still be nudged.
            games: {
              where: { match: { status: { not: MATCH_STATUS.COMPLETED } } },
              select: { startTime: true, durationSecs: true, fetchedAt: true },
            },
          },
        },
        // Booked scrims whose feed window can still be open (the same rows
        // scrimFeedDueWhere reads once it opens).
        scrims: {
          where: {
            status: { in: [SCRIM_STATUS.SCHEDULED, SCRIM_STATUS.LIVE] },
            opponentTeamId: { not: null },
            scheduledAt: { gte: new Date(nowMs - SCRIM_FEED_CLOSES_AFTER_MS) },
          },
          select: { status: true, scheduledAt: true },
        },
      },
    }),
    // The inhouse night names its own start-post marker, read below.
    prisma.setting.findUnique({
      where: { key: SETTING_KEYS.INHOUSE_NIGHT },
      select: { value: true },
    }),
  ]);
  invariant(seasons.length <= 1, "multiple active seasons");
  const season = seasons[0] ?? null;
  // Only these exact per-season markers can affect the calculator. Old
  // rescheduled kickoff markers and unrelated honors weeks are immutable
  // history, so fetching their entire prefixes grows work without changing
  // any deadline. Global failed/claimed result, champion and playoff-round
  // recovery remains below, including markers whose match or season was
  // deleted.
  const markerKeys = new Set<string>();
  const night = parseInhouseNight(nightRow?.value);
  if (night) {
    markerKeys.add(SETTING_KEYS.INHOUSE_NIGHT);
    markerKeys.add(inhouseNightStartKey(night.id, night.startsAtMs));
  }
  if (season) {
    markerKeys.add(championAnnouncedKey(season.id));
    if (season.draftAt && draftSetupOpen(season.status, season.draft?.status)) {
      markerKeys.add(draftReminderKey(season.id, season.draftRevision));
    }
    for (const match of season.matches) {
      if (match.status === MATCH_STATUS.COMPLETED) {
        markerKeys.add(resultAnnouncedKey(match.id));
      }
      if (match.status === MATCH_STATUS.SCHEDULED && match.scheduledAt) {
        markerKeys.add(
          weekReminderKey(season.id, match.week, match.scheduledAt.getTime()),
        );
      }
      if (match.status !== MATCH_STATUS.COMPLETED && match.scheduledAt) {
        markerKeys.add(resultNudgeKey(match.id, match.scheduleRevision));
      }
      if (match.phase === MATCH_PHASE.REGULAR) {
        markerKeys.add(honorsAnnouncedKey(season.id, match.week));
      }
    }
  }
  const [
    settingRows,
    activeLobbies,
    awaitingResultLobbies,
    queue,
    duelQueue,
    openDuels,
    repairableInhouseResult,
    leagueOutbox,
    inhouseOutboxes,
    inhouseBans,
    inhouseRegrades,
    castReminderAt,
    followAlertAt,
    phoneAlertAt,
  ] = await Promise.all([
    prisma.setting.findMany({
      where: {
        OR: [
          {
            key: {
              in: [
                SETTING_KEYS.DISCORD_WEBHOOK_URL,
                SETTING_KEYS.LIVE_WEBHOOK_URL,
                LIVE_BOARD_STATE,
                SETTING_KEYS.LEAGUE_AUTO_SYNC_AT,
                SETTING_KEYS.LEAGUE_FEED_WAIT,
                SETTING_KEYS.ROSTER_AUTO_SYNC_AT,
                SETTING_KEYS.ANNOUNCE_RETRY_AT,
                SETTING_KEYS.INHOUSE_BOARD,
                SETTING_KEYS.INHOUSE_BOARD_AT,
                SETTING_KEYS.INHOUSE_BAN_ROLE_ID,
                ...markerKeys,
              ],
            },
          },
          {
            key: { startsWith: RESULT_ANNOUNCED_PREFIX },
            value: { startsWith: ANNOUNCE_FAILED_PREFIX },
          },
          {
            key: { startsWith: RESULT_ANNOUNCED_PREFIX },
            value: { startsWith: ANNOUNCEMENT_CLAIM_PREFIX },
          },
          {
            key: { startsWith: CHAMPION_ANNOUNCED_PREFIX },
            value: { startsWith: ANNOUNCE_FAILED_PREFIX },
          },
          {
            key: { startsWith: CHAMPION_ANNOUNCED_PREFIX },
            value: { startsWith: ANNOUNCEMENT_CLAIM_PREFIX },
          },
          {
            key: { startsWith: PLAYOFF_ROUND_ANNOUNCED_PREFIX },
            value: { startsWith: ANNOUNCE_FAILED_PREFIX },
          },
          {
            key: { startsWith: PLAYOFF_ROUND_ANNOUNCED_PREFIX },
            value: { startsWith: ANNOUNCEMENT_CLAIM_PREFIX },
          },
        ],
      },
      select: { key: true, value: true },
    }),
    prisma.inhouseLobby.findMany({
      where: { status: { in: INHOUSE_ACTIVE_STATUSES } },
      orderBy: { createdAt: "desc" },
      // One past the slot count, so corruption fails open, not picks a winner.
      take: INHOUSE.MAX_LIVE_GAMES + 1,
      select: {
        status: true,
        acceptEndsAt: true,
        voteEndsAt: true,
        pickEndsAt: true,
        startedAt: true,
        detectedAt: true,
        createdAt: true,
      },
    }),
    prisma.inhouseLobby.findMany({
      where: { status: INHOUSE_STATUS.AWAITING_RESULT },
      orderBy: [{ finishedAt: "asc" }, { id: "asc" }],
      // A night has a handful; the cap only bounds a pathological pile-up, and
      // any one of them waking the worker scans them all, stalest first.
      take: 50,
      select: {
        startedAt: true,
        finishedAt: true,
        detectedAt: true,
        createdAt: true,
      },
    }),
    prisma.inhouseQueueEntry.findMany({
      select: {
        joinedAt: true,
        lastSeenAt: true,
        idleExpiresAt: true,
      },
    }),
    prisma.inhouseDuelQueueEntry.findMany({
      // The 1v1 queue is short-lived (QUEUE_MINUTES); the cap only bounds a
      // pathological pile-up.
      take: 200,
      select: { lastSeenAt: true, expiresAt: true },
    }),
    prisma.inhouseDuel.findMany({
      where: { status: { in: INHOUSE_DUEL_OPEN_STATUSES } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: 200,
      select: {
        status: true,
        createdAt: true,
        startedAt: true,
        checkedAt: true,
      },
    }),
    prisma.inhouseLobby.findFirst({
      where: {
        status: INHOUSE_STATUS.COMPLETED,
        completedAt: { gte: new Date(nowMs - 60 * 60_000) },
        dotaMatchId: { not: null },
        OR: [
          { eloDeltas: "{}" },
          { announcements: { none: { kind: "RESULT" } } },
        ],
      },
      select: { id: true },
    }),
    prisma.leagueAnnouncement.findMany({
      where: { status: { in: ["PENDING", "SENDING"] } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: 1,
      select: {
        id: true,
        status: true,
        availableAt: true,
        claimedAt: true,
        createdAt: true,
      },
    }),
    prisma.inhouseAnnouncement.findMany({
      where: { status: { in: ["PENDING", "SENDING"] } },
      orderBy: [{ lobbyId: "asc" }, { sequence: "asc" }, { createdAt: "asc" }],
      select: {
        id: true,
        lobbyId: true,
        sequence: true,
        status: true,
        availableAt: true,
        claimedAt: true,
        createdAt: true,
      },
    }),
    // Bans are rare; only the unsettled ones can wake the worker.
    loadUnsettledInhouseBans(),
    // At most a day's games carry one; the cap only bounds a pile-up.
    prisma.setting.findMany({
      where: { key: { startsWith: INHOUSE_REGRADE_PREFIX } },
      orderBy: { key: "asc" },
      take: 100,
      select: { key: true, value: true },
    }),
    season ? nextCastReminderAt(nowMs) : null,
    season ? nextFollowAlertAt(nowMs) : null,
    // Not only in a season: an inhouse result is news in any week.
    nextPhoneAlertAt(nowMs),
  ]);

  const settings = Object.fromEntries(
    settingRows.map((row) => [row.key, row.value]),
  );
  let outboxClock = { databaseNowMs: nowMs, appNowMs: nowMs };
  if (leagueOutbox.length > 0 || inhouseOutboxes.length > 0) {
    const sampleStartedAtMs = Date.now();
    const databaseNowMs = (await databaseNow()).getTime();
    const sampleFinishedAtMs = Date.now();
    invariant(validTimestamp(databaseNowMs), "database clock is invalid");
    outboxClock = {
      databaseNowMs,
      appNowMs: Math.floor((sampleStartedAtMs + sampleFinishedAtMs) / 2),
    };
  }
  const globalAnnouncementMarkers = settingRows.filter(
    (row) =>
      (row.key.startsWith(RESULT_ANNOUNCED_PREFIX) ||
        row.key.startsWith(CHAMPION_ANNOUNCED_PREFIX) ||
        row.key.startsWith(PLAYOFF_ROUND_ANNOUNCED_PREFIX)) &&
      (row.value.startsWith(ANNOUNCE_FAILED_PREFIX) ||
        row.value.startsWith(ANNOUNCEMENT_CLAIM_PREFIX)),
  );
  // Keep a grouped post awake for one closing edit after the final
  // selection goes away. Do not loop on an old inaccessible webhook.
  const liveBoard = readBroadcastBoard(settings[LIVE_BOARD_STATE]);
  const closeBoard = !!liveBoard?.matches.length && discordMutationsAllowed() &&
    liveBoard.updatedAt > nowMs - 12 * 60 * 60_000 &&
    liveBoard.webhookId === webhookIdOf(normalizeDiscordWebhookUrl(settings[SETTING_KEYS.LIVE_WEBHOOK_URL]));
  const boardNeedsSync = await inhouseBoardNeedsSync(
    settings[SETTING_KEYS.INHOUSE_BOARD],
    nowMs,
  );
  // Only a wait list whose pass still holds the feed claim can move the
  // feed's wake, so the candidate rows are read only then.
  const feedWait = parseLeagueFeedWait(settings[SETTING_KEYS.LEAGUE_FEED_WAIT]);
  const leagueFeedWaitRows =
    feedWait &&
    season &&
    feedWait.seasonId === season.id &&
    feedWait.at === settings[SETTING_KEYS.LEAGUE_AUTO_SYNC_AT]
      ? await readLeagueFeedWaitRows(feedWait, nowMs)
      : [];
  const configuredWebhook =
    normalizeDiscordWebhookUrl(settings[SETTING_KEYS.DISCORD_WEBHOOK_URL]) ??
    normalizeDiscordWebhookUrl(process.env.DISCORD_WEBHOOK_URL);
  const leagueWebhookConfigured = configuredWebhook !== null;
  return computeAutomationGateSnapshot(
    {
      runner,
      seasons,
      settings,
      leagueWebhookConfigured,
      leagueDeliveryAvailable:
        leagueWebhookConfigured && discordMutationsAllowed(),
      activeLobbies,
      awaitingResultLobbies,
      queue,
      duelQueue,
      openDuels,
      inhouseBans,
      inhouseRegrades,
      // getInhouseBanRoleConfig's three pieces, from the settings read here.
      inhouseBanRoleOn:
        discordMutationsAllowed() &&
        getGuildConfig() !== null &&
        !!settings[SETTING_KEYS.INHOUSE_BAN_ROLE_ID],
      repairableInhouseResult: repairableInhouseResult !== null,
      leagueOutbox,
      inhouseOutboxes,
      outboxClock,
      globalAnnouncementMarkers,
      boardNeedsSync,
      castReminderAt,
      followAlertAt,
      phoneAlertAt,
      matchStreams: closeBoard || (twitchConfigured() && !!await prisma.streamChannel.findFirst({
        where: streamMonitorWhere(nowMs, !!normalizeDiscordWebhookUrl(settings[SETTING_KEYS.LIVE_WEBHOOK_URL])),
        select: { id: true },
      })),
      leagueFeedWaitRows,
    },
    nowMs,
  );
}

function isAutomationGateSnapshot(value: unknown): value is AutomationGateSnapshot {
  if (!value || typeof value !== "object") return false;
  const snapshot = value as Record<string, unknown>;
  if (
    snapshot.version !== AUTOMATION_GATE_VERSION ||
    typeof snapshot.computedAtMs !== "number" ||
    typeof snapshot.nextWakeAtMs !== "number" ||
    typeof snapshot.hardWakeAtMs !== "number" ||
    typeof snapshot.runnerHealthy !== "boolean" ||
    !validTimestamp(snapshot.computedAtMs) ||
    !validTimestamp(snapshot.nextWakeAtMs) ||
    !validTimestamp(snapshot.hardWakeAtMs) ||
    snapshot.hardWakeAtMs >
      snapshot.computedAtMs + AUTOMATION_GATE_HARD_HORIZON_MS
  ) {
    return false;
  }
  if (snapshot.nextWakeAtMs === Number.MAX_SAFE_INTEGER) {
    return snapshot.reason === null;
  }
  return (
    typeof snapshot.reason === "string" &&
    AUTOMATION_GATE_REASONS.includes(snapshot.reason as AutomationGateReason)
  );
}

export function automationGateDecisionFromSnapshot(
  snapshot: unknown,
  nowMs: number,
): AutomationGateDecision {
  if (!validTimestamp(nowMs) || !isAutomationGateSnapshot(snapshot)) {
    return { run: true };
  }
  // On a cache miss the zero-argument loader captures computedAt *after* the
  // request captured nowMs. Accept that bounded, ordinary ordering (and small
  // cross-instance clock skew); a materially future snapshot still fails open.
  if (snapshot.computedAtMs - nowMs > AUTOMATION_GATE_CLOCK_SKEW_MS) {
    return { run: true };
  }
  const decisionAtMs = Math.max(nowMs, snapshot.computedAtMs);
  if (
    decisionAtMs >= Math.min(snapshot.nextWakeAtMs, snapshot.hardWakeAtMs)
  ) {
    return { run: true, snapshot };
  }
  return { run: false, snapshot };
}

// Intentionally zero-argument: passing a tick timestamp to unstable_cache
// would create a distinct cache key on every request and defeat the gate.
const loadCachedAutomationGateSnapshot = unstable_cache(
  () => loadAutomationGateSnapshot(),
  [AUTOMATION_GATE_CACHE_KEY],
  {
    tags: [AUTOMATION_GATE_TAG],
    // Never renew the absolute hard wake in the background. A timer-based
    // stale-while-revalidate could let a health/admin read install a fresh
    // one-hour snapshot just before cron observes the old one as due. Only
    // an explicit mutation or a completed worker pass may rebuild this value.
    revalidate: false,
  },
);

export async function getAutomationGateDecision(
  nowMs = Date.now(),
): Promise<AutomationGateDecision> {
  if (!validTimestamp(nowMs)) return { run: true };
  const readStartedAtMs = Date.now();
  try {
    const snapshot = await loadCachedAutomationGateSnapshot();
    // A cache miss performs several reads. Re-account for that elapsed time so
    // a deadline crossed while the snapshot was loading runs on this tick,
    // rather than returning NOT_DUE for another scheduler minute. Expressing
    // the elapsed duration relative to the caller's clock also keeps explicit
    // test/monitor clocks deterministic.
    const elapsedMs = Math.max(0, Date.now() - readStartedAtMs);
    const decisionNowMs =
      nowMs <= Number.MAX_SAFE_INTEGER - elapsedMs
        ? nowMs + elapsedMs
        : Number.MAX_SAFE_INTEGER;
    return automationGateDecisionFromSnapshot(
      snapshot,
      decisionNowMs,
    );
  } catch {
    // A cache or database outage must never suppress maintenance.
    return { run: true };
  }
}
