import Link from "@/components/app-link";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { LocalTime } from "@/components/local-time";
import {
  Card,
  EmptyState,
  PageTitle,
  PlayerLink,
  buttonClasses,
  textLink,
} from "@/components/ui";
import { voidArchivedDuel } from "@/app/actions/inhouse-admin";
import { getSessionUser } from "@/lib/auth";
import { INHOUSE_DUEL_STATUS } from "@/lib/constants";
import { INHOUSE_HISTORY_PAGE_SIZE, inhouseHistoryPage } from "@/lib/inhouse-history";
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
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const where = { status: INHOUSE_DUEL_STATUS.COMPLETED };
  const [viewer, total, query] = await Promise.all([
    getSessionUser(),
    prisma.inhouseDuel.count({ where }),
    searchParams,
  ]);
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
  return (
    <div className="space-y-5">
      <PageTitle
        title="1v1 results"
        action={
          <Link href="/inhouse" className={buttonClasses("secondary", "md")}>
            Back to the room
          </Link>
        }
      />
      <Link href="/inhouse/history" className={textLink()}>
        5v5 match history
      </Link>
      {games.length === 0 ? (
        <EmptyState title="No 1v1s recorded yet" description="Completed duels appear here." />
      ) : (
        <Card>
          <ol aria-label="Completed 1v1 results" className="divide-y divide-line">
            {games.map((game) => {
              const started = game.matchStartTime ?? game.startedAt ?? game.createdAt;
              const initialTime = formatLeagueMatchTime(started, "short");
              const winner = game.winnerTeam === 1 ? game.radiantUser
                : game.winnerTeam === 2 ? game.direUser : null;
              const matchLabel = game.dotaMatchId ? ` · Match ${game.dotaMatchId}` : "";
              return (
                <li key={game.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <p className="break-words text-sm font-medium">
                      <PlayerLink userId={game.radiantUser.id}>{game.radiantUser.name}</PlayerLink> vs{" "}
                      <PlayerLink userId={game.direUser.id}>{game.direUser.name}</PlayerLink>
                    </p>
                    <p className="text-xs text-muted">
                      {winner ? `${winner.name} won · ` : ""}
                      <LocalTime ts={started.getTime()} variant="short" initial={initialTime} />
                      {matchLabel}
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
            <Link href={`/inhouse/history/duels?page=${page - 1}`} className={textLink()}>Newer games</Link>
          ) : null}
          <span className="text-sm text-muted">Page {page} of {pages}</span>
          {page < pages ? (
            <Link href={`/inhouse/history/duels?page=${page + 1}`} className={textLink()}>Older games</Link>
          ) : null}
        </nav>
      ) : null}
    </div>
  );
}
