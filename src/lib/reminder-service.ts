import type { Prisma } from "@prisma/client";
import { predictionOpen } from "./pickem";
import { isPlayoffPhase } from "./league-lifecycle";
import { prisma } from "./prisma";
import {
  MATCH_PHASE,
  MATCH_STATUS,
  REGISTRATION_STATUS,
  REGISTRATION_TYPE,
  SEASON_STATUS,
  WEEK_REMINDER,
} from "./constants";
import {
  draftReminderAnnouncement,
  getWebhookUrl,
  sendDiscordMessage,
  weekReminderAnnouncements,
} from "./discord";
import {
  expectedSideSize,
  matchNightRoster,
  teamAvailability,
} from "./availability";
import { draftReminderKey, weekReminderKey } from "./settings";
import { byeTeamsByWeek, roundGroupLabel } from "./schedule";
import { loadPlayoffRoundsBySeason } from "./playoff-rounds";
import { draftReminderDue } from "./draft-setup";
import { DRAFT_READINESS, draftReadiness } from "./draft-readiness";
import { raceHook } from "./race-hook";
import { mentionsOf } from "./discord-mentions";
import { firstFixtureBySide, kickoffIsRoutine } from "./kickoff-routine";
import { weekReminderExpiresAt } from "./league-delivery";
import { recentCaptainMentions } from "./league-announcement-outbox";
import {
  announcementDedupeKey,
  claimAnnouncementMarker,
  markAnnouncementFailed,
  markAnnouncementSent,
  recoverableAnnouncementMarker,
  releaseAnnouncementClaim,
} from "./announcement-marker";

/**
 * The teams sitting out a regular week: every team still in the league with
 * no regular fixture that week, whatever its kickoff (a week split across
 * nights is still one week). Withdrawn teams are left out, as on the site.
 */
async function weekByeTeamNames(seasonId: string, week: number): Promise<string[]> {
  const [weekMatches, teams] = await Promise.all([
    prisma.match.findMany({
      where: { seasonId, week, phase: MATCH_PHASE.REGULAR },
      select: { week: true, phase: true, homeTeamId: true, awayTeamId: true },
    }),
    prisma.team.findMany({
      where: { seasonId, withdrawn: false },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  ]);
  const byeIds = new Set(
    byeTeamsByWeek(weekMatches, teams.map((t) => t.id)).get(week) ?? [],
  );
  return teams.filter((t) => byeIds.has(t.id)).map((t) => t.name);
}

/**
 * Release the week-reminder marker a retimed fixture leaves behind. Call it
 * inside the retime's transaction, after the match write, with the kickoff
 * the fixture had BEFORE the move (one fixture retimed: Set time and a
 * reschedule lock; "Move a match night" moves whole weeks and releases them
 * all).
 *
 * A reminder is one post per kickoff cluster (week + exact kickoff, see
 * maybeAnnounceUpcomingWeek), so the marker stays while any other SCHEDULED
 * fixture of that week still kicks off there: those fixtures did not move,
 * and releasing it re-posted their reminder and re-pinged their players.
 * Once the old kickoff is empty the marker goes, which also cancels a post
 * for it still waiting in the outbox. The new kickoff is its own cluster with
 * its own marker, so the moved fixture is reminded afresh, unless another
 * fixture's post already covered that kickoff.
 */
export async function releaseRetimedReminderMarker(
  tx: Pick<Prisma.TransactionClient, "match" | "setting">,
  moved: {
    id: string;
    seasonId: string;
    week: number;
    oldKickoff: Date | null;
  },
): Promise<void> {
  if (!moved.oldKickoff) return;
  const stillThere = await tx.match.count({
    where: {
      id: { not: moved.id },
      seasonId: moved.seasonId,
      week: moved.week,
      status: MATCH_STATUS.SCHEDULED,
      scheduledAt: moved.oldKickoff,
    },
  });
  if (stillThere > 0) return;
  await tx.setting.deleteMany({
    where: {
      key: weekReminderKey(
        moved.seasonId,
        moved.week,
        moved.oldKickoff.getTime(),
      ),
    },
  });
}

/**
 * Scheduled match-night reminder: the first automation pass after a league
 * night enters the reminder window announces the week's fixtures (with reader-local
 * <t:…:R> kickoffs and per-team check-in counts) to Discord — attendance
 * stops depending on an admin remembering to post.
 *
 * Runs only from the authenticated, leased automation worker. The no-op path
 * is two cheap reads: the webhook setting and one
 * indexed Match query. Announced at most once per kickoff cluster: the marker
 * row is CREATED atomically (Setting.key is the id), so concurrent triggers
 * race to a P2002 instead of double-sending — deliberately stronger than
 * honors-service's read-then-upsert, because the trigger here is concurrent
 * traffic rather than a single admin action. The send itself is AWAITED:
 * fire-and-forget promises can be killed on serverless hosts.
 *
 * Match.week is set on playoff rounds too (`firstPlayoffWeek`: the week after
 * the reserved tiebreaker week, then +1 per round), so the per-week marker
 * covers both phases.
 */
export async function maybeAnnounceUpcomingWeek(season: {
  id: string;
  status: string;
  /** The expected side size — the denominator the check-in counts render out
   *  of, so a short roster can't report itself as fully checked in. */
  teamSize: number;
}): Promise<boolean> {
  if (
    season.status !== SEASON_STATUS.REGULAR_SEASON &&
    season.status !== SEASON_STATUS.PLAYOFFS
  ) {
    return false;
  }
  if (!(await getWebhookUrl())) return false;

  const now = Date.now();
  const candidates = await prisma.match.findMany({
    where: {
      seasonId: season.id,
      status: MATCH_STATUS.SCHEDULED,
      scheduledAt: {
        gte: new Date(now - WEEK_REMINDER.BEHIND_HOURS * 3600_000),
        lte: new Date(now + WEEK_REMINDER.AHEAD_HOURS * 3600_000),
      },
    },
    orderBy: { scheduledAt: "asc" },
    select: { week: true, phase: true, scheduledAt: true },
  });
  if (candidates.length === 0) return false;

  // A numbered week can split across nights after a captain/admin retime.
  // Treat each exact kickoff as its own reminder cluster; one early outlier
  // can no longer burn the whole week's marker and suppress the actual league
  // night. The common case (every fixture shares one kickoff) remains one
  // message. Find the first cluster that has not already won its claim.
  const clusters = [
    ...new Map(
      candidates.map((m) => [`${m.week}:${m.scheduledAt!.getTime()}`, m]),
    ).values(),
  ];
  const markerKeys = clusters.map((m) =>
    weekReminderKey(season.id, m.week, m.scheduledAt!.getTime()),
  );
  const existing = new Map(
    (
      await prisma.setting.findMany({
        where: { key: { in: markerKeys } },
        select: { key: true, value: true },
      })
    ).map((row) => [row.key, row.value]),
  );
  const next = clusters.find(
    (m) => {
      const value = existing.get(
        weekReminderKey(season.id, m.week, m.scheduledAt!.getTime()),
      );
      return value === undefined || recoverableAnnouncementMarker(value, now);
    },
  );
  if (!next) return false;
  const markerKey = weekReminderKey(
    season.id,
    next.week,
    next.scheduledAt!.getTime(),
  );

  // Claim before building the message — one winner per kickoff cluster. The
  // lease recovers a process death before enqueue, while its stable event id
  // deduplicates a death after enqueue but before marker finalization.
  const claim = await claimAnnouncementMarker(markerKey, now);
  if (!claim) return false;

  // Test seam: the gap between the claim above and the fetch below is where
  // an auto-sync completion (any page view) can empty the week.
  await raceHook("weekReminder.afterClaim");

  const matches = await prisma.match.findMany({
    where: {
      seasonId: season.id,
      week: next.week,
      status: MATCH_STATUS.SCHEDULED,
      scheduledAt: next.scheduledAt,
    },
    include: {
      homeTeam: { select: { name: true } },
      awayTeam: { select: { name: true } },
    },
    orderBy: { scheduledAt: "asc" },
  });
  if (matches.length === 0) {
    // Release the claim like the failed-send path below: the week completed
    // (or lost its times) between the probe and this fetch, and a burned
    // marker would permanently suppress the reminder if a retime brings
    // fixtures back. No loop risk: probe and fetch share predicates, so no
    // consistent DB state satisfies one and empties the other — the next
    // call stops at the probe without claiming.
    await releaseAnnouncementClaim(claim);
    return false;
  }

  // Standin-aware check-in counts — same helpers as /schedule and the
  // dashboard's ThisWeek strip, so the reminder can't disagree with the site.
  const teamIds = [
    ...new Set(matches.flatMap((m) => [m.homeTeamId, m.awayTeamId])),
  ];
  const matchIds = matches.map((m) => m.id);
  const [members, rsvps, assignments, regularFixtures] = await Promise.all([
    prisma.teamMember.findMany({
      where: { seasonId: season.id, teamId: { in: teamIds } },
      select: { teamId: true, userId: true },
    }),
    prisma.matchAvailability.findMany({
      where: { matchId: { in: matchIds } },
      select: { matchId: true, userId: true, status: true, scheduleRevision: true },
    }),
    prisma.standinAssignment.findMany({
      where: { matchId: { in: matchIds } },
      select: {
        matchId: true,
        teamId: true,
        standinUserId: true,
        replacingUserId: true,
      },
    }),
    // Each side's first regular fixture, which kickoffIsRoutine always pings.
    // A no-game forfeit never put a game in front of anyone, so it doesn't
    // count; a tiebreaker or playoff cluster is never routine, so it skips
    // the read.
    next.phase === MATCH_PHASE.REGULAR
      ? prisma.match.findMany({
          where: {
            seasonId: season.id,
            phase: MATCH_PHASE.REGULAR,
            scheduledAt: { not: null },
            OR: [{ homeTeamId: { in: teamIds } }, { awayTeamId: { in: teamIds } }],
            NOT: { forfeit: true, games: { none: {} } },
          },
          select: {
            id: true,
            week: true,
            scheduledAt: true,
            homeTeamId: true,
            awayTeamId: true,
          },
        })
      : Promise.resolve([]),
  ]);
  const firstFixtureOf = firstFixtureBySide(
    regularFixtures.flatMap((f) =>
      f.scheduledAt ? [{ ...f, scheduledAt: f.scheduledAt }] : [],
    ),
  );
  const rosterByTeam = new Map<string, string[]>();
  for (const m of members) {
    const arr = rosterByTeam.get(m.teamId) ?? [];
    arr.push(m.userId);
    rosterByTeam.set(m.teamId, arr);
  }
  const sideRoster = (matchId: string, teamId: string) =>
    matchNightRoster(
      rosterByTeam.get(teamId) ?? [],
      assignments.filter((a) => a.matchId === matchId && a.teamId === teamId),
    );

  const draft = matches.map((m) => {
    const rows = rsvps.filter((r) => r.matchId === m.id && r.scheduleRevision === m.scheduleRevision);
    const home = sideRoster(m.id, m.homeTeamId);
    const away = sideRoster(m.id, m.awayTeamId);
    const homeAv = teamAvailability(home, rows);
    const awayAv = teamAvailability(away, rows);
    return {
      matchId: m.id,
      homeName: m.homeTeam.name,
      awayName: m.awayTeam.name,
      scheduledAt: m.scheduledAt!.getTime(),
      homeIn: homeAv.confirmed,
      // Out of the season's side size — a short roster used to report itself
      // as fully checked in ("4/4") in the channel.
      homeSize: expectedSideSize(season.teamSize, home.length),
      awayIn: awayAv.confirmed,
      awaySize: expectedSideSize(season.teamSize, away.length),
      waitingIds: [...homeAv.unansweredUserIds, ...awayAv.unansweredUserIds],
      // A side on its usual weekly slot already knows this kickoff.
      quietIds: new Set([
        ...(kickoffIsRoutine(m, firstFixtureOf.get(m.homeTeamId))
          ? homeAv.unansweredUserIds
          : []),
        ...(kickoffIsRoutine(m, firstFixtureOf.get(m.awayTeamId))
          ? awayAv.unansweredUserIds
          : []),
      ]),
    };
  });

  // Name the people who owe an answer, and MENTION the ones who linked
  // Discord when this kickoff is news to them: their first fixture, a moved
  // one, a tiebreaker or a playoff round. On a routine kickoff they're named
  // without a ping (Tim's call, 2026-10-24: ping on a change, not on the
  // calendar); Home, the match page and the captain's "Remind the N who
  // haven't answered" still reach them.
  const waitingIds = [...new Set(draft.flatMap((d) => d.waitingIds))];
  const waitingUsers = waitingIds.length
    ? await prisma.user.findMany({
        where: { id: { in: waitingIds } },
        select: { id: true, name: true, discordId: true },
      })
    : [];
  const userById = new Map(waitingUsers.map((u) => [u.id, u]));
  // A captain may just have chased these same players, or moved the match
  // and asked them for a new RSVP. Keep the names, skip the second mention.
  const recent = waitingUsers.some((u) => !!u.discordId)
    ? await recentCaptainMentions(matches, now).catch(() => new Map<string, Set<string>>())
    : null;
  const fixtures = draft.map(({ waitingIds: ids, quietIds, ...f }) => ({
    ...f,
    waitingOn: ids.flatMap((id) => {
      const u = userById.get(id);
      if (!u) return [];
      const quiet = quietIds.has(id) || (u.discordId && recent?.get(f.matchId)?.has(u.discordId));
      return [{ name: u.name, discordId: quiet ? null : u.discordId }];
    }),
  }));

  // A playoff reminder names its round ("Semifinals coming up"). The depth
  // read is a garnish: if it fails the header says "Playoff matches", as it
  // always did, rather than costing the reminder.
  const isPlayoff = isPlayoffPhase(next.phase);
  let roundLabel: string | null = null;
  if (isPlayoff) {
    let depth = 0;
    try {
      depth =
        (await loadPlayoffRoundsBySeason([season.id])).get(season.id) ?? 0;
    } catch {
      // Depth 0: the formatter keeps "Playoff matches".
    }
    roundLabel = roundGroupLabel(matches, depth);
  }

  const posts = weekReminderAnnouncements({
    week: next.week,
    isPlayoff,
    roundLabel,
    isTiebreaker: next.phase === MATCH_PHASE.TIEBREAKER,
    fixtures,
    pickemOpen: matches.some((m) => predictionOpen(m)),
    byeTeamNames:
      next.phase === MATCH_PHASE.REGULAR
        ? await weekByeTeamNames(season.id, next.week)
        : [],
  });
  // Stuck behind a webhook outage, it is dropped at kickoff (a catch-up
  // queued after kickoff keeps its BEHIND_HOURS window) instead of being
  // posted once the games it announces are over.
  const expiresAt = weekReminderExpiresAt(
    next.scheduledAt!.getTime(),
    now,
    WEEK_REMINDER.BEHIND_HOURS,
  );
  const dedupeKey = announcementDedupeKey("reminder", claim);
  // One post per part, in order: the outbox drains in creation order and an
  // unsent earlier row holds every later one, so the parts arrive in
  // sequence. Every part carries the claim's marker (a superseded claim
  // cancels them all) and its own dedupe key. A retry re-claims with the
  // same event id, so it finds the parts already queued and adds only the
  // missing ones; part 1 keeps the key a one-post reminder always had.
  for (const [index, post] of posts.entries()) {
    const sent = await sendDiscordMessage(
      post.content,
      // Only these exact ids may ring a phone — parse:[] still blocks
      // everything else, so a team name or persona in the same message stays
      // inert. Each part allowlists exactly the waiters it shows.
      mentionsOf(post.mentionUserIds),
      {
        dedupeKey: index === 0 ? dedupeKey : `${dedupeKey}:${index + 1}`,
        marker: { key: claim.key, eventId: claim.eventId },
        expiresAt,
      },
    );
    if (!sent) {
      await markAnnouncementFailed(claim);
      return false;
    }
  }
  return markAnnouncementSent(claim);
}

/**
 * Scheduled draft-night reminder: the first automation pass after the draft
 * enters the DRAFT_REMINDER window posts the time (reader-local <t:…:F> and
 * <t:…:R>), the pool and captain counts, and links to the draft room and the
 * signup page. It mentions the designated captains (the auction cannot run
 * without them) and the linked players who haven't confirmed THIS draft time.
 *
 * Due only while setup is open (SIGNUPS, or DRAFT with the auction not yet
 * started) and draftAt is still ahead; draftReminderDue is the one definition
 * of that window, shared with the automation gate. Announced at most once per
 * draftAt REVISION: the marker key carries season + draftRevision, so moving
 * the draft re-arms the reminder under a fresh key, and setDraftNight
 * invalidates any in-flight claim or queued send for the old time. The claim
 * machinery is the week reminder's: an atomic CREATE, a lease that recovers a
 * process death, and a failed send that stays retryable instead of eating the
 * announcement. No webhook returns before the claim, so it never burns one.
 */
export async function maybeAnnounceDraftNight(season: {
  id: string;
  status: string;
  draftAt: Date | null;
  draftRevision: number;
}): Promise<boolean> {
  if (
    season.status !== SEASON_STATUS.SIGNUPS &&
    season.status !== SEASON_STATUS.DRAFT
  ) {
    return false;
  }
  const now = Date.now();
  const draftAtMs = season.draftAt?.getTime() ?? null;
  // Cheap pre-check before any IO; the real Draft status is read below.
  if (
    draftAtMs == null ||
    !draftReminderDue(season.status, null, draftAtMs, now)
  ) {
    return false;
  }
  if (!(await getWebhookUrl())) return false;

  const markerKey = draftReminderKey(season.id, season.draftRevision);
  const [draft, existing] = await Promise.all([
    prisma.draft.findUnique({
      where: { seasonId: season.id },
      select: { status: true },
    }),
    prisma.setting.findUnique({
      where: { key: markerKey },
      select: { value: true },
    }),
  ]);
  if (!draftReminderDue(season.status, draft?.status, draftAtMs, now)) {
    return false;
  }
  if (existing && !recoverableAnnouncementMarker(existing.value, now)) {
    return false;
  }

  const claim = await claimAnnouncementMarker(markerKey, now);
  if (!claim) return false;

  // Test seam: between the probe above and the re-read below, an admin can
  // move the draft (setDraftNight) or press Start (startDraft).
  await raceHook("draftReminder.afterClaim");

  // Re-read everything the message states AFTER the claim, so the post can't
  // quote a time or a pool that changed while this run was deciding.
  const [current, currentDraft, registrations, teams] = await Promise.all([
    prisma.season.findUnique({
      where: { id: season.id },
      select: {
        name: true,
        status: true,
        isActive: true,
        draftAt: true,
        draftRevision: true,
      },
    }),
    prisma.draft.findUnique({
      where: { seasonId: season.id },
      select: { status: true },
    }),
    prisma.registration.findMany({
      where: {
        seasonId: season.id,
        status: REGISTRATION_STATUS.ACTIVE,
        type: REGISTRATION_TYPE.PLAYER,
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: {
        userId: true,
        draftConfirmedRevision: true,
        draftConfirmedAt: true,
        user: { select: { name: true, discordId: true } },
      },
    }),
    prisma.team.findMany({
      where: { seasonId: season.id },
      orderBy: [{ draftOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      select: {
        captainId: true,
        captain: { select: { name: true, discordId: true } },
      },
    }),
  ]);
  const currentDraftAtMs = current?.draftAt?.getTime() ?? null;
  if (
    !current?.isActive ||
    current.draftRevision !== season.draftRevision ||
    currentDraftAtMs !== draftAtMs ||
    !draftReminderDue(
      current.status,
      currentDraft?.status,
      currentDraftAtMs,
      Date.now(),
    )
  ) {
    // Release rather than burn: a moved draft re-arms under its own revision
    // key, and a started auction or archived season never passes the probe
    // above again, so releasing cannot loop.
    await releaseAnnouncementClaim(claim);
    return false;
  }

  // Captains are always named on their own line, so they're left out of the
  // unconfirmed list rather than printed (and counted) twice. Linked players
  // sort first so the capped unconfirmed slots go to people a mention reaches.
  const captainIds = new Set(teams.map((t) => t.captainId));
  const unconfirmed = registrations.filter(
    (r) =>
      !captainIds.has(r.userId) &&
      draftReadiness(r, current.draftRevision) !== DRAFT_READINESS.READY,
  );
  const linkedFirst = [
    ...unconfirmed.filter((r) => r.user.discordId),
    ...unconfirmed.filter((r) => !r.user.discordId),
  ];

  const announcement = draftReminderAnnouncement({
    seasonName: current.name,
    draftAtMs: currentDraftAtMs!,
    playerSignupsOpen: current.status === SEASON_STATUS.SIGNUPS,
    playerCount: registrations.length,
    captains: teams.map((t) => ({
      name: t.captain.name,
      discordId: t.captain.discordId,
    })),
    unconfirmed: linkedFirst.map((r) => ({
      name: r.user.name,
      discordId: r.user.discordId,
    })),
  });
  const sent = await sendDiscordMessage(
    announcement.content,
    // Exactly the ids visibly named in the post; parse:[] still blocks every
    // other mention, so a persona in the same message stays inert.
    mentionsOf(announcement.mentionUserIds),
    {
      dedupeKey: announcementDedupeKey("reminder", claim),
      marker: { key: claim.key, eventId: claim.eventId },
      // No "behind" allowance for the draft (see DRAFT_REMINDER): once the
      // time has passed, a queued reminder is dropped rather than posted.
      expiresAt: new Date(currentDraftAtMs!),
    },
  );
  if (!sent) {
    await markAnnouncementFailed(claim);
    return false;
  }
  return markAnnouncementSent(claim);
}
