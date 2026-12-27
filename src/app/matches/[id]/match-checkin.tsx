import Link from "@/components/app-link";
import { CheckinBanner } from "@/components/checkin-banner";
import { textLink } from "@/components/ui";
import { matchNightRoster } from "@/lib/availability";
import { loadCheckinSide } from "@/lib/checkin-side-service";
import { matchCheckinOpen } from "@/lib/league-lifecycle";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { prisma } from "@/lib/prisma";
import { signInHref } from "@/lib/sign-in";
import {
  loadDraftStatus,
  loadRosters,
  type MatchPageMatch,
  type MatchViewer,
} from "./load";

/**
 * "I'm in / Can't make it" for an unplayed match, straight under the
 * scoreboard: it is the one thing a player opens this page to do before
 * kickoff, and it used to sit below the stream, reschedule and admin cards.
 * Only a player expected tonight gets it (a booked standin in, the player
 * they cover out). A signed-out reader gets a line to sign in, since nothing
 * else says a player can answer here. A live series has LiveSeriesCheckin.
 */
export async function MatchCheckin({
  match,
  viewer,
}: {
  match: MatchPageMatch;
  viewer: MatchViewer;
}) {
  if (match.status === "LIVE" || !match.season.isActive) return null;
  const draftStatus = await loadDraftStatus(match);
  // Server component: one request-time decision, never a client render clock.
  // eslint-disable-next-line react-hooks/purity
  const nowMs = Date.now();
  if (
    !matchCheckinOpen(
      match.season.status,
      draftStatus,
      match.status,
      match.scheduledAt,
      nowMs,
    )
  ) {
    return null;
  }
  if (!viewer) {
    // Sign-in returns to this page, where the banner then appears.
    return (
      <p className="rounded-lg border border-line bg-surface-2/40 px-4 py-3 text-sm text-muted">
        Playing in this match?{" "}
        <Link href={signInHref(`/matches/${match.id}`)} className={textLink()}>
          Sign in to check in
        </Link>
      </p>
    );
  }
  const members = await loadRosters(match);
  const expected = [match.homeTeamId, match.awayTeamId].some((teamId) =>
    matchNightRoster(
      members.filter((m) => m.teamId === teamId).map((m) => m.userId),
      match.standins
        .filter((s) => s.teamId === teamId)
        .map((s) => ({
          standinUserId: s.standin.id,
          replacingUserId: s.replaced?.id ?? null,
        })),
    ).includes(viewer.id),
  );
  if (!expected) return null;
  const [mine, side] = await Promise.all([
    prisma.matchAvailability.findFirst({
      where: {
        matchId: match.id,
        userId: viewer.id,
        scheduleRevision: match.scheduleRevision,
      },
      select: { status: true },
    }),
    // The Matchup card already names each answer for authorized captains.
    loadCheckinSide({ matchId: match.id, viewer, names: false }),
  ]);
  return (
    <section id="match-checkin" aria-label="Check in" className="scroll-mt-24">
      <CheckinBanner
        matchId={match.id}
        scheduleRevision={match.scheduleRevision}
        heading="You're playing in this match"
        viewerIsCaptain={
          viewer.id === match.homeTeam.captainId ||
          viewer.id === match.awayTeam.captainId
        }
        when={
          match.scheduledAt
            ? formatLeagueMatchTime(match.scheduledAt, "full")
            : undefined
        }
        whenTs={match.scheduledAt?.getTime()}
        myRsvp={mine?.status ?? null}
        side={side}
      />
    </section>
  );
}
