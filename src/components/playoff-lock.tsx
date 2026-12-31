import { Countdown } from "@/components/countdown";
import { LocalTime } from "@/components/local-time";
import { formatLeagueMatchTime } from "@/lib/match-time";

/** When the playoff five and the bracket close: the first playoff kickoff. */
export function PlayoffLock({ at }: { at: number | null }) {
  if (at === null) return <span>Closes when the first playoff series starts</span>;
  return (
    <span className="flex flex-wrap items-center gap-x-1 gap-y-1 text-xs text-muted">
      {"Locks "}
      <LocalTime ts={at} variant="full" initial={formatLeagueMatchTime(new Date(at), "full")} />
      <Countdown targetMs={at} eventLabel="Picks" futureVerb="lock" passedLabel="picks locked" passesAtTarget />
    </span>
  );
}
