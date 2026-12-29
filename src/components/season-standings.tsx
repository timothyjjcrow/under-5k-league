// The league table, or one table per group in a group-stage season. Callers
// pass the props they would give one <StandingsTable>; with `groups` set, each
// group gets its own titled table where the cut, the seeds and the field sizes
// the caller asked for are the group's (`standingsSections`). Without groups it
// renders exactly the one table it was given.

import { SiteResult } from "@/components/tv-spoilers";
import { StandingsTable } from "./standings-table-server";
import { StandingsKey } from "./standings-table";
import { cn } from "@/lib/utils";
import type { StandingsSection } from "@/lib/season-groups";

type StandingsTableProps = Parameters<typeof StandingsTable>[0];

export function SeasonStandings({
  groups,
  sideBySide = false,
  ...table
}: StandingsTableProps & {
  /** `standingsSections(field)` when the season plays groups, else null. */
  groups: StandingsSection[] | null;
  /**
   * Set the groups' tables side by side once each can have 35rem, stacking them on narrower screens.
   */
  sideBySide?: boolean;
}) {
  // A container query keeps the same card usable in a rail, a full-width
  // dashboard or the schedule. A group never shares a row below 35rem.
  const standings = !groups ? <StandingsTable {...table} /> : (
    <div className="@container">
      <div
        className={
          sideBySide
            ? "grid overflow-hidden @[70rem]:grid-cols-2"
            : "divide-y divide-line"
        }
      >
        {groups.map((section) => (
          <section
            key={section.key ?? "table"}
            aria-label={section.label}
            className={cn("@container", sideBySide && "shadow-[-1px_-1px_0_0_var(--color-line)]")}
          >
            <h3 className="bg-surface-2/50 px-4 pt-3 text-sm font-semibold uppercase tracking-[0.1em] text-fg @lg:px-5">
              {section.title}
            </h3>
            <StandingsTable
              {...table}
              sharedKey
              standings={section.standings}
              label={section.label}
              {...(section.seedLabelByTeam ? { seedLabelByTeam: section.seedLabelByTeam } : {})}
              {...(table.playoffCut !== undefined ? { playoffCut: section.playoffCut } : {})}
              {...(table.playoffSeedByTeam ? { playoffSeedByTeam: section.playoffSeedByTeam } : {})}
              {...(table.totalTeams !== undefined ? { totalTeams: section.totalTeams } : {})}
              {...(table.eligibleTeams !== undefined ? { eligibleTeams: section.eligibleTeams } : {})}
            />
          </section>
        ))}
      </div>
      {/* One scoring key for the pair, stacked or side by side. */}
      <div className="border-t border-line-soft px-4 py-3 text-xs leading-relaxed text-muted @lg:px-5">
        <StandingsKey hasForm={!!table.formByTeam} />
      </div>
    </div>
  );
  return (
    <SiteResult fallback={<p className="p-4 text-sm text-muted">Standings hidden with match results</p>}>
      {standings}
    </SiteResult>
  );
}
