import Link from "@/components/app-link";
import { SiteResult } from "@/components/tv-spoilers";
import { Card, CardHeader, LinkArrow, TeamCrest, textLink } from "@/components/ui";
import { tablePlace } from "@/lib/home-slate";
import type { standingsSections } from "@/lib/season-groups";
import { cn } from "@/lib/utils";

/**
 * Home's standings: place, team, points. The record, form, streaks, seeds and
 * playoff status are one tap away on Schedule, whose table Home used to repeat
 * in full. The gold line is the playoff cut; there is none where every team
 * qualifies or a tie sits on it, and the tied teams say what they wait for.
 */
export function MiniStandings({
  sections,
  teamName,
  teamLogoUrl,
  withdrawnIds,
  unresolvedIds,
  viewerTeamId,
}: {
  sections: ReturnType<typeof standingsSections>;
  teamName: Map<string, string>;
  teamLogoUrl: Map<string, string | null>;
  withdrawnIds: ReadonlySet<string>;
  /** Teams tied for a place only a tiebreaker can settle. */
  unresolvedIds: readonly string[];
  viewerTeamId?: string;
}) {
  return (
    <Card id="standings" className="min-w-0 scroll-mt-20 overflow-hidden">
      <CardHeader
        headingLevel={2}
        focusableHeading
        prominent
        title="Standings"
        action={
          <Link href="/schedule#standings" className={textLink("text-sm")}>
            Full standings <LinkArrow />
          </Link>
        }
      />
      <SiteResult fallback={<p className="p-4 text-sm text-muted">Standings hidden with match results</p>}>
        {sections.map((section) => {
          const last = section.standings.find(
            (row) => section.playoffSeedByTeam.get(row.teamId) === section.playoffCut,
          );
          const cut =
            last && section.playoffCut < section.eligibleTeams && !unresolvedIds.includes(last.teamId)
              ? last.teamId
              : null;
          return (
            <table key={section.key ?? "table"} aria-label={section.label} className="w-full table-fixed text-sm">
              <colgroup>
                <col className="w-11" />
                <col />
                <col className="w-14" />
              </colgroup>
              <thead className="bg-surface-2/50 text-xs text-muted">
                <tr>
                  <th scope="col" className="py-2 pl-3 text-center font-medium">
                    <span aria-hidden>#</span><span className="sr-only">Place</span>
                  </th>
                  <th scope="col" className="px-1 text-left font-semibold uppercase tracking-wider text-fg">
                    {section.title ?? "Team"}
                  </th>
                  <th scope="col" className="pr-4 text-right font-medium">Pts</th>
                </tr>
              </thead>
              <tbody>
                {section.standings.map((row) => {
                  const place = tablePlace(section.standings, row.teamId)!;
                  const mine = row.teamId === viewerTeamId;
                  const name = teamName.get(row.teamId) ?? "?";
                  return (
                    <tr
                      key={row.teamId}
                      className={cn(
                        "border-t border-line-soft hover:bg-surface-2/50",
                        mine && "bg-accent/10",
                        row.teamId === cut && "border-b-2 border-b-accent/60",
                      )}
                    >
                      <td className="pl-3 text-center tabular-nums text-muted">
                        {row.played ? (place.tied ? "=" : "") + place.place : "–"}
                      </td>
                      <th scope="row" className="px-1 text-left font-medium">
                        <Link
                          href={`/teams/${row.teamId}`}
                          className="flex min-h-10 min-w-0 items-center gap-2 rounded hover:text-info focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60"
                        >
                          <TeamCrest name={name} seed={row.teamId} logoUrl={teamLogoUrl.get(row.teamId)} size={24} className="shrink-0 rounded-md" />
                          <span className={cn("min-w-0 [overflow-wrap:anywhere]", mine && "font-semibold text-accent", withdrawnIds.has(row.teamId) && "text-muted")}>
                            {name}
                            {withdrawnIds.has(row.teamId) ? (
                              <span className="block text-xs font-normal">Withdrawn</span>
                            ) : unresolvedIds.includes(row.teamId) ? (
                              <span className="block text-xs font-normal text-accent">Tiebreaker pending</span>
                            ) : null}
                          </span>
                        </Link>
                      </th>
                      <td className="pr-4 text-right font-semibold tabular-nums">{row.points}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          );
        })}
      </SiteResult>
    </Card>
  );
}
