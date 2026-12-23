import { CaptainTodoItem } from "@/components/captain-todo-item";
import { LocalTime } from "@/components/local-time";
import { Card, CardBody } from "@/components/ui";
import { captainsMatchHref } from "@/lib/captains";
import type { CaptainTodoRow } from "@/lib/captains-service";
import { captainTodoHref } from "@/lib/captain-todos";
import { MATCH_ANCHOR } from "@/lib/match-anchors";
import { formatLeagueMatchTime } from "@/lib/match-time";

/**
 * Everything waiting on the captain across their team's open matches
 * (`loadCaptainTodoRows`, the match page's own rule). A standin line opens
 * the game on the Standins page, where every standin control lives; a time
 * change opens that match's controls on this page, at its Reschedule card.
 */
export function NeedsYou({ todos, fixtures }: {
  todos: CaptainTodoRow[];
  fixtures: { id: string; scheduledAt: Date | null }[];
}) {
  if (todos.length === 0) {
    return (
      <section id="needs-you" className="flex scroll-mt-24 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-line-soft bg-surface px-4 py-3 text-sm">
        <h2 className="font-semibold">Needs you</h2>
        <p className="text-muted">
          <span aria-hidden className="text-success">✓ </span>Nothing needs you right now for standins or time changes.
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
        <ul aria-label="Needs you" className="divide-y divide-line-soft text-sm [&>li]:py-2 [&>li:first-child]:pt-0 [&>li:last-child]:pb-0 [&_a]:inline-flex [&_a]:min-h-11 [&_a]:items-center [&_a]:rounded-lg [&_a]:bg-accent/10 [&_a]:px-3">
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
        </ul>
      </CardBody>
    </Card>
  );
}
