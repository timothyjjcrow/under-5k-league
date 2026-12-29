import type { Match } from "@prisma/client";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import Link from "@/components/app-link";
import { SectionNav } from "@/components/section-nav";
import {
  CardSkeleton,
  EmptyState,
  LinkArrow,
  PageTitle,
  TeamCrest,
  buttonClasses,
} from "@/components/ui";
import { getSessionUser } from "@/lib/auth";
import {
  CAPTAINS_ANCHOR,
  CAPTAINS_HREF,
  captainsPageOpen,
} from "@/lib/captains";
import { getCaptainTeam, loadCaptainCheckins, loadCaptainTodoRows } from "@/lib/captains-service";
import { SEASON_STATUS } from "@/lib/constants";
import { postAuctionWorkOpen } from "@/lib/league-lifecycle";
import { getSeasonMatches, getSeasonSnapshot } from "@/lib/queries";
import { playoffTotalRounds } from "@/lib/schedule";
import { singleSearchParam } from "@/lib/search-params";
import { DraftDesk } from "./draft-desk";
import { MatchDesk } from "./match-desk";
import { openFixtures } from "./fixture-order";
import { NeedsYou } from "./needs-you";
import { ScrimDesk } from "./scrim-desk";
import { TeamDesk } from "./team-desk";

export const metadata = { title: "Captains" };

/**
 * The Captains page: where a team's captain runs their team. Every control
 * is the one the rest of the site already uses, drawn here as well: the match
 * page's Captain tools (the ready check that moves a match, standins, lobby
 * setup and reporting) for any of the team's open fixtures, the check-in
 * banner and its Remind button, the scrim forms and a booked scrim's lobby,
 * guests and results (the scrim page's own), the team name and logo form,
 * and the coaches card. Before the auction is done the draft card leads
 * instead. Each control posts to the same server action, which
 * re-checks the captain and the season, so nothing here can do more than
 * those cards can. "Needs you" is `captainTodos` over every open match, the
 * rule the match page's "Waiting on you" list and Home's "Waiting on you" card read,
 * plus who still owes a check-in for the next match (`loadCaptainCheckins`).
 */
export default async function CaptainsPage({
  searchParams,
}: {
  searchParams: Promise<{
    match?: string | string[];
    scrim?: string | string[];
  }>;
}) {
  const [user, query] = await Promise.all([getSessionUser(), searchParams]);
  if (!user) redirect(`/login?next=${CAPTAINS_HREF}`);
  const snapshot = await getSeasonSnapshot(user.id);
  const team = snapshot
    ? await getCaptainTeam(snapshot.season.id, user.id)
    : null;
  if (!snapshot || !team || !captainsPageOpen(snapshot.season, team)) {
    // A captain whose season has finished is still a captain: say so.
    const seasonOver =
      !!team && !team.withdrawn && snapshot?.season.status === SEASON_STATUS.COMPLETE;
    return <NotACaptain teamId={seasonOver ? team.id : null} />;
  }
  const { season, draftStatus } = snapshot;
  // A server component renders once per request: one clock for every card.
  // eslint-disable-next-line react-hooks/purity
  const nowMs = Date.now();
  const fixturesOpen = postAuctionWorkOpen(season.status, draftStatus);
  const seasonOpen = season.isActive && season.status !== SEASON_STATUS.COMPLETE;
  const work = { season, draftStatus, teamId: team.id, viewerId: user.id, nowMs };
  const [matches, todos, checkins] = await Promise.all([
    fixturesOpen ? getSeasonMatches(season.id) : Promise.resolve([] as Match[]),
    loadCaptainTodoRows(work),
    loadCaptainCheckins(work),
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
  const sections = [
    fixturesOpen
      ? { id: CAPTAINS_ANCHOR.needsYou, label: needs ? `Needs you (${needs})` : "Needs you" }
      : { id: "draft", label: "Draft" },
    ...(selected ? [{ id: CAPTAINS_ANCHOR.matches, label: "Matches" }] : []),
    { id: CAPTAINS_ANCHOR.scrims, label: "Scrims" },
    { id: CAPTAINS_ANCHOR.team, label: "Team" },
  ];

  return (
    <div className="space-y-4 [&_[id].scroll-mt-24]:scroll-mt-32">
      <header className="flex min-w-0 items-center gap-3">
        <TeamCrest name={team.name} seed={team.id} logoUrl={team.logoUrl} size={48} />
        <div className="min-w-0 flex-1">
          <h1 className="font-display text-3xl font-bold">Captains</h1>
          <p className="text-sm text-muted [overflow-wrap:anywhere]">{team.name} · {season.name}</p>
        </div>
        <Link href={`/teams/${team.id}`} aria-label="View team page" className={buttonClasses("secondary", "sm", "min-h-11 max-sm:px-2")}>
          <span className="max-sm:hidden">View team page</span><span className="sm:hidden">Team</span> <LinkArrow />
        </Link>
      </header>
      <div className="sticky top-16 z-20 bg-bg/95 backdrop-blur max-sm:[&_ul]:justify-between max-sm:[&_a]:px-2 max-[370px]:[&_a]:px-1 max-[370px]:[&_a]:text-xs">
        <SectionNav items={sections} label="Captains sections" openNested="marked" firstVisible />
      </div>
      {fixturesOpen ? (
        <NeedsYou todos={todos} fixtures={fixtures} checkins={checkins} />
      ) : (
        <Suspense fallback={<CardSkeleton rows={3} />}>
          <DraftDesk snapshot={snapshot} teamId={team.id} />
        </Suspense>
      )}
      {selected ? (
        <Suspense fallback={<CardSkeleton rows={6} />}>
          <MatchDesk
            fixtures={fixtures}
            selectedId={selected.id}
            teamId={team.id}
            teams={snapshot.teams}
            rounds={playoffTotalRounds(matches)}
            viewer={user}
            nowMs={nowMs}
            todoCounts={todoCounts}
            scrimId={requestedScrim}
            nudgedMatchId={checkins?.nudge ? checkins.matchId : null}
          />
        </Suspense>
      ) : fixturesOpen ? (
        <EmptyState
          compact
          title="No matches left to play"
          description="Your team has no open fixtures right now. New ones show up here as soon as they are published."
        />
      ) : null}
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
      <Suspense fallback={<CardSkeleton rows={4} />}>
        <TeamDesk
          snapshot={snapshot}
          matches={matches}
          team={team}
          viewer={user}
          seasonOpen={seasonOpen}
        />
      </Suspense>
    </div>
  );
}

function NotACaptain({ teamId }: { teamId: string | null }) {
  if (teamId) {
    return (
      <div className="space-y-5">
        <PageTitle title="Captains" />
        <EmptyState
          title="Your season is finished"
          description="There are no matches, check-ins or standins left to run. This page opens again if you captain a team next season."
          action={
            <Link href={`/teams/${teamId}`} className={buttonClasses("secondary", "sm")}>
              See your team <LinkArrow />
            </Link>
          }
        />
      </div>
    );
  }
  return (
    <div className="space-y-5">
      <PageTitle title="Captains" />
      <EmptyState
        title="This page is for team captains"
        description="A season's captains run their team from here: matches, standins, check-ins, scrims and the team's name and logo. It opens for a captain once their team exists in the active season."
        action={
          <Link href="/teams" className={buttonClasses("secondary", "sm")}>
            See the teams <LinkArrow />
          </Link>
        }
      />
    </div>
  );
}
