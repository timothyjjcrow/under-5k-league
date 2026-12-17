import { FollowingPreview } from "@/components/follow-links";
import { Suspense, type ReactNode } from "react";
import { DiscordSetupPrompt } from "@/components/discord-setup";
import { AdminStrip } from "@/components/home/admin-strip";
import { CaptainStrip } from "@/components/home/captain-strip";
import { CompleteView, completeHero } from "@/components/home/complete-view";
import { DraftPhaseView, draftHero } from "@/components/home/draft-view";
import {
  DefendingChampionLine,
  DashboardNav,
  Hero,
  LeaguePitch,
  SeasonTimeline,
  type HeroParts,
  type HomeViewer,
} from "@/components/home/hero";
import {
  InhouseStrip,
  loadInhouseQueueLine,
} from "@/components/home/inhouse-strip";
import { InhouseNightBar } from "@/components/inhouse-night";
import { MatchNightPollCard } from "@/components/home/match-night-poll";
import { UpcomingStreams } from "@/components/home/upcoming-streams";
import { StreamDirectory } from "@/components/match-streams";
import { RollCallCard } from "@/components/home/roll-call";
import { LeagueNews, PinnedNotices } from "@/components/home/news";
import { OffseasonView } from "@/components/home/offseason-view";
import {
  SeasonView,
  SeasonViewSkeleton,
  seasonHero,
} from "@/components/home/season-view";
import { SignupsView, signupsHero } from "@/components/home/signups-view";
import { CardSkeleton } from "@/components/ui";
import { getSessionUser } from "@/lib/auth";
import { captainsPageOpen } from "@/lib/captains";
import { resolveChampionPresentation } from "@/lib/champion-presentation";
import { REGISTRATION_STATUS } from "@/lib/constants";
import { inhouseQueueLeadsHome } from "@/lib/home-inhouse";
import { homeMetadata } from "@/lib/link-preview-metadata";
import {
  announcedMatchNight,
  pollCanDecideMatchNight,
  pollDecidesMatchNight,
} from "@/lib/match-night";
import { matchNightPollOpen } from "@/lib/match-night-poll-service";
import { getMatchStreams } from "@/lib/match-stream-service";
import { streamListingCursor } from "@/lib/result-sync-status";
import { parseNextSeasonPlan } from "@/lib/next-season";
import { getDefendingChampion } from "@/lib/official-champion";
import { prisma } from "@/lib/prisma";
import { getSeasonMatches, getSeasonSnapshot } from "@/lib/queries";
import { getActiveSeason } from "@/lib/season";
import {
  draftPhasePresentation,
  phaseSubtitle,
  seasonPhaseLabel,
} from "@/lib/season-copy";
import { getSetting, SETTING_KEYS } from "@/lib/settings";
import {
  canViewAvailabilitySummary,
  hasActiveLeagueParticipation,
} from "@/lib/visibility";

// "Copy invite link" shares this page, so its link preview carries the
// season, its phase and what a visitor can do now.
export function generateMetadata() {
  return homeMetadata();
}

// The roster and stream directory depend on the viewer. The season's
// fixtures, plan and poll can start as soon as the season is known.
async function loadHomeViewer() {
  const user = await getSessionUser();
  const [snapshot, coverage] = await Promise.all([
    getSeasonSnapshot(user?.id),
    getMatchStreams(user?.id),
  ]);
  return { user, snapshot, coverage };
}

async function loadHomeSeason() {
  // Shared with getSeasonSnapshot and the layout for this request.
  const season = await getActiveSeason();
  const showsMatches =
    season?.status === "REGULAR_SEASON" ||
    season?.status === "PLAYOFFS" ||
    season?.status === "COMPLETE";
  const [matches, gamesOnRecord, nextSeasonRaw, defending, pollOpen, latestSeason] =
    await Promise.all([
      // Request-cached so the link preview sees the same fixtures.
      showsMatches ? getSeasonMatches(season.id) : [],
      showsMatches ? prisma.game.count({ where: { match: { seasonId: season.id } } }) : 0,
      season?.status === "COMPLETE" ? getSetting(SETTING_KEYS.NEXT_SEASON_PLAN) : null,
      // The last champion is named through the next draft.
      !season || season.status === "SIGNUPS" || season.status === "DRAFT"
        ? getDefendingChampion(season?.createdAt ?? null)
        : null,
      pollCanDecideMatchNight(season) ? matchNightPollOpen() : false,
      season
        ? null
        : prisma.season.findFirst({
            where: { isActive: false },
            orderBy: { createdAt: "desc" },
            select: { id: true, name: true, status: true },
          }),
    ]);
  return { matches, gamesOnRecord, nextSeasonRaw, defending, pollOpen, latestSeason };
}

/**
 * Home. This file loads the data and picks the phase. The shared hero is
 * src/components/home/hero.tsx; each phase's view file there (offseason,
 * signups, draft, season, complete) fills the hero's slots and draws what is
 * below it.
 */
export default async function Home() {
  const [
    { user, snapshot, coverage },
    { matches, gamesOnRecord, nextSeasonRaw, defending, pollOpen, latestSeason },
    inhouseLine,
  ] = await Promise.all([loadHomeViewer(), loadHomeSeason(), loadInhouseQueueLine()]);
  const { night, nowMs } = inhouseLine;
  // The planned inhouse night's thin bar leads Home in every phase, the
  // offseason too: inhouses don't wait for a season. Rendered inline, not
  // streamed, so it never drops in above a hero that has already painted.
  const nightBar = night ? (
    <InhouseNightBar user={user} night={night} nowMs={nowMs} queued={inhouseLine.queued} />
  ) : null;
  // While anyone is queued, the inhouse queue line follows it there, and its
  // usual place below (the strip after the view, a side-game tile mid-season,
  // the COMPLETE rail's tile) stands down. Inline for the same reason: its
  // counts are already read, so it paints with the hero.
  const inhouseLeads = inhouseQueueLeadsHome(inhouseLine);
  const top =
    nightBar || inhouseLeads || coverage?.streams.length || coverage?.players.length ? (
      <div className="space-y-3">
        {nightBar}
        {inhouseLeads ? <InhouseStrip /> : null}
        {coverage ? <StreamDirectory coverage={coverage} signedIn={!!user} /> : null}
      </div>
    ) : null;

  const following = user && (
    <Suspense fallback={null}>
      <FollowingPreview userId={user.id} />
    </Suspense>
  );

  if (!snapshot) {
    return (
      <>
        {following}
        <OffseasonView
          tvCursor={coverage ? streamListingCursor(coverage) : undefined}
          user={user}
          latestSeason={latestSeason}
          defending={defending}
          top={top}
          inhouseInTop={inhouseLeads}
        />
      </>
    );
  }

  const { season } = snapshot;
  const signedOutSignups = !user && season.status === "SIGNUPS";

  const isActiveReg = snapshot.myReg?.status === "ACTIVE";
  const isRemovedReg = snapshot.myReg?.status === REGISTRATION_STATUS.REMOVED;
  // A rostered player already has a team, whatever their registration row
  // says; asking them to register as a standin would also push their
  // check-in panel out of the hero.
  const isRostered =
    !!user &&
    snapshot.teams.some((team) =>
      team.members.some((member) => member.userId === user.id),
    );
  const viewer: HomeViewer = {
    user,
    isActiveReg,
    isRemovedReg,
    // A designated captain, before the auction: they get one line of their
    // own (see CaptainLine) wherever the hero stands for the draft.
    captaining:
      !!user && snapshot.teams.some((team) => team.captainId === user.id),
    standinRegistrationOpen:
      (season.status === "DRAFT" ||
        season.status === "REGULAR_SEASON" ||
        season.status === "PLAYOFFS") &&
      !isActiveReg &&
      !isRemovedReg &&
      !isRostered,
  };

  const championPresentation = resolveChampionPresentation(season, matches);
  const pollDecidesNight = pollDecidesMatchNight(season, matches, pollOpen);

  // The phase switch: what the phase puts in the hero, and its view below.
  let heroParts: HeroParts = {};
  let view: ReactNode = null;
  switch (season.status) {
    case "SIGNUPS":
      heroParts = signupsHero(snapshot, viewer);
      view = (
        <SignupsView
          snapshot={snapshot}
          loggedIn={!!user}
          matchNightPollOpen={pollDecidesNight}
        />
      );
      break;
    case "DRAFT":
      heroParts = await draftHero(snapshot, viewer);
      view = <DraftPhaseView snapshot={snapshot} viewerId={user?.id} />;
      break;
    case "REGULAR_SEASON":
    case "PLAYOFFS":
      heroParts = seasonHero(
        snapshot,
        viewer,
        matches,
        championPresentation.championTeamId,
      );
      // The viewer's next match is not in this view: it is the hero's panel
      // (see seasonHero).
      view = (
        <Suspense
          fallback={
            <SeasonViewSkeleton playoffs={season.status === "PLAYOFFS"} />
          }
        >
          <SeasonView
            snapshot={snapshot}
            userId={user?.id}
            matches={matches}
            streamAction={
              user && coverage?.choices.length && !coverage.streams.length
                ? coverage.mine?.matchId ? "Manage my stream" : "Stream a match"
                : undefined
            }
            gamesOnRecord={gamesOnRecord}
            championTeamId={championPresentation.championTeamId}
            inhouseTile={!inhouseLeads}
            showCheckins={canViewAvailabilitySummary(
              user,
              hasActiveLeagueParticipation(
                snapshot.myReg?.status === REGISTRATION_STATUS.ACTIVE,
                !!user &&
                  snapshot.teams.some(
                    (team) =>
                      team.captain.id === user.id ||
                      team.members.some(
                        (member) => member.user.id === user.id,
                      ),
                  ),
              ),
            )}
            // The news ends the dashboard's second column, and the inhouse
            // queue is one of its side-game tiles (unless it leads the page),
            // so neither follows the view below.
            rail={
              <Suspense fallback={null}>
                <LeagueNews />
              </Suspense>
            }
          />
        </Suspense>
      );
      break;
    case "COMPLETE":
      heroParts = completeHero(
        season.id,
        parseNextSeasonPlan(nextSeasonRaw, season.id)?.signupsAtMs ?? null,
      );
      view = (
        <Suspense fallback={<CardSkeleton rows={4} />}>
          <CompleteView
            snapshot={snapshot}
            matches={matches}
            championPresentation={championPresentation}
            rail={
              <>
                {inhouseLeads ? null : (
                  <Suspense
                    fallback={
                      <div className="skeleton h-16 rounded-[var(--radius)]" />
                    }
                  >
                    <InhouseStrip variant="tile" />
                  </Suspense>
                )}
                <Suspense fallback={null}>
                  <LeagueNews />
                </Suspense>
              </>
            }
          />
        </Suspense>
      );
      break;
  }

  // The admin's own line under the hero (AdminStrip); players never see it.
  const isAdmin = user?.role === "ADMIN";
  // A sitting captain's line under the hero (CaptainStrip), linking
  // the Captains page; the same rule as the header link.
  const captainTeam = user
    ? (snapshot.teams.find((team) => team.captainId === user.id) ?? null)
    : null;
  const showCaptainStrip =
    !!user && captainsPageOpen(season, captainTeam);

  const hero = (
    <Hero
      phase={season.status}
      phaseLabel={seasonPhaseLabel(season.status, snapshot.draftStatus)}
      active={
        season.status === "DRAFT"
          ? draftPhasePresentation(snapshot.draftStatus).live
          : undefined
      }
      title={season.name}
      subtitle={
        signedOutSignups
          ? ""
          : phaseSubtitle(season.status, {
              canDraft: snapshot.capacity.canDraft,
              signedUp: isActiveReg,
              draftStatus: snapshot.draftStatus,
              hasChampion: championPresentation.championTeamId != null,
            })
      }
      pitch={
        signedOutSignups ? (
          // It takes the phase sentence's place: the badge, the counts and
          // the Steam button already say signups are open and what is
          // missing, and a newcomer first needs to know what this is.
          <LeaguePitch
            matchNight={announcedMatchNight(season, [])}
            pollOpen={pollDecidesNight}
          />
        ) : undefined
      }
      action={heroParts.action}
      meta={heroParts.meta}
      aside={heroParts.aside}
      rail={<SeasonTimeline phase={season.status} matches={matches} />}
    />
  );

  // From the regular season on, the phase's view draws the news and the
  // inhouse queue itself (in its rail), unless the queue leads the page.
  const seasonDashboard =
    season.status === "REGULAR_SEASON" ||
    season.status === "PLAYOFFS" ||
    season.status === "COMPLETE";

  return (
    <div className="space-y-5" data-home-top={top ? "notices" : "season"}
      data-tv-cursor={coverage ? streamListingCursor(coverage) : undefined}>
      {top}
      {following}
      {season.status === "REGULAR_SEASON" && matches.length > 0 && (
        <DashboardNav matches={matches} />
      )}
      {defending || isAdmin || showCaptainStrip ? (
        <div className="space-y-3">
          {hero}
          {defending ? <DefendingChampionLine champion={defending} /> : null}
          {showCaptainStrip && user && captainTeam ? (
            <Suspense
              fallback={
                <div className="skeleton h-12 rounded-[var(--radius)]" />
              }
            >
              <CaptainStrip
                snapshot={snapshot}
                team={captainTeam}
                viewerId={user.id}
              />
            </Suspense>
          ) : null}
          {isAdmin ? (
            <Suspense
              fallback={
                <div className="skeleton h-12 rounded-[var(--radius)]" />
              }
            >
              <AdminStrip snapshot={snapshot} />
            </Suspense>
          ) : null}
        </div>
      ) : (
        hero
      )}
      {/* Signed up but unreachable — the one cohort every Discord notification
          in the app silently skips. Renders nothing for everyone else, and runs
          through every phase that still has games on purpose: a player who
          signs up during SIGNUPS and links nothing is still unreachable in
          week 4. Once the season is complete nobody needs to reach them for
          it ("your captain has no way to reach you" was false by then), and
          signing up for the next season asks again. */}
      {user && season.status !== "COMPLETE" ? (
        <Suspense fallback={null}>
          <DiscordSetupPrompt userId={user.id} seasonId={season.id} />
        </Suspense>
      ) : null}
      {/* Below the hero everything streams: the shell (hero + timeline) paints
          immediately while each section resolves its own queries behind a
          Suspense boundary, instead of the whole page blocking on the slowest.
          Sections that can render NOTHING (no news, no upcoming match, no games
          yet) use fallback={null} so an empty state never flashes a phantom
          skeleton that then collapses — only guaranteed-content sections show a
          placeholder. */}
      <Suspense fallback={null}>
        <PinnedNotices />
      </Suspense>
      {/* The roll call, while an admin has it open during signups or the
          draft: every player signed up for the draft taps "I'm in" for the
          season's match night, and the list shows who hasn't. It leads the
          phase's own sections for the same reason the poll does. */}
      <Suspense fallback={null}>
        <RollCallCard user={user} />
      </Suspense>
      {/* Season-independent, like news: an open match-night poll (or one
          that closed this week) sits above the phase's own sections, since
          it's the one thing here with a deadline everyone can act on. */}
      <Suspense fallback={null}>
        <MatchNightPollCard user={user} />
      </Suspense>
      {coverage && (season.status === "REGULAR_SEASON" || season.status === "PLAYOFFS") ? (
        <Suspense fallback={null}>
          <UpcomingStreams
            matches={matches}
            teams={snapshot.teams}
            streams={coverage.streams}
            nowMs={nowMs}
          />
        </Suspense>
      ) : null}
      {view}
      {seasonDashboard ? null : (
        <>
          <Suspense fallback={null}>
            <LeagueNews />
          </Suspense>
          {inhouseLeads ? null : (
            <Suspense
              fallback={
                <div className="skeleton h-12 rounded-[var(--radius)]" />
              }
            >
              <InhouseStrip />
            </Suspense>
          )}
        </>
      )}
    </div>
  );
}
