import Link from "@/components/app-link";
import { CaptainTodoItem } from "@/components/captain-todo-item";
import { CheckinNudgeControl } from "@/components/checkin-nudge-control";
import { LocalTime } from "@/components/local-time";
import { Card, CardBody, LinkArrow, textLink } from "@/components/ui";
import { checkinsMissingLine } from "@/lib/captain-checkins";
import { captainsMatchHref } from "@/lib/captains";
import type { CaptainCheckins, CaptainTodoRow } from "@/lib/captains-service";
import { captainTodoHref } from "@/lib/captain-todos";
import { MATCH_ANCHOR } from "@/lib/match-anchors";
import { formatLeagueMatchTime } from "@/lib/match-time";

/**
 * Everything waiting on the captain across their team's open matches
 * (`loadCaptainTodoRows`, the match page's own rule). A standin line opens
 * the game on the Standins page, where every standin control lives; a time
 * change opens that match's controls on this page, at its Reschedule card.
 * Under them, who still owes a check-in for the next match, with Remind.
 */
export function NeedsYou({ todos, fixtures, checkins }: {
  todos: CaptainTodoRow[];
  fixtures: { id: string; scheduledAt: Date | null }[];
  checkins: CaptainCheckins | null;
}) {
  if (todos.length === 0 && !checkins) {
    return (
      <section id="needs-you" className="flex scroll-mt-24 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-line-soft bg-surface px-4 py-3 text-sm">
        <h2 className="font-semibold">Needs you</h2>
        <p className="text-muted">
          <span aria-hidden className="text-success">✓ </span>Nothing needs you right now for standins, time changes or check-ins.
        </p>
      </section>
    );
  }
  // Follow the switcher's live and rescheduled order. Keep the service's
  // original order within each fixture, including tasks without a date.
  const order = new Map(fixtures.map((match, i) => [match.id, i]));
  const priority = (row: CaptainTodoRow) => order.get(row.matchId) ?? fixtures.length;
  const sorted = [...todos].sort((a, b) => priority(a) - priority(b));
  return (
    <Card
      tone="feature"
      id="needs-you"
      className="scroll-mt-24"
    >
      <h2 className="sr-only">Needs you</h2>
      <CardBody>
        {sorted.length ? <ul aria-label="Needs you" className="divide-y divide-line-soft text-sm [&>li]:py-2 [&>li:first-child]:pt-0 [&>li:last-child]:pb-0 [&_a]:inline-flex [&_a]:min-h-11 [&_a]:items-center [&_a]:rounded-lg [&_a]:bg-accent/10 [&_a]:px-3">
          {sorted.map((row) => {
            const when = fixtures[priority(row)]?.scheduledAt;
            return (
              <CaptainTodoItem
                key={`${row.matchId}-${row.todo.kind}`}
                todo={row.todo}
                href={captainTodoHref(
                  row.todo.kind,
                  row.matchId,
                  captainsMatchHref(row.matchId, MATCH_ANCHOR.reschedule),
                )}
                context={
                  <span className="mb-0.5 block">
                    {row.roundLabel} vs {row.opponentName}
                    {when ? (
                      <span className="ml-2 inline-block text-xs font-medium text-accent">
                        <LocalTime ts={when.getTime()} variant="short" initial={formatLeagueMatchTime(when, "short")} />
                      </span>
                    ) : null}
                  </span>
                }
              />
            );
          })}
        </ul> : null}
        {checkins ? (
          <Checkins checkins={checkins} className={sorted.length ? "mt-2 border-t border-line-soft pt-3" : undefined} />
        ) : null}
      </CardBody>
    </Card>
  );
}

function Checkins({ checkins, className }: { checkins: CaptainCheckins; className?: string }) {
  const { matchId, scheduledAt, waiting, of, nudge } = checkins;
  return (
    <section aria-labelledby="needs-checkins" className={className}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm">
        <h3 id="needs-checkins" className="font-semibold">{checkinsMissingLine(waiting.length, of)}</h3>
        <p className="text-muted [overflow-wrap:anywhere]">
          {checkins.roundLabel} vs {checkins.opponentName}{" "}
          <LocalTime
            ts={scheduledAt.getTime()}
            variant="short"
            initial={formatLeagueMatchTime(scheduledAt, "short")}
            className="ml-1 text-xs font-medium text-accent"
          />
        </p>
      </div>
      <p className="mt-1 text-sm text-muted [overflow-wrap:anywhere]">
        Waiting on <span className="text-fg">{waiting.join(", ")}</span>
      </p>
      {waiting.includes("you") ? (
        <Link href={captainsMatchHref(matchId, "captain-check-in")} className={textLink("mt-1 inline-flex min-h-11 items-center gap-1 text-sm font-medium")}>
          Answer for yourself <LinkArrow />
        </Link>
      ) : null}
      {nudge ? <CheckinNudgeControl matchId={matchId} nudge={nudge} /> : null}
    </section>
  );
}
