import { LandscapeHeader } from "@/components/landscape/landscape-header";
import Link from "@/components/app-link";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { LocalTime } from "@/components/local-time";
import {
  Card,
  EmptyState,
  PlayerLink,
  buttonClasses,
  textLink,
} from "@/components/ui";
import { voidArchivedDuel } from "@/app/actions/inhouse-admin";
import { getSessionUser } from "@/lib/auth";
import { duelWhere, historyFilters, historyHref, type HistoryQuery } from "../history-filters";
import { HistorySearch } from "../history-search";
import { INHOUSE_HISTORY_PAGE_SIZE, inhouseHistoryPage, inhousePlayedAt } from "@/lib/inhouse-history";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { prisma } from "@/lib/prisma";
import { shareMetadata } from "@/lib/share-metadata";

export const metadata = shareMetadata(
  "1v1 results",
  "Completed inhouse duels and their winners.",
  "/inhouse/history/duels",
);

export default async function DuelHistoryPage({
  searchParams,
}: {
  searchParams: Promise<HistoryQuery>;
}) {
  const [viewer, query] = await Promise.all([getSessionUser(), searchParams]);
  const filters = historyFilters(query, !!viewer);
  const filtered = !!filters.q || filters.mine || !!filters.player;
  const where = duelWhere(filters, viewer?.id);
  const total = await prisma.inhouseDuel.count({ where });
  const { page, pages, skip } = inhouseHistoryPage(query.page, total);
  const games = await prisma.inhouseDuel.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: INHOUSE_HISTORY_PAGE_SIZE,
    skip,
    select: {
      id: true,
      createdAt: true,
      matchStartTime: true,
      startedAt: true,
      dotaMatchId: true,
      winnerTeam: true,
      radiantUser: { select: { id: true, name: true } },
      direUser: { select: { id: true, name: true } },
    },
  });
  const subject = filters.player ?? viewer?.id;
  return (
    <div className="space-y-5">
      <LandscapeHeader
        scene="inhouse"
        detail
        title="Inhouse history"
        subtitle={`${total} ${filtered ? "matching " : ""}duel${total === 1 ? "" : "s"} · Newest first`}
        action={
          <Link href="/inhouse" className={buttonClasses("accent", "md")}>
            ← Back to the room
          </Link>
        }
      />
      <HistorySearch
        duels
        filters={filters}
        playerName={[games[0]?.radiantUser, games[0]?.direUser].find(player => player?.id === filters.player)?.name}
        signedIn={!!viewer}
        page={page}
        pages={pages}
        results={games.map((game) => {
          const team = game.radiantUser.id === subject ? 1 : game.direUser.id === subject ? 2 : null;
          return {
            id: `duel-${game.id}`,
            ts: inhousePlayedAt(game).getTime(),
            won: team && (game.winnerTeam === 1 || game.winnerTeam === 2) ? team === game.winnerTeam : null,
          };
        })}
      />
      {games.length === 0 ? (
        <EmptyState
          title={filtered ? "No matching duels" : "No 1v1s recorded yet"}
          description={filtered ? "Try another player or match ID, or clear the filters." : "Completed duels appear here."}
        />
      ) : (
        <Card>
          <ol aria-label="Completed 1v1 results" className="divide-y divide-line">
            {games.map((game) => {
              const started = inhousePlayedAt(game);
              const initialTime = formatLeagueMatchTime(started, "short");
              const winner = game.winnerTeam === 1 ? game.radiantUser
                : game.winnerTeam === 2 ? game.direUser : null;
              const matchLabel = game.dotaMatchId ? ` · Match ${game.dotaMatchId}` : "";
              return (
                <li
                  key={game.id}
                  id={`duel-${game.id}`}
                  tabIndex={-1}
                  className="flex scroll-mt-28 flex-wrap items-center justify-between gap-3 px-4 py-3 target:bg-accent/10 target:ring-2 target:ring-inset target:ring-accent/70 focus-visible:-outline-offset-2"
                >
                  <div className="min-w-0 max-w-full [overflow-wrap:anywhere]">
                    <p className="text-sm font-medium">
                      <PlayerLink className="max-w-full align-bottom" userId={game.radiantUser.id}>{game.radiantUser.name}</PlayerLink> vs{" "}
                      <PlayerLink className="max-w-full align-bottom" userId={game.direUser.id}>{game.direUser.name}</PlayerLink>
                    </p>
                    <p className="text-xs text-muted">
                      {winner ? <span className="font-medium text-success">{winner.name} won · </span> : null}
                      <LocalTime ts={started.getTime()} variant="short" initial={initialTime} />
                      {game.dotaMatchId ? (
                        <>
                          {" · "}
                          <a
                            href={`https://www.opendota.com/matches/${encodeURIComponent(game.dotaMatchId)}`}
                            target="_blank"
                            rel="noreferrer"
                            className={textLink("inline-block py-1")}
                          >
                            Match {game.dotaMatchId} ↗<span className="sr-only"> on OpenDota</span>
                          </a>
                        </>
                      ) : null}
                    </p>
                  </div>
                  {viewer?.role === "ADMIN" ? (
                    <ActionForm action={voidArchivedDuel} hidden={{ duelId: game.id }}>
                      <SubmitButton
                        variant="ghost"
                        size="sm"
                        className="min-h-11 text-danger-soft"
                        confirm={`Void the 1v1 between ${game.radiantUser.name} and ${game.direUser.name} on ${initialTime}${matchLabel}? The leaderboard will recalculate.`}
                      >
                        Void 1v1 result
                      </SubmitButton>
                    </ActionForm>
                  ) : null}
                </li>
              );
            })}
          </ol>
        </Card>
      )}
      {pages > 1 ? (
        <nav aria-label="1v1 result pages" className="flex flex-wrap justify-between gap-3">
          {page > 1 ? (
            <Link href={historyHref("/inhouse/history/duels", filters, page - 1)} className={textLink()}>Newer games</Link>
          ) : null}
          <span className="text-sm text-muted">Page {page} of {pages}</span>
          {page < pages ? (
            <Link href={historyHref("/inhouse/history/duels", filters, page + 1)} className={textLink()}>Older games</Link>
          ) : null}
        </nav>
      ) : null}
    </div>
  );
}
