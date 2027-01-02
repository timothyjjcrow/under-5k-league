import type { ReactNode } from "react";
import {
  DRAFT_STATUS,
  REGISTRATION_TYPE,
  SEASON_STATUS,
} from "@/lib/constants";
import { addCaptain } from "@/app/actions/admin-captains-draft";
import { withdrawSignup, reinstateSignup } from "@/app/actions/admin-roster";
import {
  getGuildConfig,
  sweepGuildMemberships,
  type GuildMembership,
} from "@/lib/discord-roles";
import { signupNeedsReview } from "@/lib/signup-readiness";
import {
  signupRemovalBlockers,
  type SignupRemovalBlocker,
} from "@/lib/registration";
import { AdminSignupReview, type SignupReviewRow } from "@/components/admin-signup-review";
import { draftSetupOpen } from "@/lib/draft-setup";
import { standinMmrLabel } from "@/lib/standin";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { AdminPlayerRankEditor } from "@/components/admin-player-rank-editor";
import {
  Avatar,
  Badge,
  Card,
  CardBody,
  CardHeader,
  FoldChevron,
  PlayerLink,
  RankMedal,
  textLink,
} from "@/components/ui";
import { pageLimit, type StaffScope } from "@/lib/staff-permissions";
import { LeagueBanEditor } from "@/components/admin-league-ban";
import { AdminAnchor } from "@/components/admin/admin-section";
import { PersonMoves, rosterMoveOptions } from "@/components/admin/roster-moves";
import type { AdminData, Season } from "@/components/admin/season-admin-data";
import {
  SignupRowMeta,
  regSignupFlags,
} from "@/components/admin/signup-row-meta";

/**
 * Stands in for a signup row's "remove" when withdrawSignup would only refuse
 * it (see signupRemovalBlockers). The fix must be readable on touch screens.
 */
function RemovalBlockedNote({ blocker }: { blocker: SignupRemovalBlocker }) {
  return (
    <details className="min-w-0 max-w-full text-xs leading-relaxed [overflow-wrap:anywhere]">
      <summary className="min-h-10 cursor-pointer content-center text-info">
        {blocker.note}
      </summary>
      <p className="max-w-xs pb-2 text-left text-muted">{blocker.fix}</p>
    </details>
  );
}

/**
 * Everyone in the season on one list, on People: captains, players, standins
 * and removed signups, a line each. Tapping a line opens everything about
 * that person: the signup's flags and Discord, their medal and MMR, and the
 * moves open to them now (make captain, sign, promote, release, remove,
 * reinstate). Teams sits above it; the auction is the Draft card on Season.
 */
export function SignupControls({
  season,
  data,
  scope,
}: {
  season: Season;
  data: AdminData;
  /** A moderator's limits: what they can't do is left out, with the reason. */
  scope?: StaffScope;
}) {
  const setupOpen = draftSetupOpen(season.status, data.draft?.status);
  const seasonOver = season.status === SEASON_STATUS.COMPLETE;
  const auctionDone = data.draft?.status === DRAFT_STATUS.COMPLETE;
  const auctionLive = data.draft?.status === DRAFT_STATUS.IN_PROGRESS ||
    data.draft?.status === DRAFT_STATUS.PAUSED;
  const captained = new Map(data.teams.map((t) => [t.captainId, t]));
  const seats = new Map(data.teams.flatMap((t) =>
    t.members.map((m) => [m.userId, { member: m, team: t }] as const),
  ));
  // Real STANDIN registrations only: data.standins also carries undrafted
  // PLAYERs for the cover pickers, and those are in data.players already.
  const standinRegs = data.standins.filter(
    (s) => s.type === REGISTRATION_TYPE.STANDIN,
  );
  const people = [...data.players, ...standinRegs];
  // Rows withdrawSignup can only refuse (rostered, or owing cover on an
  // unplayed match) get a note instead of a "remove" button. Mid-season that
  // is every drafted player in the list below.
  const removalBlockers = signupRemovalBlockers({
    teams: data.teams,
    assignments: data.assignments,
    matches: data.matches,
  });
  // The signup lists' "is this player actually IN the Discord server?" chips.
  // STARTED here, never awaited: this card is on /admin's blocking path, which
  // must stay Discord-free (the DiscordSection rule) — each row's chip
  // suspends on this promise individually, so the list and its make-captain /
  // remove controls paint immediately and the chips stream in when the
  // rate-paced sweep answers. The catch degrades a sweep-level failure to the
  // chips' honest "couldn't check" state; a Discord outage must never cost the
  // panel. (The funnel card and the Start-draft confirm sweep the same ids —
  // the membership memo and its in-flight dedupe make the third consumer
  // nearly free.)
  const guildCfg = getGuildConfig();
  const linkedIds = [
    ...new Set(
      people
        .map((p) => p.user.discordId)
        .filter((id): id is string => !!id),
    ),
  ];
  const membershipSweep =
    guildCfg && linkedIds.length > 0
      ? sweepGuildMemberships(linkedIds, guildCfg).catch(
          () => new Map<string, GuildMembership>(),
        )
      : null;

  const moves = rosterMoveOptions(season, data);
  /** The league ban form, or why it can't be used on them now. */
  const banForm = (
    user: { id: string; name: string },
    opts: { captain: boolean; teamName?: string; inAuction?: boolean },
  ) => {
    if (pageLimit(scope, { userIds: [user.id] })) return null;
    const wait = opts.captain
      ? "To ban them from the league, hand the team to someone else first."
      : opts.inAuction
        ? "A league ban has to wait until the auction finishes."
        : null;
    return wait ? (
      <p className="text-xs text-muted">{wait}</p>
    ) : (
      <LeagueBanEditor
        userId={user.id}
        name={user.name}
        seasonOpen={!seasonOver}
        teamName={opts.teamName}
      />
    );
  };
  const row = (p: AdminData["players"][number]) => {
    const flags = regSignupFlags(p, season.maxMmr);
    const seat = seats.get(p.userId);
    const captainOf = captained.get(p.userId);
    const standin = p.type === REGISTRATION_TYPE.STANDIN;
    const freeAgent = auctionDone && !seat && !standin;
    const volunteered = setupOpen && !captainOf && !standin && p.wantsCaptain;
    const needsReview = signupNeedsReview(flags, !!p.user.discordId);
    const limit = pageLimit(scope, { userIds: [p.userId] });
    const mmrLimit = pageLimit(scope, { userIds: [p.userId], teamIds: [seat?.team.id] });
    return {
      key: p.id,
      name: p.user.name,
      kind: captainOf ? "captain" as const : standin ? "standin" as const : "player" as const,
      needsReview,
      flagged: flags.some((f) => f.tone === "accent"),
      volunteered,
      linked: !!p.user.discordId,
      mmr: p.mmr,
      team: seat?.team.name,
      freeAgent,
      node: (
        <PersonFold
          user={p.user}
          mmr={p.mmr}
          status={captainOf ? `Captain of ${captainOf.name}`
            : seat ? seat.team.name
              : standin ? "Standin" : freeAgent ? "Free agent" : volunteered ? "Wants captain" : null}
          // Why they need a look, on the line itself: a review pass reads the
          // reasons without opening anyone.
          chips={needsReview ? [
            ...(p.user.discordId ? [] : ["No Discord link"]),
            ...flags.filter((f) => f.tone === "accent").map((f) => f.label),
          ] : []}
        >
          <SignupRowMeta
            reg={p}
            sweep={membershipSweep}
            maxMmr={season.maxMmr}
            leading={
              p.user.fhUnavailable === true ? (
                <Badge
                  tone="danger"
                  title="OpenDota reports their match data as private — automatic result import can't see this player's games"
                >
                  private data
                </Badge>
              ) : null
            }
          />
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <PlayerLink userId={p.userId} className="text-info">
              Open profile
            </PlayerLink>
            {captainOf ? (
              <a href="#adm-teams" className={textLink("inline-flex min-h-11 items-center text-xs")}>
                Team tools ↑
              </a>
            ) : null}
            {!scope && setupOpen && !captainOf && !standin ? (
              <ActionForm
                action={addCaptain}
                hidden={{
                  userId: p.userId,
                  expectedActiveSeasonId: season.id,
                }}
              >
                {/* Confirmed because an undo can be expensive: removing a
                    captain again deletes the team and, once fixtures exist,
                    the season's whole schedule. Change captain is the cheap
                    way back. Also a real SubmitButton, so it has a pending
                    state and can't be double-submitted. */}
                <SubmitButton
                  variant="ghost"
                  size="sm"
                  className="min-h-11 bg-accent/10 text-accent hover:underline sm:min-h-9"
                  confirm={`Make ${p.user.name} captain of a new team? ${p.wantsCaptain ? "They volunteered to captain." : "They did not volunteer. Confirm they agreed."}\n\n${p.user.discordId ? "Discord can mention them if announcements are on." : "No Discord link. Contact them directly."}\n\nTo keep the schedule later, use Change captain. Deleting a team clears any existing schedule.`}
                >
                  make captain
                </SubmitButton>
              </ActionForm>
            ) : null}
            {/* NOT phase-gated: withdrawGateError is the real gate, and a
                player who ghosts mid-draft has to leave the pool. Rows it can
                only refuse (removalBlockers) show why instead of a button
                that can only error. */}
            {seasonOver || captainOf || limit ? null : removalBlockers.has(p.userId) ? (
              <RemovalBlockedNote blocker={removalBlockers.get(p.userId)!} />
            ) : (
              <ActionForm
                action={withdrawSignup}
                hidden={{ registrationId: p.id }}
              >
                <SubmitButton
                  variant="ghost"
                  size="sm"
                  className="min-h-11 text-danger-soft hover:underline sm:min-h-9"
                  confirm={
                    standin
                      ? `Remove ${p.user.name}'s standin signup? They leave the standin lists and can't re-add themselves — you can reinstate them from this list.`
                      : season.status === "SIGNUPS"
                        ? `Remove ${p.user.name}'s signup? They leave the player pool and can't re-add themselves — you can reinstate them from this list.`
                        : `Remove ${p.user.name}'s signup? They leave the draft pool and the free-agent and standin lists — you can reinstate them from this list.`
                  }
                >
                  remove
                </SubmitButton>
              </ActionForm>
            )}
          </div>
          <PersonMoves moves={moves} reg={p} seat={seat} scope={scope} />
          {limit || mmrLimit ? (
            <p className="text-xs text-muted">{limit ?? mmrLimit}</p>
          ) : null}
          {seasonOver || mmrLimit ? null : (
            <AdminPlayerRankEditor
              key={`${p.id}:${p.mmr}:${p.user.rankTier}:${p.user.rankTierManual}`}
              registrationId={p.id}
              name={p.user.name}
              mmr={p.mmr}
              rankTier={p.user.rankTier}
              rankTierManual={p.user.rankTierManual}
              mmrLocked={auctionLive && !standin}
            />
          )}
          {banForm(p.user, {
            captain: !!captainOf,
            teamName: seat?.team.name,
            inAuction: auctionLive && !standin,
          })}
        </PersonFold>
      ),
    };
  };
  const listed = new Set(people.map((p) => p.userId));
  const rows: SignupReviewRow[] = [
    ...data.players.filter((p) => captained.has(p.userId)).map(row),
    ...data.players.filter((p) => !captained.has(p.userId)).map(row),
    ...standinRegs.map(row),
    // On a roster without an active signup: they can still be released.
    ...data.teams.flatMap((t) => t.members
      .filter((m) => !listed.has(m.userId))
      .map((m) => ({
        key: m.id, name: m.user.name, kind: m.userId === t.captainId ? "captain" as const : "player" as const, needsReview: false, flagged: false,
        volunteered: false, linked: !!m.user.discordId, mmr: 0, team: t.name,
        node: (
          <PersonFold user={m.user} mmr={null} status={m.userId === t.captainId ? `Captain of ${t.name}` : t.name}>
            <PlayerLink userId={m.userId} className="text-info">Open profile</PlayerLink>
            <PersonMoves moves={moves} seat={{ member: m, team: t }} scope={scope} />
            {banForm(m.user, {
              captain: m.userId === t.captainId,
              teamName: t.name,
              inAuction: auctionLive,
            })}
          </PersonFold>
        ),
      }))),
    // Removal is sticky (the player can't re-add themselves from /me), so it
    // has to be undoable from here.
    ...data.removed.map((r) => ({
      key: r.id, name: r.user.name, kind: "removed" as const, needsReview: false, flagged: false,
      volunteered: false, linked: !!r.user.discordId, mmr: r.mmr,
      node: (
        <PersonFold user={r.user} mmr={r.mmr} status={r.type === REGISTRATION_TYPE.PLAYER ? "Removed player" : "Removed standin"}>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <PlayerLink userId={r.userId} className="text-info">Open profile</PlayerLink>
            {seasonOver || pageLimit(scope, { userIds: [r.userId] }) ? null : r.type === REGISTRATION_TYPE.PLAYER && auctionLive ? (
              // reinstateSignup refuses a player signup while the auction runs
              // (they'd rejoin a pool mid-lot), so say when it opens instead
              // of offering a button that fails.
              <span className="text-xs text-muted">reinstate after the auction</span>
            ) : (
              <ActionForm action={reinstateSignup} hidden={{ registrationId: r.id }}>
                <SubmitButton variant="ghost" size="sm" className="min-h-11 text-info">
                  reinstate
                </SubmitButton>
              </ActionForm>
            )}
          </div>
          {banForm(r.user, { captain: false })}
        </PersonFold>
      ),
    })),
  ];

  return (
    <AdminAnchor id="adm-signups">
      <Card>
        <CardHeader
          headingLevel={2}
          title="Signups"
          subtitle={
            setupOpen
              ? "Everyone in the season. Tap someone for their controls. Each new captain gets a team."
              : "Everyone in the season: captains, players, standins and removed signups. Tap someone for their controls."
          }
        />
        <CardBody>
          {rows.length === 0 ? (
            <p className="text-sm text-muted">Nobody has signed up yet.</p>
          ) : (
            <AdminSignupReview
              label="Everyone in the season"
              listClassName="divide-y divide-line rounded-lg border border-line"
              rows={rows}
            />
          )}
        </CardBody>
      </Card>
    </AdminAnchor>
  );
}

/** One person on one line, with everything an admin can do about them inside. */
function PersonFold({ user, mmr, status, chips = [], children }: {
  user: { name: string; avatar?: string | null; rankTier?: number | null };
  /** Null when no signup states one. */
  mmr: number | null;
  status: string | null;
  chips?: string[];
  children: ReactNode;
}) {
  return (
    <details className="group/person">
      <summary className="flex min-h-12 cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 px-3 py-1.5 text-sm hover:bg-surface-2 [&::-webkit-details-marker]:hidden">
        <Avatar name={user.name} src={user.avatar ?? null} size={24} />
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="min-w-0 truncate font-medium">{user.name}</span>
            {/* Medal beside the claimed number: the pair is what makes an
                inflated claim scannable. */}
            <RankMedal rankTier={user.rankTier ?? null} size={18} className="shrink-0" />
            {mmr === null ? null : (
              <span className="shrink-0 text-xs text-muted">{standinMmrLabel(mmr)}</span>
            )}
          </span>
          {status || chips.length ? (
            <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted [overflow-wrap:anywhere]">
              {status}
              {chips.map((c) => <span key={c} className="text-accent">{c}</span>)}
            </span>
          ) : null}
        </span>
        <FoldChevron className="shrink-0 text-muted group-open/person:rotate-180" />
      </summary>
      <div className="space-y-2 bg-bg/40 px-3 pb-3 pt-1 text-sm">{children}</div>
    </details>
  );
}
