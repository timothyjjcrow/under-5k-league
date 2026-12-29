import { eliminatedTeamIds } from "@/lib/standin-elimination";
import { standinPoolForMatch } from "@/lib/standin-pool";
import { matchCoverId } from "@/lib/admin-fixture-review";
import { coverProblemMatchIds } from "@/lib/admin-sections";
import { standinClashes } from "@/lib/admin-attention";
import { matchRoundLabel, playoffTotalRounds } from "@/lib/schedule";
import { StandinMatchBlock } from "@/components/admin-match-tools";
import { Card, CardBody, CardHeader } from "@/components/ui";
import type { AdminData, Season } from "@/components/admin/season-admin-data";

/** Include pending seats even when the player never checked out. A request
 * can precede the RSVP, and both need the admin's attention. */
export function adminCoverQueue(data: AdminData) {
  const clashes = standinClashes(data.assignments, data.matches);
  const problemIds = coverProblemMatchIds({
    matches: data.matches,
    teams: data.teams,
    bookings: data.assignments,
    outRsvps: data.outRsvps,
    clashes,
  });
  for (const request of data.standinRequests) problemIds.add(request.matchId);
  return { clashes, problemIds };
}

/**
 * Every open match's standin controls, worked out once for the page: each
 * match's own line (AdminMatchRow) holds its block, and the Standins card
 * lists the ones with a problem.
 */
export function adminCover(season: Season, data: AdminData, viewerId: string) {
  const upcoming = data.matches.filter((m) => m.status !== "COMPLETED");
  const ratings = new Map([...data.players, ...data.removed, ...data.standins].map(r => [r.userId, r.mmr]));
  const teamName = new Map(data.teams.map((t) => [t.id, t.name]));
  const byMatch = new Map<string, AdminData["assignments"]>();
  for (const a of data.assignments) {
    const arr = byMatch.get(a.matchId) ?? [];
    arr.push(a);
    byMatch.set(a.matchId, arr);
  }
  const requestsByMatch = new Map<string, AdminData["standinRequests"]>();
  for (const r of data.standinRequests) {
    const arr = requestsByMatch.get(r.matchId) ?? [];
    arr.push(r);
    requestsByMatch.set(r.matchId, arr);
  }
  // Mirror the service's phase gate (render/guard pairing): assignment is
  // open mid-season and in the post-auction DRAFT window; the card still
  // renders elsewhere because REMOVAL is legal cleanup in every phase.
  const assignOpen =
    season.status === "REGULAR_SEASON" ||
    season.status === "PLAYOFFS" ||
    (season.status === "DRAFT" && data.draft?.status === "COMPLETE");
  const { clashes, problemIds } = adminCoverQueue(data);
  // The season's bookings on unplayed fixtures, in the shape the picker's
  // already-booked / same-night check reads (the match page loads the same).
  const bookings = data.assignments.flatMap((a) => {
    const fx = upcoming.find((m) => m.id === a.matchId);
    return fx
      ? [
          {
            standinUserId: a.standinUserId,
            matchId: a.matchId,
            replacedName: a.replaced?.name ?? null,
            homeName: teamName.get(fx.homeTeamId ?? "") ?? "?",
            awayName: teamName.get(fx.awayTeamId ?? "") ?? "?",
            scheduledAt: fx.scheduledAt,
            week: fx.week,
          },
        ]
      : [];
  });
  const registrations = [
    ...data.players,
    ...data.standins.filter((r) => r.type === "STANDIN"),
  ].sort((a, b) => b.mmr - a.mmr);
  const members = data.teams.flatMap((t) => t.members);
  const eliminated = eliminatedTeamIds(season, data.teams, data.matches);
  const poolFor = (m: (typeof upcoming)[number]) =>
    standinPoolForMatch(registrations, members, eliminated, m);
  const open = new Set(upcoming.map((m) => m.id));
  return {
    clashes, problemIds, upcoming, assignOpen, teamName,
    anyPool: upcoming.some((m) => poolFor(m).length > 0),
    /** Nothing for a played match, nor outside the assign window for one with
     *  no booking or request to clean up. */
    block(m: AdminData["matches"][number]) {
      if (!open.has(m.id)) return null;
      if (!assignOpen && !problemIds.has(m.id) && !byMatch.has(m.id) && !requestsByMatch.has(m.id)) return null;
      return (
        <div id={matchCoverId(m.id)}
          className="scroll-mt-40 rounded-lg target:ring-1 target:ring-accent lg:scroll-mt-56">
          <StandinMatchBlock
            m={m}
            teams={data.teams}
            pool={poolFor(m)}
            ratings={ratings}
            bookings={bookings}
            outRsvps={data.outRsvps}
            assignments={byMatch.get(m.id) ?? []}
            requests={requestsByMatch.get(m.id) ?? []}
            teamName={teamName}
            teamSize={season.teamSize}
            assignOpen={assignOpen}
            viewerId={viewerId}
            locks={data.standinLocks}
            label="Standins"
          />
        </div>
      );
    },
  };
}

export function StandinControls({ season, data, cover }: {
  season: Season;
  data: AdminData;
  cover: ReturnType<typeof adminCover>;
}) {
  const { clashes, problemIds, upcoming, assignOpen, teamName, anyPool } = cover;
  // DOUBLE-BOOKED standins, recomputed from live data. standinConflict runs
  // at assign time, but every retime path (setWeekNight, setMatchTime, an
  // accepted reschedule) can move a fixture onto a night the assign-time
  // check already approved — and the only report was a transient toast that
  // could land on a captain with no power to fix the other team's booking.
  // This is the durable, admin-owned surface.
  const standinName = new Map(
    data.assignments.map((a) => [a.standinUserId, a.standin.name]),
  );
  const clashLines = clashes.map(({ standinUserId, first, second }) => {
    const label = (m: (typeof upcoming)[number]) =>
      `${teamName.get(m.homeTeamId ?? "") ?? "?"} vs ${teamName.get(m.awayTeamId ?? "") ?? "?"} (wk ${m.week})`;
    return `${standinName.get(standinUserId) ?? "A standin"} covers both ${label(first)} and ${label(second)} the same night — remove one on its match`;
  });
  const totalRounds = playoffTotalRounds(data.matches);
  const problems = upcoming.filter((m) => problemIds.has(m.id));

  return (
    <Card>
      <CardHeader
        headingLevel={2}
        title="Standin assignments"
        subtitle="Captains book their own standins on the Standins page. To book for any team, open the match above."
      />
      <CardBody className="space-y-3">
        {clashLines.length > 0 ? (
          <div className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm">
            <div className="font-medium">⚠ Standin double-bookings</div>
            <ul className="mt-1 list-inside list-disc space-y-0.5">
              {clashLines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {!assignOpen && upcoming.length > 0 ? (
          <p className="rounded-lg border border-line bg-surface-2/40 px-3 py-2 text-sm text-muted">
            {season.status === "COMPLETE"
              ? "The season is over — existing bookings can still be removed."
              : "Standin assignment opens once the draft has run — existing bookings can still be removed."}
          </p>
        ) : null}
        {/* The "no standins registered" branch used to swallow the WHOLE card,
            which hid the uncovered-OUT alerts inside it — the diagnostic was
            behind the cure. An admin with players declaring OUT and nobody
            registered as cover saw a blank card saying nothing was wrong, which
            is exactly the night they most needed the list. The note now rides
            ABOVE the match blocks instead of replacing them. */}
        {assignOpen && upcoming.length > 0 && !anyPool ? (
          <p className="rounded-lg border border-line bg-surface-2/40 px-3 py-2 text-sm text-muted">
            No standins have registered yet. Players can sign up as a standin
            on their profile. Anyone registered but undrafted can cover too.
          </p>
        ) : null}
        {upcoming.length === 0 ? (
          <p className="text-sm text-muted">No upcoming matches to fill.</p>
        ) : problems.length > 0 ? (
          <div>
            <h3 className="text-sm font-medium">
              Cover problems and requests ({problems.length})
            </h3>
            <ul className="mt-2 divide-y divide-line-soft rounded-lg border border-line">
              {problems.map((m) => (
                <li key={m.id}>
                  <a href={`#${matchCoverId(m.id)}`}
                    className="flex min-h-11 flex-wrap items-center gap-x-3 px-3 py-2 text-sm hover:bg-surface-2">
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                      {`${teamName.get(m.homeTeamId ?? "") ?? "?"} vs ${teamName.get(m.awayTeamId ?? "") ?? "?"}`}
                      <span className="block text-xs text-muted">{matchRoundLabel(m, totalRounds)}</span>
                    </span>
                    <span className="text-xs font-medium text-info">Open its standins ↑</span>
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="text-sm text-muted">Nothing needs cover right now.</p>
        )}
      </CardBody>
    </Card>
  );
}
