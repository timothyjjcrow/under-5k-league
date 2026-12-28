// Phone alerts without Discord (docs/features/phone-alerts.md): who has a
// phone signed up, and sending to it. Rules and wording: phone-alerts.ts;
// encryption and the push services: web-push.ts.
//
// Sends are best-effort and never inside a transaction. Discord stays the
// main way to reach people; nothing here changes what it posts.

import type { Prisma } from "@prisma/client";
import { LEAGUE_CONFIG } from "./league-config";
import { loadSidePlayerIds } from "./availability-service";
import { MATCH_STATUS, SEASON_STATUS } from "./constants";
import { discordMutationsAllowed } from "./discord-mutation-policy";
import { claimFollowDelivery } from "./follow-delivery";
import { loadFollowEvents } from "./follow-events";
import { matchingFollowRules, type FollowEvent } from "./follow-types";
import { matchResultsOpen } from "./league-lifecycle";
import {
  MATCH_MOMENTS, matchAlertText, matchMoments, MAX_PHONES, PHONE_ALERT_GRACE_MS,
  type MatchMoment, type PhoneAlertChoices, type PhoneAlertOption, type PhoneMessage,
} from "./phone-alerts";
import { prisma } from "./prisma";
import { isUniqueViolation } from "./prisma-errors";
import { getSetting, SETTING_KEYS, setSetting } from "./settings";
import { resolveSiteUrl } from "./site-url";
import { generatePushKeys, sendPush, type PushKeys, type PushTarget } from "./web-push";

/** The sweep's share of a worker pass, and how many sends run at once. */
const PASS_MS = 5_000;
const AT_ONCE = 8;
/** Follows checked per pass look back this far for a stream going live. */
const LIVE_WINDOW_MS = 20 * 60_000;

/**
 * Only production reaches real phones, by the rule Discord posts follow. The
 * push services also want an https contact address, which rules out a local
 * server: there a phone can sign up and nothing is sent.
 */
export function phoneAlertsAllowed(): boolean {
  return discordMutationsAllowed() && resolveSiteUrl().startsWith("https://");
}

// ---------------------------------------------------------------------------
// The league's key

function parseKeys(value: string | null): PushKeys | null {
  try {
    const keys = JSON.parse(value ?? "") as PushKeys;
    return typeof keys.publicKey === "string" && typeof keys.privateJwk?.d === "string" ? keys : null;
  } catch {
    return null;
  }
}

/**
 * This league's key, made the first time anyone needs it, so no one has to
 * set one up. It lives beside the webhook URLs, under their rule. Replacing
 * it would silence every phone already signed up, so a stored value that
 * can't be read is an error, never a reason to write a new one.
 */
async function pushKeys(): Promise<PushKeys> {
  const stored = await getSetting(SETTING_KEYS.PHONE_ALERT_KEYS);
  if (stored === null) {
    const keys = generatePushKeys();
    try {
      await prisma.setting.create({
        data: { key: SETTING_KEYS.PHONE_ALERT_KEYS, value: JSON.stringify(keys) },
      });
      return keys;
    } catch (error) {
      // Someone else's first visit won: use theirs.
      if (!isUniqueViolation(error)) throw error;
    }
  }
  const keys = parseKeys(stored ?? await getSetting(SETTING_KEYS.PHONE_ALERT_KEYS));
  if (!keys) throw new Error("The phone alert key setting is unreadable.");
  return keys;
}

/** The half a browser signs up with. The other half never leaves the server. */
export async function phoneAlertPublicKey(): Promise<string> {
  return (await pushKeys()).publicKey;
}

// ---------------------------------------------------------------------------
// A player's phones

const phoneView = {
  id: true, label: true, createdAt: true, matchFound: true, matches: true, following: true,
} satisfies Prisma.PhoneAlertSelect;
export type PhoneView = Prisma.PhoneAlertGetPayload<{ select: typeof phoneView }>;

export function listPhones(userId: string): Promise<PhoneView[]> {
  return prisma.phoneAlert.findMany({
    where: { userId }, orderBy: [{ createdAt: "desc" }, { id: "asc" }], select: phoneView,
  });
}

/** Sign a phone up, or move it to this account with the usual choices. */
export async function savePhone(userId: string, target: PushTarget, label: string): Promise<PhoneView> {
  const fresh = { userId, ...target, label, matchFound: true, matches: true, following: false, createdAt: new Date() };
  const phone = await prisma.phoneAlert.upsert({
    where: { endpoint: target.endpoint }, create: fresh, update: fresh, select: phoneView,
  });
  const extra = (await listPhones(userId)).slice(MAX_PHONES).map((p) => p.id).filter((id) => id !== phone.id);
  if (extra.length) await prisma.phoneAlert.deleteMany({ where: { userId, id: { in: extra } } });
  return phone;
}

export async function choosePhoneAlerts(userId: string, id: string, choices: Partial<PhoneAlertChoices>) {
  const saved = await prisma.phoneAlert.updateMany({ where: { id, userId }, data: choices });
  return saved.count === 1;
}

export async function removePhone(id: string, userId?: string) {
  const removed = await prisma.phoneAlert.deleteMany({ where: { id, userId } });
  return removed.count === 1;
}

// ---------------------------------------------------------------------------
// Sending

const target = { id: true, endpoint: true, p256dh: true, auth: true } satisfies Prisma.PhoneAlertSelect;
type Phone = Prisma.PhoneAlertGetPayload<{ select: typeof target }>;
type Send = Omit<PhoneMessage, "icon"> & { ttlSeconds: number; urgent?: boolean };

async function sendTo(phones: readonly Phone[], send: Send, signal?: AbortSignal) {
  if (!phones.length || !phoneAlertsAllowed()) return 0;
  const keys = await pushKeys();
  const { ttlSeconds, urgent, ...message } = send;
  const payload = JSON.stringify({
    ...message, icon: LEAGUE_CONFIG.branding.appleIcon,
  } satisfies PhoneMessage);
  let sent = 0;
  for (let i = 0; i < phones.length; i += AT_ONCE) {
    const batch = phones.slice(i, i + AT_ONCE);
    const outcomes = await Promise.all(batch.map((phone) =>
      sendPush(keys, phone, payload, { contact: resolveSiteUrl(), ttlSeconds, urgent, signal })));
    sent += outcomes.filter((o) => o === "sent").length;
    const gone = batch.filter((_, at) => outcomes[at] === "gone");
    // By endpoint too: the same phone may have signed up again meanwhile.
    if (gone.length) await prisma.phoneAlert.deleteMany({
      where: { OR: gone.map(({ id, endpoint }) => ({ id, endpoint })) },
    });
  }
  return sent;
}

const phonesOf = (userIds: readonly string[], option: PhoneAlertOption) =>
  prisma.phoneAlert.findMany({
    where: { userId: { in: [...userIds] }, [option]: true }, orderBy: { id: "asc" }, select: target,
  });

/** The first alert on a phone just signed up: proof the whole way works. */
export async function sendFirstPhoneAlert(id: string): Promise<boolean> {
  const phones = await prisma.phoneAlert.findMany({ where: { id }, select: target });
  return await sendTo(phones, {
    title: "Phone alerts are on", body: "This is what one looks like.",
    url: "/me/notifications", tag: "phone-alerts", ttlSeconds: 60,
  }) > 0;
}

/**
 * "Match found", to the players whose accept clock just started. Call it
 * after the commit and never wait on Discord first: they have seconds. A
 * phone that is off gets nothing once the clock has run out.
 */
export async function sendMatchFound(userIds: readonly string[], acceptBy: Date | null) {
  if (!acceptBy || !userIds.length || !phoneAlertsAllowed()) return;
  const ttlSeconds = Math.floor((acceptBy.getTime() - Date.now()) / 1000);
  if (ttlSeconds <= 0) return;
  await sendTo(await phonesOf(userIds, "matchFound"), {
    title: "Match found", body: "Accept now or you lose your place.",
    url: "/inhouse", tag: "inhouse", acceptBy: acceptBy.getTime(), ttlSeconds, urgent: true,
  });
}

// ---------------------------------------------------------------------------
// The worker's sweep: check-in, kickoff and follows

const fixture = {
  id: true, seasonId: true, phase: true, scheduledAt: true, scheduleRevision: true,
  homeTeamId: true, awayTeamId: true,
  homeTeam: { select: { name: true } }, awayTeam: { select: { name: true } },
  season: { select: { status: true } },
} satisfies Prisma.MatchSelect;

/** What is due and what is next. Null while no phone asked for either. */
async function plan(now: number) {
  if (!phoneAlertsAllowed()) return null;
  const phones = await prisma.phoneAlert.findMany({
    where: { OR: [{ matches: true }, { following: true }] },
    select: { userId: true, matches: true, following: true },
  });
  if (!phones.length) return null;
  const forMatches = new Set(phones.filter((p) => p.matches).map((p) => p.userId));
  const forFollows = new Set(phones.filter((p) => p.following).map((p) => p.userId));
  const previous = Date.parse(await getSetting(SETTING_KEYS.PHONE_ALERT_SCAN_AT) ?? "");
  const since = Math.max(now - PHONE_ALERT_GRACE_MS, previous <= now ? previous : 0);
  const [matches, rules] = await Promise.all([
    prisma.match.findMany({
      where: {
        season: { isActive: true, status: { in: [SEASON_STATUS.REGULAR_SEASON, SEASON_STATUS.PLAYOFFS] } },
        status: { in: [MATCH_STATUS.SCHEDULED, MATCH_STATUS.LIVE] }, forfeit: false,
        homeTeam: { withdrawn: false }, awayTeam: { withdrawn: false },
        // The gate looks again within the hour, so two hours past the first
        // moment is far enough ahead.
        scheduledAt: { gt: new Date(since), lte: new Date(now + MATCH_MOMENTS.checkin + 2 * 3_600_000) },
      },
      orderBy: [{ scheduledAt: "asc" }, { id: "asc" }], select: fixture,
    }),
    forFollows.size ? prisma.followRule.findMany({
      where: {
        userId: { in: [...forFollows] },
        OR: [{ categories: { contains: "start" } }, { categories: { contains: "live" } }],
      },
    }) : [],
  ]);
  const wants = (moment: MatchMoment) => moment === "start"
    ? rules.some((r) => r.categories.split(",").includes("start"))
    : forMatches.size > 0;
  const open = matches.filter((m) => matchResultsOpen(m.season.status, m.phase));
  return { ...matchMoments(open, since, now, wants), since, rules, forMatches };
}

/** For the automation gate: now while something is due, else the next moment. */
export async function nextPhoneAlertAt(now: number): Promise<number | null> {
  const batch = await plan(now);
  return batch?.due.length ? now : batch?.next ?? null;
}

type Job = { userId: string; key: string; option: PhoneAlertOption; send: Send };

async function matchJobs(
  { match, moment }: { match: Prisma.MatchGetPayload<{ select: typeof fixture }>; moment: "checkin" | "kickoff" },
  wanted: ReadonlySet<string>, now: number,
): Promise<Job[]> {
  const [home, away, answers] = await Promise.all([
    loadSidePlayerIds(prisma, match, match.homeTeamId),
    loadSidePlayerIds(prisma, match, match.awayTeamId),
    prisma.matchAvailability.findMany({
      where: { matchId: match.id, scheduleRevision: match.scheduleRevision },
      select: { userId: true, status: true },
    }),
  ]);
  const answer = new Map(answers.map((a) => [a.userId, a.status]));
  const msToKickoff = match.scheduledAt!.getTime() - now;
  return [...new Set([...home, ...away])].filter((id) => wanted.has(id)).sort().flatMap((userId) => {
    const text = matchAlertText({
      moment, msToKickoff, answer: answer.get(userId) ?? null,
      pairing: `${match.homeTeam.name} vs ${match.awayTeam.name}`,
    });
    return text ? [{
      userId, option: "matches" as const, key: `push:${moment}:${match.id}:${match.scheduleRevision}`,
      send: {
        ...text, url: `/matches/${encodeURIComponent(match.id)}`, tag: `match-${match.id}`,
        // Worth reading until the series starts, and no later.
        ttlSeconds: Math.max(60, msToKickoff / 1000), urgent: moment === "kickoff",
      },
    }] : [];
  });
}

function followJobs(events: readonly FollowEvent[], rules: Prisma.FollowRuleGetPayload<object>[]): Job[] {
  const byUser = Map.groupBy(rules, (r) => r.userId);
  return events.flatMap((event) => [...byUser].flatMap(([userId, mine]): Job[] => {
    // Someone playing in it has their own kickoff alert.
    if (event.targets.some((t) => t.kind === "player" && t.subjectId === userId)) return [];
    const matched = matchingFollowRules(mine, event);
    if (!matched.length) return [];
    return [{
      userId, option: "following", key: `push:${event.key}`,
      send: {
        title: matched.some((r) => r.hideScores) ? event.safeTitle : event.title,
        body: event.category === "live" ? "Tap to watch." : "Tap to follow along.",
        url: event.href, tag: event.key, ttlSeconds: LIVE_WINDOW_MS / 1000,
      },
    }];
  }));
}

export async function sendDuePhoneAlerts(
  { deadlineMs, signal }: { deadlineMs?: number; signal?: AbortSignal } = {},
): Promise<void> {
  const now = Date.now();
  const stop = Math.min(deadlineMs ?? Infinity, now + PASS_MS);
  const room = () => !signal?.aborted && stop - Date.now() > 500;
  if (!room()) return;
  const batch = await plan(now);
  if (!batch) return;
  const jobs: Job[] = [];
  for (const { match, moment } of batch.due) {
    if (moment !== "start") jobs.push(...await matchJobs({ match, moment }, batch.forMatches, now));
  }
  const wantsLive = batch.rules.some((r) => r.categories.split(",").includes("live"));
  const events = [
    ...batch.due.some((d) => d.moment === "start") ? await loadFollowEvents(now, batch.since, ["start"]) : [],
    // Reads the streams the Twitch step already keeps; it asks Twitch nothing.
    ...wantsLive ? await loadFollowEvents(now, now - LIVE_WINDOW_MS, ["live"]) : [],
  ];
  jobs.push(...followJobs(events, batch.rules));
  for (const job of jobs) {
    if (!room()) return;
    const phones = await phonesOf([job.userId], job.option);
    // One claim per player and moment: a retry or a second worker finds it.
    if (!phones.length || !await claimFollowDelivery(job.userId, job.key, new Date())) continue;
    await sendTo(phones, job.send, signal);
  }
  // Only once everything due was handled; a pass cut short looks again.
  if (batch.due.length) await setSetting(SETTING_KEYS.PHONE_ALERT_SCAN_AT, new Date(now).toISOString());
}
