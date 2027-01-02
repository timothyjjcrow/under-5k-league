import { RosterMoves } from "@/components/admin/roster-moves";
import { loadSeasonAdminData } from "@/components/admin/season-admin-data";
import { SignupControls } from "@/components/admin/signup-controls";
import { TeamControls } from "@/components/admin/team-controls";
import { ModFrame, ModGateScreen, loadModContext } from "@/components/mod-frame";
import { EmptyState } from "@/components/ui";

export const metadata = { title: "Teams & signups · Moderator", robots: { index: false } };

// See /admin: Server Actions inherit this segment's function budget.
export const maxDuration = 60;

/** The admin People tab's teams, roster moves and signups, with a
 *  moderator's limits (`scope` leaves out what they can't do). */
export default async function ModPeoplePage() {
  const ctx = await loadModContext();
  if (ctx.gate !== "staff") return <ModGateScreen gate={ctx.gate} path="/mod/people" />;
  const { season, scope, nowMs } = ctx;
  if (!season) {
    return (
      <ModFrame tab="people">
        <EmptyState
          title="No season is running"
          description="Teams and signups show here once an admin opens one."
        />
      </ModFrame>
    );
  }
  const data = await loadSeasonAdminData(season.id, season.teamSize);
  return (
    <ModFrame tab="people">
      <TeamControls season={season} data={data} nowMs={nowMs} scope={scope} />
      <RosterMoves season={season} data={data} />
      <SignupControls season={season} data={data} scope={scope} />
    </ModFrame>
  );
}
