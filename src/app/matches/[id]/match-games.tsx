import { prisma } from "@/lib/prisma";
import { gameMvp } from "@/lib/achievements";
import { AutoOpenDetails } from "@/components/auto-open-details";
import { GameIdentityEditor } from "@/components/game-identity-editor";
import {
  Badge,
  Card,
  CardBody,
  CardHeader,
  LinkArrow,
  KDA,
  PlayerLink,
  textLink,
} from "@/components/ui";
import { boxScoreLabel, seriesPlayers, teamNetWorth } from "./match-summary";
import { BoxScoreOrder, type SortStats } from "./box-score-order";
import { NetWorthAdvantage, SidePlayers } from "./box-score";
import type { MatchPageGame, MatchPageMatch, MatchViewer } from "./load";

/**
 * One card per played game: Game 1's box score open, later games folded to
 * their result line. Each card's id is the scoreboard's Game chip target.
 */
export async function MatchGames({
  match,
  games,
  partialStats,
  ticketMissing,
  viewer,
}: {
  match: MatchPageMatch;
  games: MatchPageGame[];
  partialStats: boolean;
  ticketMissing: boolean;
  viewer: MatchViewer;
}) {
  const userIds = [
    ...new Set(
      games.flatMap((g) => g.parsed.map((p) => p.userId).filter(Boolean)),
    ),
  ] as string[];
  const users = userIds.length
    ? await prisma.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, name: true, avatar: true },
      })
    : [];
  const userName = new Map(users.map((u) => [u.id, u.name]));
  const userAvatar = new Map(users.map((u) => [u.id, u.avatar]));
  const teamName = new Map([
    [match.homeTeamId, match.homeTeam.name],
    [match.awayTeamId, match.awayTeam.name],
  ]);
  const totals = games.length > 1
    ? [...teamName].map(([id, name]) => ({ id, name, rows: seriesPlayers(games, id, userName) }))
    : [];
  return (
    <>
      {partialStats ? (
        <p className="text-sm text-muted">
          {match.homeScore + match.awayScore === 2
            ? "Stats are available for one of the two games."
            : `Stats are available for ${games.length} of the ${match.homeScore + match.awayScore} games.`}{" "}
          {ticketMissing
            ? "The league ticket was missing, so an admin entered the final score."
            : "An admin entered the final score."}
        </p>
      ) : null}
      {totals.some((team) => team.rows.length) ? (
        <Card>
          <AutoOpenDetails id="series-totals" className="group/totals scroll-mt-24">
            <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-sm font-semibold [&::-webkit-details-marker]:hidden">
              <span>{partialStats ? "Imported game totals" : "Series totals"} <span className="font-normal text-muted">· {games.length} games</span></span>
              <span aria-hidden className="text-muted group-open/totals:rotate-180">▾</span>
            </summary>
            <div className="grid gap-5 border-t border-line-soft p-4 md:grid-cols-2">
              {totals.map(({ id, name, rows }) => (
                <div key={id} className="min-w-0 text-sm">
                  <h3 className="font-medium [overflow-wrap:anywhere]">{name}</h3>
                  <div className="mt-2 flex gap-3 text-xs text-muted">
                    <span className="flex-1">Player</span>
                    <span>W–L</span>
                    <span className="w-20 text-right">K/D/A</span>
                  </div>
                  {rows.length ? rows.map((row) => (
                    <div key={row.userId} className="flex items-center gap-3 border-b border-line-soft py-2 last:border-0">
                      <PlayerLink userId={row.userId} className="min-w-6 flex-1 [overflow-wrap:anywhere]">
                        {userName.get(row.userId)}
                      </PlayerLink>
                      <span className="font-mono text-xs tabular-nums">{row.wins}–{row.losses}</span>
                      <KDA className="w-20 text-right text-xs" kills={row.kills} deaths={row.deaths} assists={row.assists} />
                    </div>
                  )) : <p className="mt-2 text-muted">No linked players</p>}
                </div>
              ))}
            </div>
            <p className="px-4 pb-3 text-xs text-muted">Includes only games linked to each player’s profile.</p>
          </AutoOpenDetails>
        </Card>
      ) : null}
      {games.map((g, i) => {
        const gameLabel = boxScoreLabel(i, games.length, partialStats);
        const radiant = g.parsed.filter((p) => p.isRadiant);
        const dire = g.parsed.filter((p) => !p.isRadiant);
        const winnerName = g.winnerTeamId
          ? teamName.get(g.winnerTeamId)
          : null;
        const radiantName = g.radiantTeamId
          ? (teamName.get(g.radiantTeamId) ?? "Radiant")
          : "Radiant";
        const direName = g.direTeamId
          ? (teamName.get(g.direTeamId) ?? "Dire")
          : "Dire";
        // A side wears its team's colour only when the game says which of
        // this match's teams played it.
        const radiantTeamId =
          g.radiantTeamId && teamName.has(g.radiantTeamId)
            ? g.radiantTeamId
            : null;
        const direTeamId =
          g.direTeamId && teamName.has(g.direTeamId) ? g.direTeamId : null;
        const maxNet = Math.max(1, ...g.parsed.map((p) => p.netWorth ?? 0));
        const mvpId = g.completeRoster ? gameMvp(g.parsed, g.radiantWin) : null;
        const net = teamNetWorth(g);
        // 0s / 0-0 means the header stats never got reported — showing
        // "0m 0s · 0-0 kills" reads as a real (absurd) game.
        const gameLine =
          [
            g.durationSecs > 0
              ? `${Math.floor(g.durationSecs / 60)}m ${g.durationSecs % 60}s`
              : null,
            g.radiantScore + g.direScore > 0
              ? `${g.radiantScore}-${g.direScore} kills`
              : null,
          ]
            .filter(Boolean)
            .join(" · ") || undefined;
        const openDota = (
          <a
            href={`https://www.opendota.com/matches/${g.dotaMatchId}`}
            target="_blank"
            rel="noreferrer"
            className={textLink("whitespace-nowrap text-xs")}
          >
            OpenDota <LinkArrow out />
          </a>
        );
        const metrics = (["netWorth", "kills", "assists", "deaths", "gpm", "lastHits"] as const)
          .filter((key) => g.parsed.some((line) => line[key] != null)) satisfies Array<keyof SortStats>;
        const radiantId = `radiant-${g.id}`;
        const direId = `dire-${g.id}`;
        const hasKills = g.radiantScore + g.direScore > 0;
        const boxScore = (
          <>
            <CardBody className="grid grid-cols-1 gap-x-6 gap-y-3 md:grid-cols-2">
              <nav aria-label={`${gameLabel} team stats`} className="grid grid-cols-2 gap-2 md:hidden">
                <a href={`#${radiantId}`} className="flex min-h-11 items-center justify-center gap-1 rounded-lg border border-emerald-400/20 bg-emerald-400/5 text-sm font-medium text-emerald-300">
                  Radiant{hasKills ? ` · ${g.radiantScore}` : ""}<span aria-hidden>↓</span>
                </a>
                <a href={`#${direId}`} className="flex min-h-11 items-center justify-center gap-1 rounded-lg border border-rose-400/20 bg-rose-400/5 text-sm font-medium text-rose-300">
                  Dire{hasKills ? ` · ${g.direScore}` : ""}<span aria-hidden>↓</span>
                </a>
              </nav>
              {net ? (
                <NetWorthAdvantage
                  radiantName={radiantName}
                  direName={direName}
                  radiantNet={net.radiant}
                  direNet={net.dire}
                />
              ) : null}
              <BoxScoreOrder gameLabel={gameLabel} metrics={metrics}>
                <SidePlayers
                  label={radiantName}
                  side="Radiant"
                  sideId={radiantId}
                  teamId={radiantTeamId}
                  win={g.radiantWin}
                  mvpId={mvpId}
                  players={radiant}
                  userName={userName}
                  userAvatar={userAvatar}
                  maxNet={maxNet}
                />
                <SidePlayers
                  label={direName}
                  side="Dire"
                  sideId={direId}
                  teamId={direTeamId}
                  win={!g.radiantWin}
                  mvpId={mvpId}
                  players={dire}
                  userName={userName}
                  userAvatar={userAvatar}
                  maxNet={maxNet}
                />
              </BoxScoreOrder>
            </CardBody>
            <nav aria-label={`${gameLabel} navigation`} className="flex flex-wrap items-center justify-between gap-3 border-t border-line-soft px-4 text-sm">
              {games[i - 1] ? (
                <a href={`#game-${games[i - 1].id}`} className={textLink("inline-flex min-h-11 items-center")}>
                  ← Previous game
                </a>
              ) : null}
              <a href={games.length > 1 ? "#game-index" : "#series-score"} className={textLink("inline-flex min-h-11 items-center")}>
                {games.length > 1 ? "↑ All games" : "↑ Series"}
              </a>
              {games[i + 1] ? (
                <a href={`#game-${games[i + 1].id}`} className={textLink("inline-flex min-h-11 items-center")}>
                  Next game <LinkArrow />
                </a>
              ) : null}
            </nav>
            {viewer?.role === "ADMIN" ? <GameIdentityEditor gameId={g.id} /> : null}
          </>
        );
        if (i === 0) {
          return (
            <Card
              key={g.id}
              id={`game-${g.id}`}
              className="scroll-mt-24 overflow-hidden"
            >
              <CardHeader
                title={gameLabel}
                headingLevel={2}
                subtitle={gameLine}
                action={
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    {winnerName ? (
                      <Badge tone="success" className="min-w-0 whitespace-normal [overflow-wrap:anywhere]">{winnerName} won</Badge>
                    ) : null}
                    {openDota}
                  </div>
                }
              />
              {boxScore}
            </Card>
          );
        }
        // Later games fold to their result line, as /inhouse does: a
        // full box score is about 1,760px on a phone, so an open Bo3 was
        // 7,000px. The id stays on the <details>, and a jump from the
        // scoreboard's Game chips (or a shared #game- link) opens it.
        return (
          <Card key={g.id} className="overflow-hidden">
            <AutoOpenDetails
              id={`game-${g.id}`}
              className="group/game scroll-mt-24"
            >
              <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 transition-colors hover:bg-surface-2/40 [&::-webkit-details-marker]:hidden">
                <div className="min-w-0 flex-1 basis-48">
                  {/* Sized like a CardHeader title, as Game 1's is. */}
                  <h2 className="text-[0.9375rem] font-semibold leading-snug text-fg">
                    {gameLabel}
                  </h2>
                  {gameLine ? (
                    <p className="mt-0.5 text-[13px] text-muted">{gameLine}</p>
                  ) : null}
                </div>
                <span className="flex min-w-0 items-center gap-3">
                  {winnerName ? (
                    <Badge tone="success" className="min-w-0 whitespace-normal [overflow-wrap:anywhere]">{winnerName} won</Badge>
                  ) : null}
                  <span
                    aria-hidden
                    className="text-muted transition-transform group-open/game:rotate-180 motion-reduce:transition-none"
                  >
                    ▾
                  </span>
                </span>
              </summary>
              <div className="border-t border-line-soft">
                <p className="flex justify-end px-4 pt-3">{openDota}</p>
                {boxScore}
              </div>
            </AutoOpenDetails>
          </Card>
        );
      })}
    </>
  );
}
