import { closeRollCall, openRollCall } from "@/app/actions/admin-season";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { LocalTime } from "@/components/local-time";
import { RollCallDirectory } from "@/components/home/roll-call-directory";
import { RollCallReminder } from "./roll-call-reminder";
import { CardBody } from "@/components/ui";
import { formatLeagueMatchTime } from "@/lib/match-time";
import {
  captainsInLine,
  draftSpotsLine,
  rollCallCountLine,
} from "@/lib/roll-call";
import type { AdminRollCall } from "@/lib/roll-call-service";

/**
 * The Roll call section on /admin: open or close it, the night it asks
 * about, who is in, who isn't, and the stragglers as Discord mentions to
 * paste into a channel. Until the auction starts an open roll call is also
 * the draft line (first come, first served), so it shows the line in order
 * and the captains Start draft is waiting for.
 */
export function RollCallControls({ rollCall }: { rollCall: AdminRollCall }) {
  const { view } = rollCall;
  const total = view ? view.locked.length + view.waiting.length : 0;
  const line = view?.line ?? null;
  const spots = line ? line.seats : total;
  const taken = line ? Math.min(line.order.length, line.seats) : view?.locked.length ?? 0;
  const hidden = {
    expectedActiveSeasonId: rollCall.seasonId,
    expectedSeasonUpdatedAt: rollCall.seasonUpdatedAt.toISOString(),
  };
  return (
    <CardBody className="space-y-5">
      <div className="space-y-2 text-sm">
        {view ? (
          <p className="text-muted">
            <span className="font-semibold text-fg">{view.night}</span>
            {view.slot
              ? " · Players see their local time."
              : ' · To show local times, use a single weekday and time like “Saturdays at 2:00 PM”.'}
            {" "}Changing match night asks everyone to lock in again.
          </p>
        ) : null}
        {rollCall.open && rollCall.openedAtMs ? (
          <p className="text-muted">
            Open since{" "}
            <LocalTime
              ts={rollCall.openedAtMs}
              variant="full"
              initial={formatLeagueMatchTime(new Date(rollCall.openedAtMs), "full")}
            />
          </p>
        ) : null}
        {rollCall.cannotOpen ? (
          <p className="text-accent">{rollCall.cannotOpen}</p>
        ) : null}
        {line ? (
          <p>
            The first {line.seats} players to lock in enter the auction. The rest stay free agents.
            Captains take no spots, but all must lock in before the draft can start.
            Closing roll call puts every player signup in the draft.
          </p>
        ) : null}
        {!rollCall.cannotOpen || rollCall.open ? (
          <p className="text-xs text-muted">
            Opening or closing roll call changes Home without posting to Discord.
          </p>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {rollCall.open ? (
          <ActionForm action={closeRollCall} hidden={hidden}>
            <SubmitButton
              variant="secondary"
              size="sm"
              confirm={`Close the roll call? Home stops showing it. ${view ? `The ${view.locked.length} ${view.locked.length === 1 ? "answer" : "answers"} so far ${view.locked.length === 1 ? "is" : "are"} kept.` : "Every answer is kept."}${line ? ` The draft line is removed. Every player signup enters the draft.` : ""}`}
            >
              Close the roll call
            </SubmitButton>
          </ActionForm>
        ) : rollCall.cannotOpen ? null : (
          <ActionForm action={openRollCall} hidden={hidden}>
            <SubmitButton
              size="sm"
              confirm={`Open the roll call on Home? ${total} ${total === 1 ? "player" : "players"} signed up for the draft will be asked to lock in. Before the auction starts, players fill draft spots in reply order and every captain must lock in. No Discord post.`}
            >
              Open the roll call
            </SubmitButton>
          </ActionForm>
        )}
        {view ? (
          <span className="text-sm tabular-nums text-muted">
            {line
              ? `${draftSpotsLine(line.order.length, line.seats)} · ${captainsInLine(
                  line.captains.filter((c) => c.in).length,
                  line.captains.length,
                )}`
              : rollCallCountLine(view.locked.length, total)}
          </span>
        ) : null}
      </div>

      {rollCall.open && spots > 0 ? (
        <progress
          className="block h-2 w-full overflow-hidden rounded-full accent-success"
          aria-label={line ? "Draft spots taken" : "Players in"}
          value={taken}
          max={spots}
        />
      ) : null}
      {rollCall.live && view && rollCall.waitingContacts.length ? (
        <RollCallReminder
          key={JSON.stringify([view.night, rollCall.waitingContacts])}
          people={rollCall.waitingContacts}
          night={view.slot ? `${view.night} (${view.timeZone})` : view.night}
        />
      ) : null}
      {view && (rollCall.open || view.locked.length > 0) ? (
        <>
          {line && line.captains.some(c => !c.in) ? (
            <p className="text-sm text-accent [overflow-wrap:anywhere]">
              Start draft needs {line.captains.filter(c => !c.in).map(c => c.player.name).join(", ")} to lock in.
            </p>
          ) : null}
          <RollCallDirectory viewerId={null} line={line} waiting={view.waiting} locked={line ? [] : view.locked} />
        </>
      ) : null}
    </CardBody>
  );
}
