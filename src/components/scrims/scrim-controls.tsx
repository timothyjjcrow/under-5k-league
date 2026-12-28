import { ActionForm, SubmitButton } from "@/components/action-form";
import type { Commitment } from "./schedule-preview";
import { ScrimTimePicker } from "./scrim-time-picker";
import { SCRIM_MAX_AHEAD_MS, SCRIM_PAST_GRACE_MS } from "@/lib/scrim-window";
import { getWebhookUrl } from "@/lib/discord";
import { discordMutationsAllowed } from "@/lib/discord-mutation-policy";
import { getSetting } from "@/lib/settings";
import { SCRIM_POST_PING_THROTTLE_SECONDS, scrimPostPingKey } from "@/lib/scrim-discord";
import { Card, CardBody, CardHeader, PlayerLink } from "@/components/ui";
import {
  addTeamCoach,
  cancelScrim,
  createScrim,
  joinScrim,
  removeTeamCoach,
} from "@/app/actions/scrims";

// A captain's scrim controls, drawn the same on /scrims and the Captains page
// (/captains). Each posts to the scrim actions, which re-check that the viewer
// captains an active team before anything is written.

export const SCRIM_INPUT_CLASS =
  "h-10 rounded-lg border border-line bg-surface-2/50 px-3 text-sm text-fg outline-none focus:border-accent/60";

/** "Post availability": a time and a format another captain can claim. */
export async function ScrimPostForm({ events, teamId, nowMs }: {
  events: Commitment[];
  teamId: string;
  nowMs: number;
}) {
  const [channel, last] = await Promise.all([getWebhookUrl(), getSetting(scrimPostPingKey(teamId))]);
  const recent = last != null && nowMs - Date.parse(last) < SCRIM_POST_PING_THROTTLE_SECONDS * 1000;
  return (
    <ActionForm
      action={createScrim}
      className="flex flex-wrap items-end gap-3"
    >
      <ScrimTimePicker events={events} minTs={nowMs - SCRIM_PAST_GRACE_MS} maxTs={nowMs + SCRIM_MAX_AHEAD_MS} />
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="block text-xs font-medium text-muted">Format</span>
        <select name="bestOf" defaultValue="1" className={`${SCRIM_INPUT_CLASS} min-h-11`}>
          <option value="1">Best of 1</option>
          <option value="2">Best of 2</option>
          <option value="3">Best of 3</option>
          <option value="5">Best of 5</option>
        </select>
      </label>
      <div className="min-w-0 max-w-full max-sm:basis-full">
        {channel && discordMutationsAllowed() ? (
          <label className="flex min-w-0 flex-col gap-1.5">
            <span className="text-xs font-medium text-muted">Announce this slot</span>
            <select key={String(recent)} name="announcement"
              defaultValue={recent ? "site" : "ping"}
              className={`${SCRIM_INPUT_CLASS} min-h-11 w-full text-base sm:text-sm`}>
              {!recent && <option value="ping">Discord · ping captains</option>}
              <option value="channel">Discord · no pings</option>
              <option value="site">List on site only</option>
            </select>
          </label>
        ) : (
          <>
            <input type="hidden" name="announcement" value="disconnected" />
            <p className="text-xs text-muted">Listed on the site. Discord announcements are off.</p>
          </>
        )}
      </div>
      <SubmitButton className="max-sm:flex-1 max-sm:px-2">Post availability</SubmitButton>
      {channel && discordMutationsAllowed() && (
        <p className="basis-full text-xs leading-relaxed text-muted sm:order-last">
          {recent ? "Your team recently pinged captains. Extra slots default to site only for the rest of the hour."
            : "All slots appear on the site. Your team can ping other available captains once per hour."}
          {" "}Bookings and cancellations still notify the captains involved.
        </p>
      )}
    </ActionForm>
  );
}

/** Claim another team's open time (shown only where `scrimJoinCheck` allows). */
export function ScrimJoinButton({ scrimId }: { scrimId: string }) {
  return (
    <ActionForm action={joinScrim} hidden={{ scrimId }}>
      <SubmitButton size="sm">Join scrim</SubmitButton>
    </ActionForm>
  );
}

/** Cancel a scrim the viewer's team posted or booked. */
export function ScrimCancelButton({
  scrimId,
  booked,
  label = "Cancel",
}: {
  scrimId: string;
  /** A claimed scrim; an open time otherwise. */
  booked: boolean;
  /** The button's text ("Cancel scrim" where nothing else names the scrim). */
  label?: string;
}) {
  return (
    <ActionForm action={cancelScrim} hidden={{ scrimId }}>
      <SubmitButton
        size="sm"
        variant="ghost"
        confirm={
          booked
            ? "Cancel this scrim? The other captain is told, and no result can be added."
            : "Cancel this open scrim time?"
        }
      >
        {label}
      </SubmitButton>
    </ActionForm>
  );
}

/** The captain's coaches: add by Dota id or profile link, remove one. */
export function TeamCoachesCard({
  team,
  id = "coaches",
  headingLevel = 2,
}: {
  team: {
    name: string;
    staff: readonly { id: string; userId: string; user: { name: string } }[];
  };
  id?: string;
  headingLevel?: 2 | 3;
}) {
  return (
    <Card id={id} tone="quiet">
      <CardHeader
        title={`${team.name} coaches`}
        subtitle="Coaches can read and edit your private team room. They must have signed in once."
        headingLevel={headingLevel}
      />
      <CardBody className="space-y-4">
        <ActionForm
          action={addTeamCoach}
          className="flex flex-col gap-2 sm:flex-row sm:items-end"
        >
          <label className="min-w-0 flex-1 space-y-1.5 text-sm sm:max-w-md">
            <span className="block text-xs font-medium text-muted">
              Coach Dota ID, SteamID64, or profile URL
            </span>
            <input
              name="coachRef"
              required
              placeholder="Account ID or profile URL"
              className={`${SCRIM_INPUT_CLASS} w-full`}
            />
          </label>
          {/* Secondary: a set-once form must not compete with Post
              availability, the page's one main action. */}
          <SubmitButton size="sm" variant="secondary">
            Add coach
          </SubmitButton>
        </ActionForm>
        {team.staff.length > 0 ? (
          <ul className="divide-y divide-line/60 rounded-lg border border-line/70">
            {team.staff.map((staff) => (
              <li
                key={staff.id}
                className="flex items-center justify-between gap-3 px-3 py-2 text-sm"
              >
                <PlayerLink userId={staff.userId}>{staff.user.name}</PlayerLink>
                <ActionForm action={removeTeamCoach} hidden={{ staffId: staff.id }}>
                  <SubmitButton
                    variant="ghost"
                    size="sm"
                    confirm={`Remove ${staff.user.name}'s coach access?`}
                  >
                    Remove
                  </SubmitButton>
                </ActionForm>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">No coaches assigned.</p>
        )}
        <details className="text-xs leading-relaxed text-muted">
          <summary className="min-h-11 cursor-pointer py-3 font-medium hover:text-fg">What coaches can do</summary>
          <p>
            Coaches can read and edit everything in your private team room, including drafts, tactics and notes. They can
            manage guest IDs and fetch results. The coach role does not allow posting, claiming or cancelling scrims.
          </p>
        </details>
      </CardBody>
    </Card>
  );
}
