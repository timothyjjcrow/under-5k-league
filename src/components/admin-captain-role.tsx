import {
  saveCaptainRole,
  syncCaptainRoleNow,
} from "@/app/actions/admin-discord";
import type { CaptainRoleStatus } from "@/lib/captain-role-service";
import { AdminDiscordRole } from "./admin-discord-role";

// The Discord "Captain" role on /admin's Discord card (2026-12-01), the
// role that opens each league's #captains channel: its id field, "Sync
// Captain role now" and the captain count, laid out by AdminDiscordRole like
// the Standin role. The writes are saveCaptainRole and syncCaptainRoleNow in
// admin-discord.ts over captain-role-service.ts.

export function AdminCaptainRole({
  status,
  mutationsAllowed,
}: {
  status: CaptainRoleStatus;
  mutationsAllowed: boolean;
}) {
  const n = status.holders;
  return (
    <AdminDiscordRole
      role="Captain"
      field="captainRoleId"
      save={saveCaptainRole}
      sync={syncCaptainRoleNow}
      syncLabel="Sync Captain role now"
      roleId={status.roleId}
      roleIdNote={status.isDefault ? "(the league's own role)" : undefined}
      botReady={status.botReady}
      forbidden={status.forbidden}
      mutationsAllowed={mutationsAllowed}
      countAttr="data-captain-role-count"
      count={
        n === 0 ? (
          "Nobody should have it right now."
        ) : (
          <b>{n === 1 ? "1 captain should" : `${n} captains should`} have it now.</b>
        )
      }
      given={status.given}
      away={status.away}
      awayWords={["captain wasn't", "captains weren't"]}
      unlinkedNames={status.unlinkedNames}
    >
      Every team captain this season holds it, which opens the captains&apos;
      channel to them. Adding, removing or changing a captain moves it, a
      withdrawn team&apos;s captain loses it, and the end of the season takes
      it off everyone. When the site first keeps a role it also clears it from
      earlier seasons&apos; captains who aren&apos;t captaining now (the role
      was handed out by hand before). Save it blank to have the site leave the
      role alone. In <b>Server Settings → Roles</b> the bot&apos;s own role has
      to sit above Captain. <b>Sync Captain role now</b> reads every captain
      the league has had from the server and fixes anything changed by hand.
    </AdminDiscordRole>
  );
}
