import type { ReactNode } from "react";
import type { ActionResult } from "@/lib/action-result";
import { ActionForm, SubmitButton } from "./action-form";
import { Badge } from "./ui";

// One Discord role the site keeps in step with the league, as a section of
// /admin's Discord card: its id field, its "Sync … role now" button, who the
// rule gives it to, and who it can't reach. Standin (admin-standin-role.tsx)
// and Captain (admin-captain-role.tsx) each pass their own actions and
// words; one engine, league-role-service.ts, keeps both roles.

type RoleAction = (prev: ActionResult, fd: FormData) => Promise<ActionResult>;

/** How many unlinked names the section lists before "and N more". */
const NAMES_SHOWN = 12;

export function AdminDiscordRole(props: {
  /** The role's name in Discord: "Standin", "Captain". */
  role: string;
  /** The field the save action reads (`standinRoleId`). */
  field: string;
  save: RoleAction;
  sync: RoleAction;
  /** The sync button, named in full ("Sync Standin role now"): admin copy
   *  quotes it, and admin-copy-guard.test.ts finds it here. */
  syncLabel: string;
  roleId: string | null;
  /** Said after the saved id, such as where it came from. */
  roleIdNote?: string;
  botReady: boolean;
  forbidden: boolean;
  mutationsAllowed: boolean;
  /** Who should hold it now, in the role's own words. */
  count: ReactNode;
  /** The data attribute on that line, for tests and page checks. */
  countAttr: string;
  /** "The site last gave it to …": the ledger's size and its absentees. */
  given: number;
  away: number;
  /** The absentees' noun: ["player wasn't", "players weren't"]. */
  awayWords: [string, string];
  unlinkedNames: string[];
  /** What the role is for and when it moves. */
  children: ReactNode;
}) {
  const { roleId, botReady } = props;
  const listed = props.unlinkedNames.slice(0, NAMES_SHOWN);
  const hidden = props.unlinkedNames.length - listed.length;
  const awayLine =
    props.away > 0
      ? `, and ${props.away} ${props.away === 1 ? props.awayWords[0] : props.awayWords[1]} in the server`
      : "";
  return (
    <div className="space-y-3 border-t border-line pt-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">{props.role} role</span>
        <Badge tone={props.forbidden ? "danger" : roleId ? "success" : "neutral"}>
          {props.forbidden ? "Permission needed" : roleId ? "On" : "Off"}
        </Badge>
        {roleId ? (
          <span className="font-mono text-xs text-muted">
            {roleId}
            {props.roleIdNote ? ` ${props.roleIdNote}` : ""}
          </span>
        ) : null}
      </div>

      <ActionForm action={props.save} className="flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1">
          <label htmlFor={props.field} className="mb-1 block text-xs text-muted">
            {props.role} role{roleId ? "" : " (optional)"}
          </label>
          <input
            id={props.field}
            name={props.field}
            type="text"
            autoComplete="off"
            defaultValue={roleId ?? ""}
            placeholder={`Role id, or paste @${props.role}`}
            className="h-10 w-full rounded-lg border border-line bg-surface-2/50 px-3 text-sm outline-none focus:border-accent/60"
          />
        </div>
        <SubmitButton variant="secondary" size="sm">
          Save {props.role} role
        </SubmitButton>
      </ActionForm>

      {roleId ? (
        <ActionForm action={props.sync}>
          <SubmitButton
            variant="secondary"
            size="sm"
            disabled={!props.mutationsAllowed || !botReady}
          >
            {props.syncLabel}
          </SubmitButton>
        </ActionForm>
      ) : null}

      <p className="text-xs text-muted" {...{ [props.countAttr]: "" }}>
        {props.count}
        {roleId ? ` The site last gave it to ${props.given}${awayLine}.` : null}
      </p>

      {listed.length > 0 ? (
        <p className="text-xs text-muted [overflow-wrap:anywhere]">
          <b>No linked Discord, so no role:</b> {listed.join(", ")}
          {hidden > 0 ? `, and ${hidden} more` : ""}.
        </p>
      ) : null}

      {roleId && props.forbidden ? (
        <p className="text-xs text-danger">
          Discord refused the last {props.role} role change. Give the bot Manage Roles
          permission, move its role above {props.role}, then press {props.syncLabel}.
        </p>
      ) : null}

      {roleId && !botReady ? (
        <p className="text-xs text-danger">
          The Discord bot isn&apos;t set up here (<code>DISCORD_BOT_TOKEN</code>{" "}
          and <code>DISCORD_GUILD_ID</code>), so the role can&apos;t be given.
        </p>
      ) : null}

      <p className="text-xs text-muted">{props.children}</p>
    </div>
  );
}
