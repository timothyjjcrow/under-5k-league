import type { Prisma } from "@prisma/client";
import { castRemindersEnabled } from "./cast-reminders";
import { MATCH_STATUS } from "./constants";
import { escapeDiscordText } from "./discord-escape";
import { sendDirectMessage, type DirectMessageResult } from "./discord-roles";
import { loadFollowEvents, stillValidFollowEvent } from "./follow-events";
import { matchingFollowRules, type FollowCategory, type FollowEvent } from "./follow-types";
import { LEAGUE_CONFIG } from "./league-config";
import { prisma } from "./prisma";
import { isUniqueViolation } from "./prisma-errors";
import { getSetting, setSetting } from "./settings";
import { resolveSiteUrl } from "./site-url";

const SHORT = 20 * 60_000;
const HOUR = 60 * 60_000;
const MAX_BATCH = 16;
const PASS_MS = 5_000;
const MIN_SEND_MS = 1_000;
const SCAN_AT = "followAlertsScanAt";
const GRACE_MS = 10_000;
const active = { season: { isActive: true } };
const windowFor = (e: FollowEvent) => e.category === "start" || e.category === "live" ? SHORT : HOUR;
const fresh = (e: FollowEvent, now: number) => e.at <= now && e.at > now - windowFor(e);

// Shared by the gate and the dispatcher. Only look at compact source stamps
// here. Leave player attribution and the record book to actual due batches.
async function plan(now: number) {
  if (!castRemindersEnabled()) return null;
  const rules = (await prisma.followRule.findMany({
    where: { discordId: { not: null }, user: { discordId: { not: null } } },
    select: { kind: true, subjectId: true, categories: true, discordId: true, updatedAt: true,
      user: { select: { discordId: true } } },
  })).filter(r => r.discordId && r.discordId === r.user.discordId);
  if (!rules.length) return null;

  const previous = Date.parse(await getSetting(SCAN_AT) ?? "");
  // Overlap the preceding sweep for changes committed while reading.
  // A stale or corrupt checkpoint can never replay an older season.
  const since = Math.max(now - HOUR, Number.isFinite(previous) && previous <= now ? previous - GRACE_MS : 0);
  const subscribed = (category: FollowCategory) => rules.filter(r => r.categories.split(",").includes(category));
  const first = (rows: typeof rules, floor: number) =>
    new Date(Math.max(floor, rows.reduce((at, r) => Math.min(at, r.updatedAt.getTime()), Infinity)));
  const starts = subscribed("start");
  const finals = [...subscribed("result"), ...subscribed("record")];
  const clips = subscribed("highlight");
  const players = [...new Set(starts.filter(r => r.kind === "player").map(r => r.subjectId))];
  const teams = [...new Set(starts.filter(r => r.kind === "team").map(r => r.subjectId))];
  const [kickoff, final, clip] = await Promise.all([
    starts.length ? prisma.match.findFirst({
      where: {
        ...active, forfeit: false, status: { in: [MATCH_STATUS.SCHEDULED, MATCH_STATUS.LIVE] },
        scheduledAt: { gte: first(starts, Math.max(since, now - SHORT + 1)) },
        OR: [
          { homeTeamId: { in: teams } }, { awayTeamId: { in: teams } },
          { homeTeam: { members: { some: { userId: { in: players } } } } },
          { awayTeam: { members: { some: { userId: { in: players } } } } },
          { standins: { some: { standinUserId: { in: players } } } },
        ],
      },
      orderBy: { scheduledAt: "asc" }, select: { scheduledAt: true },
    }) : null,
    finals.length ? prisma.match.findFirst({
      where: { ...active, status: MATCH_STATUS.COMPLETED, completedAt: { gte: first(finals, since), lte: new Date(now) } },
      select: { id: true },
    }) : null,
    clips.length ? prisma.highlight.findFirst({
      where: { match: active, status: "APPROVED", updatedAt: { gte: first(clips, since), lte: new Date(now) } },
      select: { id: true },
    }) : null,
  ]);
  const next = kickoff?.scheduledAt?.getTime() ?? null;
  const due: FollowCategory[] = [];
  if (next != null && next <= now) due.push("start");
  if (final) {
    if (subscribed("result").length) due.push("result");
    if (subscribed("record").length) due.push("record");
  }
  if (clip) due.push("highlight");
  return { next, due, since, live: subscribed("live").length > 0 };
}

/** Selected streams already wake the minute worker through MATCH_STREAMS.
 * Their full window remains open while waiting for Twitch verification. */
export async function nextFollowAlertAt(nowMs: number): Promise<number | null> {
  const batch = await plan(nowMs);
  return batch?.due.length ? nowMs : batch?.next ?? null;
}

// If the inbox was read first, claim just its unused delivery slot. A unique
// collision with another worker is final once that worker has attempted it.
export async function claimFollowDelivery(userId: string, eventKey: string, attemptedAt: Date) {
  try {
    await prisma.followReceipt.create({ data: { userId, eventKey, attemptedAt } });
    return true;
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const won = await prisma.followReceipt.updateMany({
      where: { userId, eventKey, attemptedAt: null }, data: { attemptedAt },
    });
    return won.count === 1;
  }
}

function eligible(event: FollowEvent): Prisma.UserWhereInput {
  // Fixture-specific opt-ins own their alert, even if its delivery is
  // already in progress. A simple expression of interest has neither flag.
  if (event.category === "live") return {
    castInterests: { none: { matchId: event.matchId,
      OR: [{ liveAttemptedAt: { not: null } }, { liveDiscordId: { not: null } }] } },
  };
  return event.category === "start" ? {
    castInterests: { none: { matchId: event.matchId,
      OR: [{ attemptedAt: { not: null } }, { reminderDiscordId: { not: null } }] } },
  } : {};
}

// A popular stream can have many more subscribers than one pass can
// reach. Page in a stable order and exclude every prior attempt in SQL.
async function* audience(event: FollowEvent, candidates: Prisma.FollowRuleWhereInput, room: () => boolean) {
  const pageSize = MAX_BATCH * 2;
  let after: string | undefined;
  while (room()) {
    const rows = await prisma.user.findMany({
      where: {
        ...eligible(event), id: { gt: after }, discordId: { not: null },
        followRules: { some: { ...candidates, updatedAt: { lte: new Date(event.at) }, discordId: { not: null } } },
        followReceipts: { none: { eventKey: event.key, attemptedAt: { not: null } } },
      },
      orderBy: { id: "asc" }, take: pageSize,
      select: { id: true, discordId: true, followRules: { where: candidates } },
    });
    yield* rows;
    if (rows.length < pageSize) return;
    after = rows[rows.length - 1].id;
  }
}

function content(event: FollowEvent, hide: boolean) {
  const site = resolveSiteUrl();
  // Suppress link previews too, as a match page preview can reveal scores.
  const title = escapeDiscordText(hide ? event.safeTitle : event.title, 400);
  return `**${escapeDiscordText(LEAGUE_CONFIG.name, 80)}** · ${title}\n<${site}${event.href}>\nManage alerts · <${site}/me/following>`;
}

type Options = { deadlineMs?: number; signal?: AbortSignal };

export async function sendDueFollowAlerts({ deadlineMs, signal }: Options = {}): Promise<void> {
  const now = Date.now();
  const stop = Math.min(deadlineMs ?? Infinity, now + PASS_MS);
  const room = () => !signal?.aborted && stop - Date.now() >= MIN_SEND_MS;
  if (!room()) return;
  const batch = await plan(now);
  if (!batch || !room()) return;
  const events = batch.due.length ? [...await loadFollowEvents(now, batch.since, batch.due)] : [];
  if (batch.live && room()) events.push(...await loadFollowEvents(now, now - SHORT, ["live"]));
  if (!room()) return;
  let attempts = 0;
  for (const event of events.sort((a, b) => a.at - b.at || a.key.localeCompare(b.key))) {
    if (!room() || attempts >= MAX_BATCH) return;
    if (!fresh(event, Date.now()) || !event.targets.length ||
        !/^\/(?!\/)[^<>\s\\]{1,700}$/.test(event.href)) continue;
    const candidates: Prisma.FollowRuleWhereInput = {
      categories: { contains: event.category },
      OR: event.targets.map(({ kind, subjectId }) => ({ kind, subjectId })),
    };
    for await (const { id: userId, discordId, followRules } of audience(event, candidates, room)) {
      if (!room() || attempts >= MAX_BATCH) return;
      if (!fresh(event, Date.now())) break;
      if (!discordId) continue;
      const matches = matchingFollowRules(followRules, event);
      const optedIn = new Set(matches.filter(r => r.discordId === discordId).map(r => r.id));
      if (!optedIn.size) continue;
      const revisions = new Map(followRules.filter(r => optedIn.has(r.id)).map(r => [r.id, r.revision]));
      const hide = followRules.some(r => r.hideScores);
      const attemptedAt = new Date();
      if (!await claimFollowDelivery(userId, event.key, attemptedAt)) continue;
      attempts++;
      let outcome: DirectMessageResult = "failed";
      try {
        const remaining = stop - Date.now();
        if (signal?.aborted || remaining <= 0) {
          outcome = "canceled";
          return;
        }
        const limit = AbortSignal.timeout(remaining);
        const deliverySignal = signal ? AbortSignal.any([signal, limit]) : limit;
        outcome = await sendDirectMessage(discordId, content(event, hide), {
          signal: deliverySignal,
          stillWanted: async () => {
            if (!castRemindersEnabled() || !fresh(event, Date.now()) ||
                !await stillValidFollowEvent(event, Date.now())) return false;
            const current = await prisma.user.findFirst({
              where: { id: userId, discordId, ...eligible(event) },
              select: { followRules: { where: candidates } },
            });
            if (!current || deliverySignal.aborted || !fresh(event, Date.now()) || Date.now() >= stop) return false;
            const rules = matchingFollowRules(current.followRules, event);
            if (!hide && current.followRules.some(r => r.hideScores)) return false;
            return current.followRules.some(r => r.discordId === discordId &&
              revisions.get(r.id) === r.revision && rules.some(rule => rule.id === r.id));
          },
        });
      } catch {
        // Even a thrown transport exception must leave no raw provider data.
        outcome = "failed";
      } finally {
        // A transport error may mean Discord accepted the POST. Keep this
        // attempt final and store only the fixed result, never a response body.
        await prisma.followReceipt.updateMany({
          where: { userId, eventKey: event.key, attemptedAt }, data: { outcome },
        });
      }
      if (outcome === "failed" || outcome === "unconfigured") return;
    }
  }
  // Never advance past a partial batch. The next wake skips its claims.
  if (batch.due.length && room()) await setSetting(SCAN_AT, new Date(now).toISOString());
}
