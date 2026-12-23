"use client";

import { useMemo, useState } from "react";
import { Card } from "@/components/ui";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { previewPlayTimes } from "@/lib/play-times";
import type { PlayTimes } from "@/lib/play-time-types";
import { seriesEstimateMinutes } from "@/lib/series-lengths";
import { zoneLabel } from "@/lib/zone-label";
import { LEAGUE_LOCALE } from "@/lib/zoned-time";

const leagueZone = LEAGUE_CONFIG.timeZone;

function clock(timeZone: string) {
  return new Intl.DateTimeFormat(LEAGUE_LOCALE, {
    timeZone, weekday: "short", month: "short", day: "numeric",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
}

function Examples({ hours, now }: { hours: PlayTimes; now: number }) {
  const [bestOf, setBestOf] = useState(3);
  const minutes = seriesEstimateMinutes(bestOf);
  const starts = useMemo(() => previewPlayTimes(hours, now, minutes, leagueZone), [hours, now, minutes]);
  const mine = clock(hours.zone), league = clock(leagueZone);
  return (
    <div className="space-y-3 pt-2">
      <label className="flex flex-wrap items-center gap-2 text-sm">
        Series length
        <select data-hours-format="" className="h-11 rounded-lg border border-line bg-surface-2 px-2 text-base"
          value={bestOf} onChange={e => setBestOf(Number(e.target.value))}>
          {[1, 2, 3, 5, 7].map(n => (
            <option key={n} value={n}>Bo{n} · {seriesEstimateMinutes(n)} min</option>
          ))}
        </select>
      </label>
      <div role="status" className="text-sm">
        {starts.length ? (
          <>
            <p className="text-muted">First time that fits on up to three dates in {zoneLabel(hours.zone)}.</p>
            <ul className="divide-y divide-line-soft tabular-nums">
              {starts.map(start => {
                const end = start + minutes * 60_000;
                return (
                  <li key={start} data-hours-start="" className="space-y-1 py-2">
                    <p className="font-semibold">{mine.formatRange(start, end)}</p>
                    {hours.zone !== leagueZone &&
                      <p className="text-xs text-muted">{zoneLabel(leagueZone)} · {league.formatRange(start, end)}</p>}
                  </li>
                );
              })}
            </ul>
          </>
        ) : <p className="text-accent">No full Bo{bestOf} fits. Try a continuous {minutes}-minute window or check your date exceptions.</p>}
      </div>
      <p className="text-xs leading-relaxed text-muted">
        Only you see this preview. It uses the next 14 days starting two hours from now, including any unsaved edits.
        Captain suggestions also depend on match rules and both teams’ availability.
      </p>
    </div>
  );
}

export function SeriesPreview({ hours }: { hours: PlayTimes }) {
  const [now, setNow] = useState<number | null>(null);
  return (
    <Card className="px-4 py-2">
      <details data-hours-preview="" onToggle={event => setNow(event.currentTarget.open ? Date.now() : null)}>
        <summary className="min-h-11 cursor-pointer py-3 font-medium text-info">Can I fit a full series?</summary>
        {now !== null && <Examples hours={hours} now={now} />}
      </details>
    </Card>
  );
}
