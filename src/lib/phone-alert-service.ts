// Phone alerts without Discord (docs/features/phone-alerts.md): who has a
// phone signed up, and sending to it. Rules and wording: phone-alerts.ts;
// encryption and the push services: web-push.ts.
//
// Sends are best-effort and never inside a transaction. Discord stays the
// main way to reach people; nothing here changes what it posts.

import type { Prisma } from "@prisma/client";
import { LEAGUE_CONFIG } from "./league-config";
import { loadSidePlayerIds } from "./availability-service";
import { INHOUSE_DUEL_STATUS, INHOUSE_STATUS, MATCH_STATUS, SEASON_STATUS } from "./constants";
import { discordMutationsAllowed } from "./discord-mutation-policy";
import { claimFollowDelivery } from "./follow-delivery";
import { loadFollowEvents } from "./follow-events";
import { matchingFollowRules, type FollowEvent } from "./follow-types";
import { parseInhouseBox } from "./inhouse-box";
import { parseEloDeltas } from "./inhouse-stats";
import { matchCheckinOpen, matchResultsOpen } from "./league-lifecycle";
import {
  FIRST_CHOICES, inhouseResultText, MATCH_MOMENTS, matchAlertText, matchMoments, MAX_PHONES,
  PHONE_ALERT_GRACE_MS, seriesResultText, timeChangedText,
  type MatchMoment, type PhoneAlertChoices, type PhoneAlertOption, type PhoneCheckin, type PhoneMessage,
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
 * News (a new time, a booking, a result) waits this long after its own
 * timestamp. That is written before its transaction commits, so a pass
 * reading meanwhile can't move the scan time past news it couldn't see.
 */
const NEWS_SETTLE_MS = 10_000;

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
  id: true, label: true, createdAt: true, matchFound: true, matches: true, results: true, following: true,
} satisfies Prisma.PhoneAlertSelect;
export type PhoneView = Prisma.PhoneAlertGetPayload<{ select: typeof phoneView }>;

export function listPhones(userId: string): Promise<PhoneView[]> {
  return prisma.phoneAlert.findMany({
    where: { userId }, orderBy: [{ createdAt: "desc" }, { id: "asc" }], select: phoneView,
  });
}

/** Sign a phone up, or move it to this account with the usual choices. */
export async function savePhone(userId: string, target: PushTarget, label: string): Promise<PhoneView> {
  const fresh = { userId, ...target, label, ...FIRST_CHOICES, createdAt: new Date() };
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
// The worker's sweep: check-in, kickoff, news and follows

const fixture = {
  id: true, seasonId: true, phase: true, scheduledAt: true, scheduleRevision: true,
  homeTeamId: true, awayTeamId: true,
  homeTeam: { select: { name: true } }, awayTeam: { select: { name: true } },
  status: true, season: { select: { status: true, draft: { select: { status: true } } } },
} satisfies Prisma.MatchSelect;

type Fixture = Prisma.MatchGetPayload<{ select: typeof fixture }>;

/** News of the last while, by who asked for it: some may not be due yet. */
async function loadNews(since: number, now: number, wanted: { matches: string[]; results: string[] }) {
  const after = { gt: new Date(since - NEWS_SETTLE_MS), lte: new Date(now) };
  const open = {
    season: { isActive: true }, status: MATCH_STATUS.SCHEDULED, forfeit: false,
    homeTeam: { withdrawn: false }, awayTeam: { withdrawn: false },
  };
  const played = { in: wanted.results };
  const [moved, booked, series, inhouses, duels] = await Promise.all([
    wanted.matches.length ? prisma.match.findMany({
      where: { ...open, kickoffChangedAt: after },
      orderBy: [{ scheduledAt: "asc" }, { id: "asc" }], select: { ...fixture, kickoffChangedAt: true },
    }) : [],
    wanted.matches.length ? prisma.standinAssignment.findMany({
      where: { createdAt: after, standinUserId: { in: wanted.matches }, match: open },
      orderBy: { id: "asc" },
      select: { id: true, createdAt: true, teamId: true, standinUserId: true, match: { select: fixture } },
    }) : [],
    wanted.results.length ? prisma.match.findMany({
      where: { season: { isActive: true }, status: MATCH_STATUS.COMPLETED, forfeit: false, completedAt: after },
      orderBy: { id: "asc" }, select: { ...fixture, homeScore: true, awayScore: true, completedAt: true },
    }) : [],
    wanted.results.length ? prisma.inhouseLobby.findMany({
      where: {
        status: INHOUSE_STATUS.COMPLETED, winnerTeam: { not: null }, completedAt: after,
        players: { some: { userId: played } },
      },
      orderBy: { id: "asc" },
      select: {
        id: true, completedAt: true, winnerTeam: true, boxScore: true, eloDeltas: true,
        players: { where: { userId: played, team: { not: null } }, select: { userId: true, team: true } },
      },
    }) : [],
    wanted.results.length ? prisma.inhouseDuel.findMany({
      where: {
        status: INHOUSE_DUEL_STATUS.COMPLETED, winnerTeam: { not: null }, completedAt: after,
        OR: [{ radiantUserId: played }, { direUserId: played }],
      },
      orderBy: { id: "asc" },
      select: { id: true, completedAt: true, winnerTeam: true, radiantUserId: true, direUserId: true },
    }) : [],
  ]);
  let next: number | null = null;
  const due = <T,>(rows: T[], at: (row: T) => Date | null) => rows.filter((row) => {
    const ready = at(row)!.getTime() + NEWS_SETTLE_MS;
    if (ready <= now) return true;
    next = Math.min(next ?? Infinity, ready);
    return false;
  });
  const news = {
    moved: due(moved, (m) => m.kickoffChangedAt), booked: due(booked, (b) => b.createdAt),
    series: due(series, (m) => m.completedAt), inhouses: due(inhouses, (l) => l.completedAt),
    duels: due(duels, (d) => d.completedAt),
  };
  return { news, count: Object.values(news).reduce((n, rows) => n + rows.length, 0), next: next as number | null };
}
type News = Awaited<ReturnType<typeof loadNews>>["news"];

/** What is due and what is next. Null while no phone asked for any of it. */
async function plan(now: number) {
  if (!phoneAlertsAllowed()) return null;
  const phones = await prisma.phoneAlert.findMany({
    where: { OR: [{ matches: true }, { results: true }, { following: true }] },
    select: { userId: true, matches: true, results: true, following: true },
  });
  if (!phones.length) return null;
  const forMatches = new Set(phones.filter((p) => p.matches).map((p) => p.userId));
  const forFollows = new Set(phones.filter((p) => p.following).map((p) => p.userId));
  const previous = Date.parse(await getSetting(SETTING_KEYS.PHONE_ALERT_SCAN_AT) ?? "");
  const since = Math.max(now - PHONE_ALERT_GRACE_MS, previous <= now ? previous : 0);
  const forResults = [...new Set(phones.filter((p) => p.results).map((p) => p.userId))];
  const [matches, rules, { news, count, next: newsAt }] = await Promise.all([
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
    loadNews(since, now, { matches: [...forMatches], results: forResults }),
  ]);
  const wants = (moment: MatchMoment) => moment === "start"
    ? rules.some((r) => r.categories.split(",").includes("start"))
    : forMatches.size > 0;
  const open = matches.filter((m) => matchResultsOpen(m.season.status, m.phase));
  const { due, next } = matchMoments(open, since, now, wants);
  return {
    due, news, since, rules, forMatches, forResults: new Set(forResults),
    /** Something to send now. */
    ready: due.length + count > 0,
    next: next === null || newsAt === null ? next ?? newsAt : Math.min(next, newsAt),
  };
}

/** For the automation gate: now while something is due, else the next moment. */
export async function nextPhoneAlertAt(now: number): Promise<number | null> {
  const batch = await plan(now);
  return batch?.ready ? now : batch?.next ?? null;
}

type Job = { userId: string; key: string; option: PhoneAlertOption; send: Send };

const pairing = (m: Fixture) => `${m.homeTeam.name} vs ${m.awayTeam.name}`;
const matchUrl = (m: Fixture) => `/matches/${encodeURIComponent(m.id)}`;
const matchTag = (m: Fixture) => `match-${m.id}`;
/** Worth reading until the series starts, or for a day while it has no time. */
const untilKickoff = (m: Fixture, now: number) =>
  Math.max(60, Math.floor(((m.scheduledAt?.getTime() ?? now + 24 * 3_600_000) - now) / 1000));

/** Who plays each side, who of them stands in, and who has answered. */
async function lineup(match: Fixture, now: number) {
  const [home, away, answers, standins] = await Promise.all([
    loadSidePlayerIds(prisma, match, match.homeTeamId),
    loadSidePlayerIds(prisma, match, match.awayTeamId),
    prisma.matchAvailability.findMany({
      where: { matchId: match.id, scheduleRevision: match.scheduleRevision },
      select: { userId: true, status: true },
    }),
    prisma.standinAssignment.findMany({ where: { matchId: match.id }, select: { standinUserId: true } }),
  ]);
  const answer = new Map(answers.map((a) => [a.userId, a.status]));
  const covering = new Set(standins.map((s) => s.standinUserId));
  const open = matchCheckinOpen(match.season.status, match.season.draft?.status, match.status, match.scheduledAt, now);
  return {
    home, away, answer, players: [...new Set([...home, ...away])].sort(),
    /** The buttons for someone who still has to answer. */
    checkin: (userId: string): PhoneCheckin | undefined => open && !answer.has(userId)
      ? { matchId: match.id, revision: match.scheduleRevision, userId, canDecline: !covering.has(userId) }
      : undefined,
  };
}

async function matchJobs(
  { match, moment }: { match: Fixture; moment: "checkin" | "kickoff" },
  wanted: ReadonlySet<string>, now: number,
): Promise<Job[]> {
  const { players, answer, checkin } = await lineup(match, now);
  const msToKickoff = match.scheduledAt!.getTime() - now;
  return players.filter((id) => wanted.has(id)).flatMap((userId) => {
    const text = matchAlertText({
      moment, msToKickoff, answer: answer.get(userId) ?? null,
      pairing: pairing(match),
    });
    return text ? [{
      userId, option: "matches" as const, key: `push:${moment}:${match.id}:${match.scheduleRevision}`,
      send: {
        ...text, url: matchUrl(match), tag: matchTag(match), checkin: checkin(userId),
        ttlSeconds: untilKickoff(match, now), urgent: moment === "kickoff",
      },
    }] : [];
  });
}

const RESULT_TTL_SECONDS = 12 * 3600;

async function newsJobs(
  news: News, forMatches: ReadonlySet<string>, forResults: ReadonlySet<string>, now: number,
): Promise<Job[]> {
  const jobs: Job[] = [];
  // Moving a whole week, or adding a night off, moves many series at once.
  // Each player hears once, about their next one, with a count of the rest.
  const moved = await Promise.all(news.moved.map(async (match) => ({ match, ...await lineup(match, now) })));
  const byPlayer = new Map<string, typeof moved>();
  for (const row of moved) for (const id of row.players) {
    if (forMatches.has(id)) byPlayer.set(id, [...byPlayer.get(id) ?? [], row]);
  }
  for (const [userId, mine] of byPlayer) {
    const timed = mine.filter((r) => r.match.scheduledAt && r.match.scheduledAt.getTime() > now);
    const row = timed[0] ?? mine.find((r) => !r.match.scheduledAt);
    // Moved into the past: that is an admin tidying up, not news.
    if (!row) continue;
    const { match } = row;
    const checkin = row.checkin(userId);
    jobs.push({
      userId, option: "matches", key: `push:moved:${match.id}:${match.scheduleRevision}`,
      send: {
        ...timeChangedText({
          pairing: pairing(match), hasTime: !!match.scheduledAt, more: mine.length - 1, askCheckin: !!checkin,
        }),
        when: match.scheduledAt?.getTime(), url: matchUrl(match), tag: matchTag(match), checkin,
        ttlSeconds: untilKickoff(match, now), urgent: true,
      },
    });
  }
  for (const { id, match, teamId, standinUserId } of news.booked) {
    if (match.scheduledAt && match.scheduledAt.getTime() <= now) continue;
    const { players, checkin } = await lineup(match, now);
    if (!players.includes(standinUserId)) continue;
    const [side, opponent] = teamId === match.homeTeamId
      ? [match.homeTeam, match.awayTeam] : [match.awayTeam, match.homeTeam];
    jobs.push({
      userId: standinUserId, option: "matches", key: `push:booked:${id}`,
      send: {
        title: `You're standing in for ${side.name}`, body: `Against ${opponent.name}.`,
        when: match.scheduledAt?.getTime(), url: matchUrl(match), tag: matchTag(match),
        checkin: checkin(standinUserId), ttlSeconds: untilKickoff(match, now), urgent: true,
      },
    });
  }
  for (const match of news.series) {
    const { home, players } = await lineup(match, now);
    for (const userId of players.filter((id) => forResults.has(id))) {
      const isHome = home.has(userId);
      jobs.push({
        userId, option: "results", key: `push:result:${match.id}`,
        send: {
          ...seriesResultText({
            mine: isHome ? match.homeScore : match.awayScore, theirs: isHome ? match.awayScore : match.homeScore,
            opponent: (isHome ? match.awayTeam : match.homeTeam).name,
          }),
          url: matchUrl(match), tag: matchTag(match), ttlSeconds: RESULT_TTL_SECONDS,
        },
      });
    }
  }
  for (const lobby of news.inhouses) {
    const lines = parseInhouseBox(lobby.boxScore);
    const deltas = parseEloDeltas(lobby.eloDeltas);
    for (const { userId, team } of lobby.players) {
      const grade = lines.find((line) => line.userId === userId)?.grade;
      jobs.push({
        userId, option: "results", key: `push:inhouse:${lobby.id}`,
        send: {
          ...inhouseResultText({
            won: team === lobby.winnerTeam, duel: false, elo: deltas[userId] ?? null,
            grade: grade ? { letter: grade.letter, score: grade.score, mvp: grade.awards.includes("mvp") } : null,
          }),
          url: `/inhouse/history?game=${encodeURIComponent(lobby.id)}#result-${encodeURIComponent(lobby.id)}`,
          tag: "inhouse-result",
          ttlSeconds: RESULT_TTL_SECONDS,
        },
      });
    }
  }
  for (const duel of news.duels) {
    for (const [team, userId] of [[1, duel.radiantUserId], [2, duel.direUserId]] as const) {
      if (forResults.has(userId)) jobs.push({
        userId, option: "results", key: `push:duel:${duel.id}`,
        send: {
          ...inhouseResultText({ won: team === duel.winnerTeam, duel: true, grade: null, elo: null }),
          url: "/inhouse/history/duels", tag: "inhouse-result", ttlSeconds: RESULT_TTL_SECONDS,
        },
      });
    }
  }
  return jobs;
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
  jobs.push(...await newsJobs(batch.news, batch.forMatches, batch.forResults, now));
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
  if (batch.ready) await setSetting(SETTING_KEYS.PHONE_ALERT_SCAN_AT, new Date(now).toISOString());
}
