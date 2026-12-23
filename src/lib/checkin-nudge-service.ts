import { createHash } from "node:crypto";
import { prisma } from "./prisma";
import {
  checkinAudienceKey,
  remainingCheckins,
  sameCheckinSide,
  type CaptainNotice,
} from "./captain-notices";
import {
  CHECKIN_NUDGE_THROTTLE_SECONDS,
  MATCH_PHASE,
  MATCH_STATUS,
} from "./constants";
import {
  CHECKIN_REFUSAL_MESSAGE,
  checkinClosedReason,
  checkinNudgeAnnouncementGroup,
  checkinNudgeExpiresAt,
  checkinNudgeKey,
  teamAvailability,
} from "./availability";
import { loadSidePlayerIds } from "./availability-service";
import {
  checkinNudgeAnnouncement,
  getWebhookUrl,
  sendDiscordMessage,
  WAITING_SHOWN,
  type MentionAllowlist,
} from "./discord";
import { mentionsOf } from "./discord-mentions";
import { discordMutationsAllowed } from "./discord-mutation-policy";
import { isPlayoffPhase } from "./league-lifecycle";
import { roundLabelsForPost } from "./playoff-rounds";
import { singleActiveSeason } from "./season";
import { claimThrottle, releaseUnsentThrottle } from "./settings";

// A captain's one-button "please check in" for their own team. The weekly
// reminder names everyone who hasn't answered about a day ahead, and pings
// them only when the kickoff is news (kickoffIsRoutine); on a routine week
// this is the one ping that reaches them. It is the match-night follow-up a
// captain chasing a missing fifth used to do by copying names into Discord,
// optional, and adds no step anywhere.
//
// Rules: only a captain of this match, only their own team's players, only
// those with no answer for the current kickoff (never the captain themselves),
// only while check-in is open, and at most once per team per match every
// CHECKIN_NUDGE_THROTTLE_SECONDS for the current kickoff (a retime starts a
// new window). The throttle is an atomic Setting claim, taken after every
// other check so a refused attempt never burns it, and released only if the
// post could not be queued. sendDiscordMessage is durable: once the post is
// queued it returns true whatever Discord answers, and the outbox retries it,
// so a Discord outage keeps the window and the post goes out late. Not too
// late: it is dropped at kickoff (an hour after a reminder sent past kickoff,
// checkinNudgeExpiresAt), or as soon as the kickoff moves or a result lands
// (those transactions expire checkinNudgeAnnouncementGroup).

export type CheckinNudgeResult =
  | {
      ok: true;
      /** Players named in the message. */
      reminded: number;
      /** Of those, how many were @-mentioned (linked Discord). */
      pinged: number;
    }
  | { ok: false; error: string };

// Both captain surfaces and the write use the same audience. Never put
// contact identifiers into a hidden field or accept recipients from a form.
async function audienceFor(
  match: { id: string; scheduleRevision: number },
  teamId: string,
  ids: string[],
) {
  const people = await prisma.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true, discordId: true },
    orderBy: { id: "asc" },
  });
  // Linked players first if a custom league exceeds the post's name limit.
  people.sort((a, b) => Number(!!b.discordId) - Number(!!a.discordId));
  const fingerprint = createHash("sha256")
    .update(JSON.stringify([match.id, match.scheduleRevision, teamId,
      people.map(p => [p.id, p.name, p.discordId])]))
    .digest("hex");
  return { people, fingerprint };
}

export async function previewCheckinNudge(
  match: { id: string; scheduleRevision: number },
  teamId: string,
  waiting: string[],
  nowMs: number,
) {
  if (!waiting.length || !discordMutationsAllowed() || !(await getWebhookUrl())) return null;
  const [audience, sentAt] = await Promise.all([
    audienceFor(match, teamId, waiting),
    checkinNudgeBlockedSince(match.id, teamId, match.scheduleRevision, nowMs),
  ]);
  if (audience.people.length !== waiting.length) return null;
  return {
    teamId, sentAt, fingerprint: audience.fingerprint,
    waiting: waiting.length,
    recipients: audience.people.slice(0, WAITING_SHOWN).map(person => ({
      name: person.name,
      ping: !!person.discordId,
    })),
  };
}

export type CaptainNudge = NonNullable<Awaited<ReturnType<typeof previewCheckinNudge>>>;

type QueuedCheckin = Extract<CaptainNotice, { kind: "checkin-nudge" }>;

async function checkinSource(
  matchId: string,
  source: { captainId: string } | QueuedCheckin,
  nowMs: number,
) {
  const [season, match] = await Promise.all([
    prisma.season
      .findMany({
        where: { isActive: true },
        orderBy: { createdAt: "desc" },
        take: 2,
        select: { id: true, status: true, draft: { select: { status: true } } },
      })
      .then(singleActiveSeason),
    prisma.match.findUnique({
      where: { id: matchId },
      select: {
        id: true,
        seasonId: true,
        week: true,
        phase: true,
        status: true,
        scheduledAt: true,
        scheduleRevision: true,
        homeTeamId: true,
        awayTeamId: true,
        bracketSlot: true,
        homeTeam: { select: { name: true, captainId: true, withdrawn: true } },
        awayTeam: { select: { name: true, captainId: true, withdrawn: true } },
      },
    }),
  ]);
  if (!match) return { ok: false as const, error: "Unknown match" };
  const captainId = "captainId" in source
    ? source.captainId
    : [match.homeTeam, match.awayTeam].find((team, index) =>
        sameCheckinSide(index ? match.awayTeamId : match.homeTeamId, team.captainId, source.side),
      )?.captainId;
  const teamId =
    match.homeTeam.captainId === captainId
      ? match.homeTeamId
      : match.awayTeam.captainId === captainId
        ? match.awayTeamId
        : null;
  if (!teamId || !captainId) {
    return {
      ok: false as const,
      error: "Only a captain in this match can remind their team to check in.",
    };
  }
  const team = teamId === match.homeTeamId ? match.homeTeam : match.awayTeam;
  if (!season || match.seasonId !== season.id) {
    return { ok: false as const, error: "That match belongs to an archived season" };
  }
  if (team.withdrawn) {
    return { ok: false as const, error: "Your team has withdrawn from the season." };
  }
  if (match.status === MATCH_STATUS.LIVE) {
    return {
      ok: false as const,
      error: "The series has started, so check-in for this match is closed.",
    };
  }
  const closed = checkinClosedReason(
    season.status,
    season.draft?.status,
    match,
    nowMs,
  );
  if (closed) return { ok: false as const, error: CHECKIN_REFUSAL_MESSAGE[closed] };

  // The side as check-in sees it: roster minus covered seats, plus standins.
  const [side, rows] = await Promise.all([
    loadSidePlayerIds(prisma, match, teamId),
    prisma.matchAvailability.findMany({
      where: { matchId: match.id, scheduleRevision: match.scheduleRevision },
      select: { userId: true, status: true },
    }),
  ]);
  const waitingIds = teamAvailability([...side], rows).unansweredUserIds.filter(
    (id) => id !== captainId,
  );
  if (waitingIds.length === 0) {
    return { ok: false as const, error: "Everyone on your team has already answered." };
  }
  return { ok: true as const, teamId, team, captainId, match, waitingIds };
}

async function composeCheckin(
  { captainId, team, match }: Extract<Awaited<ReturnType<typeof checkinSource>>, { ok: true }>,
  waitingOn: { name: string; discordId: string | null }[],
) {
  const captain = await prisma.user.findUnique({ where: { id: captainId }, select: { name: true } });
  const roundLabel = (await roundLabelsForPost([match])).get(match.id);
  return checkinNudgeAnnouncement({
    captainName: captain?.name ?? "Your captain",
    teamName: team.name,
    homeName: match.homeTeam.name,
    awayName: match.awayTeam.name,
    week: match.week,
    isPlayoff: isPlayoffPhase(match.phase),
    isTiebreaker: match.phase === MATCH_PHASE.TIEBREAKER,
    roundLabel,
    whenMs: match.scheduledAt?.getTime() ?? null,
    matchId: match.id,
    waitingOn,
  });
}

// Rebuild rather than strip mentions: an answered or covered player must
// disappear from the names as well. The original list and its allowlist
// are ceilings, even when a different player has since joined the side.
export async function currentCheckinPost(
  notice: QueuedCheckin,
  mentions: MentionAllowlist | undefined,
  nowMs: number,
) {
  const source = await checkinSource(notice.matchId, notice, nowMs);
  if (!source.ok || source.match.scheduleRevision !== notice.revision) return null;
  const { teamId, match, waitingIds } = source;
  const ids = remainingCheckins(waitingIds, notice.list);
  if (!ids.length) return null;
  const [claim, { people }] = await Promise.all([
    prisma.setting.findUnique({
      where: { key: checkinNudgeKey(match.id, teamId, notice.revision) },
      select: { value: true },
    }),
    audienceFor(match, teamId, ids),
  ]);
  if (!people.length || (claim && Date.parse(claim.value) > notice.nowMs)) return null;
  const allowed = new Set(mentions?.users);
  const waitingOn = people.map(({ name, discordId }) => ({
    name, discordId: discordId && allowed.has(discordId) ? discordId : null,
  }));
  const post = await composeCheckin(source, waitingOn);
  return { content: post.content, mentions: mentionsOf(post.mentionUserIds) };
}

export async function sendCheckinNudge(opts: {
  matchId: string;
  captainId: string;
  nowMs: number;
  expectedAudience: string;
}): Promise<CheckinNudgeResult> {
  const { matchId, captainId, nowMs } = opts;
  const source = await checkinSource(matchId, { captainId }, nowMs);
  if (!source.ok) return source;
  const { match, teamId, waitingIds } = source;
  // No channel means nothing to send: refuse before claiming, so setting the
  // webhook up later isn't met by a window this attempt burned.
  if (!(await getWebhookUrl())) {
    return {
      ok: false,
      error: "This league has no Discord channel set up for reminders.",
    };
  }
  const { fingerprint, people: waitingOn } = await audienceFor(match, teamId, waitingIds);
  if (opts.expectedAudience !== fingerprint || waitingOn.length !== waitingIds.length) {
    return { ok: false, error: "The kickoff or reminder list changed. Refresh and check who still needs a reminder." };
  }

  const key = checkinNudgeKey(match.id, teamId, match.scheduleRevision);
  if (!(await claimThrottle(key, CHECKIN_NUDGE_THROTTLE_SECONDS, nowMs))) {
    return {
      ok: false,
      error: `Your team already got a check-in reminder in the last ${CHECKIN_NUDGE_THROTTLE_SECONDS / 3600} hours.`,
    };
  }

  // Give the window back if the post was never queued (sendDiscordMessage
  // returned false or this block threw), but only the claim this call wrote:
  // a newer claim (another tab, a later window) keeps its row.
  let sent = false;
  let reminded = 0;
  let pinged = 0;
  try {
    const announcement = await composeCheckin(source, waitingOn);
    reminded = waitingOn.length;
    pinged = announcement.mentionUserIds.length;
    sent = await sendDiscordMessage(
      announcement.content,
      mentionsOf(announcement.mentionUserIds),
      {
        // checkinClosedReason already refused a match with no kickoff.
        expiresAt: checkinNudgeExpiresAt(
          match.scheduledAt?.getTime() ?? nowMs,
          nowMs,
        ),
        expiryGroup: checkinNudgeAnnouncementGroup(match.id),
        dedupeKey: checkinAudienceKey(teamId, captainId, match.scheduleRevision, waitingIds, nowMs),
      },
    );
  } finally {
    if (!sent) {
      await releaseUnsentThrottle(key, nowMs);
    }
  }
  if (!sent) {
    return {
      ok: false,
      error: "Couldn't post the reminder to Discord. Try again in a minute.",
    };
  }
  return { ok: true, reminded, pinged };
}

/**
 * When this team's last reminder for the match's current kickoff went out,
 * while it still blocks another (the match page shows it instead of the
 * button). Null when a reminder can be sent.
 */
export async function checkinNudgeBlockedSince(
  matchId: string,
  teamId: string,
  scheduleRevision: number,
  nowMs: number,
): Promise<Date | null> {
  const row = await prisma.setting.findUnique({
    where: { key: checkinNudgeKey(matchId, teamId, scheduleRevision) },
    select: { value: true },
  });
  const sentMs = row ? Date.parse(row.value) : NaN;
  return Number.isFinite(sentMs) &&
    nowMs - sentMs < CHECKIN_NUDGE_THROTTLE_SECONDS * 1000
    ? new Date(sentMs)
    : null;
}

/** The captain's toast after a reminder went out. */
export function checkinNudgeToast(reminded: number, pinged: number): string {
  if (reminded > WAITING_SHOWN) {
    return `Queued a Discord reminder for ${reminded} players. The post names ${WAITING_SHOWN} and mentions ${pinged}. Follow up with the others directly.`;
  }
  const who =
    reminded === 1
      ? "the 1 player who hasn't answered"
      : `the ${reminded} players who haven't answered`;
  const unlinked = reminded - pinged;
  const note =
    unlinked <= 0
      ? ""
      : unlinked === reminded
        ? reminded === 1
          ? " They haven't linked Discord, so they were named without a ping."
          : " None of them have linked Discord, so they were named without a ping."
        : ` ${unlinked} of them ${unlinked === 1 ? "hasn't" : "haven't"} linked Discord, so they were named without a ping.`;
  return `Queued a Discord reminder for ${who}.${note}`;
}
