import { FoldChevron } from "@/components/ui";
import { remindUnansweredCheckins } from "@/app/actions/availability";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { LocalTime } from "@/components/local-time";
import { CHECKIN_NUDGE_THROTTLE_SECONDS } from "@/lib/constants";
import { formatLeagueMatchTime } from "@/lib/match-time";
import type { CaptainNudge } from "@/lib/checkin-nudge-service";

/**
 * A captain's optional "Remind the N who haven't answered": one Discord post
 * that pings only their own side's unanswered players. Once sent, it says
 * when the next one is allowed instead (sendCheckinNudge's throttle). The
 * match page's Matchup card and the Captains page draw it; the caller decides
 * whether it shows at all (the match preview's rule, `loadCaptainNudge`).
 */
export function CheckinNudgeControl({
  matchId,
  nudge,
}: {
  matchId: string;
  nudge: CaptainNudge;
}) {
  if (nudge.sentAt) {
    const nextMs = nudge.sentAt.getTime() + CHECKIN_NUDGE_THROTTLE_SECONDS * 1000;
    return (
      <p className="mt-3 border-t border-line-soft pt-2 text-xs text-muted">
        Check-in reminder queued{" "}
        <LocalTime
          ts={nudge.sentAt.getTime()}
          variant="short"
          initial={formatLeagueMatchTime(nudge.sentAt, "short")}
        />
        . You can send another from{" "}
        <LocalTime
          ts={nextMs}
          variant="short"
          initial={formatLeagueMatchTime(new Date(nextMs), "short")}
        />
        .
      </p>
    );
  }
  const ping = nudge.recipients.filter(p => p.ping);
  const named = nudge.recipients.filter(p => !p.ping);
  return (
    <details key={nudge.fingerprint} className="group/reminder mt-2 border-t border-line-soft text-sm">
      <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-2 py-2 text-info [&::-webkit-details-marker]:hidden">
        <span className="font-medium">Review Discord reminder</span>
        <span className="text-xs text-muted">{ping.length} {ping.length === 1 ? "ping" : "pings"}</span>
        <FoldChevron className="ml-auto group-open/reminder:rotate-180" />
      </summary>
      <div className="space-y-2 rounded-lg border border-line bg-bg/60 p-3">
        <p className="text-xs leading-relaxed text-muted">
          One post in the league channel with the kickoff and check-in link. Your own answer is excluded.
        </p>
        <dl className="grid gap-y-1 text-sm [overflow-wrap:anywhere]">
          {ping.length > 0 && <div><dt className="inline font-semibold text-accent">Ping </dt><dd className="inline">{ping.map(p => p.name).join(", ")}</dd></div>}
          {named.length > 0 && <div><dt className="inline font-semibold text-muted">Name only · no Discord link </dt><dd className="inline">{named.map(p => p.name).join(", ")}</dd></div>}
        </dl>
        {nudge.waiting > nudge.recipients.length && <p className="text-xs text-muted">Another {nudge.waiting - nudge.recipients.length} listed by count only.</p>}
        <ActionForm
          action={remindUnansweredCheckins}
          hidden={{ matchId, expectedAudience: nudge.fingerprint }}
          className="flex flex-wrap items-center gap-2"
        >
          <SubmitButton variant="secondary" size="sm">Send one reminder</SubmitButton>
          <span className="text-xs text-muted">Once per team every {CHECKIN_NUDGE_THROTTLE_SECONDS / 3600} hours for this kickoff.</span>
        </ActionForm>
      </div>
    </details>
  );
}
