import { shortTeams } from "@/lib/admin-attention";
import { DRAFT_STATUS, REGISTRATION_TYPE } from "@/lib/constants";
import {
  signFreeAgent,
  releasePlayer,
  promoteStandinToPlayer,
} from "@/app/actions/admin-roster";
import { pageLimit, type StaffScope } from "@/lib/staff-permissions";
import { SignCandidate } from "./roster-choice";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Card, CardBody, CardHeader } from "@/components/ui";
import type { AdminData, Season } from "@/components/admin/season-admin-data";
import { rosterMovesVisible } from "@/components/admin/season-admin-rules";

/**
 * Which roster moves are open now, for the card and every person's row. All
 * three actions refuse until the auction has FINISHED (signFreeAgent and
 * releasePlayer check `draftRow.status !== COMPLETE`), so `rosterMovesVisible`
 * gates them, not the season phase alone.
 */
export function rosterMoveOptions(season: Season, data: AdminData) {
  const visible = rosterMovesVisible(season, data);
  // Pre-start DRAFT (phase walked forward, auction not yet run): promotion is
  // the ONLY legal move — promoteGateError blesses it ("they'll be auctioned
  // normally") while signFreeAgent/releasePlayer refuse until the auction is
  // COMPLETE. A short-team banner would cry wolf over rosters that are
  // legitimately just captains.
  const preStart =
    season.status === "DRAFT" &&
    (!data.draft || data.draft.status === DRAFT_STATUS.NOT_STARTED);
  // Withdrawn teams are neither an alarm nor a signing target: their fixtures
  // are all forfeited, so "short" is their permanent state, and signFreeAgent
  // refuses them. Releasing their players stays available.
  const short = !visible || preStart
    ? []
    : shortTeams(data.teams, season.teamSize).map(({ team }) => team);
  return {
    visible, preStart, short, teamSize: season.teamSize,
    seats: short.map((t) => ({
      id: t.id, name: t.name, size: t.members.length, baseline: data.freeAgentBaselines[t.id],
    })),
  };
}

type Moves = ReturnType<typeof rosterMoveOptions>;
type Reg = AdminData["players"][number];
type Seat = { team: AdminData["teams"][number]; member: AdminData["teams"][number]["members"][number] };

/** What one person can be moved to now: signed, promoted or released. */
export function PersonMoves({ moves, reg, seat, scope }: {
  moves: Moves; reg?: Reg; seat?: Seat; scope?: StaffScope;
}) {
  const { visible, preStart, teamSize } = moves;
  if (!visible) return null;
  if (pageLimit(scope, { userIds: [seat?.member.userId ?? reg?.userId], teamIds: [seat?.team.id] })) return null;
  const seats = moves.seats.filter((t) => !pageLimit(scope, { teamIds: [t.id] }));
  if (seat) {
    if (preStart || seat.member.isCaptain) return null;
    const { member, team } = seat;
    return (
      <ActionForm action={releasePlayer} hidden={{ memberId: member.id }}>
        <SubmitButton
          variant="secondary" size="sm" className="min-h-11 text-danger-soft"
          confirm={`Release ${member.user.name} from ${team.name}?\n\n$${member.price} refund. They return to free agency. Their draft price is lost. Cover for unstarted matches is cancelled. Discord can mention them and notify affected standins and captains.`}
        >
          Release player
        </SubmitButton>
      </ActionForm>
    );
  }
  if (!reg) return null;
  // Late joiners register as standins once signups close: promoting one is
  // the first step of a mid-season refill. promoteGateError accepts only a
  // STANDIN registration.
  if (reg.type === REGISTRATION_TYPE.STANDIN) {
    return (
      <ActionForm action={promoteStandinToPlayer} hidden={{ userId: reg.userId }} className="flex flex-wrap items-center gap-2">
        <SubmitButton
          variant="secondary" size="sm" className="min-h-11"
          confirm={`Promote to full player — ${reg.user.name}?\n\n${preStart
            ? "They join the player pool. An open roll call still decides draft spots. No Discord post."
            : "They become a free agent. Sign them separately to fill a seat. No Discord post for promotion."}`}
        >
          Promote to player
        </SubmitButton>
        <span className="text-xs text-muted">
          {preStart
            ? "If roll call is open, they still need to lock in."
            : "Promotion is silent. Sign them separately once a seat opens."}
        </span>
      </ActionForm>
    );
  }
  if (preStart || seats.length === 0) return null;
  return (
    <ActionForm action={signFreeAgent} className="flex flex-wrap items-center gap-2">
      <SignCandidate
        player={{ userId: reg.userId, user: { name: reg.user.name }, mmr: reg.mmr, linked: !!reg.user.discordId }}
        teams={seats}
        teamSize={teamSize}
        overrideAllowed={!scope}
      />
    </ActionForm>
  );
}

// Post-draft roster management: which teams are short, and where the moves
// are. Each move sits on the person it moves, in Signups below.
export function RosterMoves({ season, data }: { season: Season; data: AdminData }) {
  const { visible, preStart, short } = rosterMoveOptions(season, data);
  if (!visible) return null;
  const rosteredIds = new Set(
    data.teams.flatMap((t) => t.members.map((m) => m.userId)),
  );
  const freeAgents = data.players.filter((p) => !rosteredIds.has(p.userId)).length;
  return (
    <Card>
      <CardHeader
        headingLevel={2}
        title="Roster moves"
        subtitle={
          preStart
            ? "Open a standin in Signups below to promote them before the auction."
            : "Open someone in Signups below to sign, promote or release them."
        }
      />
      {preStart ? null : (
        <CardBody className="space-y-3">
          {/* A SHORT ROSTER stated outright: everywhere else the league reports
              a 4-of-5 side as fully staffed, so this line is the admin's only
              warning before match night. */}
          {short.length > 0 ? (
            <p className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-fg">
              <b>
                {short.length} team
                {short.length === 1 ? " is" : "s are"} short of{" "}
                {season.teamSize}:
              </b>{" "}
              {short
                .map((t) => `${t.name} (${t.members.length})`)
                .join(", ")}
              .{" "}
              {freeAgents === 0
                ? "No free agents are available — promote a standin, or book cover on each match."
                : `Sign one of ${freeAgents} free agent${freeAgents === 1 ? "" : "s"} to fill the seat.`}
            </p>
          ) : null}
          <p className="text-xs text-muted">
            Discord can announce signings and releases, mention the player and notify anyone whose cover changes.
            Releasing refunds the fee. Signing again does not restore their draft price.
            Hand over captaincy before releasing a captain.
          </p>
        </CardBody>
      )}
    </Card>
  );
}
