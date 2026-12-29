import Link from "@/components/app-link";
import { cn } from "@/lib/utils";
import type { PickemControl } from "@/lib/pickem";
import { teamStripe } from "@/lib/team-tint";
import type { FormResult, HeadToHead } from "@/lib/team-matches";
import { CheckinNudgeControl } from "@/components/checkin-nudge-control";
import type { CaptainNudge } from "@/lib/checkin-nudge-service";
import { DiscordTag } from "@/components/discord-tag";
import { PickemTray } from "@/components/pickem-pick-form";
import {
  Avatar,
  Badge,
  Card,
  CardBody,
  CardHeader,
  FormStrip,
  PlayerLink,
  RankBadge,
  RoleBadges,
  TeamCrest,
} from "@/components/ui";
import type { MatchPageMatch, MatchRosterMember } from "./load";

/** One team's column of the Matchup card, built by MatchPreview. */
export type MatchupSide = {
  teamId: string;
  name: string;
  logoUrl: string | null;
  /** Roster rows, most expensive signing first. */
  roster: MatchRosterMember[];
  /** This side's standin bookings for the match. */
  subs: MatchPageMatch["standins"];
  /** Roster players a standin covers. */
  replacedIds: ReadonlySet<string | undefined>;
  form: FormResult[];
  /** The captain, only when their handle may be shown to this viewer. */
  captain: MatchRosterMember["user"] | null;
};

/**
 * Both rosters side by side: rank, roles, recent form, each player's answer
 * for match night where the viewer may see it, the standins covering, the
 * captain's optional check-in reminder and the pick'em tray.
 */
export function MatchupCard({
  match,
  roundLabel,
  h2hRow,
  sides,
  regByUser,
  rsvpByUser,
  canSeeNamedAvailability,
  awaitingReplies,
  nudge,
  pick,
}: {
  match: MatchPageMatch;
  /** matchRoundLabel of this fixture, for the pick'em tray's legend. */
  roundLabel: string;
  /** The home side's record against the away side this season. */
  h2hRow: HeadToHead | undefined;
  sides: MatchupSide[];
  regByUser: Map<string, { roles: string }>;
  rsvpByUser: Map<string, string>;
  canSeeNamedAvailability: boolean;
  /** Before kickoff a missing answer matters; after it, it is noise. */
  awaitingReplies: boolean;
  /** The viewing captain's check-in reminder, when they may send one. */
  nudge: CaptainNudge | null;
  pick: PickemControl | null;
}) {
  return (
    <Card id="match-matchup" className="scroll-mt-24 overflow-hidden">
      <CardHeader
        title="Matchup"
        headingLevel={2}
        subtitle={
          h2hRow && h2hRow.wins + h2hRow.losses + h2hRow.draws > 0
            ? `Prior meetings: ${
                h2hRow.wins > h2hRow.losses
                  ? `${match.homeTeam.name} lead ${h2hRow.wins}–${h2hRow.losses}`
                  : h2hRow.losses > h2hRow.wins
                    ? `${match.awayTeam.name} lead ${h2hRow.losses}–${h2hRow.wins}`
                    : `tied ${h2hRow.wins}–${h2hRow.losses}`
              }${h2hRow.draws ? ` (${h2hRow.draws} drawn)` : ""}`
            : "First meeting this season"
        }
      />
      <CardBody className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {sides.map((s) => (
          <div
            key={s.teamId}
            className="rounded-lg border border-line p-3"
            {...teamStripe(s.teamId)}
          >
            {/* flex-wrap: a long name keeps its line and the form drops
                under it, rather than both squeezing. */}
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
              <Link
                href={`/teams/${s.teamId}`}
                className="flex min-w-0 items-center gap-2 font-display text-base font-semibold hover:text-info"
              >
                <TeamCrest
                  name={s.name}
                  seed={s.teamId}
                  logoUrl={s.logoUrl}
                  size={24}
                  className="rounded-md"
                />
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {s.name}
                </span>
              </Link>
              {s.form.length > 0 ? (
                <FormStrip form={s.form} size={5} className="ml-auto" />
              ) : null}
            </div>
            {/* Its own line, not squeezed into the captain's roster row,
                which already truncates the name on a phone. */}
            {s.captain ? (
              <p className="mb-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                <span>Captain&apos;s Discord</span>
                <DiscordTag
                  name={s.captain.discordName}
                  verified={!!s.captain.discordId}
                />
              </p>
            ) : null}
            <ul className="space-y-1">
              {s.roster.map((m) => {
                const reg = regByUser.get(m.userId);
                const rsvp = rsvpByUser.get(m.userId);
                const replaced = s.replacedIds.has(m.userId);
                return (
                  <li
                    key={m.id}
                    className={cn(
                      "flex items-center justify-between gap-2 rounded-md px-1.5 py-1 text-sm",
                      replaced && "opacity-50",
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <Avatar
                        name={m.user.name}
                        src={m.user.avatar}
                        size={22}
                      />
                      <PlayerLink userId={m.userId} className="truncate">
                        {m.user.name}
                      </PlayerLink>
                      {m.isCaptain ? <Badge tone="accent">C</Badge> : null}
                      <RankBadge rankTier={m.user.rankTier} />
                      <RoleBadges roles={reg?.roles ?? ""} />
                    </span>
                    {replaced || canSeeNamedAvailability ? (
                      <span className="shrink-0 text-xs">
                        {replaced ? (
                          <span className="text-muted">standin covers</span>
                        ) : rsvp === "IN" ? (
                          <span className="text-success">✓ in</span>
                        ) : rsvp === "OUT" ? (
                          <span className="text-danger">✗ out</span>
                        ) : awaitingReplies ? (
                          <span className="text-muted">no reply</span>
                        ) : null}
                      </span>
                    ) : null}
                  </li>
                );
              })}
              {s.subs.map((sub) => {
                // Standins RSVP like everyone else — captains need to see
                // whether the cover actually confirmed for match night.
                const subRsvp = rsvpByUser.get(sub.standin.id);
                return (
                  <li
                    key={sub.id}
                    className="flex items-center justify-between gap-2 rounded-md px-1.5 py-1 text-sm"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="text-xs">🔁</span>
                      <PlayerLink
                        userId={sub.standin.id}
                        className="truncate"
                      >
                        {sub.standin.name}
                      </PlayerLink>
                      <span className="truncate text-xs text-muted">
                        {sub.replaced
                          ? `in for ${sub.replaced.name}`
                          : "filling an open seat"}
                      </span>
                    </span>
                    {canSeeNamedAvailability ? (
                      <span className="shrink-0 text-xs">
                        {subRsvp === "IN" ? (
                          <span className="text-success">✓ in</span>
                        ) : subRsvp === "OUT" ? (
                          <span className="text-danger">✗ out</span>
                        ) : awaitingReplies ? (
                          <span className="text-muted">no reply</span>
                        ) : null}
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            {nudge && s.teamId === nudge.teamId ? (
              <CheckinNudgeControl matchId={match.id} nudge={nudge} />
            ) : null}
          </div>
        ))}
      </CardBody>
      {pick ? (
        <PickemTray
          control={pick}
          matchId={match.id}
          roundLabel={roundLabel}
          home={{
            id: match.homeTeamId,
            name: match.homeTeam.name,
            logoUrl: match.homeTeam.logoUrl,
          }}
          away={{
            id: match.awayTeamId,
            name: match.awayTeam.name,
            logoUrl: match.awayTeam.logoUrl,
          }}
          locksAt={match.scheduledAt?.getTime() ?? null}
          className="border-t border-line-soft px-4 py-3"
        />
      ) : null}
    </Card>
  );
}
