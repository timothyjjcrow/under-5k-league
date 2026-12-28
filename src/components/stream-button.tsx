import { setMatchStream } from "@/app/actions/match-stream";
import { STREAM_KINDS, streamKindLabel, type MatchStream, type MatchStreams } from "@/lib/match-stream";
import { ActionForm, SubmitButton } from "./action-form";
import Link from "./app-link";
import { buttonClasses } from "./ui";

// New creators start in Studio with this fixture selected. Connecting a
// channel never shares it without a separate decision.
export function StreamButton({
  mine,
  matchId,
  plannedKind,
  describedBy,
  submitLabel,
}: {
  mine: MatchStreams["mine"];
  matchId: string;
  plannedKind?: MatchStream["kind"];
  describedBy?: string;
  submitLabel?: string;
}) {
  if (!mine) {
    return (
      <Link
        href={`/watch/studio?match=${encodeURIComponent(matchId)}`}
        aria-describedby={describedBy}
        className={buttonClasses("primary", "sm")}
      >
        Stream this match
      </Link>
    );
  }
  const current = mine.matchId === matchId;
  const kind = (!current && plannedKind) || mine.kind || "spectator";
  return (
    <ActionForm
      key={`${mine.matchId}-${matchId}-${kind}`}
      hidden={{ previousMatchId: mine.matchId ?? "", previousKind: kind }}
      action={setMatchStream}
      className="flex min-w-0 flex-wrap items-center gap-2"
    >
      <select
        name="kind"
        aria-label="Stream type"
        aria-describedby={describedBy}
        defaultValue={kind}
        className="h-11 min-w-0 max-w-full rounded-lg border border-line bg-surface-2 px-2 text-base sm:h-10 sm:text-sm"
      >
        {STREAM_KINDS.map((value) => (
          <option key={value} value={value}>{streamKindLabel(value)}</option>
        ))}
      </select>
      <SubmitButton
        name="matchId" value={matchId} variant={current ? "secondary" : "primary"}
        size="sm" aria-describedby={describedBy}
      >
        {current ? "Update type" : mine.matchId ? "Switch to this match" : submitLabel ?? "Stream this match"}
      </SubmitButton>
      {current ? (
        <SubmitButton name="matchId" value="" variant="secondary" size="sm" aria-describedby={describedBy}>
          Stop sharing
        </SubmitButton>
      ) : null}
    </ActionForm>
  );
}
