import { loserNextRound } from "@/lib/playoff-match-context";
import type { Match } from "@prisma/client";
import Link from "@/components/app-link";
import { editTeamIdentity, uploadTeamLogo } from "@/app/actions/teams";
import { DiscordTag } from "@/components/discord-tag";
import { playoffStatusLine } from "@/components/playoff-outlook";
import { TeamCoachesCard } from "@/components/scrims/scrim-controls";
import { TeamIdentityForm } from "@/components/team-identity-form";
import {
  Avatar,
  Badge,
  Card,
  CardBody,
  CardHeader,
  LinkArrow,
  PlayerLink,
  RankBadge,
  RoleBadges,
  textLink,
} from "@/components/ui";
import type { SessionUser } from "@/lib/auth";
import { CAPTAINS_ANCHOR } from "@/lib/captains";
import { MATCH_STATUS, SEASON_STATUS } from "@/lib/constants";
import { standingSummary, tablePlace } from "@/lib/home-slate";
import { projectPlayoffField } from "@/lib/playoff-field";
import { prisma } from "@/lib/prisma";
import type { SeasonSnapshot } from "@/lib/queries";
import { playoffOutlookShown, seasonScenarioReport } from "@/lib/stakes";
import { canEditTeamIdentity } from "@/lib/team-identity";
import { rosterOrder } from "@/lib/team-roster";
import { getTeamJersey } from "@/lib/team-jerseys";
import {
  canViewLeagueContact,
  hasActiveLeagueParticipation,
} from "@/lib/visibility";
import { cn } from "@/lib/utils";

const MMR = new Intl.NumberFormat("en-US");

/**
 * The roster with each player's signup rank, positions and Discord handle,
 * and where the team stands. Roster moves stay with the admins.
 */
export async function RosterDesk({
  snapshot,
  matches,
  team,
  viewer,
}: {
  snapshot: SeasonSnapshot;
  matches: Match[];
  team: { id: string; captainId: string };
  viewer: SessionUser;
}) {
  const { season } = snapshot;
  const [members, signups] = await Promise.all([
    prisma.teamMember.findMany({
      where: { seasonId: season.id, teamId: team.id },
      orderBy: { createdAt: "asc" },
      select: {
        userId: true,
        isCaptain: true,
        price: true,
        user: {
          select: { name: true, avatar: true, rankTier: true, discordName: true, discordId: true },
        },
      },
    }),
    prisma.registration.findMany({
      where: { seasonId: season.id, user: { teamMemberships: { some: { teamId: team.id } } } },
      select: { userId: true, mmr: true, roles: true },
    }),
  ]);
  const roster = rosterOrder(members);
  const signupOf = new Map(signups.map((row) => [row.userId, row]));
  // Being on a roster is a current team role, so league contact is theirs
  // whatever their registration row says (visibility.ts).
  const contact = hasActiveLeagueParticipation(
    snapshot.myReg?.status === "ACTIVE",
    true,
  );
  const captain = team.captainId === viewer.id;
  const linked = roster.filter(m => m.user.discordId && canViewLeagueContact(viewer, m.userId, contact)).length;
  const playing = season.status === SEASON_STATUS.REGULAR_SEASON || season.status === SEASON_STATUS.PLAYOFFS;
  return (
    <div
      id={CAPTAINS_ANCHOR.roster}
      className={cn(
        "grid scroll-mt-32 grid-cols-1 items-start gap-4",
        playing && "lg:grid-cols-[minmax(0,1fr)_20rem]",
      )}
    >
      <Card className="min-w-0">
        <CardHeader
          headingLevel={2}
          title="Roster"
          subtitle={`${linked} of ${roster.length} linked Discord. Only linked accounts can be pinged about a match.`}
        />
        <CardBody className="py-1">
          <ul aria-label="Your roster" className="divide-y divide-line-soft text-sm">
            {roster.map((m) => {
              const signup = signupOf.get(m.userId);
              return (
                <li key={m.userId} className="flex min-w-0 items-center gap-3 py-1">
                  <Avatar name={m.user.name} src={m.user.avatar} size={32} className="shrink-0" />
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 py-1">
                    <PlayerLink
                      userId={m.userId}
                      className="inline-flex min-h-9 min-w-6 items-center font-medium [overflow-wrap:anywhere]"
                    >
                      {m.user.name}
                    </PlayerLink>
                    {m.isCaptain ? <Badge tone="accent">Captain</Badge> : null}
                    <RankBadge rankTier={m.user.rankTier} />
                    {signup?.mmr ? (
                      <span className="text-xs tabular-nums text-muted">{MMR.format(signup.mmr)} MMR</span>
                    ) : null}
                    <RoleBadges roles={signup?.roles} />
                    {canViewLeagueContact(viewer, m.userId, contact) ? (
                      <>
                        {m.user.discordName && (
                          <DiscordTag name={m.user.discordName} verified={!!m.user.discordId} />
                        )}
                        {!m.user.discordId ? <span className="text-xs text-muted">No Discord link</span>
                          : !m.user.discordName ? <span className="text-xs text-success">Linked</span> : null}
                      </>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="py-3 text-xs text-muted">
            {captain
              ? "Signing or releasing a player goes through an admin."
              : "Need to drop out of a match? Say so in its check-in and your captain finds a standin."}
          </p>
        </CardBody>
      </Card>
      {playing ? (
        <Card className="min-w-0">
          <CardBody>
            {season.status === SEASON_STATUS.REGULAR_SEASON ? (
              <Standing snapshot={snapshot} matches={matches} teamId={team.id} />
            ) : (
              <Playoffs matches={matches} teamId={team.id} />
            )}
            <p className="mt-3 border-t border-line-soft pt-3 text-sm">
              <Link href={`/teams/${team.id}#team-matches`} className={textLink()}>
                Every match and result <LinkArrow />
              </Link>
            </p>
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}

/** The captain's own: the team's name and logo (`canEditTeamIdentity`) and
 * its coaches. */
export async function ManageDesk({
  snapshot,
  team,
  viewer,
  seasonOpen,
}: {
  snapshot: SeasonSnapshot;
  team: { id: string; name: string; logoUrl: string | null; captainId: string };
  viewer: SessionUser;
  seasonOpen: boolean;
}) {
  const { season } = snapshot;
  const canEdit = canEditTeamIdentity({
    viewer,
    captainId: team.captainId,
    seasonIsActive: season.isActive,
    seasonStatus: season.status,
  });
  const [staff, roster] = await Promise.all([
    prisma.teamStaff.findMany({
      where: { teamId: team.id },
      orderBy: { createdAt: "asc" },
      select: { id: true, userId: true, user: { select: { name: true } } },
    }),
    prisma.teamMember.findMany({
      where: { seasonId: season.id, teamId: team.id },
      select: { user: { select: { name: true } } },
    }),
  ]);
  const jersey = getTeamJersey({ id: team.id, roster: roster.map((m) => m.user) });
  return (
    <div
      id={CAPTAINS_ANCHOR.team}
      className={cn(
        "grid scroll-mt-32 grid-cols-1 items-start gap-4",
        canEdit && seasonOpen && "lg:grid-cols-2",
      )}
    >
      {canEdit ? (
        <Card className="min-w-0">
          <CardHeader headingLevel={2} title="Name and logo" />
          <CardBody className="space-y-2">
            <p className="text-xs text-muted">
              Choose Upload image to preview a logo, then Save team to publish.
              If Discord is connected, renames are announced. Repeat captain logo edits stay quiet for 15 minutes.
            </p>
            <TeamIdentityForm
              // Remount on a saved change so the fields start from it.
              key={`${team.name}|${team.logoUrl ?? ""}`}
              action={editTeamIdentity}
              uploadLogo={uploadTeamLogo}
              teamId={team.id}
              name={team.name}
              logoUrl={team.logoUrl}
              note={
                jersey
                  ? "This team's Fourthwall jerseys stay linked when it is renamed."
                  : undefined
              }
            />
          </CardBody>
        </Card>
      ) : null}
      {seasonOpen ? (
        <div className="min-w-0">
          <TeamCoachesCard team={{ name: team.name, staff }} id="team-coaches" />
        </div>
      ) : null}
    </div>
  );
}

/** The team's place and playoff status, as Home's "Where you stand" says it. */
function Standing({
  snapshot,
  matches,
  teamId,
}: {
  snapshot: SeasonSnapshot;
  matches: Match[];
  teamId: string;
}) {
  const field = projectPlayoffField(snapshot.teams, matches, snapshot.season);
  const group = field.groups?.find((g) =>
    g.standings.some((row) => row.teamId === teamId),
  );
  const table = group?.standings ?? field.standings;
  const place = tablePlace(table, teamId);
  const report = playoffOutlookShown(matches)
    ? seasonScenarioReport(
        field.eligibleStandings,
        matches,
        field.eligibleTeamIds.length,
        field,
      )
    : null;
  const scenario = report?.teams.get(teamId) ?? null;
  return (
    <div className="space-y-1 text-sm">
      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">
        Where you stand
      </h3>
      <p>
        {place
          ? standingSummary({
              ...place,
              groupKey: group?.key ?? null,
              tableSize: table.length,
            })
          : "Not in the table"}
      </p>
      {scenario ? (
        <p className="font-medium">{playoffStatusLine(scenario)}</p>
      ) : null}
      <Link href="/schedule#standings" className={textLink()}>
        Full standings <LinkArrow />
      </Link>
    </div>
  );
}

function Playoffs({ matches, teamId }: { matches: Match[]; teamId: string }) {
  const playoff = matches.filter(
    (m) =>
      (m.phase === "PLAYOFF" || m.phase === "FINAL") &&
      (m.homeTeamId === teamId || m.awayTeamId === teamId),
  );
  const lost = playoff.some(
    (m) =>
      m.status === MATCH_STATUS.COMPLETED &&
      m.winnerTeamId !== null &&
      m.winnerTeamId !== teamId &&
      !loserNextRound(m),
  );
  return (
    <div className="space-y-1 text-sm">
      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">
        Playoffs
      </h3>
      <p>
        {playoff.length === 0
          ? "Your team isn't in the bracket."
          : lost
            ? "Your team is out of the playoffs."
            : "Your team is still in the bracket."}
      </p>
      <Link href="/schedule#playoff-bracket" className={textLink()}>
        The bracket <LinkArrow />
      </Link>
    </div>
  );
}
