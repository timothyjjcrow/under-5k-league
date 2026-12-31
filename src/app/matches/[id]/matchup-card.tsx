import Link from "@/components/app-link";
import { cn } from "@/lib/utils";
import type { PickemControl } from "@/lib/pickem";
import { lineupByPosition } from "@/lib/lineup-positions";
import { DOTA_ROLES } from "@/lib/roles";
import type { FormResult, HeadToHead } from "@/lib/team-matches";
import { CheckinNudgeControl } from "@/components/checkin-nudge-control";
import type { CaptainNudge } from "@/lib/checkin-nudge-service";
import { DiscordTag } from "@/components/discord-tag";
import { PickemTray } from "@/components/pickem-pick-form";
import {
  Avatar,
  Badge,
  Card,
  CardHeader,
  FormStrip,
  PlayerLink,
  RankBadge,
  RoleBadges,
  TeamCrest,
} from "@/components/ui";
import type { ReactNode } from "react";
import type { MatchPageMatch, MatchRosterMember } from "./load";

/** One team's side of the Matchup card, built by MatchPreview. */
export type MatchupSide = {
  teamId: string;
  name: string;
  logoUrl: string | null;
  /** Roster rows, most expensive signing first. */
  roster: MatchRosterMember[];
  /** This side's standin bookings for the match. */
  subs: MatchPageMatch["standins"];
  form: FormResult[];
  /** The captain, only when their handle may be shown to this viewer. */
  captain: MatchRosterMember["user"] | null;
};

/** Someone expected to play this match: a roster player, or their standin. */
type Player = {
  userId: string;
  name: string;
  avatar: string | null;
  rankTier: number | null;
  isCaptain: boolean;
  /** Signup positions: the covered player's for a standin. */
  roles: string;
  /** Set for a standin; `null` name when they fill an open seat. */
  standin: { replaced: { id: string; name: string } | null } | null;
};

/** The five expected to play: each standin sits in the seat they cover. */
export function matchLineup(side: Pick<MatchupSide, "roster" | "subs">, regByUser: Map<string, { roles: string }>): Player[] {
  const covering = new Map(side.subs.flatMap((sub) => sub.replaced ? [[sub.replaced.id, sub] as const] : []));
  const standin = (sub: MatchPageMatch["standins"][number], roles: string): Player => ({
    userId: sub.standin.id,
    name: sub.standin.name,
    avatar: null,
    rankTier: null,
    isCaptain: false,
    roles,
    standin: { replaced: sub.replaced },
  });
  const rostered = new Set(side.roster.map((m) => m.userId));
  return [
    ...side.roster.map((m) => {
      const roles = regByUser.get(m.userId)?.roles ?? "";
      const sub = covering.get(m.userId);
      return sub ? standin(sub, roles) : {
        userId: m.userId,
        name: m.user.name,
        avatar: m.user.avatar,
        rankTier: m.user.rankTier,
        isCaptain: m.isCaptain,
        roles,
        standin: null,
      };
    }),
    // An open seat, or cover for someone who has left the roster since.
    ...side.subs.filter((sub) => !sub.replaced || !rostered.has(sub.replaced.id)).map((sub) => standin(sub, "")),
  ];
}

/**
 * Both teams in one card, read across: who plays each position for either
 * side, with their rank, the positions they picked, and their answer for
 * match night where the viewer may see it. Under it, the captain's optional
 * check-in reminder, the numbers (`children`) and the pick'em tray.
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
  children,
}: {
  match: MatchPageMatch;
  /** matchRoundLabel of this fixture, for the pick'em tray's legend. */
  roundLabel: string;
  /** The home side's record against the away side this season. */
  h2hRow: HeadToHead | undefined;
  /** Home, then away. */
  sides: [MatchupSide, MatchupSide];
  regByUser: Map<string, { roles: string }>;
  rsvpByUser: Map<string, string>;
  canSeeNamedAvailability: boolean;
  /** Before kickoff a missing answer matters; after it, it is noise. */
  awaitingReplies: boolean;
  /** The viewing captain's check-in reminder, when they may send one. */
  nudge: CaptainNudge | null;
  pick: PickemControl | null;
  /** The two teams' season numbers (TaleOfTheTape). */
  children?: ReactNode;
}) {
  const [home, away] = sides.map((s) => lineupByPosition(matchLineup(s, regByUser)));
  const rows = Array.from({ length: Math.max(home.length, away.length) }, (_, i) => {
    const position = home[i]?.position ?? away[i]?.position ?? null;
    return {
      label: DOTA_ROLES.find((role) => role.key === position)?.label ?? "Extra",
      home: home[i]?.player ?? null,
      away: away[i]?.player ?? null,
    };
  });
  const answer = (player: Player) => {
    if (!canSeeNamedAvailability) return null;
    const rsvp = rsvpByUser.get(player.userId);
    return rsvp === "IN" ? (
      <span className="text-success">✓ in</span>
    ) : rsvp === "OUT" ? (
      <span className="text-danger">✗ out</span>
    ) : awaitingReplies ? (
      <span className="text-muted">no reply</span>
    ) : null;
  };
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
      <table className="mx-auto w-full max-w-3xl table-fixed border-collapse text-sm">
        <caption className="sr-only">
          Who plays each position for {match.homeTeam.name} and {match.awayTeam.name}
        </caption>
        <colgroup>
          <col />
          <col className="w-[4.25rem] sm:w-36" />
          <col />
        </colgroup>
        <thead>
          <tr className="border-b border-line-soft">
            <TeamHead side={sides[0]} />
            <th scope="col"><span className="sr-only">Position</span></th>
            <TeamHead side={sides[1]} right />
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-b border-line-soft/60">
              <PlayerCell player={row.home} answer={answer} />
              <th scope="row" className="px-0.5 py-2 text-center text-[11px] font-medium uppercase leading-tight tracking-wider text-muted">
                {row.label}
              </th>
              <PlayerCell player={row.away} answer={answer} right />
            </tr>
          ))}
        </tbody>
      </table>
      <p className="px-4 py-2.5 text-center text-xs text-muted">
        Lined up from the positions each player picked at signup. Teams choose their own on the night.
      </p>
      {sides.map((s) => (
        nudge && s.teamId === nudge.teamId ? (
          <div key={s.teamId} className="px-4 pb-3">
            <CheckinNudgeControl matchId={match.id} nudge={nudge} />
          </div>
        ) : null
      ))}
      {children}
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

/** A team's crest, name, recent form and, for league players, its captain's Discord. */
function TeamHead({ side: s, right = false }: { side: MatchupSide; right?: boolean }) {
  return (
    <th scope="col" className={cn("px-3 py-3 align-top font-normal sm:px-4", right ? "pl-0 text-right" : "pr-0 text-left")}>
      <div className={cn("flex min-w-0 flex-col gap-2", right ? "items-end" : "items-start")}>
        <Link
          href={`/teams/${s.teamId}`}
          className={cn(
            "flex min-w-0 max-w-full items-center gap-2 font-display text-base font-semibold leading-tight hover:text-info max-sm:flex-col max-sm:gap-1",
            right ? "flex-row-reverse max-sm:items-end" : "max-sm:items-start",
          )}
        >
          <TeamCrest name={s.name} seed={s.teamId} logoUrl={s.logoUrl} size={28} className="rounded-md" />
          <span className="min-w-0 max-w-full [overflow-wrap:anywhere]">{s.name}</span>
        </Link>
        {s.form.length > 0 ? <FormStrip form={s.form} size={5} /> : null}
        {s.captain ? (
          <div className={cn("flex min-w-0 max-w-full flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted", right && "justify-end")}>
            <span>Captain&apos;s Discord</span>
            <DiscordTag name={s.captain.discordName} verified={!!s.captain.discordId} />
          </div>
        ) : null}
      </div>
    </th>
  );
}

function PlayerCell({ player, answer, right = false }: {
  player: Player | null;
  answer: (player: Player) => ReactNode;
  right?: boolean;
}) {
  const cell = cn("px-3 py-2 align-middle sm:px-4", right ? "pl-0 text-right" : "pr-0");
  if (!player) return <td className={cn(cell, "text-xs text-muted")}>Open seat</td>;
  const row = cn("flex min-w-0 items-center gap-x-2 gap-y-1", right && "flex-row-reverse");
  const reply = answer(player);
  return (
    <td className={cell}>
      <div className={row}>
        <span className="hidden shrink-0 sm:inline-flex">
          <Avatar name={player.name} src={player.avatar} size={28} />
        </span>
        <div className="min-w-0 flex-1 space-y-1">
          <div className={row}>
            <PlayerLink userId={player.userId} className="truncate font-medium">{player.name}</PlayerLink>
            {player.isCaptain ? <Badge tone="accent">C</Badge> : null}
          </div>
          <div className={cn(row, "flex-wrap text-xs")}>
            {player.standin ? (
              <span className="min-w-0 text-muted [overflow-wrap:anywhere]">
                Standin{player.standin.replaced ? <>{" for "}{player.standin.replaced.name}</> : ", open seat"}
              </span>
            ) : (
              <>
                <RankBadge rankTier={player.rankTier} />
                <RoleBadges roles={player.roles} labelled pillClassName="max-sm:h-4 max-sm:min-w-4 max-sm:px-0.5 max-sm:text-[10px]" />
              </>
            )}
            {reply}
          </div>
        </div>
      </div>
    </td>
  );
}
