import { shortTeams } from "@/lib/admin-attention";
import { DRAFT_STATUS, REGISTRATION_TYPE } from "@/lib/constants";
import {
  signFreeAgent,
  releasePlayer,
  promoteStandinToPlayer,
} from "@/app/actions/admin-roster";
import { RosterDecision, SignCandidate } from "./roster-choice";
import { standinMmrLabel } from "@/lib/standin";
import { ActionForm } from "@/components/action-form";
import { Card, CardBody, CardHeader } from "@/components/ui";
import type { AdminData, Season } from "@/components/admin/season-admin-data";
import { rosterMovesVisible } from "@/components/admin/season-admin-rules";

// Post-draft roster management: sign free agents onto short teams, release
// players who've left the league (they return to the free-agent pool).
export function RosterMoves({ season, data }: { season: Season; data: AdminData }) {
  // Visibility lives in `rosterMovesVisible` so the jump bar can ask the same
  // question. All three actions refuse until the auction has FINISHED
  // (signFreeAgent and releasePlayer check `draftRow.status !== COMPLETE`;
  // promoteGateError blocks a LIVE/PAUSED draft), and the card used to be gated
  // on the season phase alone — so from the first sale of draft night it sat
  // there fully populated with three forms that could only produce errors, with
  // "Release player" listing every player just bought.
  if (!rosterMovesVisible(season, data)) return null;

  // Pre-start DRAFT (phase walked forward, auction not yet run): promotion is
  // the ONLY legal move — promoteGateError blesses it ("they'll be auctioned
  // normally") while signFreeAgent/releasePlayer refuse until the auction is
  // COMPLETE. Rendering their forms here would be the controls-that-only-error
  // class, and the short-team banner would cry wolf over rosters that are
  // legitimately just captains.
  const preStart =
    season.status === "DRAFT" &&
    (!data.draft || data.draft.status === DRAFT_STATUS.NOT_STARTED);

  const rosteredIds = new Set(
    data.teams.flatMap((t) => t.members.map((m) => m.userId)),
  );
  const freeAgents = data.players.filter((p) => !rosteredIds.has(p.userId));
  // Withdrawn teams are neither an alarm nor a signing target: their fixtures
  // are all forfeited, so "short" is their permanent state (usually WHY they
  // withdrew), and signFreeAgent refuses them — offering them here parks a
  // player on a dead roster one mis-click away. Releasing their players stays
  // available below; that's the legitimate post-withdrawal cleanup.
  const short = preStart
    ? []
    : shortTeams(data.teams, season.teamSize).map(({ team }) => team);
  const canSign = !preStart && freeAgents.length > 0 && short.length > 0;
  const releasable = preStart
    ? []
    : data.teams.flatMap((t) =>
        t.members
          .filter((m) => !m.isCaptain)
          .map((m) => ({ value: m.id, name: m.user.name, note: `${t.name} · $${m.price} refund` })),
      );
  // Late joiners register as standins once signups close — promoting one is
  // the first step of the mid-season roster refill (promote → sign above).
  // `data.standins` deliberately unions registered STANDINs with undrafted full
  // PLAYERs (both are valid cover), but promoteStandinToPlayer only accepts a
  // STANDIN — promoteGateError refuses everyone else. Without this filter the
  // dropdown was mostly names whose promotion always errors.
  const promotableStandins = data.standins.filter(
    (s) => s.type === REGISTRATION_TYPE.STANDIN && !rosteredIds.has(s.userId),
  );
  // (The "nothing to move" early return that used to live here is part of
  // rosterMovesVisible now — one predicate, so the jump chip can't outlive the
  // card it points at.)

  return (
    <Card>
      <CardHeader
        headingLevel={2}
        title="Roster moves"
        subtitle={
          preStart
            ? "Promote standins to full players before the auction."
            : "Fill open seats, promote standins or release a player."
        }
      />
      <CardBody className="space-y-3">
        {/* A SHORT ROSTER stated outright. The only place /admin printed a
            team's size against teamSize was inside the sign form's own team
            select — which is gated on a free agent existing, so the single
            indicator that a team is a player down vanished in exactly the case
            where nobody is available to fix it. Everywhere else the league
            reports a 4-of-5 side as fully staffed, so this line is the admin's
            only warning before match night. */}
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
            {freeAgents.length === 0
              ? "No free agents are available — promote a standin below, or arrange cover per match in Standin assignments."
              : "Sign a free agent below to fill the seat."}
          </p>
        ) : null}
        {canSign ? (
          <ActionForm
            action={signFreeAgent}
            className="flex flex-wrap items-center gap-2"
          >
            <SignCandidate
              players={freeAgents.map(p => ({
                userId: p.userId, user: { name: p.user.name }, mmr: p.mmr, linked: !!p.user.discordId,
              }))}
              teams={short.map(t => ({
                id: t.id, name: t.name, size: t.members.length, baseline: data.freeAgentBaselines[t.id],
              }))}
              teamSize={season.teamSize}
            />
          </ActionForm>
        ) : null}

        {promotableStandins.length > 0 ? (
          <ActionForm
            action={promoteStandinToPlayer}
            className="flex flex-wrap items-center gap-2"
          >
            <RosterDecision
              choices={promotableStandins.map(s => ({
                value: s.userId, name: s.user.name, note: standinMmrLabel(s.mmr),
              }))}
              field="userId"
              label="Standin to promote to full player"
              placeholder="Standin…"
              action="Promote to player"
              question="Promote to full player —"
              consequence={preStart
                ? "They join the player pool. An open roll call still decides draft spots. No Discord post."
                : "They become a free agent. Sign them separately to fill a seat. No Discord post for promotion."}
            />
            <span className="text-xs text-muted">
              {preStart
                ? "If roll call is open, they still need to lock in."
                : "Promotion is silent. Sign them separately once a seat opens."}
            </span>
          </ActionForm>
        ) : null}
        {releasable.length > 0 ? (
          <ActionForm
            action={releasePlayer}
            className="flex flex-wrap items-center gap-2"
          >
            <RosterDecision
              choices={releasable}
              field="memberId"
              label="Rostered player to release"
              placeholder="Rostered player…"
              action="Release player"
              question="Release"
              consequence="They return to free agency. Their draft price is lost. Cover for unstarted matches is cancelled. Discord can mention them and notify affected standins and captains."
            />
          </ActionForm>
        ) : null}
        {!preStart ? (
          <p className="text-xs text-muted">
            Discord can announce signings and releases, mention the player and notify anyone whose cover changes.
            Releasing refunds the fee. Signing again does not restore their draft price.
            Hand over captaincy before releasing a captain.
          </p>
        ) : null}
      </CardBody>
    </Card>
  );
}
