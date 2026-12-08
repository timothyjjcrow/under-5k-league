import {
  saveStandinRole,
  syncStandinRoleNow,
} from "@/app/actions/admin-discord";
import type { StandinRoleStatus } from "@/lib/standin-role-service";
import { AdminDiscordRole } from "./admin-discord-role";

// The Discord "Standin" role on /admin's Discord card (Tim's call,
// 2026-11-17): the role id field, "Sync Standin role now", and who the rule
// gives it to, laid out by AdminDiscordRole. The writes are saveStandinRole
// and syncStandinRoleNow in admin-discord.ts over standin-role-service.ts.

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function AdminStandinRole({
  status,
  mutationsAllowed,
}: {
  status: StandinRoleStatus;
  mutationsAllowed: boolean;
}) {
  const freeAgents = status.holders - status.standins;
  return (
    <AdminDiscordRole
      role="Standin"
      field="standinRoleId"
      save={saveStandinRole}
      sync={syncStandinRoleNow}
      syncLabel="Sync Standin role now"
      roleId={status.roleId}
      botReady={status.botReady}
      forbidden={status.forbidden}
      mutationsAllowed={mutationsAllowed}
      countAttr="data-standin-role-count"
      count={
        status.holders === 0 ? (
          "Nobody should have it right now."
        ) : (
          <>
            <b>{plural(status.holders, "player should", "players should")} have it now:</b>{" "}
            {plural(status.standins, "standin", "standins")} and{" "}
            {plural(freeAgents, "free agent", "free agents")}.
          </>
        )
      }
      given={status.given}
      away={status.away}
      awayWords={["player wasn't", "players weren't"]}
      unlinkedNames={status.unlinkedNames}
    >
      The bot keeps this role on the season&apos;s standins, and once the
      draft is done on its free agents (signed-up players without a team), so
      captains can find cover in Discord. It comes off when they withdraw, are
      removed or take a roster seat (signed or drafted), and from everyone
      when the season ends. The bot&apos;s own role must sit above Standin in{" "}
      <b>Server Settings → Roles</b>. <b>Sync Standin role now</b> checks
      every signup in the server against that list and puts right anything
      changed by hand.
    </AdminDiscordRole>
  );
}
