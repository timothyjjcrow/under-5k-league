import type { Prisma } from "@prisma/client";
import { MATCH_PHASE, MATCH_STATUS, SEASON_STATUS } from "./constants";
import { escapeDiscordText } from "./discord-escape";
import { discordMutationsAllowed } from "./discord-mutation-policy";
import { getGuildConfig, sendDirectMessage } from "./discord-roles";
import { LEAGUE_CONFIG } from "./league-config";
import { matchResultsOpen } from "./league-lifecycle";
import { prisma } from "./prisma";
import { isRecordNotFound } from "./prisma-errors";
import { resolveSiteUrl } from "./site-url";

// Reminders follow the current kickoff, including changes made after opt-in.
// No stream selection or caster is required. Do not promise live coverage.
const WINDOW_MS = 20 * 60_000;
const MAX_PER_PASS = 16;
const MAX_PASS_MS = 5_000;
const MIN_SEND_MS = 1_000;
const pending = {
  attemptedAt: null, reminderDiscordId: { not: null }, user: { discordId: { not: null } },
} satisfies Prisma.CastInterestWhereInput;

export function castRemindersEnabled() {
  return discordMutationsAllowed() && !!getGuildConfig() && resolveSiteUrl().startsWith("https://");
}

function eligible(now: number, dueOnly: boolean): Prisma.MatchWhereInput {
  return {
    scheduledAt: { gt: new Date(now - WINDOW_MS), ...(dueOnly && { lte: new Date(now) }) },
    forfeit: false,
    status: { in: [MATCH_STATUS.SCHEDULED, MATCH_STATUS.LIVE] },
    OR: [SEASON_STATUS.REGULAR_SEASON, SEASON_STATUS.PLAYOFFS].map((status) => ({
      season: { isActive: true, status },
      phase: { in: Object.values(MATCH_PHASE).filter((phase) => matchResultsOpen(status, phase)) },
    })),
  };
}

/** The preflight caches a timestamp only. Even with no league webhook or
 * active Twitch channel, it wakes the minute worker for a private reminder. */
export async function nextCastReminderAt(now: number): Promise<number | null> {
  if (!castRemindersEnabled()) return null;
  const first = await prisma.match.findFirst({
    where: { ...eligible(now, false), castInterests: { some: pending } },
    orderBy: { scheduledAt: "asc" },
    select: { scheduledAt: true },
  });
  return first?.scheduledAt?.getTime() ?? null;
}

type Options = { deadlineMs?: number; signal?: AbortSignal };

/** At most one delivery attempt. Claim the specific consent before talking
 * to Discord, then check the consent and identity again right before posting.
 * Do not retry an uncertain POST or attempt to DM a replacement account. */
export async function sendDueCastReminders({ deadlineMs, signal }: Options = {}) {
  const start = Date.now();
  const stop = Math.min(start + MAX_PASS_MS, deadlineMs ?? Infinity);
  const canSend = () => !signal?.aborted && stop - Date.now() >= MIN_SEND_MS;
  if (!canSend() || !castRemindersEnabled()) return;
  const due = await prisma.castInterest.findMany({
    where: { ...pending, match: eligible(start, true) },
    orderBy: [{ match: { scheduledAt: "asc" } }, { createdAt: "asc" }, { matchId: "asc" }, { userId: "asc" }],
    take: MAX_PER_PASS,
    select: {
      matchId: true, userId: true, createdAt: true, reminderDiscordId: true,
      match: { select: { scheduledAt: true, homeTeam: { select: { name: true } }, awayTeam: { select: { name: true } } } },
    },
  });
  for (const { matchId, userId, createdAt, reminderDiscordId, match } of due) {
    if (!canSend()) break;
    const scheduledAt = match.scheduledAt;
    if (!scheduledAt || !reminderDiscordId) continue;
    const attemptedAt = new Date();
    if (attemptedAt.getTime() >= scheduledAt.getTime() + WINDOW_MS) continue;
    const key = { matchId_userId: { matchId, userId }, createdAt, reminderDiscordId };
    const boundConsent = { ...key, user: { discordId: reminderDiscordId } };
    try {
      await prisma.castInterest.update({
        where: { ...boundConsent, attemptedAt: null, match: { ...eligible(start, true), scheduledAt } },
        data: { attemptedAt },
        select: { userId: true },
      });
    } catch (error) {
      if (isRecordNotFound(error)) continue;
      throw error;
    }
    let release = false;
    try {
      const remaining = stop - Date.now();
      if (remaining <= 0 || signal?.aborted) {
        release = true;
        break;
      }
      const limit = AbortSignal.timeout(remaining);
      const home = escapeDiscordText(match.homeTeam.name, 100);
      const away = escapeDiscordText(match.awayTeam.name, 100);
      const content = `**${escapeDiscordText(LEAGUE_CONFIG.name)} · Match reminder**\n` +
        `${home} vs ${away} · Scheduled for <t:${Math.floor(scheduledAt.getTime() / 1000)}:t>\n` +
        `Live streams appear here once verified by Twitch.\n<${resolveSiteUrl()}/matches/${encodeURIComponent(matchId)}#streams>`;
      const result = await sendDirectMessage(reminderDiscordId, content, {
        signal: signal ? AbortSignal.any([signal, limit]) : limit,
        stillWanted: async () => {
          const current = await prisma.castInterest.findUnique({
            where: { ...boundConsent, attemptedAt, match: eligible(Date.now(), false) },
            select: { match: { select: { scheduledAt: true } } },
          });
          const kickoff = current?.match.scheduledAt?.getTime();
          if (kickoff === undefined) return false;
          // A reschedule while opening the DM should move the reminder.
          // This callback runs before any message POST has been attempted.
          if (kickoff !== scheduledAt.getTime()) {
            release = true;
            return false;
          }
          return Date.now() < kickoff + WINDOW_MS;
        },
      });
      // Stop this batch on transport errors or rate limits. Unclaimed
      // reminders keep the gate awake. Closed DMs affect only their owner.
      if (result === "failed" || result === "unconfigured") break;
    } finally {
      // A sent or uncertain attempt is final. Release only when a message
      // was definitely never attempted. Leave a newer opt-in untouched.
      try {
        await prisma.castInterest.update({
          where: { ...key, attemptedAt },
          data: release ? { attemptedAt: null } : { reminderDiscordId: null },
          select: { userId: true },
        });
      } catch (error) {
        if (!isRecordNotFound(error)) throw error;
      }
    }
  }
}
