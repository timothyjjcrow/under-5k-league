import {
  saveCaptainRole,
  syncCaptainRoleNow,
} from "@/app/actions/admin-discord";
import type { CaptainRoleStatus } from "@/lib/captain-role-service";
import { ActionForm, SubmitButton } from "./action-form";
import { Badge } from "./ui";

// The Discord "Captain" role on /admin's Discord card (2026-12-01): the role
// id field, "Sync Captain role now", and who the rule gives it to. The
// writes are saveCaptainRole and syncCaptainRoleNow in admin-discord.ts over
// captain-role-service.ts. The Standin role's card (admin-standin-role.tsx)
// is the same shape.

/** How many unlinked names the card lists before "and N more". */
const UNLINKED_SHOWN = 12;

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function AdminCaptainRole({
  status,
  mutationsAllowed,
}: {
  status: CaptainRoleStatus;
  mutationsAllowed: boolean;
}) {
  const { roleId, botReady } = status;
  const shown = status.unlinkedNames.slice(0, UNLINKED_SHOWN);
  const more = status.unlinkedNames.length - shown.length;
  return (
    <div className="space-y-3 border-t border-line pt-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">Captain role</span>
        {roleId ? (
          <Badge tone="success">On</Badge>
        ) : (
          <Badge tone="neutral">Off</Badge>
        )}
        {roleId ? (
          <span className="font-mono text-xs text-muted">
            {roleId}
            {status.isDefault ? " (the league's own role)" : ""}
          </span>
        ) : null}
      </div>

      <ActionForm
        action={saveCaptainRole}
        className="flex flex-wrap items-end gap-2"
      >
        <div className="min-w-0 flex-1">
          <label
            htmlFor="captainRoleId"
            className="mb-1 block text-xs text-muted"
          >
            Captain role {roleId ? "" : "(optional)"}
          </label>
          <input
            id="captainRoleId"
            name="captainRoleId"
            type="text"
            autoComplete="off"
            defaultValue={roleId ?? ""}
            placeholder="Role id, or paste @Captain"
            className="h-10 w-full rounded-lg border border-line bg-surface-2/50 px-3 text-sm outline-none focus:border-accent/60"
          />
        </div>
        <SubmitButton variant="secondary" size="sm">
          Save Captain role
        </SubmitButton>
      </ActionForm>

      {roleId ? (
        <ActionForm action={syncCaptainRoleNow}>
          <SubmitButton
            variant="secondary"
            size="sm"
            disabled={!mutationsAllowed || !botReady}
          >
            Sync Captain role now
          </SubmitButton>
        </ActionForm>
      ) : null}

      <p className="text-xs text-muted" data-captain-role-count>
        {status.holders === 0 ? (
          "Nobody should have it right now."
        ) : (
          <b>{plural(status.holders, "captain should", "captains should")} have it now.</b>
        )}
        {roleId
          ? ` The site last gave it to ${status.given}${status.away > 0 ? `, and ${plural(status.away, "captain wasn't", "captains weren't")} in the server` : ""}.`
          : null}
      </p>

      {shown.length > 0 ? (
        <p className="text-xs text-muted [overflow-wrap:anywhere]">
          <b>No linked Discord, so no role:</b> {shown.join(", ")}
          {more > 0 ? `, and ${more} more` : ""}.
        </p>
      ) : null}

      {roleId && !botReady ? (
        <p className="text-xs text-danger">
          The Discord bot isn&apos;t set up here (<code>DISCORD_BOT_TOKEN</code>{" "}
          and <code>DISCORD_GUILD_ID</code>), so the role can&apos;t be given.
        </p>
      ) : null}

      <p className="text-xs text-muted">
        The bot keeps this role on the captain of every team this season, so
        they can see the captains&apos; channel. It moves when a captain is
        added, removed or changed, comes off a withdrawn team&apos;s captain,
        and comes off everyone when the season ends. The first time the site
        keeps a role, it also takes it off every earlier season&apos;s
        captain who isn&apos;t captaining now (it was given by hand before).
        Saved blank, the site leaves the role alone. The bot&apos;s own role
        must sit above Captain in <b>Server Settings → Roles</b>.{" "}
        <b>Sync Captain role now</b> checks every captain the league has had
        in the server against that list and puts right anything changed by
        hand.
      </p>
    </div>
  );
}
