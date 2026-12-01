import { closeRollCall, openRollCall } from "@/app/actions/admin-season";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { LocalTime } from "@/components/local-time";
import { CardBody, PlayerLink } from "@/components/ui";
import { formatLeagueMatchTime } from "@/lib/match-time";
import {
  captainsInLine,
  draftSpotsLine,
  rollCallCountLine,
  type RollCallLineView,
  type RollCallPlayer,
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
  const hidden = {
    expectedActiveSeasonId: rollCall.seasonId,
    expectedSeasonUpdatedAt: rollCall.seasonUpdatedAt.toISOString(),
  };
  return (
    <CardBody className="space-y-5">
      <div className="space-y-2 text-sm">
        {view ? (
          <p className="text-fg">
            Asks about the season&apos;s match night:{" "}
            <span className="font-semibold">{view.night}</span>. Each player{" "}
            {view.slot
              ? "sees it on their own clock. "
              : "sees it exactly as typed: it doesn't read as one weekday and time on the league's clock, so it can't be converted to each player's clock. Write it like \"Saturdays at 2:00 PM\" and it will be. "}
            Move the night in Settings above and everyone is asked again.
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
            .{" "}
            {rollCall.live
              ? "Home shows it to everyone."
              : `Home is hiding it: ${rollCall.cannotOpen ?? "it can't run right now."}`}
          </p>
        ) : null}
        {line ? (
          <p className="text-fg">
            While it&apos;s open it decides the draft: the first {line.seats} players
            to lock in go into the auction, one per spot, and everyone else stays
            signed up as a free agent. Captains don&apos;t take a spot, but Start
            draft waits until every captain has locked in. Close it and the draft
            takes every player signup instead.
          </p>
        ) : rollCall.cannotOpen ? (
          <p className="text-muted">{rollCall.cannotOpen}</p>
        ) : (
          <p className="text-muted">
            Closed. Open it to put &quot;I&apos;m in&quot; on Home for every
            player signed up for the draft.
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {rollCall.open ? (
          <ActionForm action={closeRollCall} hidden={hidden}>
            <SubmitButton
              variant="secondary"
              size="sm"
              confirm={`Close the roll call? Home stops showing it. ${view ? `The ${view.locked.length} ${view.locked.length === 1 ? "answer" : "answers"} so far ${view.locked.length === 1 ? "is" : "are"} kept.` : "Every answer is kept."}${line ? ` The draft line goes too: the draft then takes every player signup, not just the first ${line.seats} to lock in.` : ""}`}
            >
              Close the roll call
            </SubmitButton>
          </ActionForm>
        ) : rollCall.cannotOpen ? null : (
          <ActionForm action={openRollCall} hidden={hidden}>
            <SubmitButton
              size="sm"
              confirm={`Open the roll call on Home? ${total} ${total === 1 ? "player" : "players"} signed up for the draft will be asked to lock in. Until the draft starts, only the first to lock in, one per draft spot, go into the draft, and Start draft waits for every captain.`}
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

      {view && line ? (
        <AdminDraftLine line={line} waiting={view.waiting} />
      ) : view && (rollCall.open || view.locked.length > 0) ? (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          <NameList title="Not yet" players={view.waiting} empty="Everyone is in." />
          <NameList title="Locked in" players={view.locked} empty="Nobody yet." />
        </div>
      ) : null}

      {rollCall.open && rollCall.waitingMentions ? (
        <div className="space-y-1.5">
          <label htmlFor="roll-call-mentions" className="text-sm font-medium text-fg">
            Ping the players who haven&apos;t answered
          </label>
          <p className="text-xs text-muted">
            Paste this into a Discord channel: linked players become mentions,
            the rest show their Discord handle or site name.
          </p>
          <textarea
            id="roll-call-mentions"
            readOnly
            rows={3}
            value={rollCall.waitingMentions}
            className="w-full resize-y rounded-md border border-line bg-surface-2/50 p-2 font-mono text-xs text-fg"
          />
        </div>
      ) : null}
    </CardBody>
  );
}

/**
 * The draft line in order, as Start draft will read it: places 1 to the
 * last seat are drafted, the rest are free agents; then the captains and
 * the players still to answer.
 */
function AdminDraftLine({
  line,
  waiting,
}: {
  line: RollCallLineView;
  waiting: RollCallPlayer[];
}) {
  const captainIds = new Set(line.captains.map((c) => c.player.id));
  const captainsOut = line.captains.filter((c) => !c.in).map((c) => c.player);
  return (
    <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
      <div className="min-w-0">
        <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">
          Draft line · {draftSpotsLine(line.order.length, line.seats)}
        </h4>
        {line.order.length === 0 ? (
          <p className="text-sm text-muted">Nobody yet.</p>
        ) : (
          <ol className="space-y-1 text-sm">
            {line.order.map((player, index) => (
              <li
                key={player.id}
                className={
                  index === line.seats
                    ? "flex min-w-0 gap-2 border-t border-dashed border-line pt-1"
                    : "flex min-w-0 gap-2"
                }
              >
                <span className="w-7 shrink-0 text-right tabular-nums text-muted">
                  {index + 1}.
                </span>
                <span className="min-w-0 truncate">
                  <PlayerLink userId={player.id}>{player.name}</PlayerLink>
                </span>
                {index >= line.seats ? (
                  <span className="shrink-0 text-xs text-muted">free agent</span>
                ) : null}
              </li>
            ))}
          </ol>
        )}
      </div>
      <div className="min-w-0 space-y-5">
        <NameList
          title="Captains still to lock in"
          players={captainsOut}
          empty="Every captain is in."
        />
        <NameList
          title="Not yet"
          players={waiting.filter((p) => !captainIds.has(p.id))}
          empty="Everyone is in."
        />
      </div>
    </div>
  );
}

function NameList({
  title,
  players,
  empty,
}: {
  title: string;
  players: RollCallPlayer[];
  empty: string;
}) {
  return (
    <div className="min-w-0">
      <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">
        {title} · {players.length}
      </h4>
      {players.length === 0 ? (
        <p className="text-sm text-muted">{empty}</p>
      ) : (
        <ul className="flex flex-wrap gap-x-3 gap-y-2 text-sm">
          {players.map((player) => (
            <li key={player.id} className="min-w-0 max-w-full truncate">
              <PlayerLink userId={player.id}>{player.name}</PlayerLink>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
