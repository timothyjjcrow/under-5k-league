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
import { PeopleFinder, PeopleTasks } from "./people-finder";
import { regSignupFlags } from "@/components/admin/signup-row-meta";
import { draftSetupOpen } from "@/lib/draft-setup";
import { signupNeedsReview } from "@/lib/signup-readiness";
import { DRAFT_STATUS, REGISTRATION_TYPE } from "@/lib/constants";

export const metadata = { title: "People · Admin" };

// See /admin: Server Actions inherit this segment's function budget.
export const maxDuration = 60;

/**
 * People: the teams and their captains, roster moves (sign, release,
 * promote), every signup (make captain, remove, medal and MMR, reinstate),
 * chasing Discord links, and players over the medal limit asking to be let
 * in, which covers inhouses too and so shows with or without a season.
 */
export default async function AdminPeoplePage() {
  const ctx = await loadAdminContext();
  if (ctx.gate !== "admin") return <AdminGateScreen gate={ctx.gate} path="/admin/people" />;
  const { season, data, nowMs } = ctx;
  const captains = new Set(data?.teams.map(t => t.captainId));
  const players = data?.players.filter(p => !captains.has(p.userId)) ?? [];
  const roster = new Set(data?.teams.flatMap(t => t.members.map(m => m.userId)));
  return (
    <AdminFrame tab="people" counts={ctx.tabCounts} sections={ctx.sections}>
      {season && data ? <PeopleFinder /> : null}
      {season && data ? (
        <PeopleTasks
          signupCount={players.length}
          volunteers={draftSetupOpen(season.status, data.draft?.status) ?
            players.filter(p => p.wantsCaptain).length : null}
          freeAgents={data.draft?.status === DRAFT_STATUS.COMPLETE ?
            players.filter(p => !roster.has(p.userId)).length : null}
          review={players.filter(p => signupNeedsReview(regSignupFlags(p, season.maxMmr), !!p.user.discordId)).length}
          standins={data.standins.filter(s => s.type === REGISTRATION_TYPE.STANDIN).length}
          captains={data.teams.length}
          links={players.filter(p => !p.user.discordId).length}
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
    </AdminFrame>
  );
}
