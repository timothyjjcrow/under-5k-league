import { FinderText, ListFinder } from "@/components/list-finder";
import { matchAnchorPath, MATCH_ANCHOR } from "@/lib/match-anchors";
import { AdminTabs } from "@/components/admin/admin-frame";
import Link from "@/components/app-link";
import { notFound, redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { gameQualityReasons } from "@/lib/admin-attention";
import { singleSearchParam } from "@/lib/search-params";
import { getActiveSeason } from "@/lib/season";
import { getSeasonHonorReadiness } from "@/lib/honors-readiness-service";
import { HONOR_ISSUE_TEXT, HONOR_WEEK_STATE } from "@/lib/honors-readiness";
import { Card, CardBody, CardHeader, PageTitle, textLink } from "@/components/ui";

export const metadata = { title: "Imported-game quality" };

export default async function DataQualityPage({
  searchParams,
}: {
  searchParams: Promise<{ season?: string | string[] }>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login?next=/admin/data-quality");
  if (user.role !== "ADMIN") notFound();
  const seasonId = singleSearchParam((await searchParams).season);
  if (seasonId === null) notFound();
  const season = seasonId
    ? await prisma.season.findUnique({
        where: { id: seasonId },
        select: { id: true, name: true },
      })
    : null;
  if (seasonId && !season) notFound();
  // The large JSON read happens only on this diagnostic route, never on the
  // match-night console. No mutation/retry is performed by visiting it.
  const games = await prisma.game.findMany({
    where: seasonId ? { match: { seasonId } } : {},
    select: {
      id: true,
      matchId: true,
      dotaMatchId: true,
      players: true,
      match: {
        select: {
          week: true,
          season: { select: { name: true } },
          homeTeam: { select: { name: true } },
          awayTeam: { select: { name: true } },
        },
      },
    },
    orderBy: { id: "desc" },
  });
  const issues = games.flatMap(({ players, ...game }) => {
    const reasons = gameQualityReasons(players);
    return reasons.length ? [{ ...game, reasons }] : [];
  });
  // One stop per series, even when several games need the same correction.
  const series = new Map<string, typeof issues>();
  for (const issue of issues) {
    const group = series.get(issue.matchId) ?? [];
    group.push(issue);
    series.set(issue.matchId, group);
  }
  return (
    <div className="space-y-6">
      <PageTitle
        title="Imported-game quality"
        subtitle={`${season?.name ?? "All seasons"} · ${issues.length} of ${games.length} imported games have items to review.`}
      />
      <AdminTabs active="system" />
      <HeldHonors seasonId={seasonId ?? (await getActiveSeason())?.id ?? null} />
      <p className="text-sm text-muted">
        {games.length - issues.length} games passed these checks. {series.size}{" "}
        series need review. Inspect the affected games together before changing
        an import or a player assignment.
      </p>
      {issues.length ? (
        <ListFinder
          label="Search imported games"
          placeholder="Team, week, game ID or issue"
          indexLabel="Series to review"
          className="space-y-3"
          ordered
          entries={Array.from(series, ([id, group]) => {
            const { match } = group[0];
            const title = `${match.homeTeam?.name ?? "TBD"} vs ${match.awayTeam?.name ?? "TBD"}`;
            const week = `Week ${match.week}`;
            const anchor = `series-${id}`;
            return {
              id: anchor,
              label: `${week} · ${title}`,
              keywords: [
                match.season.name,
                ...group.flatMap((game) => [game.dotaMatchId, ...game.reasons]),
              ].join(" "),
              content: (
                <li
                  key={id}
                  id={anchor}
                  className="scroll-mt-44 lg:scroll-mt-24"
                >
                  <Card>
                    <CardBody className="space-y-2 text-sm [overflow-wrap:anywhere]">
                      <p className="text-xs text-muted">
                        <FinderText text={`${match.season.name} · ${week}`} />
                      </p>
                      <div className="flex flex-wrap items-center justify-between gap-x-3">
                        <h2 className="text-base font-semibold">
                          <Link href={`/matches/${id}`} className={textLink()}>
                            <FinderText text={title} />
                          </Link>
                        </h2>
                        <Link
                          href={matchAnchorPath(id, MATCH_ANCHOR.admin)}
                          className={textLink(
                            "inline-flex min-h-11 items-center",
                          )}
                        >
                          Review match →
                        </Link>
                      </div>
                      <ul className="divide-y divide-line-soft">
                        {group.map((game) => (
                          <li key={game.id} className="space-y-1 py-2">
                            <p className="font-semibold tabular-nums">
                              <FinderText
                                text={`Dota game ${game.dotaMatchId}`}
                              />
                            </p>
                            {game.reasons.map((reason) => (
                              <p key={reason} className="text-muted">
                                <FinderText text={reason} />
                              </p>
                            ))}
                          </li>
                        ))}
                      </ul>
                    </CardBody>
                  </Card>
                </li>
              ),
            };
          })}
        />
      ) : (
        <p className="text-muted">
          No box-score quality issues found in this scope.
        </p>
      )}
    </div>
  );
}

/**
 * The weeks whose honors can't be named yet, each with the series holding it
 * and what is wrong there. Until every one is fixed the week posts nothing,
 * and the list below (every import with a flaw) doesn't say which ones count.
 */
async function HeldHonors({ seasonId }: { seasonId: string | null }) {
  if (!seasonId) return null;
  const held = (await getSeasonHonorReadiness(seasonId, undefined, { settle: true }))
    .filter((row) => row.state === HONOR_WEEK_STATE.AWAITING_BOX_SCORES)
    .sort((a, b) => a.week - b.week);
  if (held.length === 0) return null;
  const matches = await prisma.match.findMany({
    where: { id: { in: held.flatMap((row) => row.blockers.map((blocker) => blocker.matchId)) } },
    select: { id: true, homeTeam: { select: { name: true } }, awayTeam: { select: { name: true } } },
  });
  const titles = new Map(matches.map((m) => [m.id, `${m.homeTeam?.name ?? "TBD"} vs ${m.awayTeam?.name ?? "TBD"}`]));
  return (
    <Card id="held-honors" tone="feature" className="scroll-mt-24">
      <CardHeader
        headingLevel={2}
        title="Weekly honors on hold"
        subtitle="These weeks are over but can't name their honors until each series below is fixed."
      />
      <CardBody className="divide-y divide-line-soft text-sm [overflow-wrap:anywhere]">
        {held.map((row) => (
          <section key={row.week} className="space-y-2 py-3 first:pt-0 last:pb-0">
            <h3 className="font-semibold">{`Week ${row.week}`}</h3>
            <ul className="space-y-2">
              {row.blockers.map(({ matchId, issues }) => (
                <li key={matchId}>
                  <Link href={matchAnchorPath(matchId, MATCH_ANCHOR.admin)} className={textLink("inline-flex min-h-11 items-center font-medium")}>
                    {titles.get(matchId) ?? "Match"} →
                  </Link>
                  {issues.map((issue) => (
                    <p key={issue} className="text-muted">{HONOR_ISSUE_TEXT[issue]}</p>
                  ))}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </CardBody>
    </Card>
  );
}
