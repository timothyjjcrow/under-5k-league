import { prisma } from "@/lib/prisma";
import { canViewLeagueContact } from "@/lib/visibility";
import { MATCH_ANCHOR } from "@/lib/match-anchors";
import type { SessionUser } from "@/lib/auth";
import { DiscordTag } from "@/components/discord-tag";
import { CaptainBriefCopy } from "@/components/captain-brief-copy";
import { captainBrief } from "@/lib/captain-brief";
import { MATCH_STATUS } from "@/lib/constants";
import { Badge, PlayerLink } from "@/components/ui";
import type { MatchPageMatch } from "./load";
import { ReportResultSection } from "./report-result";
import { RescheduleSection } from "./reschedule";
import { StandinSection } from "./standins";

/**
 * A captain's own tools for this match, below the scoreboard and any box
 * scores: the other captain's contact, then the cards that may need an answer
 * (a proposed time, a player who can't make it), then lobby setup and
 * reporting with their own anchor for the scoreboard's jump. The page renders
 * it only for a captain of this match while the season is active and the
 * series isn't complete.
 */
export function CaptainTools({
  match,
  viewer,
  renderedAt,
}: {
  match: MatchPageMatch;
  viewer: SessionUser;
  renderedAt: number;
}) {
  return (
    <section
      id={MATCH_ANCHOR.tools}
      className="scroll-mt-24 space-y-4"
      aria-labelledby="match-tools-title"
    >
      <div className="flex items-center gap-3 border-t border-line pt-6">
        <span
          aria-hidden
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-accent/25 bg-accent/10 text-accent"
        >
          ◇
        </span>
        <h2
          id="match-tools-title"
          className="font-display text-2xl font-semibold"
        >
          Captain tools
        </h2>
        <Badge className="ml-auto">Your match</Badge>
      </div>
      <OpponentLine match={match} viewer={viewer} renderedAt={renderedAt} />
      {/* These components keep their own write-time capability gates,
          including locked reporting and stranded-proposal cleanup. The
          cards that may need an answer (a proposed time, a player who
          can't make it) come first; lobby setup and reporting follow,
          with their own anchor for the scoreboard's jump. */}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <div className="min-w-0 empty:hidden">
          <RescheduleSection match={match} viewer={viewer} part="tools" />
        </div>
        <div className="min-w-0 empty:hidden">
          <StandinSection match={match} viewer={viewer} />
        </div>
      </div>
      <div id={MATCH_ANCHOR.report} className="scroll-mt-24">
        <ReportResultSection
          match={match}
          viewer={viewer}
          renderedAt={renderedAt}
        />
      </div>
    </section>
  );
}

/** Who to talk to about this match, and a brief to send them. My Team draws
 * the same line. */
export function OpponentLine({
  match,
  viewer,
  renderedAt,
}: {
  match: MatchPageMatch;
  viewer: SessionUser;
  renderedAt: number;
}) {
  const isCaptain =
    match.homeTeam.captainId === viewer.id ||
    match.awayTeam.captainId === viewer.id;
  const opposingCaptainId =
    match.homeTeam.captainId === viewer.id
      ? match.awayTeam.captainId
      : match.homeTeam.captainId;
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-xl border border-line-soft bg-surface px-4 py-2">
      <OpposingCaptain
        captainId={opposingCaptainId}
        showContact={canViewLeagueContact(viewer, opposingCaptainId, isCaptain)}
      />
      {isCaptain && match.status !== MATCH_STATUS.LIVE && match.scheduledAt && match.scheduledAt.getTime() > renderedAt ? (
        <CaptainBriefCopy
          key={`${match.id}-${match.scheduleRevision}`}
          matchId={match.id}
          brief={captainBrief({
            home: match.homeTeam.name, away: match.awayTeam.name, host: match.homeTeam.captain.name,
            kickoffMs: match.scheduledAt.getTime(), bestOf: match.bestOf,
          })}
        />
      ) : null}
    </div>
  );
}

/**
 * "Opposing captain: <name> <copyable Discord handle>" at the top of Captain
 * tools. Captains agree lobby times, hosting and reschedules with each other,
 * and the handle used to be a team page or profile away.
 */
async function OpposingCaptain({
  captainId,
  showContact,
}: {
  captainId: string;
  /** canViewLeagueContact's answer for this viewer and captain. */
  showContact: boolean;
}) {
  const captain = await prisma.user.findUnique({
    where: { id: captainId },
    select: { id: true, name: true, discordName: true, discordId: true },
  });
  if (!captain) return null;
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
      <span>Opposing captain:</span>
      <PlayerLink
        userId={captain.id}
        className="font-medium text-fg [overflow-wrap:anywhere]"
      >
        {captain.name}
      </PlayerLink>
      {showContact ? (
        captain.discordName ? (
          <DiscordTag
            name={captain.discordName}
            verified={!!captain.discordId}
          />
        ) : (
          <span className="text-xs">(no Discord on file)</span>
        )
      ) : null}
    </p>
  );
}
