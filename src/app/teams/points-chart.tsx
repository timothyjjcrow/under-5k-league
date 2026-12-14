"use client";

import { useInteractive } from "@/components/use-interactive";
import { cn } from "@/lib/utils";

type Line = {
  name: string;
  weeks: { week: number; points: number }[];
};

const colors = ["text-info", "text-accent"];

// Draw the two traces against one baseline. A dashed line and square
// markers keep the second team identifiable if the scores coincide.
export function PointsChart({ sides, index, onChange, compact = false }: {
  sides: readonly [Line, Line];
  index: number;
  onChange: (index: number) => void;
  compact?: boolean;
}) {
  const weeks = sides[0].weeks;
  const interactive = useInteractive();
  const maximum = Math.max(3, ...sides.map(t => t.weeks.at(-1)!.points));
  const step = Math.ceil(maximum / 3);
  const x = (i: number) => 100 * i / weeks.length;
  const y = (p: number) => 100 - p / (step * 3) * 100;
  const selected = weeks[index];
  return (
    <div className="min-w-0">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold">Points by week</p>
        <select aria-label="Inspect week" className="min-h-10 rounded-lg border border-line bg-surface-2 px-2 text-base sm:text-sm"
          disabled={!interactive}
          value={index} onChange={e => onChange(Number(e.target.value))}>
          {weeks.map((week, i) => <option key={week.week} value={i}>Week {week.week}</option>)}
        </select>
      </div>
      <div className={cn("relative mr-4 mt-5 mb-10 ml-7", compact ? "h-28" : "h-24 sm:h-40")}>
        <div aria-hidden className="absolute inset-0">
          {[0, 1, 2, 3].map(i => (
            <div key={i} className="absolute w-full border-t border-dashed border-line" style={{ top: y(i * step) + "%" }}>
              <span className="absolute right-full -translate-y-1/2 pr-2 text-xs tabular-nums text-muted">{i * step}</span>
            </div>
          ))}
          <div className="absolute inset-y-0 border-l border-fg/50" style={{ left: x(index + 1) + "%" }} />
          <svg className="absolute inset-0 size-full overflow-visible" preserveAspectRatio="none" viewBox="0 0 100 100">
            {sides.map((team, n) => (
              <polyline key={n} className={colors[n]} stroke="currentColor" fill="none"
                strokeWidth={n ? 2.5 : 3} strokeLinecap="round" strokeLinejoin="round"
                strokeDasharray={n ? "6 6" : undefined} vectorEffect="non-scaling-stroke"
                points={"0,100 " + team.weeks.map((r, i) => x(i + 1) + "," + y(r.points)).join(" ")} />
            ))}
          </svg>
          {sides.map((team, n) => team.weeks.map((r, i) => (
            <span key={n + "-" + r.week}
              className={cn("absolute -translate-x-1/2 -translate-y-1/2 border border-bg",
                n ? "size-2 rounded-[1px] bg-accent" : "size-3 rounded-full bg-info",
                i === index && "ring-2 ring-fg")}
              style={{ top: y(r.points) + "%", left: x(i + 1) + "%" }} />
          )))}
          <span className="absolute top-full mt-3 -translate-x-1/2 text-xs text-muted">0</span>
          {weeks.map((r, i) => (i === weeks.length - 1 || (i + 1) % Math.ceil(weeks.length / 5) === 0 && i + 1 <= weeks.length - Math.ceil(weeks.length / 5)) && (
            <span key={r.week} className="absolute top-full mt-3 -translate-x-1/2 text-xs text-muted" style={{left:x(i + 1) + "%"}}>W{r.week}</span>
          ))}
        </div>
        <div role="group" aria-label="Weekly points" className="absolute -top-2 -bottom-8 inset-x-0">
          {weeks.map((w, i) => (
            <button key={w.week} type="button" onClick={() => onChange(i)}
              aria-pressed={index === i}
              aria-label={`Week ${w.week}, ${sides.map(t => t.name + " " + Number(t.weeks[i].points.toFixed(1)) + " points").join(", ")}`}
              disabled={!interactive}
              className={cn("absolute inset-y-0 rounded-md hover:bg-white/5", index === i && "bg-info/5")}
              style={{left:x(i + 0.5) + "%",right:i === weeks.length - 1 ? "-0.9rem" : (100 - x(i + 1.5)) + "%"}} />
          ))}
        </div>
      </div>
      {!compact && <p className="text-xs text-muted">Through week {selected.week} · Each team’s score shown first</p>}
    </div>
  );
}
