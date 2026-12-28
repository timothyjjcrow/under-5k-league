import type { Prisma } from "@prisma/client";
import { verifiedCastStreams } from "./cast-live";
import { MATCH_PHASE, MATCH_STATUS, SEASON_STATUS } from "./constants";
import { escapeDiscordText } from "./discord-escape";
import { discordMutationsAllowed } from "./discord-mutation-policy";
import { getGuildConfig, sendDirectMessage } from "./discord-roles";
import { LEAGUE_CONFIG } from "./league-config";
import { matchResultsOpen } from "./league-lifecycle";
import { STREAM_EARLY_MS } from "./match-stream";
import { prisma } from "./prisma";
import { resolveSiteUrl } from "./site-url";

const WINDOW_MS = 20 * 60_000;
const MAX_PER_PASS = 16;
const MAX_PASS_MS = 5_000;
const MIN_SEND_MS = 1_000;
const pending = {
  attemptedAt: null, reminderDiscordId: { not: null }, user: { discordId: { not: null } },
} satisfies Prisma.CastInterestWhereInput;
const opening = {
  openingAttemptedAt: null, openingDiscordId: { not: null }, channel: { user: { discordId: { not: null } } },
} satisfies Prisma.CastPlanWhereInput;
const live = {
  liveAttemptedAt: null, liveDiscordId: { not: null }, user: { discordId: { not: null } },
} satisfies Prisma.CastInterestWhereInput;

export function castRemindersEnabled() {
  return discordMutationsAllowed() && !!getGuildConfig() && resolveSiteUrl().startsWith("https://");
}

function eligible(now: number, dueOnly: boolean, early = false): Prisma.MatchWhereInput {
  const when = early ? now + STREAM_EARLY_MS : now;
  return {
    scheduledAt: { gt: new Date(when - WINDOW_MS), ...(dueOnly && { lte: new Date(when) }) },
    forfeit: false,
    status: early ? MATCH_STATUS.SCHEDULED : { in: [MATCH_STATUS.SCHEDULED, MATCH_STATUS.LIVE] },
    OR: [SEASON_STATUS.REGULAR_SEASON, SEASON_STATUS.PLAYOFFS].map((status) => ({
      season: { isActive: true, status },
      phase: { in: Object.values(MATCH_PHASE).filter((phase) => matchResultsOpen(status, phase)) },
    })),
  };
}

/** The existing MATCH_STREAMS gate wakes on explicit selections. A pending
 * live alert alone must never keep Twitch polling an unclaimed series. */
export async function nextCastReminderAt(now: number): Promise<number | null> {
  if (!castRemindersEnabled()) return null;
  const [viewer, caster] = await Promise.all([
    prisma.match.findFirst({
      where: { ...eligible(now, false), castInterests: { some: pending } },
      orderBy: { scheduledAt: "asc" }, select: { scheduledAt: true },
    }),
    prisma.match.findFirst({
      where: { ...eligible(now, false, true), castPlans: { some: opening } },
      orderBy: { scheduledAt: "asc" }, select: { scheduledAt: true },
    }),
  ]);
  const next = Math.min(viewer?.scheduledAt?.getTime() ?? Infinity,
    (caster?.scheduledAt?.getTime() ?? Infinity) - STREAM_EARLY_MS);
  return Number.isFinite(next) ? next : null;
}

type Options = { deadlineMs?: number; signal?: AbortSignal };
const matchFields = {
  scheduledAt: true, homeTeam: { select: { name: true } }, awayTeam: { select: { name: true } },
} satisfies Prisma.MatchSelect;
type Fixture = Prisma.MatchGetPayload<{ select: typeof matchFields }>;
type Job = {
  recipient: string;
  content: string;
  claim: () => Promise<{ count: number }>;
  stillWanted: () => Promise<boolean>;
  finish: (release: boolean) => Promise<unknown>;
};
const title = (label: string) => "**" + escapeDiscordText(LEAGUE_CONFIG.name) + " · " + label + "**\n";
const pairing = (match: Fixture) => escapeDiscordText(match.homeTeam.name, 100) + " vs " + escapeDiscordText(match.awayTeam.name, 100);
const links = (id: string) => "<" + resolveSiteUrl() + "/watch?match=" + encodeURIComponent(id) + ">";
const when = (time: Date) => "<t:" + Math.floor(time.getTime() / 1000) + ":t>";

async function openingJobs(start: number): Promise<Job[]> {
  const rows = await prisma.castPlan.findMany({
    where: { ...opening, match: eligible(start, true, true) },
    orderBy: [{ match: { scheduledAt: "asc" } }, { createdAt: "asc" }, { matchId: "asc" }, { channelId: "asc" }],
    take: MAX_PER_PASS,
    select: { matchId: true, channelId: true, createdAt: true, openingDiscordId: true, match: { select: matchFields } },
  });
  return rows.flatMap<Job>(({ matchId, channelId, createdAt, openingDiscordId, match }) => {
    const scheduledAt = match.scheduledAt;
    if (!scheduledAt || !openingDiscordId) return [];
    const key = { matchId, channelId, createdAt, openingDiscordId };
    const bound = { ...key, channel: { user: { discordId: openingDiscordId } } };
    const openingAttemptedAt = new Date(start);
    return [{
      recipient: openingDiscordId,
      content: title("Sharing is open") + pairing(match) + " · Scheduled for " + when(scheduledAt) +
        "\nStart your Dota 2 broadcast on Twitch and share this match on the site.\n<" +
        resolveSiteUrl() + "/watch/studio?match=" + encodeURIComponent(matchId) + ">",
      claim: () => prisma.castPlan.updateMany({
        where: { ...bound, openingAttemptedAt: null, match: { AND: [eligible(start, true, true), { scheduledAt }] } },
        data: { openingAttemptedAt },
      }),
      stillWanted: async () => !!await prisma.castPlan.findFirst({
        where: { ...bound, openingAttemptedAt, match: { AND: [eligible(Date.now(), true, true), { scheduledAt }] } },
        select: { channelId: true },
      }),
      finish: release => prisma.castPlan.updateMany({
        where: { ...key, openingAttemptedAt },
        data: release ? { openingAttemptedAt: null } : { openingDiscordId: null },
      }),
    }];
  });
}

async function viewerJobs(start: number, onAir: boolean): Promise<Job[]> {
  const feeds = onAir ? await verifiedCastStreams(start, { castInterests: { some: live } }) : [];
  if (onAir && !feeds.length) return [];
  const rows = await prisma.castInterest.findMany({
    where: onAir ? { ...live, matchId: { in: feeds.map(s => s.match.id) } } : { ...pending, match: eligible(start, true) },
    orderBy: [{ match: { scheduledAt: "asc" } }, { createdAt: "asc" }, { matchId: "asc" }, { userId: "asc" }],
    take: MAX_PER_PASS,
    select: { matchId: true, userId: true, createdAt: true, reminderDiscordId: true, liveDiscordId: true,
      match: { select: matchFields } },
  });
  return rows.flatMap<Job>(({ matchId, userId, createdAt, reminderDiscordId, liveDiscordId, match }) => {
    const recipient = onAir ? liveDiscordId : reminderDiscordId;
    const scheduledAt = match.scheduledAt;
    if (!recipient || !scheduledAt) return [];
    const key = { matchId, userId, createdAt, ...(onAir ? { liveDiscordId: recipient } : { reminderDiscordId: recipient }) };
    const bound = { ...key, user: { discordId: recipient } };
    const claimed = onAir ? { liveAttemptedAt: new Date(start) } : { attemptedAt: new Date(start) };
    const free = onAir ? { liveAttemptedAt: null } : { attemptedAt: null };
    const complete = onAir ? { liveDiscordId: null } : { reminderDiscordId: null };
    const due = (now: number) => onAir ? {} : { match: { AND: [eligible(now, true), { scheduledAt }] } };
    return [{
      recipient,
      content: onAir ? title("Live coverage") + pairing(match) + "\nWatch this series · <" +
        resolveSiteUrl() + "/watch?match=" + encodeURIComponent(matchId) + ">"
        : title("Match reminder") + pairing(match) + " · Scheduled for " + when(scheduledAt) +
          "\nLive streams appear here once verified by Twitch.\n" + links(matchId),
      claim: () => prisma.castInterest.updateMany({
        where: { ...bound, ...free, ...due(start) }, data: claimed,
      }),
      stillWanted: async () => {
        // A channel may switch fixtures while Discord is opening the DM.
        if (onAir && !(await verifiedCastStreams(Date.now(), { id: matchId })).length) return false;
        return !!await prisma.castInterest.findFirst({
          where: { ...bound, ...claimed, ...due(Date.now()) }, select: { userId: true },
        });
      },
      finish: release => prisma.castInterest.updateMany({
        where: { ...key, ...claimed }, data: release ? free : complete,
      }),
    }];
  });
}

/** Share one budget across all three independent opt-ins. Claim the exact
 * consent before opening the DM, then recheck it immediately before sending.
 * Never retry an uncertain POST. Cancellation before a POST releases the
 * claim so a moved kickoff or newly verified feed can still qualify. */
export async function sendDueCastReminders({ deadlineMs, signal }: Options = {}) {
  const start = Date.now();
  const stop = Math.min(start + MAX_PASS_MS, deadlineMs ?? Infinity);
  const canSend = () => !signal?.aborted && stop - Date.now() >= MIN_SEND_MS;
  if (!canSend() || !castRemindersEnabled()) return;
  const queues = await Promise.all([viewerJobs(start, false), openingJobs(start), viewerJobs(start, true)]);
  let attempts = 0;
  for (let i = 0; i < MAX_PER_PASS; i++) {
    for (const queue of queues) {
      const job = queue[i];
      if (!job) continue;
      if (!canSend() || attempts >= MAX_PER_PASS) return;
      if (!(await job.claim()).count) continue;
      let release = true;
      try {
        if (!canSend()) return;
        attempts++;
        const timeout = AbortSignal.timeout(stop - Date.now());
        release = false;
        const result = await sendDirectMessage(job.recipient, job.content, {
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
          stillWanted: job.stillWanted,
        });
        release = result === "canceled" || result === "unconfigured";
        if (result === "failed" || result === "unconfigured") return;
      } finally {
        await job.finish(release);
      }
    }
  }
}
