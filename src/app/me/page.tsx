import { Suspense, type ReactNode } from "react";
import { InviteLink } from "@/components/invite-link";
import { AccountTabs } from "@/components/account-tabs";
import { TeamRoomLinks } from "@/components/team-room-links";
import { SectionHashReveal, SectionLink } from "@/components/section-nav";
import type { User } from "@prisma/client";
import Link from "@/components/app-link";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { leagueBanRefusal } from "@/lib/league-ban";
import { leagueBanFor } from "@/lib/league-ban-service";
import { getActiveSeason } from "@/lib/season";
import { prisma } from "@/lib/prisma";
import {
  saveRegistration,
  confirmDraftReadiness,
  leaveLeague,
  updateDotaAccount,
  refreshMyAccounts,
  updateDiscordName,
  unlinkDiscord,
  setInhousePingOptIn,
} from "@/app/actions/registration";
import {
  fetchGuildMember,
  getGuildConfig,
  getLivePingRoleConfig,
  getRoleConfig,
  primeMembershipMemo,
  signupDiscordPolicy,
  type GuildConfig,
  type GuildMemberInfo,
} from "@/lib/discord-roles";
import {
  signupChecklist,
  signupDiscordBlocker,
  signupDiscordJudged,
  type SignupDiscordPolicy,
} from "@/lib/signup-discord";
import { AccountDiscordCard } from "@/components/account-discord-card";
import { SignupChecklist } from "@/components/signup-checklist";
import {
  AccountNextStepBanner,
  SignupNextSteps,
} from "@/components/account-next-steps";
import {
  accountNextSteps,
  auctionRunning,
  discordLinkNote,
  favoriteHeroSuggestions,
  fullPlayerChoiceOpen,
  mmrLeadLine,
  mmrRulesLine,
  rejoinPausedByDraft,
  returningJoinPlan,
  signupSummary,
  withdrawConfirmText,
  type AccountStepInput,
} from "@/lib/account-page";
import { ABOUT_MAX_LENGTH, aboutText } from "@/lib/about-you";
import { discordMutationsAllowed } from "@/lib/discord-mutation-policy";
import { steamIdToAccountId } from "@/lib/dota";
import {
  effectiveDotaAccountId,
  storedDotaAccountId,
} from "@/lib/dota-account";
import { changePlayoffStandin } from "@/app/actions/standins";
import { loadEliminatedTeamIds } from "@/lib/standin-elimination";
import { pendingCoverWhere } from "@/lib/standin";
import { peekStandinGame } from "@/lib/standin-game-cookie";
import { standinNeedLabel } from "@/lib/standin-offer";
import { loadStandinNeed } from "@/lib/standin-offer-service";
import { DRAFT_PASSED_LABEL, MATCH_NIGHT_POLL_LABEL } from "@/lib/season-copy";
import {
  AUTO_SYNC,
  DISCORD_INVITE_URL,
  HARD_MMR_CEILING,
  MATCH_PHASE,
  MATCH_STATUS,
  REGISTRATION_STATUS,
  REGISTRATION_TYPE,
  SEASON_STATUS,
} from "@/lib/constants";
import {
  medalRefusesSignup,
  mmrSelfEditLocked,
  registrationSeasonClosedError,
} from "@/lib/registration";
import { DRAFT_READINESS, draftReadiness } from "@/lib/draft-readiness";
import { draftSetupOpen } from "@/lib/draft-setup";
import { rankMedalName } from "@/lib/rank";
import { DOTA_ROLES, parseRoles } from "@/lib/roles";
import { matchRoundLabel } from "@/lib/schedule";
import {
  pollCanDecideMatchNight,
  pollDecidesMatchNight,
  seasonMatchNightLabel,
} from "@/lib/match-night";
import { matchNightPollOpen } from "@/lib/match-night-poll-service";
import { loadPlayoffRoundsBySeason } from "@/lib/playoff-rounds";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { LocalTime } from "@/components/local-time";
import { MatchNightPollNote } from "@/components/match-night-poll/poll-note";
import { Countdown } from "@/components/countdown";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { HeroPicker } from "@/components/hero-picker";
import { SignupReview } from "./signup-review";
import { accountSignupGate, type SignupGate } from "./signup-gate";
import { MmrField } from "@/components/mmr-field";
import { SavedSignupForm } from "@/components/saved-signup-form";
import { ReturningJoinCard } from "@/components/returning-join-card";
import { MedalApprovalCard } from "@/components/medal-approval-card";
import { AccountStreamingCard } from "@/components/account-streaming-card";
import { disconnectTwitch, setLivePingOptIn } from "@/app/actions/streaming";
import { loadMyStreamChannel } from "@/lib/live-stream-service";
import { twitchConfigured } from "@/lib/twitch";
import { singleSearchParam } from "@/lib/search-params";
import {
  approvalCoversMedal,
  approvedMedalLine,
  approvedMedalMmr,
  medalApprovalView,
} from "@/lib/medal-approval";
import { loadMedalApproval } from "@/lib/medal-approval-service";
import {
  smurfRefusesInhouse,
  smurfRefusesSignup,
  smurfSignalPhrase,
  smurfSignalsFromStored,
} from "@/lib/smurf-check";
import { adminInhouseMmr } from "@/lib/inhouse-mmr-cap";
import { hasFinishedInhouse } from "@/lib/inhouse-service";
import { CheckinBanner } from "@/components/checkin-banner";
import { SignupAlert } from "@/components/signup-alert";
import { AwayDatesCard } from "@/components/away-dates-card";
import { listAwayFixtures } from "@/lib/availability-service";
import {
  Avatar,
  Badge,
  buttonClasses,
  Card,
  CardBody,
  CardHeader,
  FoldChevron,
  LinkArrow,
  RankMedal,
  ScheduleCallout,
  TeamCrest,
  textLink,
} from "@/components/ui";

export const metadata = { title: "Settings" };

export default async function MePage({
  searchParams,
}: {
  searchParams: Promise<{ discord?: string; twitch?: string | string[] }>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login?next=/me");
  // Season/profile reads do not depend on one another. Keeping them parallel
  // avoids making every profile visit pay three sequential database waits.
  const [{ discord: discordParam, twitch: twitchRaw }, season, dbUser, medalApproval] =
    await Promise.all([
      searchParams,
      getActiveSeason(),
      prisma.user.findUnique({ where: { id: user.id } }),
      loadMedalApproval(user.id),
    ]);
  // The game they came to stand in for, when "Register as a standin to
  // play" on the Standins page remembered one and its side still needs
  // someone: the signup form says so, and its submit offers for it.
  const wantedGame = season ? await peekStandinGame() : null;
  const currentNeed =
    season && wantedGame
      ? await loadStandinNeed(season, wantedGame.matchId, wantedGame.teamId)
      : null;
  const standinGame = currentNeed?.scheduleRevision === wantedGame?.scheduleRevision ? currentNeed : null;
  const [reg, member, draft] = await Promise.all([
    season
      ? prisma.registration.findUnique({
          where: { seasonId_userId: { seasonId: season.id, userId: user.id } },
        })
      : null,
    season
      ? prisma.teamMember.findUnique({
          where: { seasonId_userId: { seasonId: season.id, userId: user.id } },
          include: { team: true },
        })
      : null,
    season
      ? prisma.draft.findUnique({
          where: { seasonId: season.id },
          select: { status: true },
        })
      : null,
  ]);

  // Async server component: Date.now is request-time state, not render replay.
  // eslint-disable-next-line react-hooks/purity
  const nowMs = Date.now();
  const freshFrom = new Date(nowMs - AUTO_SYNC.WINDOW_HOURS * 3600_000);
  // Returning player: no signup for this season yet, but one from a past
  // season — carry those answers into the fresh form so they don't retype.
  const seasonComplete = season?.status === SEASON_STATUS.COMPLETE;
  const [
    previous,
    standinAssignments,
    coveredMatches,
    nextTeamMatch,
    seasonFixtures,
    pollOpen,
    eliminated,
  ] = await Promise.all([
    season && !reg
      ? prisma.registration.findFirst({
          where: { userId: user.id, NOT: { seasonId: season.id } },
          orderBy: { createdAt: "desc" },
          include: { season: { select: { name: true } } },
        })
      : null,
    season && reg?.status === "ACTIVE"
      ? prisma.standinAssignment.findMany({
          where: pendingCoverWhere(user.id, season.id),
          include: { match: { include: { homeTeam: true, awayTeam: true } } },
          orderBy: { match: { week: "asc" } },
        })
      : null,
    // Once the season is over, the standin card thanks them for the cover
    // they gave instead of saying "no assignments yet".
    season && seasonComplete && reg?.status === "ACTIVE"
      ? prisma.standinAssignment.count({
          where: {
            standinUserId: user.id,
            match: { seasonId: season.id, status: MATCH_STATUS.COMPLETED },
          },
        })
      : 0,
    // A rostered player's next fixture, shown under "Your team" instead of
    // the signup-era match-night callout. The dashboard's freshness rule: a
    // days-old fixture nobody reported isn't "next".
    season && member
      ? prisma.match.findFirst({
          where: {
            seasonId: season.id,
            status: { not: MATCH_STATUS.COMPLETED },
            AND: [
              {
                OR: [
                  { homeTeamId: member.teamId },
                  { awayTeamId: member.teamId },
                ],
              },
              {
                OR: [
                  { scheduledAt: null },
                  { scheduledAt: { gte: freshFrom } },
                ],
              },
            ],
          },
          orderBy: [
            { scheduledAt: { sort: "asc", nulls: "last" } },
            { week: "asc" },
            { createdAt: "asc" },
          ],
          include: {
            homeTeam: { select: { name: true } },
            awayTeam: { select: { name: true } },
          },
        })
      : null,
    // Kickoffs only: the match-night line is the weekly slot most fixtures
    // use (see match-night.ts).
    season
      ? prisma.match.findMany({
          where: { seasonId: season.id, scheduledAt: { not: null } },
          select: { scheduledAt: true, status: true },
        })
      : [],
    pollCanDecideMatchNight(season) ? matchNightPollOpen() : false,
    season && member && reg?.status === REGISTRATION_STATUS.ACTIVE
      ? loadEliminatedTeamIds(prisma, season)
      : null,
  ]);
  // During signups an open match-night poll means the night isn't settled,
  // so the callout says so (as Home does); fixtures, once they have
  // kickoffs, are the night whatever a poll says.
  const pollDecidesNight = pollDecidesMatchNight(
    season,
    seasonFixtures,
    pollOpen,
  );
  const form = reg ?? previous;
  // A playoff fixture (booked cover, or the team's next match) is named by
  // its round ("Semifinal"), the way the match page, /schedule and Discord
  // name it. Only read when one is shown.
  const playoffRounds = await loadPlayoffRoundsBySeason(
    [
      ...(standinAssignments ?? []).map((a) => a.match),
      ...(nextTeamMatch ? [nextTeamMatch] : []),
    ]
      .filter((m) => m.phase === MATCH_PHASE.PLAYOFF)
      .map((m) => m.seasonId),
  );

  // The medal's plausible MMR window — signup claims outside it are snapped
  // to its floor by saveRegistration, so tell the player up front. A medal
  // whose EXACT band floor clears the hard ceiling (Divine 3+/Immortal) is
  // ineligible outright — registrationGate will reject it whatever they type,
  // unless they're already signed up (an ACTIVE signup is admitted, and a
  // medal that rose later doesn't undo that). An admin's approval over the
  // medal limit (medal-approval.ts) lifts the block and sets the MMR: the box
  // shows the approved number, disabled, as saveRegistration stores it.
  // The smurf check (smurf-check.ts) reads the same stored snapshot the
  // signup and the inhouse join judge. Its card shows when it would stop
  // them somewhere: this season's signup, or their first inhouse (asked
  // only when it finds something).
  const smurfFound = smurfSignalsFromStored(
    dbUser?.pubStats ?? null,
    dbUser?.rankTier ?? null,
  );
  const playedInhouse =
    smurfFound.length === 0 || (await hasFinishedInhouse(user.id));
  const smurfMatters =
    smurfRefusesSignup({
      signals: smurfFound,
      existingStatus: reg?.status ?? null,
      approved: false,
    }) ||
    smurfRefusesInhouse({
      signals: smurfFound,
      playedInhouse,
      approved: false,
      adminMmr: adminInhouseMmr(dbUser?.inhouseMmr),
    });
  const medalView = medalApprovalView({
    rankTier: dbUser?.rankTier ?? null,
    approval: medalApproval,
    signals: smurfFound,
    smurfMatters,
  });
  const approvedMmr = medalView.kind === "approved" ? medalView.mmr : null;
  const approvalReasonNow = medalView.kind === "approved" ? medalView.reason : undefined;
  const medalBlocked = medalRefusesSignup({
    rankTier: dbUser?.rankTier ?? null,
    existingStatus: reg?.status ?? null,
    medalApproved: approvalCoversMedal(medalApproval),
  });
  const smurfBlocked = smurfRefusesSignup({
    signals: smurfFound,
    existingStatus: reg?.status ?? null,
    approved: approvedMedalMmr(medalApproval) !== null,
  });
  const mmrLead = mmrLeadLine(dbUser?.rankTier ?? null);
  // After the draft a player's own signup MMR is fixed (saveRegistration
  // keeps it): an existing signup's box renders disabled and says who can
  // change it. A first signup still types its own.
  const mmrLocked =
    !!season && !!reg && mmrSelfEditLocked(season.status, draft?.status);
  const mmrBoxLocked = mmrLocked || approvedMmr !== null;

  const canVolunteer = member && eliminated?.has(member.teamId);
  const isRostered = !!member;
  const isCaptain = !!member?.isCaptain;

  const isRegistered = reg?.status === "ACTIVE";
  const signupsOpen = season?.status === "SIGNUPS";
  const draftConfirmationOpen = season
    ? draftSetupOpen(season.status, draft?.status)
    : false;
  const registrationRemoved = reg?.status === REGISTRATION_STATUS.REMOVED;
  const leagueBan = await leagueBanFor(prisma, user.id, season?.id ?? null);
  const seasonRegistrationClosed = !!registrationSeasonClosedError(
    season?.status ?? "",
  );
  // Post-signups, PLAYER stays available only to those already registered as
  // one, withdrawn included (matches registrationGate — standins can't upgrade
  // mid-season), and not to a withdrawn player while the auction runs. When
  // it isn't, the form has no choice to show: it registers a standin.
  const signupChoice = {
    seasonStatus: season?.status ?? "",
    draftStatus: draft?.status,
    existing: reg ? { type: reg.type, status: reg.status } : null,
  };
  const playerLocked = !fullPlayerChoiceOpen(signupChoice);
  // A withdrawn full player can't return at all while the auction runs.
  const rejoinPaused = rejoinPausedByDraft(signupChoice);
  const myRoles = parseRoles(form?.roles);
  const myDraftReadiness = reg
    ? draftReadiness(reg, season?.draftRevision ?? 0)
    : DRAFT_READINESS.AWAITING;

  // The draft time printed on the signup card, posted back with any join so
  // saveRegistration can count the join as confirming it (only if the
  // season still has exactly this schedule when it saves).
  const seenDraftFields =
    season?.draftAt && draftConfirmationOpen
      ? {
          seenDraftSeasonId: season.id,
          seenDraftRevision: String(season.draftRevision),
          seenDraftAtTs: String(season.draftAt.getTime()),
        }
      : undefined;
  // A returning player (a signup from an earlier season, none in this one)
  // gets a one-tap join of last season's answers, run through the same
  // saveRegistration as the form. Null when that can't be offered honestly
  // (the medal or last season's MMR is over the ceiling): the form says why.
  const returningPlan =
    season &&
    !reg &&
    previous &&
    !medalBlocked &&
    !smurfBlocked &&
    approvedMmr === null
      ? returningJoinPlan({
          seasonName: season.name,
          previous,
          rankTier: dbUser?.rankTier ?? null,
          playerChoiceOpen: !playerLocked,
        })
      : null;
  // The form's Participation default. A returning standin is NOT pre-set to
  // Standin from last season: neither tile is ticked and the form asks.
  const typeDefault: string | null = reg
    ? reg.type
    : previous?.type === REGISTRATION_TYPE.STANDIN
      ? null
      : REGISTRATION_TYPE.PLAYER;
  // Someone who can press Join as a full player right now: that submit also
  // confirms the draft time printed above the form (saveRegistration).
  const joinConfirmsDraft =
    !(isRegistered && reg?.type === REGISTRATION_TYPE.PLAYER) &&
    !playerLocked &&
    !registrationRemoved &&
    !seasonRegistrationClosed &&
    !rejoinPaused;
  const needsDraftConfirmation = !!(
    season?.draftAt &&
    draftConfirmationOpen &&
    isRegistered &&
    reg?.type === REGISTRATION_TYPE.PLAYER &&
    myDraftReadiness !== DRAFT_READINESS.READY
  );
  // What is still left to do, derived fresh on every render (never a stored
  // flag). Signed up in a season that still takes changes: listed under the
  // signup form, where the player just pressed the button. Everyone else can
  // only have the match-data step, shown as one line at the top.
  const signupLive = isRegistered && !seasonRegistrationClosed;
  const stepFacts = {
    signedUp: signupLive,
    draftConfirmation: needsDraftConfirmation
      ? myDraftReadiness === DRAFT_READINESS.STALE
        ? ("changed" as const)
        : ("needed" as const)
      : ("none" as const),
    isCaptain,
    discordLinked: !!dbUser?.discordId,
    discordHandle: !!dbUser?.discordName,
    discordLinkable: !!(
      process.env.DISCORD_CLIENT_ID && process.env.DISCORD_CLIENT_SECRET
    ),
    matchDataPrivate: dbUser?.fhUnavailable === true,
  };
  // ONE live member lookup, shared by the next-steps list and the Discord
  // card, so a cold visit costs Discord a single request. Never awaited here:
  // both readers sit behind their own <Suspense>.
  const guildCfg = getGuildConfig();
  const memberInfo: Promise<GuildMemberInfo> =
    dbUser?.discordId && guildCfg
      ? fetchGuildMember(dbUser.discordId, guildCfg)
      : Promise.resolve(null);
  // Discord before a new signup (signup-discord.ts): a player the rule
  // judges sees the steps to join (Steam, Discord, their signup), from the
  // facts saveRegistration judges, and the form only once Discord is done.
  // Unlinked is known here; a linked player's membership waits on the lookup
  // above (behind <Suspense>), and an unknown answer counts as done, as the
  // action accepts it. Without a bot the link is all there is to check.
  const signupPolicy = signupDiscordPolicy();
  const signupGate = accountSignupGate({
    hasSeason: !!season,
    registrationClosed: seasonRegistrationClosed,
    rejoinPaused,
    judged: signupDiscordJudged(reg?.status),
    linked: !!dbUser?.discordId,
    policy: signupPolicy,
  });
  const checklistInput: ChecklistInput = {
    steamName: dbUser?.name ?? user.name,
    // The consent carries guilds.join exactly when the Discord card's does.
    oneClick: signupPolicy.linkRequired && discordMutationsAllowed() && !!guildCfg,
    hasInvite: !!DISCORD_INVITE_URL,
    handle: dbUser?.discordName || null,
    callback: discordParam ?? null,
  };
  // Share the exact seat and current-kickoff checks from Away dates.
  // Start this as we hand off to Suspense, after the page's blocking reads.
  const away = listAwayFixtures(user.id, nowMs);

  // Someone here to join gets the steps and the form alone (Tim, 2026-12-28);
  // the page becomes their Settings once they're in, and until then the
  // account cards wait in one fold at the end.
  const joining =
    signupsOpen && !isRegistered && !isRostered && !registrationRemoved;

  return (
    <div className="space-y-5">
      <SectionHashReveal ids={["profile-away", "profile-signup", "profile-discord", "profile-streaming", "profile-obs", "profile-dota"]} openNested="marked" />
      {joining ? null : <AccountTabs active="account" />}
      <header>
      <div className="flex flex-wrap items-center justify-between gap-x-5">
        <h1 className="font-display text-3xl font-semibold [overflow-wrap:anywhere]">
          {joining && season ? `Join ${season.name}` : "Settings"}
        </h1>
        {season && <TeamRoomLinks userId={user.id} seasonId={season.id} />}
      </div>
      {/* Jumps within this page; the tabs above the title leave it. */}
      {joining ? null : <nav aria-label="Account sections" className="flex flex-wrap gap-x-4 text-sm">
        <SectionLink className={textLink("inline-flex min-h-11 items-center")} id="profile-signup">{isRostered ? "My team" : "Signup"}</SectionLink>
        <SectionLink className={textLink("inline-flex min-h-11 items-center")} id="profile-discord">Discord</SectionLink>
        {twitchConfigured() ? (
          <SectionLink className={textLink("inline-flex min-h-11 items-center")} id="profile-streaming">Streaming</SectionLink>
        ) : null}
        <SectionLink className={textLink("inline-flex min-h-11 items-center")} id="profile-dota">Steam &amp; Dota</SectionLink>
      </nav>}
      </header>
      {signupLive ? null : (
        <AccountNextStepBanner
          step={accountNextSteps({ ...stepFacts, membership: null })[0]}
        />
      )}

      {/* Two columns from lg: the season (signup, away dates) on the left and
          the accounts it relies on (Discord, Steam and Dota) in a rail. The
          one narrow column this used to be left two thirds of a desktop
          screen empty and ran about 2,000px. Phones keep the same order. */}
      <div
        className={
          joining
            ? "mx-auto max-w-2xl space-y-6"
            : "grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_24rem] lg:items-start"
        }
      >
      <div className="min-w-0 space-y-6">
      <MedalApprovalCard view={medalView} signedUp={isRegistered} />
      <section id="profile-signup" className="scroll-mt-24">
      {!season ? (
        // Between seasons: a cancelled season, or an admin reactivating an old
        // one. Say where the next signup window will be announced. The Discord
        // card (below on phones, beside on desktops) carries the join and link
        // buttons, so this card doesn't add a second one.
        <Card>
          <CardBody className="space-y-2 text-center text-muted">
            <p>No season is open for signups right now.</p>
            {DISCORD_INVITE_URL ? (
              <p>
                The next season&apos;s signups are announced in the league
                Discord. Join it or link your account in the Discord card.
              </p>
            ) : (
              <p>
                The next season&apos;s signups are announced in{" "}
                <Link href="/news" className={textLink()}>
                  League news
                </Link>
                .
              </p>
            )}
            <SignupAlert userId={user.id} />
          </CardBody>
        </Card>
      ) : (
        <Card>
          <CardHeader
            headingLevel={2}
            title={
              joining
                ? "Your signup"
                : signupLive && signupsOpen
                  ? `You're in · ${season.name}`
                  : `Signup · ${season.name}`
            }
            subtitle={
              leagueBan
                ? "You can't sign up while you're banned from the league."
                : registrationRemoved
                ? "An admin removed this signup. Only a league admin can reinstate it."
                : seasonRegistrationClosed
                  ? isRegistered
                    ? "The season is complete. Your signup is now read-only."
                    : "The season is complete, so registrations are closed."
                  : isRegistered
                    ? `You're currently ${reg?.type === "STANDIN" ? "a standin" : "signed up to play"}.`
                    : reg?.status === REGISTRATION_STATUS.WITHDRAWN
                      ? rejoinPaused
                        ? "You withdrew from this season."
                        : "You withdrew from this season. You can rejoin below."
                      : signupsOpen
                      ? "One form. You can change your answers after you join."
                      : "Player signups are closed, but you can still register as a standin."
            }
            action={
              leagueBan ? (
                <Badge tone="danger">Banned</Badge>
              ) : registrationRemoved ? (
                <Badge tone="danger">Removed</Badge>
              ) : seasonRegistrationClosed && isRegistered ? (
                <Badge>Closed</Badge>
              ) : isRegistered ? (
                <Badge tone={reg?.type === "STANDIN" ? "info" : "success"}>
                  {reg?.type === "STANDIN" ? "Standin" : "Playing"}
                </Badge>
              ) : null
            }
          />
          <CardBody className="space-y-5">
            {/* Player signups are closed and they have no place this season:
                what they are waiting for is the next one. */}
            {!signupsOpen && !isRegistered && !isRostered && !registrationRemoved && !leagueBan ? (
              <SignupAlert userId={user.id} />
            ) : null}
            {season.draftAt && draftConfirmationOpen ? (
              <p className="text-sm text-muted">
                🗓️ Draft night:{" "}
                <strong className="text-fg">
                  <LocalTime
                    ts={season.draftAt.getTime()}
                    variant="full"
                    initial={formatLeagueMatchTime(season.draftAt, "full")}
                  />
                </strong>
                <Countdown
                  targetMs={season.draftAt.getTime()}
                  eventLabel="Draft"
                  passedLabel={DRAFT_PASSED_LABEL}
                />
                {joinConfirmsDraft ? (
                  <span className="mt-0.5 block text-xs">
                    Joining as a full player confirms you&apos;ve seen this
                    time and plan to be there.
                  </span>
                ) : null}
              </p>
            ) : null}
            {season.draftAt &&
            draftConfirmationOpen &&
            isRegistered &&
            reg?.type === REGISTRATION_TYPE.PLAYER ? (
              <div
                id="draft-commitment"
                className={
                  myDraftReadiness === DRAFT_READINESS.READY
                    ? "scroll-mt-24 rounded-lg border border-success/35 bg-success/10 px-4 py-3"
                    : "scroll-mt-24 rounded-lg border border-accent/35 bg-accent/10 px-4 py-3"
                }
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  {/* The CheckinBanner rule: a floor on the copy column so
                      the confirm button WRAPS below it on phones. With only
                      `min-w-0 flex-1` (basis 0) the row never wrapped and
                      the copy shrank to one word per line (58px at 390px).
                      min() keeps the floor from overflowing a 320px screen. */}
                  <div className="min-w-[min(14rem,100%)] flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-medium text-fg">Draft commitment</h3>
                      {myDraftReadiness === DRAFT_READINESS.READY ? (
                        <Badge tone="success">Ready for draft ✓</Badge>
                      ) : myDraftReadiness === DRAFT_READINESS.STALE ? (
                        <Badge tone="accent">Reconfirmation required</Badge>
                      ) : (
                        <Badge tone="accent">Confirmation needed</Badge>
                      )}
                    </div>
                    {myDraftReadiness === DRAFT_READINESS.READY ? (
                      <p className="mt-1 text-sm text-muted">
                        You&apos;ve seen the draft time and confirmed
                        you&apos;re still committed to playing this season.
                        {reg.draftConfirmedAt ? (
                          <>
                            {" "}
                            Confirmed{" "}
                            <LocalTime
                              ts={reg.draftConfirmedAt.getTime()}
                              variant="short"
                              initial={formatLeagueMatchTime(
                                reg.draftConfirmedAt,
                                "short",
                              )}
                            />
                            .
                          </>
                        ) : null}
                      </p>
                    ) : (
                      <>
                        <p className="mt-1 text-sm text-muted">
                          {myDraftReadiness === DRAFT_READINESS.STALE
                            ? "The draft time changed after your last confirmation. Review the current time above and confirm again."
                            : "Confirm that you have seen the draft time above and are still committed to playing this season."}
                        </p>
                        {myDraftReadiness === DRAFT_READINESS.STALE &&
                        reg.draftConfirmedFor ? (
                          <p className="mt-1 text-xs text-muted">
                            Previously confirmed for{" "}
                            <LocalTime
                              ts={reg.draftConfirmedFor.getTime()}
                              variant="full"
                              initial={formatLeagueMatchTime(
                                reg.draftConfirmedFor,
                                "full",
                              )}
                            />
                            .
                          </p>
                        ) : null}
                      </>
                    )}
                  </div>
                  {myDraftReadiness !== DRAFT_READINESS.READY ? (
                    <ActionForm
                      action={confirmDraftReadiness}
                      hidden={{
                        expectedActiveSeasonId: season.id,
                        draftRevision: String(season.draftRevision),
                        draftAtTs: String(season.draftAt.getTime()),
                      }}
                    >
                      <SubmitButton
                        variant={
                          myDraftReadiness === DRAFT_READINESS.STALE
                            ? "accent"
                            : "primary"
                        }
                        size="sm"
                      >
                        {myDraftReadiness === DRAFT_READINESS.STALE
                          ? "Confirm updated draft time"
                          : "Confirm I’m ready for draft"}
                      </SubmitButton>
                    </ActionForm>
                  ) : null}
                </div>
                <p className="mt-2 text-xs text-muted">
                  If your plans change later, withdraw your signup below or
                  message an admin.
                </p>
              </div>
            ) : null}
            {member ? (
              <Link
                href={`/teams/${member.team.id}`}
                className="flex items-center gap-3 rounded-lg border border-line bg-surface-2/40 px-3 py-2.5 transition-colors hover:border-muted/60"
              >
                <TeamCrest
                  name={member.team.name}
                  seed={member.team.id}
                  logoUrl={member.team.logoUrl}
                  size={40}
                />
                <div className="min-w-0">
                  <div className="text-xs uppercase tracking-wide text-muted">
                    Your team
                  </div>
                  {/* Two lines before a cut: beside "Drafted for $N" one
                      line showed only the start of the name. */}
                  <div className="line-clamp-2 font-medium [overflow-wrap:anywhere]">
                    {member.team.name}
                  </div>
                </div>
                <div className="ml-auto shrink-0">
                  {member.isCaptain ? (
                    <Badge tone="accent">Captain</Badge>
                  ) : (
                    <span className="text-sm text-muted">
                      Drafted for{" "}
                      <span className="font-semibold text-fg">
                        ${member.price}
                      </span>
                    </span>
                  )}
                </div>
              </Link>
            ) : null}
            {member && nextTeamMatch ? (
              <Suspense fallback={<p role="status" className="text-sm text-muted">Loading your next match…</p>}>
                <AccountMatch
                  away={away}
                  match={nextTeamMatch}
                  round={matchRoundLabel(
                    nextTeamMatch,
                    playoffRounds.get(nextTeamMatch.seasonId) ?? 0,
                  )}
                  opponent={nextTeamMatch.homeTeamId === member.teamId
                    ? nextTeamMatch.awayTeam.name
                    : nextTeamMatch.homeTeam.name}
                  isCaptain={isCaptain}
                />
              </Suspense>
            ) : null}

            {member && canVolunteer ? (
              <section
                id="playoff-standins"
                aria-labelledby="playoff-standins-title"
                className="scroll-mt-24 space-y-2 rounded-lg border border-accent/40 bg-accent/5 px-3 py-3 text-sm"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <h3 id="playoff-standins-title" className="font-semibold">
                    Playoff standin pool
                  </h3>
                  {member.playoffStandin ? <Badge tone="success">Available</Badge> : null}
                </div>
                <p className="text-muted">
                  {member.playoffStandin
                    ? "Captains can book you for playoff matches. Leaving withdraws your offers and cancels pending requests. Confirmed bookings stay on your schedule."
                    : "Your team is out of the playoffs. You can fill in for teams still competing and keep your place on your original roster."}
                </p>
                <ActionForm
                  action={changePlayoffStandin}
                  hidden={{ memberId: member.id, choice: member.playoffStandin ? "leave" : "join" }}
                >
                  <SubmitButton variant={member.playoffStandin ? "secondary" : "primary"} size="sm">
                    {member.playoffStandin ? "Leave standin pool" : "Join standin pool"}
                  </SubmitButton>
                </ActionForm>
              </section>
            ) : null}

            {/* A booking stays visible even after the player leaves the pool. */}
            {isRegistered && seasonComplete ? (
              // A finished season has nothing left to book: thank the ones
              // who covered, and say nothing to the ones who were never
              // needed.
              coveredMatches > 0 ? (
                <div className="rounded-lg border border-line bg-surface-2/40 px-3 py-2.5">
                  <div className="text-xs uppercase tracking-wide text-muted">
                    Your standin assignments
                  </div>
                  <p className="mt-1 text-sm text-muted">
                    Season over. You covered {coveredMatches}{" "}
                    {coveredMatches === 1 ? "match" : "matches"}. Thanks!
                  </p>
                </div>
              ) : null
            ) : isRegistered &&
              standinAssignments &&
              (reg?.type === "STANDIN" || (canVolunteer && member?.playoffStandin) || standinAssignments.length > 0) ? (
              // The games themselves (check-in, "can't make it") are on the
              // Standins page, the one place standins are coordinated; this
              // says how many and links there.
              <div className="rounded-lg border border-line bg-surface-2/40 px-3 py-2.5">
                <div className="text-xs uppercase tracking-wide text-muted">
                  Your standin games
                </div>
                <p className="mt-1 text-sm text-muted">
                  {standinAssignments.length === 0
                    ? "No games booked yet. Games that need a standin are on the Standins page: say you can play, and that team's captain picks from everyone who did. Keep your Discord linked so their ping reaches you."
                    : `You're booked for ${standinAssignments.length} ${
                        standinAssignments.length === 1 ? "game" : "games"
                      }. Check in, or say you can't make it, on the Standins page.`}
                </p>
                <Link
                  href="/standins"
                  className={buttonClasses("secondary", "sm", "mt-2")}
                >
                  Open the Standins page <LinkArrow />
                </Link>
              </div>
            ) : null}

            {leagueBan ? (
              <div
                role="alert"
                className="rounded-lg border border-danger/40 bg-danger/10 px-4 py-3 text-sm"
              >
                <p className="font-medium text-danger-soft [overflow-wrap:anywhere]">
                  {leagueBanRefusal(leagueBan)}
                </p>
                <p className="mt-1 text-muted">
                  Message a league admin or moderator in Discord if you think
                  this is a mistake.
                </p>
              </div>
            ) : registrationRemoved ? (
              <div
                role="alert"
                className="rounded-lg border border-danger/40 bg-danger/10 px-4 py-3 text-sm"
              >
                <p className="font-medium text-danger">
                  You can&apos;t rejoin this season from this form.
                </p>
                <p className="mt-1 text-muted">
                  A league admin removed the signup. Contact an admin in Discord
                  if this was a mistake; they can review and reinstate the same
                  record without losing your answers.
                </p>
              </div>
            ) : seasonRegistrationClosed ? (
              <div className="rounded-lg border border-line bg-surface-2/40 px-4 py-3 text-sm">
                <p className="font-medium text-fg">Registration is closed.</p>
                <p className="mt-1 text-muted">
                  {isRegistered
                    ? "Your final signup details stay attached to this season's history. Your Discord, Steam and Dota settings on this page remain editable."
                    : "This season has finished. Home shows when the next season opens. Your Discord, Steam and Dota settings on this page are ready to carry forward."}
                </p>
              </div>
            ) : rejoinPaused ? (
              <div className="rounded-lg border border-line bg-surface-2/40 px-4 py-3 text-sm">
                <p className="font-medium text-fg">The draft is running.</p>
                <p className="mt-1 text-muted">
                  You withdrew, so you&apos;re not in the pool captains are
                  bidding on. Once the draft finishes you can rejoin here, as a
                  full player or a standin.
                </p>
              </div>
            ) : (
              <>
                {/* The weekly slot is for deciding whether to sign up. Once
                    the player has a fixture listed above (their team's next
                    match, or cover they're booked for), that says when they
                    play instead. */}
                {(member && nextTeamMatch) ||
                (standinAssignments?.length ?? 0) > 0 ? null : (
                  <ScheduleCallout
                    label={
                      pollDecidesNight
                        ? MATCH_NIGHT_POLL_LABEL
                        : seasonMatchNightLabel(season, seasonFixtures)
                    }
                    description={
                      pollDecidesNight ? (
                        <MatchNightPollNote />
                      ) : playerLocked ||
                        (isRegistered && reg?.type === REGISTRATION_TYPE.STANDIN) ? (
                        "Games run weekly. Captains book standins for this night when one of their players can't make it."
                      ) : isRegistered ? (
                        "Games run weekly on this night."
                      ) : undefined
                    }
                  />
                )}
                <SignupDiscordGate
                  gate={signupGate}
                  policy={signupPolicy}
                  checklistInput={checklistInput}
                  memberInfo={memberInfo}
                >
                {returningPlan && previous ? (
                  <ReturningJoinCard
                    plan={returningPlan}
                    seasonName={previous.season.name}
                    roles={previous.roles}
                    action={saveRegistration}
                    notice={<SignupPublicNotice />}
                    hidden={{
                      ...seenDraftFields,
                      mmr: previous.mmr > 0 ? String(previous.mmr) : "",
                      favoriteHeroes: previous.favoriteHeroes,
                      about: aboutText(previous),
                      ...(previous.wantsCaptain &&
                      previous.type === REGISTRATION_TYPE.PLAYER
                        ? { wantsCaptain: "on" }
                        : {}),
                    }}
                  />
                ) : !reg && previous ? (
                  <div className="flex items-start gap-2 rounded-lg border border-info/40 bg-info/10 px-3 py-2 text-xs">
                    <span aria-hidden>↩️</span>
                    <span>
                      Welcome back! We prefilled this from your{" "}
                      <b>{previous.season.name}</b> signup. Update anything
                      that changed, then submit to join.
                    </span>
                  </div>
                ) : null}
                <SavedSignupForm
                  saved={isRegistered || !!returningPlan}
                  label={returningPlan ? "Change answers" : undefined}
                  summary={
                    reg && isRegistered
                      ? signupSummary(reg)
                      : returningPlan
                        ? "Opens the full signup form"
                        : undefined
                  }
                >
                {standinGame && !isRegistered ? (
                  // They came from a game on the Standins page: say what
                  // this signup will also do (saveRegistration reads the
                  // same cookie and puts them on that game's list).
                  <p className="rounded-lg border border-accent/40 bg-accent/10 px-3 py-2 text-sm">
                    <strong>
                      {standinGame.teamName} {standinNeedLabel(standinGame.seats)}
                    </strong>{" "}
                    vs {standinGame.opponentName}
                    {standinGame.scheduledAt ? (
                      <>
                        {" · "}
                        <LocalTime
                          ts={standinGame.scheduledAt.getTime()}
                          variant="short"
                          initial={formatLeagueMatchTime(
                            standinGame.scheduledAt,
                            "short",
                          )}
                        />
                      </>
                    ) : null}
                    . Finish this signup and you&apos;re on their list: their
                    captain picks from everyone who said they can play.
                  </p>
                ) : null}
                <ActionForm
                  action={saveRegistration}
                  trackChanges
                  className="space-y-4"
                  // The draft time printed above this form. Joining the pool
                  // with it counts as confirming it; the server stamps that
                  // only if these still match the season when it saves.
                  hidden={seenDraftFields}
                >
                  {member && season.status === SEASON_STATUS.PLAYOFFS ? (
                    // Volunteering keeps the full-player signup and roster seat.
                    <input type="hidden" name="type" value={reg?.type} />
                  ) : playerLocked ? (
                    /* Only a standin signup is possible here (signups closed,
                       and this viewer was never a full player), so there is
                       no choice to make: no greyed-out Full player tile, no
                       captain box, no draft wording. */
                    <div>
                      <p className="mb-1.5 text-sm font-medium">Participation</p>
                      <input type="hidden" name="type" value="STANDIN" />
                      <div className="rounded-lg border border-accent bg-accent/10 p-3">
                        <span className="block text-sm font-medium">Standin</span>
                        <span className="block text-xs text-muted">
                          Fill in for teams when someone can&apos;t play.
                          Full-player signups are closed for this season.
                        </span>
                      </div>
                    </div>
                  ) : (
                    <fieldset className="group/participation min-w-0">
                      <legend className="mb-1.5 block text-sm font-medium">
                        Participation
                        {typeDefault === null && <span className="ml-2 text-xs text-accent">Choose one</span>}
                      </legend>
                      <div className="grid grid-cols-2 gap-2">
                        <RadioTile
                          name="type"
                          value="PLAYER"
                          defaultChecked={typeDefault === REGISTRATION_TYPE.PLAYER}
                          required={typeDefault === null}
                          title="Full player"
                          desc="Join the draft and play every week."
                        />
                        <RadioTile
                          name="type"
                          value="STANDIN"
                          defaultChecked={typeDefault === REGISTRATION_TYPE.STANDIN}
                          required={typeDefault === null}
                          title="Standin"
                          desc="Fill in when a team needs cover."
                        />
                      </div>
                      {/* Captain volunteering is a signup-phase choice for
                          full players, so it sits with the participation
                          choice and only while signups are open. Afterwards
                          the server keeps the stored answer (a missing box
                          submits nothing). */}
                      {signupsOpen ? (
                        <label className="mt-2 flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-line bg-surface-2/40 px-3 py-2 group-has-[[value=STANDIN]:checked]/participation:hidden">
                          <input
                            type="checkbox"
                            name="wantsCaptain"
                            defaultChecked={form?.wantsCaptain ?? false}
                            className="size-4 shrink-0 accent-[var(--color-accent)]"
                          />
                          <span className="text-sm">
                            <span className="block">
                              I&apos;d like to be considered as a team captain
                            </span>
                            <span className="block text-xs text-muted">
                              Optional for full players.
                            </span>
                          </span>
                        </label>
                      ) : null}
                    </fieldset>
                  )}

                  <div>
                    <label
                      htmlFor="mmr"
                      className="block text-sm font-medium"
                    >
                      Dota 2 MMR
                    </label>
                    {/* The medal first: many players don't know their exact
                        number. The line under the box shows what will be
                        stored as they type (display only; the server still
                        judges the raw claim and clamps it). */}
                    {medalBlocked ? (
                      <p id="mmr-lead" className="mb-1.5 mt-0.5 text-xs text-danger">
                        Your {rankMedalName(dbUser?.rankTier)} medal puts you
                        above {HARD_MMR_CEILING} MMR, so this league can&apos;t
                        take your signup unless an admin approves you (see
                        Over the medal limit).
                      </p>
                    ) : smurfBlocked ? (
                      <p id="mmr-lead" className="mb-1.5 mt-0.5 text-xs text-danger">
                        The smurf check found {smurfSignalPhrase(smurfFound)},
                        so your signup waits for an admin to look at your
                        account (see Smurf check).
                      </p>
                    ) : mmrLead && !mmrBoxLocked ? (
                      <p id="mmr-lead" className="mb-1.5 mt-0.5 text-xs text-muted">
                        {mmrLead}
                      </p>
                    ) : null}
                    {/* A four-digit number: stretched across the wide
                        column the box read like a paragraph field. */}
                    <div className="sm:max-w-sm">
                    <MmrField
                      // Remount when the saved number changes, so the preview
                      // starts from what the server stored.
                      key={String(reg?.mmr ?? "new")}
                      // `|| ""` (not ??): a stored unknown (0) must render
                      // blank, or resubmitting trips the min=1 validation.
                      defaultValue={String(
                        (approvedMmr !== null && !isRegistered
                          ? approvedMmr
                          : form?.mmr) || "",
                      )}
                      rankTier={dbUser?.rankTier ?? null}
                      storedMmr={reg ? reg.mmr : null}
                      frozen={
                        reg?.type === REGISTRATION_TYPE.PLAYER &&
                        reg.status === REGISTRATION_STATUS.ACTIVE &&
                        auctionRunning(draft?.status)
                      }
                      locked={mmrBoxLocked}
                      lockedHint={
                        approvedMmr !== null && !mmrLocked
                          ? approvedMedalLine(
                              isRegistered && reg ? reg.mmr : approvedMmr,
                              approvalReasonNow,
                            )
                          : undefined
                      }
                      describedBy={
                        medalBlocked || smurfBlocked || (mmrLead && !mmrBoxLocked)
                          ? "mmr-lead"
                          : undefined
                      }
                    />
                    </div>
                    {/* An approved player's box says what applies to them. */}
                    {approvedMmr === null ? (
                      <p className="mt-1 text-xs text-muted">
                        {mmrRulesLine(season.maxMmr)}
                      </p>
                    ) : null}
                  </div>

                  {/* Out of the optional disclosure: one tap each, and the
                      pool, the home page's role mix and the admin's "blank
                      signup" check all read them. Still never required. */}
                  <fieldset>
                    <legend className="mb-1.5 block text-sm font-medium">
                      Preferred roles
                    </legend>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
                      {DOTA_ROLES.map((r) => (
                        <label
                          key={r.key}
                          className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-line bg-surface-2/40 px-2 py-1.5 text-sm has-[:checked]:border-accent has-[:checked]:bg-accent/10"
                        >
                          <input
                            type="checkbox"
                            name="roles"
                            value={r.key}
                            defaultChecked={myRoles.includes(r.key)}
                            className="size-4 shrink-0 accent-[var(--color-accent)]"
                          />
                          <span className="leading-tight">
                            {r.label}{" "}
                            <span className="block text-xs text-muted">
                              ({r.short})
                            </span>
                          </span>
                        </label>
                      ))}
                    </div>
                    <p className="mt-1 text-xs text-muted">
                      Optional. Tick every position you&apos;re happy to play.
                    </p>
                  </fieldset>

                  {/* Padding on the summary, not the box: a 44px summary
                      inside p-3 left an empty band under the closed label. */}
                  <details className="rounded-lg border border-line px-3">
                    <summary className="min-h-11 cursor-pointer py-2.5 text-sm font-medium">Optional scouting profile</summary>
                    <div className="space-y-5 pb-3 pt-2">
                  <div>
                    <p className="mb-1.5 block text-sm font-medium">
                      Favorite heroes
                    </p>
                    <HeroPicker
                      name="favoriteHeroes"
                      defaultValue={form?.favoriteHeroes}
                      suggestions={favoriteHeroSuggestions(
                        form?.favoriteHeroes,
                        dbUser?.pubStats,
                      )}
                    />
                    <p className="mt-1 text-xs text-muted">
                      Pick the heroes you&apos;re known for.
                    </p>
                  </div>

                  {/* One box where there used to be two near-identical ones
                      (goals, and a note for captains). An older signup's two
                      answers show here joined, so nothing is lost. */}
                  <div>
                    <label
                      htmlFor="about"
                      className="mb-1.5 block text-sm font-medium"
                    >
                      About you (public, shown to captains)
                    </label>
                    <textarea
                      id="about"
                      name="about"
                      rows={4}
                      maxLength={ABOUT_MAX_LENGTH}
                      defaultValue={form ? aboutText(form) : ""}
                      placeholder="How you play, what you're working on, what you want from the league…"
                      className="w-full rounded-lg border border-line bg-surface-2/50 px-3 py-2 text-base outline-none focus:border-accent/60 sm:text-sm"
                    />
                  </div>

                    </div>
                  </details>

                  {/* Beside the button that agrees to it. The one-tap card
                      above already says it. */}
                  {returningPlan ? null : <SignupPublicNotice />}
                  <div className="flex flex-col gap-x-4 gap-y-2 border-t border-line-soft pt-2 sm:flex-row-reverse sm:items-start">
                    <div className="min-w-0 flex-1">
                      <SignupReview />
                    </div>
                    <SubmitButton className="min-h-11">
                      {isRegistered
                        ? "Update signup"
                        : playerLocked
                          ? standinGame
                            ? "Register and say I can play"
                            : "Register as a standin"
                          : "Join the season"}
                    </SubmitButton>
                  </div>
                </ActionForm>
                </SavedSignupForm>
                </SignupDiscordGate>

                {signupLive ? (
                  <Suspense
                    fallback={
                      <SignupNextSteps
                        steps={accountNextSteps({
                          ...stepFacts,
                          membership: null,
                        })}
                      />
                    }
                  >
                    <LiveSignupNextSteps
                      facts={stepFacts}
                      memberInfo={memberInfo}
                    />
                  </Suspense>
                ) : null}

                {/* The invite ask lived only in Home's hero panel, so a player
                    who joined here, with no steps left, never saw it. New
                    signups are the league's best recruiters. */}
                {isRegistered && signupsOpen ? (
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-surface-2/40 px-3 py-3 text-sm">
                    <p className="min-w-[min(14rem,100%)] flex-1 text-muted">
                      <span className="font-medium text-fg">
                        Know anyone who&apos;d fit?
                      </span>{" "}
                      Every few more players is another team, the link
                      unfurls with the details in Discord, and a new player
                      who signs up through it is announced as invited by you.
                    </p>
                    <InviteLink refId={user.id} />
                  </div>
                ) : null}

                {isRegistered ? (
                  <div className="mt-4 border-t border-line pt-4">
                    {isRostered || isCaptain ? (
                      <p className="text-xs text-muted">
                        {isCaptain ? (
                          <>
                            You captain <b>{member?.team.name}</b>. Ask an
                            admin to replace you before you can withdraw.
                          </>
                        ) : (
                          <>
                            You&apos;re on <b>{member?.team.name}</b>&apos;s
                            roster — ask an admin to release you before
                            withdrawing.
                          </>
                        )}
                      </p>
                    ) : (
                      <ActionForm action={leaveLeague}>
                        <SubmitButton
                          variant="ghost"
                          size="sm"
                          confirm={withdrawConfirmText({
                            type: reg?.type ?? REGISTRATION_TYPE.PLAYER,
                            seasonStatus: season.status,
                            draftStatus: draft?.status,
                          })}
                        >
                          Withdraw from this season
                        </SubmitButton>
                      </ActionForm>
                    )}
                  </div>
                ) : null}
              </>
            )}
          </CardBody>
        </Card>
      )}
      </section>

      <Suspense fallback={null}>
        <AwayDatesSection away={away} />
      </Suspense>
      </div>

      <SettingsRail folded={joining}>
      <Suspense fallback={<section id="profile-discord" className="scroll-mt-24"><Card><CardBody><p role="status">Checking your Discord…</p></CardBody></Card></section>}>
        <ProfileDiscordSection dbUser={dbUser} discordParam={discordParam} isCaptain={isCaptain} signupOwnsDiscord={signupGate !== "none"} guildCfg={guildCfg} memberInfo={memberInfo} />
      </Suspense>

      {twitchConfigured() ? (
        <Suspense fallback={null}>
          <ProfileStreamingSection userId={user.id} discordId={dbUser?.discordId ?? null} twitchParam={singleSearchParam(twitchRaw) ?? null} memberInfo={memberInfo} />
        </Suspense>
      ) : null}

      <SteamDotaCard
        userId={user.id}
        name={dbUser?.name ?? user.name}
        avatar={dbUser ? dbUser.avatar : user.avatar}
        isAdmin={user.role === "ADMIN"}
        steamUrl={
          // A player whose Steam profile URL was never fetched still has a
          // Steam id; "#" opened a blank tab.
          dbUser?.profileUrl ||
          `https://steamcommunity.com/profiles/${encodeURIComponent(user.steamId)}`
        }
        effectiveId={
          dbUser
            ? effectiveDotaAccountId(dbUser)
            : steamIdToAccountId(user.steamId)
        }
        steamAccountId={steamIdToAccountId(user.steamId)}
        override={dbUser ? storedDotaAccountId(dbUser) : null}
        rankTier={dbUser?.rankTier ?? null}
        fhUnavailable={dbUser?.fhUnavailable ?? null}
      />
      </SettingsRail>
      </div>
    </div>
  );
}

/**
 * The accounts the season relies on: a rail beside the signup, or, while the
 * player is still joining, one fold under it with the other settings pages.
 */
function SettingsRail({ folded, children }: { folded: boolean; children: ReactNode }) {
  if (!folded) return <div className="min-w-0 space-y-6">{children}</div>;
  return (
    <details className="group rounded-[var(--radius)] border border-line bg-surface/40">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 py-2 text-sm font-medium hover:bg-surface-2/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 [&::-webkit-details-marker]:hidden">
        <span>
          Settings
          <span className="ml-2 text-xs font-normal text-muted">Discord, Steam and Dota, alerts</span>
        </span>
        <FoldChevron className="text-muted group-open:rotate-180" />
      </summary>
      <div className="space-y-6 border-t border-line p-3 sm:p-4">
        <AccountTabs active="account" />
        {children}
      </div>
    </details>
  );
}

type AwayList = ReturnType<typeof listAwayFixtures>;

async function AccountMatch({
  away, match, round, opponent, isCaptain,
}: {
  away: AwayList;
  match: { id: string; seasonId: string; status: string; scheduledAt: Date | null; scheduleRevision: number };
  round: string;
  opponent: string;
  isCaptain: boolean;
}) {
  const matches = await away;
  // A covered seat, stale kickoff, live series or missing time still has
  // a match page. Only offer the pre-game check-in for an active roster seat.
  const seat = matches?.seasonId === match.seasonId && matches.fixtures.find(
    item => !item.standin && item.matchId === match.id &&
      item.scheduleRevision === match.scheduleRevision &&
      item.kickoffMs === match.scheduledAt?.getTime(),
  );
  const href = `/matches/${match.id}`;
  const when = match.scheduledAt && formatLeagueMatchTime(match.scheduledAt, "full");
  if (seat && match.status === MATCH_STATUS.SCHEDULED) {
    return (
      <CheckinBanner
        variant="panel"
        matchId={match.id}
        scheduleRevision={seat.scheduleRevision}
        eyebrow={`Your next match · ${round}`}
        heading={`vs ${opponent}`}
        when={when}
        whenTs={seat.kickoffMs}
        myRsvp={seat.rsvp}
        viewerIsCaptain={isCaptain}
        detailsHref={href}
      />
    );
  }
  return (
    <Link href={href} className="flex items-center gap-3 rounded-lg border border-line bg-surface-2/40 px-3 py-2.5 hover:border-muted/60">
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-xs uppercase tracking-wide text-info">
          {match.status === MATCH_STATUS.LIVE ? "Live now" : "Your next match"} · {round}
        </p>
        <p className="text-sm font-medium [overflow-wrap:anywhere]">vs {opponent}</p>
        <p className="text-xs text-muted">
          {match.scheduledAt && when ? (
            <LocalTime ts={match.scheduledAt.getTime()} variant="full" initial={when} />
          ) : "Time TBD"}
        </p>
      </div>
      <LinkArrow />
    </Link>
  );
}

/**
 * "I'm away": only for a viewer with at least one upcoming fixture they can
 * check in for, judged by the same seat rules the save uses. Streamed, so the
 * roster and cover lookups never hold up the rest of the profile.
 */
async function AwayDatesSection({ away: upcoming }: { away: AwayList }) {
  const away = await upcoming;
  if (!away) return null;
  return (
    <AwayDatesCard
      seasonId={away.seasonId}
      fixtures={away.fixtures.map((f) => ({
        ...f,
        whenLabel: formatLeagueMatchTime(new Date(f.kickoffMs), "short"),
      }))}
    />
  );
}

type ChecklistInput = Omit<Parameters<typeof signupChecklist>[0], "discord">;

/**
 * The steps to join, then the signup form, while the Discord rule applies.
 * Two fixed slots, the steps and then the form, in every state: the form
 * must keep its place in the tree when a first signup turns the steps off,
 * or React remounts it and the open editor and its "Saved" collapse (the
 * SavedSignupForm rule). "link" (unlinked) and "linked" (no bot to ask) are
 * known without Discord; "membership" waits on the page's one member lookup,
 * showing Discord as checking meanwhile and never the form: a form swapped
 * out under a player who had started typing would lose their answers.
 */
function SignupDiscordGate({
  gate,
  policy,
  checklistInput,
  memberInfo,
  children,
}: {
  gate: SignupGate;
  policy: SignupDiscordPolicy;
  checklistInput: ChecklistInput;
  memberInfo: Promise<GuildMemberInfo>;
  children: ReactNode;
}) {
  return (
    <>
      <SignupChecklistSlot
        gate={gate}
        policy={policy}
        checklistInput={checklistInput}
        memberInfo={memberInfo}
      />
      <Suspense fallback={null}>
        <SignupFormSlot gate={gate} policy={policy} memberInfo={memberInfo}>
          {children}
        </SignupFormSlot>
      </Suspense>
    </>
  );
}

function SignupChecklistSlot({
  gate,
  policy,
  checklistInput,
  memberInfo,
}: {
  gate: SignupGate;
  policy: SignupDiscordPolicy;
  checklistInput: ChecklistInput;
  memberInfo: Promise<GuildMemberInfo>;
}) {
  if (gate === "none") return null;
  const note = discordLinkNote(checklistInput.callback ?? undefined, null);
  if (gate === "link" || gate === "linked") {
    return (
      <SignupChecklist
        steps={signupChecklist({
          ...checklistInput,
          discord:
            gate === "link"
              ? { status: "blocked", blocker: "link" }
              : { status: "done", inServer: false },
        })}
        note={note}
      />
    );
  }
  return (
    <Suspense
      fallback={
        <SignupChecklist
          steps={signupChecklist({
            ...checklistInput,
            discord: { status: "checking" },
          })}
        />
      }
    >
      <MembershipChecklist
        policy={policy}
        checklistInput={checklistInput}
        memberInfo={memberInfo}
      />
    </Suspense>
  );
}

async function MembershipChecklist({
  policy,
  checklistInput,
  memberInfo,
}: {
  policy: SignupDiscordPolicy;
  checklistInput: ChecklistInput;
  memberInfo: Promise<GuildMemberInfo>;
}) {
  const info = await memberInfo;
  const membership = info === null ? null : info.membership;
  const blocker = signupDiscordBlocker({ policy, linked: true, membership });
  return (
    <SignupChecklist
      steps={signupChecklist({
        ...checklistInput,
        discord: blocker
          ? { status: "blocked", blocker }
          : { status: "done", inServer: membership === "member" },
      })}
      note={discordLinkNote(checklistInput.callback ?? undefined, membership)}
    />
  );
}

/** The form's slot: shown once the Discord step is done, from the same rule. */
async function SignupFormSlot({
  gate,
  policy,
  memberInfo,
  children,
}: {
  gate: SignupGate;
  policy: SignupDiscordPolicy;
  memberInfo: Promise<GuildMemberInfo>;
  children: ReactNode;
}) {
  if (gate === "link") return null;
  if (gate === "membership") {
    const info = await memberInfo;
    const blocker = signupDiscordBlocker({
      policy,
      linked: true,
      membership: info === null ? null : info.membership,
    });
    if (blocker) return null;
  }
  return <>{children}</>;
}

/**
 * The next-steps list once Discord has answered. The fallback above renders
 * the same list without the membership steps, so an unknown or slow answer
 * simply leaves them out: never "not in the server" on a guess.
 */
async function LiveSignupNextSteps({
  facts,
  memberInfo,
}: {
  facts: Omit<AccountStepInput, "membership">;
  memberInfo: Promise<GuildMemberInfo>;
}) {
  const info = await memberInfo;
  return (
    <SignupNextSteps
      steps={accountNextSteps({
        ...facts,
        membership: info === null ? null : info.membership,
      })}
    />
  );
}

async function ProfileDiscordSection({ dbUser, discordParam, isCaptain, signupOwnsDiscord, guildCfg, memberInfo: memberInfoPromise }: {
  dbUser: User | null;
  discordParam?: string;
  isCaptain: boolean;
  /** The steps to join hold this player's Discord buttons and callback note. */
  signupOwnsDiscord: boolean;
  guildCfg: GuildConfig | null;
  /** The page's one live member lookup (null without a link or a bot). */
  memberInfo: Promise<GuildMemberInfo>;
}) {
  // Server component, so we can check the OAuth app config directly and only
  // offer "Link Discord" when clicking it can actually work.
  const discordLinkAvailable = !!(
    process.env.DISCORD_CLIENT_ID && process.env.DISCORD_CLIENT_SECRET
  );
  // With a bot + server configured the OAuth consent also carries
  // `guilds.join`, so linking adds them to the server in the same click. The
  // copy has to match what the consent screen actually asks for.
  const discordWritesEnabled = discordMutationsAllowed();
  const discordAutoJoins = discordWritesEnabled && !!guildCfg;

  const [memberInfo, pingCfg] = await Promise.all([
    memberInfoPromise,
    dbUser?.discordId && discordWritesEnabled ? getRoleConfig() : null,
  ]);
  // ONE live member lookup answers both questions this page has about the
  // linked account: is the player actually IN the league's server (linking
  // proves ownership of the handle; only membership makes them reachable), and
  // do they hold the ping role. `membership` null = we can't tell — no bot
  // configured, or Discord didn't answer — and null renders as the plain
  // "Linked ✓" card, never as "not in the server": telling a player they left
  // a server they're sitting in reads as broken (the hasPingRole rule).
  const membership = memberInfo === null ? null : memberInfo.membership;
  if (dbUser?.discordId && guildCfg) {
    // Keep the dashboard's memoised join nag in step with what this page is
    // about to render — the player mid-fix is exactly who would notice the
    // two surfaces disagreeing for a memo window.
    primeMembershipMemo(dbUser.discordId, membership);
  }
  // Inhouse ping opt-in. `on: null` = we genuinely don't know (Discord slow,
  // or the player isn't in the server) — rendered as unknown rather than "off",
  // because showing an unticked box to someone already opted in makes them
  // click it and change nothing, which reads as broken.
  const pingOptIn = {
    available: !!pingCfg,
    on: pingCfg
      ? memberInfo && memberInfo.membership !== "not-member"
        ? memberInfo.roles.includes(pingCfg.roleId)
        : null
      : false,
  };
  // The league coordinates on Discord — this is how captains reach their
  // roster for scheduling, check-ins, and standin scrambles. One card: its
  // badge and main button follow the state, the invite stays beside any
  // one-click join, and the typed handle is the fallback.
  return (
    <section id="profile-discord" className="scroll-mt-24">
      <AccountDiscordCard
        discordId={dbUser?.discordId ?? null}
        discordName={dbUser?.discordName || null}
        membership={membership}
        param={discordParam}
        linkAvailable={discordLinkAvailable}
        autoJoins={discordAutoJoins}
        isCaptain={isCaptain}
        signupOwnsDiscord={signupOwnsDiscord}
        pingOptIn={pingOptIn}
        unlinkAction={unlinkDiscord}
        saveHandleAction={updateDiscordName}
        pingAction={setInhousePingOptIn}
      />
    </section>
  );
}

/**
 * Live stream alerts (docs/features/discord.md#live-streams): Connect Twitch
 * and the Live Pings opt-in. Shown only where the league has a Twitch app.
 * The Live Pings state reads the page's one member lookup, unknown as unknown.
 */
async function ProfileStreamingSection({ userId, discordId, twitchParam, memberInfo: memberInfoPromise }: {
  userId: string;
  discordId: string | null;
  twitchParam: string | null;
  memberInfo: Promise<GuildMemberInfo>;
}) {
  const [channel, liveCfg, memberInfo] = await Promise.all([
    loadMyStreamChannel(userId),
    getLivePingRoleConfig(),
    memberInfoPromise,
  ]);
  const livePing = {
    available: !!liveCfg && !!discordId,
    needsLink: !!liveCfg && !discordId,
    on: liveCfg
      ? memberInfo && memberInfo.membership !== "not-member"
        ? memberInfo.roles.includes(liveCfg.roleId)
        : null
      : false,
  };
  return (
    <section id="profile-streaming" className="scroll-mt-24">
      <AccountStreamingCard
        channel={channel}
        param={twitchParam}
        livePing={livePing}
        disconnectAction={disconnectTwitch}
        pingAction={setLivePingOptIn}
      />
    </section>
  );
}

/**
 * The one line that says what joining makes public. Said once, in neutral
 * colours: the accent box this used to be looked exactly like the
 * "Confirmation needed" box, and each field then repeated "shown publicly".
 * Rendered wherever a Join button is, since joining is the consent.
 */
function SignupPublicNotice() {
  return (
    <p className="rounded-lg border border-line bg-surface-2/40 px-3 py-2 text-xs leading-relaxed text-muted">
      Everything in your signup, and your medal, is public in the player
      pool and on your profile. Your Discord is only shown to league admins and
      players signed up this season. Keep contact, health and availability
      details out of the About you box. Joining lets the league refresh your
      public Steam and Dota data.
    </p>
  );
}

function RadioTile({
  name,
  value,
  title,
  desc,
  defaultChecked,
  required,
}: {
  name: string;
  value: string;
  title: string;
  desc: string;
  defaultChecked?: boolean;
  required?: boolean;
}) {
  return (
    <label className="flex cursor-pointer gap-3 rounded-lg border border-line p-3 transition-colors hover:border-muted/60 has-[:checked]:border-accent has-[:checked]:bg-accent/10">
      <input
        type="radio"
        name={name}
        value={value}
        defaultChecked={defaultChecked}
        required={required}
        className="mt-0.5 size-4 shrink-0 accent-[var(--color-accent)]"
      />
      <span>
        <span className="block text-sm font-medium">{title}</span>
        <span className="block text-xs text-muted">{desc}</span>
      </span>
    </label>
  );
}

const PUBLIC_MATCH_DATA_PATH =
  "Settings → Options → Advanced → Social → Expose Public Match Data";

/**
 * Steam and Dota in one short card: who you are, your medal, the three
 * outside profiles and one refresh button. Steam already refreshes the name
 * and avatar on every sign-in, so the long ids and the per-provider buttons
 * were noise; the match-data how-to shows only when it is the likely fix
 * (data private, or no medal yet).
 */
function SteamDotaCard({
  userId,
  name,
  avatar,
  isAdmin,
  steamUrl,
  effectiveId,
  steamAccountId,
  override,
  rankTier,
  fhUnavailable,
}: {
  userId: string;
  name: string;
  avatar: string | null;
  isAdmin: boolean;
  steamUrl: string;
  effectiveId: number | null;
  steamAccountId: number | null;
  override: number | null;
  rankTier: number | null;
  /** OpenDota fh_unavailable: true = match data private (auto-import blind). */
  fhUnavailable: boolean | null;
}) {
  return (
    <Card id="profile-dota" className="scroll-mt-24">
      <CardHeader
        headingLevel={2}
        title="Steam & Dota"
        subtitle="Your Steam sign-in verifies your Dota account, which your medal, scouting stats and match imports come from. To use another Dota account, sign in with the Steam account that owns it."
      />
      <CardBody className="space-y-3">
        {fhUnavailable === true ? (
          <div
            role="alert"
            className="rounded-lg border border-danger/30 bg-danger/10 p-3 text-sm text-danger-soft"
          >
            <b>Your Dota match data is private.</b> League results can&apos;t
            auto-import your games, and your medal/stats stay invisible. In Dota
            2: <b>{PUBLIC_MATCH_DATA_PATH}</b>, play a game, then press Refresh
            my Steam &amp; Dota info below.
          </div>
        ) : null}
        {/* shrink-0 on the avatar: Avatar sets width/height but no shrink
            floor, and beside the name it rendered 19px wide in its 56px box.
            min-w-0 lets a long Steam name wrap instead of widening the card. */}
        <div className="flex items-center gap-4">
          <Avatar name={name} src={avatar} size={56} className="shrink-0" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-display text-xl font-semibold [overflow-wrap:anywhere]">
                {name}
              </span>
              {isAdmin ? <Badge tone="accent">Admin</Badge> : null}
              {rankTier ? (
                <RankMedal rankTier={rankTier} showLabel />
              ) : (
                <span className="text-xs text-muted">No medal yet</span>
              )}
            </div>
            {/* Stacked TAP_SAFE links need real spacing between them. */}
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-2 text-sm">
              <a
                href={steamUrl}
                target="_blank"
                rel="noreferrer"
                className={textLink()}
              >
                Steam <span aria-hidden>↗</span>
              </a>
              {effectiveId ? (
                <>
                  <a
                    href={`https://www.dotabuff.com/players/${effectiveId}`}
                    target="_blank"
                    rel="noreferrer"
                    className={textLink()}
                  >
                    Dotabuff <span aria-hidden>↗</span>
                  </a>
                  <a
                    href={`https://www.opendota.com/players/${effectiveId}`}
                    target="_blank"
                    rel="noreferrer"
                    className={textLink()}
                  >
                    OpenDota <span aria-hidden>↗</span>
                  </a>
                </>
              ) : null}
            </div>
          </div>
        </div>

        {!effectiveId ? (
          <p className="text-sm text-muted">
            We couldn&apos;t derive a Dota account from this Steam identity.
            Contact a league admin before playing.
          </p>
        ) : null}

        {override != null ? (
          <div className="space-y-2 rounded-lg border border-accent/30 bg-accent/10 p-3 text-sm">
            <p>
              Your Dota account ({override}) is a manual link from an older
              version of the league site and is not ownership-verified. You
              can keep refreshing it, or switch permanently to the account
              verified by your Steam sign-in.
            </p>
            {steamAccountId != null ? (
              <ActionForm action={updateDotaAccount}>
                <SubmitButton variant="secondary" size="sm">
                  Use my verified Steam account
                </SubmitButton>
              </ActionForm>
            ) : null}
          </div>
        ) : null}

        {effectiveId && !rankTier && fhUnavailable !== true ? (
          <p className="text-xs text-muted">
            No medal showing? In Dota 2, turn on{" "}
            <b>{PUBLIC_MATCH_DATA_PATH}</b>, play a game, then refresh.
          </p>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <ActionForm action={refreshMyAccounts}>
            <SubmitButton variant="secondary" size="sm">
              Refresh my Steam &amp; Dota info
            </SubmitButton>
          </ActionForm>
          <Link
            href={`/players/${userId}`}
            className={textLink("whitespace-nowrap text-sm")}
          >
            View my public profile →
          </Link>
        </div>
      </CardBody>
    </Card>
  );
}
