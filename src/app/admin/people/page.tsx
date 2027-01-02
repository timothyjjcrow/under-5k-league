import { Suspense } from "react";
import { CardSkeleton } from "@/components/ui";
import { loadAdminContext } from "@/components/admin/admin-context";
import { AdminFrame, AdminGateScreen } from "@/components/admin/admin-frame";
import { AdminAnchor } from "@/components/admin/admin-section";
import { TeamControls } from "@/components/admin/team-controls";
import { RosterMoves } from "@/components/admin/roster-moves";
import { SignupControls } from "@/components/admin/signup-controls";
import { DiscordReachCard } from "@/components/admin/discord-reach-card";
import { MedalApprovalsSection } from "@/components/admin/medal-approvals-section";
import { unlinkedRosterFor } from "@/components/admin/season-admin-rules";
import { LeagueBansCard } from "@/components/admin-league-ban";
import { ModeratorsSection } from "@/components/admin/moderators-section";
import { loadLeagueBanRows } from "@/lib/league-ban-service";
import { singleSearchParam } from "@/lib/search-params";
import { PeopleFinder, PeopleTasks } from "./people-finder";
import { regSignupFlags } from "@/components/admin/signup-row-meta";
import { draftSetupOpen } from "@/lib/draft-setup";
import { signupNeedsReview } from "@/lib/signup-readiness";
import { DRAFT_STATUS, REGISTRATION_TYPE } from "@/lib/constants";

export const metadata = { title: "People · Admin" };

// See /admin: Server Actions inherit this segment's function budget.
export const maxDuration = 60;

/**
 * People: the teams, short rosters, one list of everyone with what an admin
 * can do about each (make captain, sign, promote, release, remove, medal and
 * MMR, reinstate, ban), chasing Discord links, players over the medal limit
 * asking to be let in, the league bans and the moderators; those last three
 * show with or without a season.
 */
export default async function AdminPeoplePage({
  searchParams,
}: {
  searchParams: Promise<{ mod?: string | string[] }>;
}) {
  const ctx = await loadAdminContext();
  if (ctx.gate !== "admin") return <AdminGateScreen gate={ctx.gate} path="/admin/people" />;
  const { season, data, nowMs } = ctx;
  const modSearch = singleSearchParam((await searchParams).mod)?.slice(0, 100) ?? null;
  const leagueBans = await loadLeagueBanRows(nowMs);
  const captains = new Set(data?.teams.map(t => t.captainId));
  const players = data?.players.filter(p => !captains.has(p.userId)) ?? [];
  const standinRegs = data?.standins.filter(s => s.type === REGISTRATION_TYPE.STANDIN) ?? [];
  const standins = standinRegs.length;
  const everyone = [...(data?.players ?? []), ...standinRegs];
  // Rostered without an active signup: the list shows them too.
  const listed = new Set(everyone.map(p => p.userId));
  const unlisted = data?.teams.flatMap(t => t.members.filter(m => !listed.has(m.userId))) ?? [];
  const roster = new Set(data?.teams.flatMap(t => t.members.map(m => m.userId)));
  return (
    <AdminFrame tab="people" counts={ctx.tabCounts} sections={ctx.sections}>
      {season && data ? <PeopleFinder /> : null}
      {season && data ? (
        <PeopleTasks
          total={everyone.length + unlisted.length + data.removed.length}
          volunteers={draftSetupOpen(season.status, data.draft?.status) ?
            players.filter(p => p.wantsCaptain).length : null}
          freeAgents={data.draft?.status === DRAFT_STATUS.COMPLETE ?
            players.filter(p => !roster.has(p.userId)).length : null}
          review={everyone.filter(p => signupNeedsReview(regSignupFlags(p, season.maxMmr), !!p.user.discordId)).length}
          standins={standins}
          captains={data.teams.length}
          links={[...everyone, ...unlisted].filter(p => !p.user.discordId).length}
        />
      ) : null}
      {season && data ? (
        <TeamControls season={season} data={data} nowMs={nowMs} />
      ) : null}
      {season && data ? (
        <AdminAnchor id="adm-roster">
          <RosterMoves season={season} data={data} />
        </AdminAnchor>
      ) : null}
      {season && data ? <SignupControls season={season} data={data} /> : null}
      {/* Chasing Discord links is a weekly people task. Streamed: its
          membership sweep calls Discord. */}
      {season ? (
        <AdminAnchor id="adm-reach">
          <Suspense fallback={<CardSkeleton rows={3} />}>
            <DiscordReachCard
              seasonId={season.id}
              rosterUnlinked={data ? unlinkedRosterFor(season, data) : null}
              signupsSeasonName={season.status === "SIGNUPS" ? season.name : null}
            />
          </Suspense>
        </AdminAnchor>
      ) : null}
      <Suspense fallback={<CardSkeleton rows={2} />}>
        <MedalApprovalsSection />
      </Suspense>
      <AdminAnchor id="adm-league-bans">
        <LeagueBansCard
          rows={leagueBans}
          where={
            season
              ? "Ban someone from their row in Signups, or anyone else from Inhouse players."
              : "Ban someone from their row in Inhouse players."
          }
        />
      </AdminAnchor>
      <ModeratorsSection search={modSearch} />
    </AdminFrame>
  );
}
