"use client";

import { memo, useState } from "react";
import { setDraftNight } from "@/app/actions/admin-captains-draft";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { LocalDatetimeField } from "@/components/local-datetime-field";
import { DRAFT_REMINDER } from "@/lib/constants";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { formatLeagueTime } from "@/lib/zoned-time";

// LocalDatetimeField owns the input, hidden epoch and viewer-time hint.
// Re-render the change preview without resetting its partially typed value.
const DraftTime = memo(function DraftTime({ scheduled, onChange }: {
  scheduled: number | null;
  onChange: (value: number | null) => void;
}) {
  return (
    <LocalDatetimeField
      id="draftAt"
      name="draftAt"
      tsName="draftAtTs"
      defaultTs={scheduled ?? undefined}
      timeZone={LEAGUE_CONFIG.timeZone}
      onTsChange={onChange}
      required
      className="h-11 min-w-0 max-w-full rounded-md border border-line bg-surface-2/50 px-2 text-base text-fg sm:text-sm"
    />
  );
});

export function DraftNightEditor({ seasonId, revision, scheduled, ready, channel }: {
  seasonId: string;
  revision: number;
  scheduled: number | null;
  ready: number;
  channel: boolean;
}) {
  const [chosen, setChosen] = useState(scheduled);
  const changing = chosen != null &&
    (scheduled == null || Math.floor(scheduled / 60_000) !== Math.floor(chosen / 60_000));
  const hidden = { expectedActiveSeasonId: seasonId, expectedDraftRevision: String(revision) };
  const impact = ready ? `${ready} confirmation${ready === 1 ? "" : "s"} will expire.` : "";
  const post = channel ? "One Discord post without mentions." : "Discord announcements are off.";
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
        <label htmlFor="draftAt" className="text-sm font-medium text-fg">Draft night</label>
        <span>{scheduled ? `Currently ${formatLeagueTime(new Date(scheduled))}` : "Optional · no date set"}</span>
      </div>
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <ActionForm
          action={setDraftNight} hidden={hidden}
          className="flex min-w-0 flex-1 basis-72 flex-wrap items-start gap-2"
        >
          <div className="min-w-0 flex-1 basis-60">
            <DraftTime scheduled={scheduled} onChange={setChosen} />
          </div>
          <SubmitButton variant={changing ? "accent" : "secondary"} size="sm" className="min-h-11" disabled={!changing}>
            {scheduled ? "Update draft night" : "Set draft night"}
          </SubmitButton>
        </ActionForm>
        {scheduled ? (
          <ActionForm action={setDraftNight} hidden={{ ...hidden, intent: "clear" }}>
            <SubmitButton
              variant="secondary" size="sm" className="min-h-11 text-danger-soft"
              confirm={`Clear draft night for ${formatLeagueTime(new Date(scheduled))}?\n\nRemoves the countdown and scheduled reminder. ${impact}\n${post}`}
            >
              Clear draft night
            </SubmitButton>
          </ActionForm>
        ) : null}
      </div>
      <p role="status" className="leading-relaxed">
        {changing ? (
          <strong className="text-accent">
            {scheduled ? "Move to" : "Set for"} {formatLeagueTime(new Date(chosen))}. {impact}{" "}
          </strong>
        ) : "Saving updates countdowns on Home, your profile and the draft room. "}
        {post} {channel ? `Within ${DRAFT_REMINDER.AHEAD_HOURS} hours of the draft, the automatic reminder can mention captains and players who still need to confirm.` : null}
      </p>
    </div>
  );
}
