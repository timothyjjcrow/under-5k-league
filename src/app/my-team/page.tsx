import type { Match } from "@prisma/client";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import Link from "@/components/app-link";
import { loadTeamScrims, TeamScrims } from "@/app/teams/[id]/team-scrims";
import { SectionHashReveal } from "@/components/section-nav";
import {
  CardSkeleton,
  EmptyState,
  LinkArrow,
  PageTitle,
  buttonClasses,
} from "@/components/ui";
import { ViewTabList, ViewTabPanel, ViewTabs, type ViewTab } from "@/components/view-tabs";
import { getSessionUser } from "@/lib/auth";
import { CAPTAINS_ANCHOR, MY_TEAM_HREF, myTeamOpen } from "@/lib/captains";
import { getMyTeam, loadCaptainCheckins, loadCaptainTodoRows } from "@/lib/captains-service";
import { SEASON_STATUS } from "@/lib/constants";
import { postAuctionWorkOpen } from "@/lib/league-lifecycle";
import { MATCH_ANCHOR } from "@/lib/match-anchors";
import { getSeasonMatches, getSeasonSnapshot } from "@/lib/queries";
import { playoffTotalRounds } from "@/lib/schedule";
import { singleSearchParam } from "@/lib/search-params";
import { signInHref } from "@/lib/sign-in";
import { cn } from "@/lib/utils";
import { DraftDesk } from "./draft-desk";
import { openFixtures } from "./fixture-order";
import { MatchDesk } from "./match-desk";
import { MyTeamHeader, PrepLink, myTeamBarPhone } from "./my-team-bar";
import { NeedsYou } from "./needs-you";
import { ScrimDesk } from "./scrim-desk";
import { ManageDesk, RosterDesk } from "./team-desk";

export const metadata = { title: "My Team" };

/** Sections each tab holds, some of which stream in after the page. */
const MATCH_IDS = [
  CAPTAINS_ANCHOR.matches, CAPTAINS_ANCHOR.needsYou, "draft", "captain-check-in", "match-live-checkin",
  "step-lineup", "step-time", MATCH_ANCHOR.tools, MATCH_ANCHOR.report, MATCH_ANCHOR.reschedule,
  MATCH_ANCHOR.standins,
] as const;
const SCRIM_IDS = [CAPTAINS_ANCHOR.scrims, CAPTAINS_ANCHOR.scrimDesk, "team-scrims"] as const;
const MANAGE_IDS = [CAPTAINS_ANCHOR.team, "team-coaches"] as const;

/**
 * My Team: the one page a team's players and captain work from. Match is the
 * next match step by step (check in, lineup, kickoff, lobby and result),
 * Roster the team, Prep its private room (a page of its own), Scrims its
 * practice, and Manage the captain's name, logo and coaches. Every control is
 * the one the rest of the site uses and posts to the same server action,
 * which re-checks the viewer and the season. Before the auction is done a
 * captain's Match tab is the draft card. What waits on a captain is
 * `captainTodos` over every open match, the rule the match page's "Waiting on
 * you" list and Home's card read, plus who still owes a check-in
 * (`loadCaptainCheckins`).
 */
export default async function MyTeamPage({
  searchParams,
}: {
  searchParams: Promise<{
    match?: string | string[];
    scrim?: string | string[];
  }>;
}) {
  const [user, query] = await Promise.all([getSessionUser(), searchParams]);
  if (!user) redirect(signInHref(MY_TEAM_HREF));
  const snapshot = await getSeasonSnapshot(user.id);
  const team = snapshot
    ? await getMyTeam(snapshot.season.id, user.id)
    : null;
  if (!snapshot || !team || !myTeamOpen(snapshot.season, team)) {
    return <NoTeam team={team} seasonStatus={snapshot?.season.status ?? null} />;
  }
  const { season, draftStatus } = snapshot;
  const captain = team.captainId === user.id;
  // A server component renders once per request: one clock for every card.
  // eslint-disable-next-line react-hooks/purity
  const nowMs = Date.now();
  const fixturesOpen = postAuctionWorkOpen(season.status, draftStatus);
  const seasonOpen = season.isActive && season.status !== SEASON_STATUS.COMPLETE;
  const work = { season, draftStatus, teamId: team.id, viewerId: user.id, nowMs };
  const [matches, todos, checkins, scrims] = await Promise.all([
    fixturesOpen ? getSeasonMatches(season.id) : Promise.resolve([] as Match[]),
    captain ? loadCaptainTodoRows(work) : [],
    captain ? loadCaptainCheckins(work) : null,
    captain ? null : loadTeamScrims({ teamId: team.id, seasonId: season.id, seasonActive: true, nowMs }),
  ]);
  const fixtures = openFixtures(matches, team.id, nowMs);
  // A repeated or unknown ?match= falls back to the next fixture.
  const requested = singleSearchParam(query.match);
  const selected =
    fixtures.find((m) => m.id === requested) ?? fixtures[0] ?? null;
  // A repeated ?scrim= reads as none; the scrim desk checks it is the team's.
  const requestedScrim = singleSearchParam(query.scrim) ?? null;
  const todoCounts = new Map<string, number>();
  for (const row of todos) {
    todoCounts.set(row.matchId, (todoCounts.get(row.matchId) ?? 0) + 1);
  }
  if (checkins) {
    todoCounts.set(checkins.matchId, (todoCounts.get(checkins.matchId) ?? 0) + 1);
  }
  const needs = todos.length + (checkins ? 1 : 0);
  const tabs: ViewTab[] = [
    {
      key: "match",
      label: fixturesOpen ? "Match" : "Draft",
      hash: fixturesOpen ? CAPTAINS_ANCHOR.matches : "draft",
      owns: MATCH_IDS,
      mark: needs ? (
        <span className="rounded-full bg-accent/20 px-1.5 text-xs tabular-nums text-accent">
          {needs}<span className="sr-only"> waiting on you</span>
        </span>
      ) : null,
    },
    { key: "roster", label: "Roster", hash: CAPTAINS_ANCHOR.roster },
    { key: "scrims", label: "Scrims", hash: CAPTAINS_ANCHOR.scrims, owns: SCRIM_IDS },
    ...(captain ? [{ key: "manage", label: "Manage", hash: CAPTAINS_ANCHOR.team, owns: MANAGE_IDS }] : []),
  ];

  return (
    <div className="space-y-4 [&_[id].scroll-mt-24]:scroll-mt-32">
      <SectionHashReveal
        ids={[...MATCH_IDS, ...SCRIM_IDS, ...MANAGE_IDS, CAPTAINS_ANCHOR.roster]}
        openNested="marked"
      />
      <MyTeamHeader team={team} seasonName={season.name} />
      <ViewTabs tabs={tabs} page>
        {/* On a phone each tab is as wide as its own label, and a bar that
            still doesn't fit (a wide system font at 320px) scrolls. */}
        <div className={cn("sticky top-16 z-20 flex border-b border-line bg-bg/95 backdrop-blur", myTeamBarPhone, "max-sm:[&_button]:min-w-max max-sm:[&_button]:flex-auto max-sm:[&_button]:px-1 max-sm:[&_button]:text-sm")}>
          <ViewTabList
            label="My Team"
            wide
            className="w-auto border-0 bg-transparent max-sm:min-w-max max-sm:flex-auto max-sm:gap-0"
          />
          <PrepLink teamId={team.id} />
        </div>
        <ViewTabPanel tab="match">
          <div id={CAPTAINS_ANCHOR.needsYou} className="scroll-mt-32 space-y-3">
            {fixturesOpen ? (
              <>
                <NeedsYou
                  todos={todos.filter((row) => row.matchId !== selected?.id)}
                  fixtures={fixtures}
                  checkins={checkins && checkins.matchId !== selected?.id ? checkins : null}
                />
                {selected ? (
                  <Suspense key={selected.id} fallback={<CardSkeleton rows={6} />}>
                    <MatchDesk
                      fixtures={fixtures}
                      selectedId={selected.id}
                      team={team}
                      teams={snapshot.teams}
                      rounds={playoffTotalRounds(matches)}
                      viewer={user}
                      nowMs={nowMs}
                      todos={todos}
                      todoCounts={todoCounts}
                      scrimId={requestedScrim}
                    />
                  </Suspense>
                ) : (
                  <EmptyState
                    compact
                    title="No matches left to play"
                    description="Your team has no open fixtures right now. New ones show up here as soon as they are published."
                  />
                )}
              </>
            ) : captain ? (
              <Suspense fallback={<CardSkeleton rows={3} />}>
                <DraftDesk snapshot={snapshot} teamId={team.id} />
              </Suspense>
            ) : (
              <EmptyState
                compact
                title="You've been drafted"
                description="Your matches show here once the draft is over and the schedule is out."
                action={
                  <Link href="/draft" className={buttonClasses("secondary", "sm")}>
                    Draft room <LinkArrow />
                  </Link>
                }
              />
            )}
          </div>
        </ViewTabPanel>
        <ViewTabPanel tab="roster">
          <Suspense fallback={<CardSkeleton rows={4} />}>
            <RosterDesk snapshot={snapshot} matches={matches} team={team} viewer={user} />
          </Suspense>
        </ViewTabPanel>
        <ViewTabPanel tab="scrims">
          {captain ? (
            <Suspense fallback={<CardSkeleton rows={4} />}>
              <ScrimDesk
                seasonId={season.id}
                team={team}
                viewer={user}
                seasonOpen={seasonOpen}
                leagueId={season.dotaLeagueId}
                nowMs={nowMs}
                matchId={selected?.id ?? null}
                requestedScrimId={requestedScrim}
              />
            </Suspense>
          ) : scrims ? (
            <div id={CAPTAINS_ANCHOR.scrims} className="scroll-mt-32">
              <TeamScrims teamId={team.id} seasonId={season.id} scrims={scrims} />
            </div>
          ) : null}
        </ViewTabPanel>
        {captain ? (
          <ViewTabPanel tab="manage">
            <Suspense fallback={<CardSkeleton rows={4} />}>
              <ManageDesk snapshot={snapshot} team={team} viewer={user} seasonOpen={seasonOpen} />
            </Suspense>
          </ViewTabPanel>
        ) : null}
      </ViewTabs>
    </div>
  );
}

function NoTeam({ team, seasonStatus }: {
  team: { id: string; withdrawn: boolean } | null;
  seasonStatus: string | null;
}) {
  const seasonOver = seasonStatus === SEASON_STATUS.COMPLETE;
  // Before the draft nobody has a team, so there is no game to stand in for.
  const beforeDraft = seasonStatus === SEASON_STATUS.SIGNUPS || seasonStatus === SEASON_STATUS.DRAFT;
  const signups = seasonStatus === SEASON_STATUS.SIGNUPS;
  return (
    <div className="space-y-5">
      <PageTitle title="My Team" />
      {team ? (
        <EmptyState
          title={team.withdrawn ? "Your team withdrew from this season" : "Your season is finished"}
          description={
            team.withdrawn
              ? "Its played results stay on the team page."
              : "There are no matches, check-ins or standins left to run. This page opens again when you're on a team next season."
          }
          action={
            <Link href={`/teams/${team.id}`} className={buttonClasses("secondary", "sm")}>
              See your team <LinkArrow />
            </Link>
          }
        />
      ) : (
        <EmptyState
          title={beforeDraft ? "Teams form at the draft" : "You're not on a team this season"}
          description={
            beforeDraft
              ? "Once you're on a roster, your matches, check-ins, roster and scrims are all here. The inhouse queue is open to everyone until then."
              : seasonOver
              ? "Once you're drafted next season, your matches, roster and scrims are all here."
              : "Once you're on a roster, your matches, check-ins, roster and scrims are all here. Until then, teams often need a standin and the inhouse queue is open to everyone."
          }
          action={
            <span className="flex flex-wrap justify-center gap-2">
              {signups ? (
                <Link href="/me" className={buttonClasses("primary", "sm")}>
                  Your signup <LinkArrow />
                </Link>
              ) : beforeDraft ? (
                <Link href="/draft" className={buttonClasses("primary", "sm")}>
                  Draft room <LinkArrow />
                </Link>
              ) : seasonOver ? null : (
                <Link href="/standins" className={buttonClasses("primary", "sm")}>
                  Play as a standin <LinkArrow />
                </Link>
              )}
              <Link href="/inhouse" className={buttonClasses("secondary", "sm")}>
                Inhouse queue <LinkArrow />
              </Link>
              {signups ? null : (
                <Link href="/teams" className={buttonClasses("secondary", "sm")}>
                  See the teams <LinkArrow />
                </Link>
              )}
            </span>
          }
        />
      )}
    </div>
  );
}
