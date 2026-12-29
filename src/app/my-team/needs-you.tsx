import Link from "@/components/app-link";
import { CaptainTodoItem } from "@/components/captain-todo-item";
import { LocalTime } from "@/components/local-time";
import { Card, CardBody, LinkArrow, textLink } from "@/components/ui";
import { checkinsMissingLine } from "@/lib/captain-checkins";
import { captainsMatchHref } from "@/lib/captains";
import type { CaptainCheckins, CaptainTodoRow } from "@/lib/captains-service";
import { captainTodoHref } from "@/lib/captain-todos";
import { MATCH_ANCHOR } from "@/lib/match-anchors";
import { formatLeagueMatchTime } from "@/lib/match-time";

/**
 * What waits on the captain in their team's OTHER open matches
 * (`loadCaptainTodoRows`, the match page's own rule); the open match says its
 * own in its steps. A standin line opens the game on the Standins page, where
 * every standin control lives; a time change opens that match here, at its
 * Reschedule card.
 */
export function NeedsYou({ todos, fixtures, checkins }: {
  todos: CaptainTodoRow[];
  fixtures: { id: string; scheduledAt: Date | null }[];
  checkins: CaptainCheckins | null;
}) {
  if (todos.length === 0 && !checkins) return null;
  // Follow the switcher's live and rescheduled order. Keep the service's
  // original order within each fixture, including tasks without a date.
  const order = new Map(fixtures.map((match, i) => [match.id, i]));
  const priority = (row: CaptainTodoRow) => order.get(row.matchId) ?? fixtures.length;
  const sorted = [...todos].sort((a, b) => priority(a) - priority(b));
  return (
    <Card tone="feature">
      <CardBody>
        <h2 className="mb-2 text-sm font-semibold">In your other matches</h2>
        <ul aria-label="Needs you" className="divide-y divide-line-soft text-sm [&>li]:py-2 [&>li:first-child]:pt-0 [&>li:last-child]:pb-0 [&_a]:inline-flex [&_a]:min-h-11 [&_a]:items-center [&_a]:rounded-lg [&_a]:bg-accent/10 [&_a]:px-3">
          {sorted.map((row) => (
            <CaptainTodoItem
              key={`${row.matchId}-${row.todo.kind}`}
              todo={row.todo}
              href={captainTodoHref(
                row.todo.kind,
                row.matchId,
                captainsMatchHref(row.matchId, MATCH_ANCHOR.reschedule),
              )}
              context={<Which round={row.roundLabel} opponent={row.opponentName} when={fixtures[priority(row)]?.scheduledAt} />}
            />
          ))}
          {checkins ? (
            <li className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="min-w-[12rem] flex-1 [overflow-wrap:anywhere]">
                <span className="mr-1.5 font-semibold text-fg">
                  <Which round={checkins.roundLabel} opponent={checkins.opponentName} when={checkins.scheduledAt} />
                </span>
                {checkinsMissingLine(checkins.waiting.length, checkins.of)}: {checkins.waiting.join(", ")}
              </span>
              <Link href={captainsMatchHref(checkins.matchId, "captain-check-in")} className={textLink("shrink-0 font-medium")}>
                See check-ins <LinkArrow />
              </Link>
            </li>
          ) : null}
        </ul>
      </CardBody>
    </Card>
  );
}

function Which({ round, opponent, when }: { round: string; opponent: string; when: Date | null | undefined }) {
  return (
    <span className="mb-0.5 block">
      {round} vs {opponent}
      {when ? (
        <span className="ml-2 inline-block text-xs font-medium text-accent">
          <LocalTime ts={when.getTime()} variant="short" initial={formatLeagueMatchTime(when, "short")} />
        </span>
      ) : null}
    </span>
  );
}
