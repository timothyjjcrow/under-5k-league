import { Suspense } from "react";
import { openFixtures } from "@/app/my-team/fixture-order";
import { FixtureSwitcher } from "@/app/my-team/fixture-switcher";
import { loadMatch } from "@/app/matches/[id]/load";
import Link from "@/components/app-link";
import { CardSkeleton, EmptyState, LinkArrow, textLink } from "@/components/ui";
import type { SessionUser } from "@/lib/auth";
import { MATCH_STATUS, STANDIN_REQUEST_STATUS } from "@/lib/constants";
import { prisma } from "@/lib/prisma";
import { getSeasonMatches } from "@/lib/queries";
import { matchRoundLabel, playoffTotalRounds } from "@/lib/schedule";
import { loadSideNeeds } from "@/lib/standin-offer-service";
import { standinHubPath } from "@/lib/standin-offer";
import { coverCardId, StandinCoverCard } from "./cover-card";

/**
 * A captain's standin work on the Standins page: one card per open fixture
 * of their team that has anything to do or show (`StandinCoverCard`). The
 * next fixture is always there, so a captain told on Discord that someone
 * can't come can book ahead; a later one only once it has a need, a
 * booking, a request, or a link opened it. Every other page sends a captain
 * here for standin work.
 */
export async function TeamCover({
  season,
  team,
  viewer,
  nowMs,
  focusMatchId,
}: {
  season: { id: string; status: string; teamSize: number };
  team: { id: string; name: string };
  viewer: SessionUser;
  nowMs: number;
  /** The game a link opened (`/standins?match=`): shown and highlighted. */
  focusMatchId: string | null;
}) {
  const matches = await getSeasonMatches(season.id);
  const fixtures = openFixtures(matches, team.id, nowMs);
  const closed = matches.find((m) =>
    m.id === focusMatchId && m.status === MATCH_STATUS.COMPLETED &&
    (m.homeTeamId === team.id || m.awayTeamId === team.id),
  );
  // A late click from Discord mustn't look like an invitation to change
  // the next opponent's lineup.
  const finished = closed ? (
    <p id={coverCardId(closed.id)} className="scroll-mt-24 rounded-lg border border-line bg-surface px-4 py-3 text-sm">
      This match is complete. Standin booking has closed.{" "}
      <Link href={`/matches/${closed.id}`} className={textLink()}>Review the match <LinkArrow /></Link>
    </p>
  ) : null;
  if (fixtures.length === 0) {
    return finished ?? (
      <EmptyState
        title="No matches left to cover"
        description={`${team.name} has no open match this season, so there is no seat to fill.`}
      />
    );
  }
  const ids = fixtures.map((m) => m.id);
  const [needs, activity] = await Promise.all([
    loadSideNeeds(season, ids),
    prisma.match.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        homeTeam: { select: { name: true } },
        awayTeam: { select: { name: true } },
        standins: { select: { teamId: true } },
        standinRequests: {
          where: { status: STANDIN_REQUEST_STATUS.PENDING },
          select: { teamId: true },
        },
      },
    }),
  ]);
  const info = new Map(activity.map((m) => [m.id, m]));
  const busy = new Set(
    activity
      .filter((m) => m.standins.length > 0 || m.standinRequests.length > 0)
      .map((m) => m.id),
  );
  const focused = fixtures.find((m) => m.id === focusMatchId) ?? fixtures[0];
  const shown = fixtures.filter(
    (m, i) =>
      i === 0 ||
      m.id === focusMatchId ||
      busy.has(m.id) ||
      needs.has(`${m.id}:${team.id}`),
  );
  const rounds = playoffTotalRounds(matches);
  return (
    <section aria-labelledby="team-cover-title" className="space-y-3">
      <h2
        id="team-cover-title"
        className="scroll-mt-24 font-display text-xl font-semibold [overflow-wrap:anywhere]"
      >
        Your team&apos;s cover
        <span className="ml-2 text-base font-normal text-muted">
          {team.name}
        </span>
      </h2>
      {finished}
      <FixtureSwitcher
        title="Find cover by match"
        fixtures={fixtures}
        selectedId={focused.id}
        nowMs={nowMs}
        rounds={rounds}
        href={(m) => standinHubPath(m.id)}
        opponent={(m) => {
          const game = info.get(m.id);
          return (m.homeTeamId === team.id ? game?.awayTeam : game?.homeTeam)?.name ?? "TBD";
        }}
        status={(m) => {
          const requests = info.get(m.id)?.standinRequests ?? [];
          const booked = info.get(m.id)?.standins.filter((a) => a.teamId === team.id).length;
          const need = needs.get(`${m.id}:${team.id}`);
          return [
            requests.some((r) => r.teamId !== team.id) && "Review request",
            requests.some((r) => r.teamId === team.id) && "Awaiting approval",
            need && `${need.seats} to cover`,
            need?.offerCount && `${need.offerCount} volunteered`,
            booked && `${booked} booked`,
          ].filter(Boolean).join(" · ");
        }}
      />
      {shown.map((m) => (
        <Suspense key={m.id} fallback={<CardSkeleton rows={3} />}>
          <FixtureCover
            matchId={m.id}
            viewer={viewer}
            nowMs={nowMs}
            canSwitch={fixtures.length > 1}
            roundLabel={matchRoundLabel(m, rounds, { bestOf: true })}
            highlighted={m.id === focusMatchId}
          />
        </Suspense>
      ))}
    </section>
  );
}

async function FixtureCover({
  matchId,
  viewer,
  nowMs,
  canSwitch,
  roundLabel,
  highlighted,
}: {
  matchId: string;
  viewer: SessionUser;
  nowMs: number;
  canSwitch: boolean;
  roundLabel: string;
  highlighted: boolean;
}) {
  const match = await loadMatch(matchId);
  if (!match) return null;
  return (
    <StandinCoverCard
      match={match}
      viewer={viewer}
      nowMs={nowMs}
      canSwitch={canSwitch}
      roundLabel={roundLabel}
      highlighted={highlighted}
    />
  );
}
