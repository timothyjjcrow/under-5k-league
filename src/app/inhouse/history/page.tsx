import { LandscapeHeader } from "@/components/landscape/landscape-header";
import { lobbyWhere, historyFilters, historyHref, type HistoryQuery } from "./history-filters";
import { HistorySearch } from "./history-search";
import { NightHeading } from "./night-heading";
import { shareMetadata } from "@/lib/share-metadata";
import Link from "@/components/app-link";
import { prisma } from "@/lib/prisma";
import { getSessionUser } from "@/lib/auth";
import { INHOUSE_STATUS } from "@/lib/constants";
import { inhouseGameMvp, parseInhouseBox } from "@/lib/inhouse-box";
import { GradeChip } from "@/components/inhouse-grade";
import { gradeRule } from "@/lib/player-grades";
import { heroById } from "@/lib/heroes";
import { formatLeagueMatchTime } from "@/lib/match-time";
import {
  INHOUSE_HISTORY_PAGE_SIZE,
  inhouseHistoryPage,
  inhouseHistorySides,
  inhousePlayedAt,
  type InhouseHistorySidePlayer,
} from "@/lib/inhouse-history";
import { failedLobbyReason } from "@/lib/inhouse-end-reason";
import { inhouseLobbyCode } from "@/lib/inhouse";
import { voidInhouseResult } from "@/app/actions/inhouse-admin";
import { loadGameStories } from "@/lib/game-story-service";
import { InhouseBoxScore } from "@/components/inhouse-box-score";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { LocalTime } from "@/components/local-time";
import {
  Badge,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  LinkArrow,
  PlayerLink,
  buttonClasses,
  textLink,
  FoldChevron,
} from "@/components/ui";
import { cn } from "@/lib/utils";

export const metadata = shareMetadata(
  "Inhouse history",
  "Every completed inhouse game — scores, MVPs, and box-score links.",
);

const HISTORY_RESULT_SELECT = {
  id: true,
  winnerTeam: true,
  radiantTeam: true,
  dotaMatchId: true,
  durationSecs: true,
  radiantScore: true,
  direScore: true,
  boxScore: true,
  eloDeltas: true,
  matchStartTime: true,
  startedAt: true,
  createdAt: true,
} as const;

// The permanent archive behind /inhouse's four recent cards: one compact row
// per completed game, so the ladder's evidence never becomes unreachable.
export default async function InhouseHistoryPage({
  searchParams,
}: {
  searchParams: Promise<HistoryQuery>;
}) {
  // Admins get a per-row Void — the durable home for "the scan picked up the
  // wrong game". The room's own void button requires the admin to have PLAYED
  // the game and vanishes 10 minutes after it; this page is where a reported
  // wrong result actually gets fixed.
  const [viewer, query] = await Promise.all([getSessionUser(), searchParams]);
  const filters = historyFilters(query, !!viewer);
  const where = lobbyWhere(filters, viewer?.id);
  const total = await prisma.inhouseLobby.count({ where });
  const isAdmin = viewer?.role === "ADMIN";
  const { page, pages, skip } = inhouseHistoryPage(query.page, total);
  const lobbies = await prisma.inhouseLobby.findMany({
    where,
    // `id` makes page boundaries stable when a fixture/import creates several
    // rows with the same database timestamp.
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip,
    take: INHOUSE_HISTORY_PAGE_SIZE,
    select: HISTORY_RESULT_SELECT,
  });

  const expandedId = Array.isArray(query.game) ? query.game[0] : query.game;
  const inPage = lobbies.find((lobby) => lobby.id === expandedId);
  // A shared game link survives new results shifting pagination boundaries.
  // A linked result outside this page is shown once above its usual summaries.
  const expanded =
    inPage ??
    (expandedId && expandedId.length <= 128
      ? await prisma.inhouseLobby.findFirst({
          where: { ...where, id: expandedId },
          select: HISTORY_RESULT_SELECT,
        })
      : null);
  const story = expanded?.dotaMatchId
    ? (await loadGameStories([expanded.dotaMatchId])).get(expanded.dotaMatchId)
    : undefined;
  const linkedOutsidePage = !!expanded && !inPage;
  const displayedLobbies = linkedOutsidePage
    ? [expanded!, ...lobbies]
    : lobbies;
  // Each row names its sides after the two captains and, for a signed-in
  // player, says whether they won. Only the captains and the viewer's own row
  // are read, plus the exact player if selected from a leaderboard.
  const sideRows = displayedLobbies.length
    ? await prisma.inhouseLobbyPlayer.findMany({
        where: {
          lobbyId: { in: displayedLobbies.map((l) => l.id) },
          OR: [
            { isCaptain: true },
            ...(filters.player ? [{ userId: filters.player }] : []),
            ...(viewer ? [{ userId: viewer.id }] : []),
          ],
        },
        select: {
          lobbyId: true,
          userId: true,
          team: true,
          isCaptain: true,
          user: { select: { name: true } },
        },
      })
    : [];
  const sidesByLobby = new Map<string, InhouseHistorySidePlayer[]>();
  for (const row of sideRows) {
    const list = sidesByLobby.get(row.lobbyId) ?? [];
    list.push({
      userId: row.userId,
      team: row.team,
      isCaptain: row.isCaptain,
      name: row.user.name,
    });
    sidesByLobby.set(row.lobbyId, list);
  }
  const rows = displayedLobbies.map((l) => {
    const players = parseInhouseBox(l.boxScore);
    const radiantWin = l.winnerTeam != null && l.winnerTeam === l.radiantTeam;
    const mvpId = players.length ? inhouseGameMvp(players, radiantWin) : null;
    const mvp = mvpId ? players.find((p) => p.userId === mvpId) : null;
    const sides = inhouseHistorySides(
      sidesByLobby.get(l.id) ?? [],
      l.winnerTeam,
      viewer?.id ?? null,
    );
    return {
      lobby: l,
      players,
      radiantWin,
      mvp,
      sides,
      playedAt: inhousePlayedAt(l),
    };
  });
  const first = total === 0 ? 0 : skip + 1;
  const last = skip + lobbies.length;

  // Only the selected match needs roster/avatars. The archive retains its
  // summaries without sending ten rendered player lines for each game.
  const roster = expanded
    ? await prisma.inhouseLobbyPlayer.findMany({
        where: { lobbyId: expanded.id },
        orderBy: [{ team: "asc" }, { userId: "asc" }],
        select: {
          userId: true,
          team: true,
          user: { select: { name: true, avatar: true } },
        },
      })
    : [];
  const avatarMap = new Map(
    roster.map((player) => [player.userId, player.user.avatar]),
  );
  const resultHref = (id?: string) =>
    historyHref("/inhouse/history", filters, page, id);
  const filtered = !!filters.q || filters.mine || !!filters.player;

  return (
    <div className="space-y-6">
      <LandscapeHeader
        scene="lake"
        title="Inhouse history"
        subtitle={
          filtered
            ? `${total} matching game${total === 1 ? "" : "s"}`
            : total > 0
              ? `${total} game${total === 1 ? "" : "s"}. Every score, roster, and result.`
              : "Every finished game's score, roster, and result."
        }
        action={
          <Link href="/inhouse" className={textLink("text-sm")}>
            ← Back to the room
          </Link>
        }
      />

      <HistorySearch
        filters={filters}
        playerName={sideRows.find(row => row.userId === filters.player)?.user.name}
        signedIn={!!viewer}
        page={page}
        pages={pages}
        results={lobbies.map((lobby) => {
          const team = sidesByLobby.get(lobby.id)?.find(p => p.userId === (filters.player ?? viewer?.id))?.team;
          return {
            id: `result-${lobby.id}`,
            ts: inhousePlayedAt(lobby).getTime(),
            won: team != null && lobby.winnerTeam != null ? team === lobby.winnerTeam : null,
          };
        })}
      />

      {/* What every game's grades mean, built from the weights themselves. */}
      <details className="group rounded-[var(--radius)] border border-line bg-surface/80 px-4 py-3 text-sm">
        <summary className="flex min-h-6 cursor-pointer list-none items-center justify-between gap-3 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 [&::-webkit-details-marker]:hidden">
          How post-game grades and the MVP work
          <FoldChevron className="text-muted group-open:rotate-180" />
        </summary>
        <p className="mt-2 text-muted">{gradeRule()}</p>
        <p className="mt-2 text-muted">
          Games played before grades keep the MVP they were given.
        </p>
      </details>

      {/* Shared, bounded result details stay within the archive card on phones. */}
      <Card className="overflow-hidden">
        <CardHeader
          title="Completed games"
          headingLevel={2}
          // Empty, the state below says so; a subtitle saying it again
          // made three "no games" lines in a row.
          subtitle={
            total > 0
              ? `${first}–${last} of ${total}, newest first${linkedOutsidePage ? " · linked game shown above" : ""}`
              : undefined
          }
        />
        <CardBody className="p-0">
          {rows.length === 0 ? (
            <div className="p-4">
              <EmptyState
                inline
                title={filtered ? "No matching games" : "No games recorded yet"}
                description={filtered ? "Try another player or match ID, or clear the filters." : "Finish an inhouse and it shows up here."}
              />
            </div>
          ) : (
            <>
              <ol
                aria-label="Completed inhouse games"
                className="divide-y divide-line"
              >
                {rows.map((row, index) => {
                  const { lobby, players, radiantWin, mvp, sides, playedAt } =
                    row;
                  const isExpanded = lobby.id === expanded?.id;
                  const tracked = filters.player && filters.player !== viewer?.id
                    ? sidesByLobby.get(lobby.id)?.find(p => p.userId === filters.player)
                    : null;
                  const duration = lobby.durationSecs;
                  const durationLabel =
                    duration != null && duration > 0
                      ? `${Math.floor(duration / 60)}:${String(duration % 60).padStart(2, "0")}`
                      : null;
                  const mvpHero = mvp ? heroById(mvp.heroId) : null;
                  return (
                    <li
                      key={lobby.id}
                      id={`result-${lobby.id}`}
                      tabIndex={-1}
                      className={cn(
                        "scroll-mt-28 target:bg-accent/10 target:ring-2 target:ring-inset target:ring-accent/70 focus-visible:-outline-offset-2",
                        isExpanded && "bg-surface-2/25",
                      )}
                    >
                      <NightHeading
                        ts={playedAt.getTime()}
                        newerTs={index > 0 ? rows[index - 1].playedAt.getTime() : null}
                      />
                      {/* On phones the left column dissolves, so the MVP and the
                          box score button share the last line. */}
                      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-2 sm:px-5 sm:py-3">
                        <div className="min-w-0 flex-1 basis-72 max-sm:contents">
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 max-sm:basis-full sm:gap-y-2">
                            {isExpanded && linkedOutsidePage ? (
                              <Badge tone="info">Linked game</Badge>
                            ) : null}
                            <span
                              role="img"
                              aria-label={`Radiant ${lobby.radiantScore ?? "unknown"}, Dire ${lobby.direScore ?? "unknown"}`}
                              className="whitespace-nowrap font-mono text-xl font-semibold tabular-nums"
                            >
                              <span
                                className={
                                  radiantWin ? "text-success" : "text-muted"
                                }
                              >
                                {lobby.radiantScore ?? "—"}
                              </span>
                              <span className="px-1.5 text-muted">–</span>
                              <span
                                className={
                                  !radiantWin ? "text-danger-soft" : "text-muted"
                                }
                              >
                                {lobby.direScore ?? "—"}
                              </span>
                            </span>
                            {tracked && tracked.team != null && lobby.winnerTeam != null ? (
                              <Badge tone={tracked.team === lobby.winnerTeam ? "success" : "neutral"} className="max-w-full truncate">
                                {tracked.name} {tracked.team === lobby.winnerTeam ? "won" : "lost"}
                              </Badge>
                            ) : null}
                            {sides.viewer ? (
                              <Badge
                                tone={
                                  sides.viewer === "won" ? "accent" : "neutral"
                                }
                              >
                                {sides.viewer === "won"
                                  ? "You won"
                                  : "You lost"}
                              </Badge>
                            ) : null}
                            <Badge tone={radiantWin ? "success" : "danger"}>
                              {radiantWin ? "Radiant" : "Dire"} victory
                            </Badge>
                            <span className="flex flex-wrap items-center gap-2 text-xs text-muted">
                              <LocalTime
                                ts={playedAt.getTime()}
                                variant="short"
                                initial={formatLeagueMatchTime(playedAt, "short")}
                              />
                              {durationLabel ? (
                                <span className="tabular-nums">
                                  · {durationLabel}
                                </span>
                              ) : null}
                            </span>
                          </div>
                          {sides.winnerCaptain && sides.loserCaptain ? (
                            <p className="break-words text-sm max-sm:basis-full sm:mt-2">
                              {sides.winnerCaptain}&apos;s team beat{" "}
                              {sides.loserCaptain}&apos;s team
                            </p>
                          ) : null}
                          {mvp?.userId ? (
                            <div className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-muted sm:mt-2">
                              <span className="text-accent">MVP</span>
                              <PlayerLink
                                userId={mvp.userId}
                                className="min-w-6 truncate"
                              >
                                {mvp.name ?? "Unknown"}
                              </PlayerLink>
                              {mvpHero ? (
                                <span className="hidden truncate sm:inline">
                                  · {mvpHero.name}
                                </span>
                              ) : null}
                              {mvp.grade ? (
                                <GradeChip
                                  letter={mvp.grade.letter}
                                  score={mvp.grade.score}
                                  early={mvp.grade.partial}
                                />
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                        <div className="ml-auto flex flex-wrap items-center gap-2">
                          <Link
                            href={`${resultHref(isExpanded ? undefined : lobby.id)}#result-${lobby.id}`}
                            scroll={false}
                            prefetch={false}
                            aria-expanded={isExpanded}
                            aria-label={`${isExpanded ? "Close" : "Open"} box score for ${formatLeagueMatchTime(playedAt, "short")}${lobby.dotaMatchId ? `, match ${lobby.dotaMatchId}` : ""}`}
                            className={buttonClasses(
                              isExpanded ? "secondary" : "ghost",
                              "sm",
                              "min-h-11",
                            )}
                          >
                            {isExpanded ? "Close ↑" : "Box score ↓"}
                          </Link>
                          {lobby.dotaMatchId ? (
                            <a
                              href={`https://www.opendota.com/matches/${lobby.dotaMatchId}`}
                              target="_blank"
                              rel="noreferrer"
                              className={textLink(
                                // The open box score has this link too.
                                "hidden min-h-11 items-center text-xs sm:inline-flex",
                              )}
                            >
                              OpenDota <LinkArrow out />
                            </a>
                          ) : null}
                          {isAdmin ? (
                            <ActionForm
                              action={voidInhouseResult}
                              hidden={{ lobbyId: lobby.id }}
                            >
                              <SubmitButton
                                variant="ghost"
                                size="sm"
                                className="min-h-11 text-danger-soft hover:underline"
                                confirm={`Void the ${formatLeagueMatchTime(playedAt, "short")} game (${lobby.radiantScore ?? 0}–${lobby.direScore ?? 0}${lobby.dotaMatchId ? `, match ${lobby.dotaMatchId}` : ""})? It leaves the ladder and history, and everyone's Elo recalculates without it.`}
                              >
                                void
                              </SubmitButton>
                            </ActionForm>
                          ) : null}
                        </div>
                      </div>
                      {isExpanded ? (
                        <div className="border-t border-line/70">
                          <InhouseBoxScore
                            lobby={lobby}
                            players={players}
                            avatarMap={avatarMap}
                            eloDeltas={lobby.eloDeltas}
                            roster={roster}
                            story={story}
                          />
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ol>
              {pages > 1 ? (
                <nav
                  aria-label="Inhouse history pages"
                  className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 sm:px-5"
                >
                  {page > 1 ? (
                    <Link
                      href={historyHref("/inhouse/history", filters, page - 1)}
                      className={buttonClasses("secondary", "sm")}
                    >
                      ← Newer games
                    </Link>
                  ) : (
                    <span />
                  )}
                  <span
                    className="order-first w-full text-center text-xs text-muted sm:order-none sm:w-auto"
                    aria-current="page"
                  >
                    Page {page} of {pages}
                  </span>
                  {page < pages ? (
                    <Link
                      href={historyHref("/inhouse/history", filters, page + 1)}
                      className={buttonClasses("secondary", "sm")}
                    >
                      Older games <LinkArrow />
                    </Link>
                  ) : (
                    <span />
                  )}
                </nav>
              ) : null}
            </>
          )}
        </CardBody>
      </Card>

      {rows.length > 5 ? (
        <a href="#history-search" className={textLink("inline-flex min-h-11 items-center text-sm")}>
          ↑ Back to search
        </a>
      ) : null}
      {isAdmin ? <RecentFailedLobbies /> : null}
    </div>
  );
}

/** How many cancelled lobbies the admin list shows. */
const FAILED_LOBBIES_SHOWN = 20;

/**
 * Admin-only: the lobbies that ended WITHOUT a result, newest first, each with
 * the reason its cancelling write stored (declined, didn't accept, cancelled
 * by an admin, timed out, result voided). Everything else on this page is
 * completed games, so before this a failed ready check or a timed-out lobby
 * left no trace anyone could read. Older lobbies from before reasons were
 * stored say how far they got instead.
 */
async function RecentFailedLobbies() {
  const lobbies = await prisma.inhouseLobby.findMany({
    where: { status: INHOUSE_STATUS.CANCELLED },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: FAILED_LOBBIES_SHOWN,
    select: {
      id: true,
      endReason: true,
      createdAt: true,
      startedAt: true,
      completedAt: true,
      players: {
        orderBy: [{ queuedAt: "asc" }, { userId: "asc" }],
        select: {
          acceptedAt: true,
          team: true,
          user: { select: { name: true } },
        },
      },
    },
  });
  return (
    <Card className="overflow-hidden">
      <CardHeader
        title="Recent failed lobbies"
        headingLevel={2}
        subtitle="Admins only · lobbies that ended without a result, newest first"
      />
      <CardBody className="p-0">
        {lobbies.length === 0 ? (
          <p className="px-4 py-5 text-sm text-muted sm:px-5">
            No failed lobbies.
          </p>
        ) : (
          <ol
            aria-label="Recent failed inhouse lobbies"
            className="divide-y divide-line"
          >
            {lobbies.map((lobby) => (
              <li key={lobby.id} className="min-w-0 px-4 py-3 sm:px-5">
                <p className="break-words text-sm font-medium">
                  {failedLobbyReason(lobby)}
                </p>
                <p className="mt-1 break-words text-xs text-muted">
                  Formed{" "}
                  <LocalTime
                    ts={lobby.createdAt.getTime()}
                    variant="short"
                    initial={formatLeagueMatchTime(lobby.createdAt, "short")}
                  />
                  <span className="font-mono">
                    {" "}
                    · #{inhouseLobbyCode(lobby.id)}
                  </span>
                  {lobby.players.length > 0
                    ? ` · ${lobby.players.map((p) => p.user.name).join(", ")}`
                    : null}
                </p>
              </li>
            ))}
          </ol>
        )}
      </CardBody>
    </Card>
  );
}
