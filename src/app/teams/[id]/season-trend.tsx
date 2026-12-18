"use client";

import { SiteResult } from "@/components/tv-spoilers";
import { useState } from "react";
import Link from "@/components/app-link";
import { Card, CardBody, CardHeader, LinkArrow } from "@/components/ui";
import { PointsChart } from "../points-chart";
import type { teamProgress } from "../compare-data";

type Props = NonNullable<ReturnType<typeof teamProgress>> & {
  name: string;
  names: Map<string, string>;
};

export function SeasonTrend({ name, names, weeks, benchmark }: Props) {
  const [week, setWeek] = useState<number | null>(null);
  const requested = weeks.findIndex(w => w.week === week);
  const index = requested < 0 ? weeks.length - 1 : requested;
  const selected = weeks[index];
  const gain = selected.points - (weeks[index - 1]?.points ?? 0);
  return (
    <Card id="team-progress" className="scroll-mt-40">
      <CardHeader
        headingLevel={2}
        title="Regular season"
        subtitle="Select a week to see the results"
      />
      <CardBody className="pt-3">
        <PointsChart compact sides={[{ name, weeks }, benchmark]} index={index}
          onChange={i => setWeek(weeks[i].week)} />
        <div aria-live="polite" aria-atomic="true">
          <dl className="space-y-2 text-sm">
            <div className="flex items-center justify-between gap-2 font-semibold">
              <dt className="flex min-w-0 items-center gap-2 [overflow-wrap:anywhere]">
                <span aria-hidden className="h-0.5 w-5 shrink-0 bg-info" />
                {name}
              </dt>
              <dd className="shrink-0 tabular-nums text-info">{selected.points} pts</dd>
            </div>
            <div className="flex items-center justify-between gap-2 text-muted">
              <dt className="flex items-center gap-2">
                <span aria-hidden className="w-5 shrink-0 border-t-2 border-dashed border-accent" />
                {benchmark.name}
              </dt>
              <dd className="shrink-0 tabular-nums">{Number(benchmark.weeks[index].points.toFixed(1))} pts</dd>
            </div>
          </dl>
          <div className="mt-4 flex items-baseline justify-between border-t border-line pt-3 text-sm font-medium">
            Week {selected.week}
            <span className="text-xs text-muted">+{gain} {gain === 1 ? "point" : "points"}</span>
          </div>
          {selected.series.length ? selected.series.map(game => (
            <Link key={game.id} href={`/matches/${game.id}`}
              className="flex min-h-11 items-center gap-2 rounded py-1.5 text-sm hover:text-info">
              <SiteResult>
                <strong className="shrink-0 tabular-nums">{game.score}</strong>
              </SiteResult>
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                vs {names.get(game.opponent) ?? "Opponent"}{game.forfeit && " · Forfeit"}
              </span>
              <LinkArrow />
            </Link>
          )) : <p className="mt-1.5 text-sm text-muted">No completed series this week.</p>}
        </div>
      </CardBody>
    </Card>
  );
}
