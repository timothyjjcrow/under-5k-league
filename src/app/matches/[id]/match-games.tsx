import { prisma } from "@/lib/prisma";
import { gameMvp } from "@/lib/achievements";
import { GameIdentityEditor } from "@/components/game-identity-editor";
import {
  Card,
  KDA,
  LinkArrow,
  PlayerLink,
  TeamCrest,
  textLink,
} from "@/components/ui";
import { GameStoryPanel } from "@/components/game-story";
import type { GameStory } from "@/lib/game-story";
import { loadGameStories } from "@/lib/game-story-service";
import { ViewTabList, ViewTabPanel, ViewTabs, type ViewTab } from "@/components/view-tabs";
import { boxScoreLabel, seriesPlayers, teamNetWorth } from "./match-summary";
import { BoxScoreOrder, type SortStats } from "./box-score-order";
import { NetWorthAdvantage, SidePlayers } from "./box-score";
import type { MatchPageGame, MatchPageMatch, MatchViewer } from "./load";

/**
 * The series' box scores in one card: a tab per game, then the series
 * totals. Each game keeps its `#game-<id>` address (and `#radiant-<id>`,
 * `#dire-<id>` for its sides), which opens its tab.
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
  const stories = await loadGameStories(games.map((g) => g.dotaMatchId));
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
  const teamById = new Map([
    [match.homeTeamId, match.homeTeam],
    [match.awayTeamId, match.awayTeam],
  ]);
  const totals = games.length > 1
    ? [...teamById].map(([id, team]) => ({ id, name: team.name, rows: seriesPlayers(games, id, userName) }))
    : [];
  const hasTotals = totals.some((team) => team.rows.length);
  const tabs: ViewTab[] = games.map((g, i) => {
    const winner = g.winnerTeamId ? teamById.get(g.winnerTeamId) : null;
    return {
      key: g.id,
      label: boxScoreLabel(i, games.length, partialStats),
      hash: `game-${g.id}`,
      mark: winner ? (
        <>
          <TeamCrest name={winner.name} seed={winner.id} logoUrl={winner.logoUrl} size={20} />
          <span className="sr-only">, {winner.name} won</span>
        </>
      ) : null,
    };
  });
  if (hasTotals) tabs.push({ key: "totals", label: "Totals", hash: "series-totals" });

  const panels = games.map((g, i) => (
    <GamePanel
      key={g.id}
      game={g}
      story={stories.get(g.dotaMatchId)}
      label={tabs[i].label}
      teamName={(id) => (id ? teamById.get(id)?.name : undefined)}
      userName={userName}
      userAvatar={userAvatar}
      admin={viewer?.role === "ADMIN"}
    />
  ));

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
      <Card id="game-index" className="scroll-mt-24 overflow-hidden">
        {tabs.length > 1 ? (
          <ViewTabs page tabs={tabs}>
            <ViewTabList label="Games" wide className="overflow-x-auto bg-transparent px-1 sm:px-2 [&>button]:mb-0 [&>button]:min-w-fit max-sm:[&>button]:px-2 max-sm:[&>button]:text-sm" />
            {games.map((g, i) => (
              <ViewTabPanel key={g.id} tab={g.id}>{panels[i]}</ViewTabPanel>
            ))}
            {hasTotals ? (
              <ViewTabPanel tab="totals">
                <SeriesTotals totals={totals} count={games.length} partial={partialStats} userName={userName} />
              </ViewTabPanel>
            ) : null}
          </ViewTabs>
        ) : panels}
      </Card>
    </>
  );
}

function SeriesTotals({
  totals,
  count,
  partial,
  userName,
}: {
  totals: { id: string; name: string; rows: ReturnType<typeof seriesPlayers> }[];
  count: number;
  partial: boolean;
  userName: Map<string, string>;
}) {
  return (
    <div id="series-totals" className="scroll-mt-24 p-4">
      <h2 className="text-[0.9375rem] font-semibold leading-snug">
        {partial ? "Imported game totals" : "Series totals"}{" "}
        <span className="font-normal text-muted">· {count} games</span>
      </h2>
      <div className="mt-4 grid grid-cols-1 gap-5 md:grid-cols-2">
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
      <p className="mt-4 text-xs text-muted">Includes only games linked to each player’s profile.</p>
    </div>
  );
}

/** One game: its result line, the gold split and both sides' players. */
function GamePanel({
  game: g,
  story,
  label,
  teamName,
  userName,
  userAvatar,
  admin,
}: {
  game: MatchPageGame;
  /** Its draft and gold graph, once OpenDota has them. */
  story?: GameStory;
  label: string;
  /** One of this match's two teams, by id. */
  teamName: (id: string | null) => string | undefined;
  userName: Map<string, string>;
  userAvatar: Map<string, string | null>;
  admin: boolean;
}) {
  const winnerName = teamName(g.winnerTeamId);
  const mvpId = g.completeRoster ? gameMvp(g.parsed, g.radiantWin) : null;
  const net = teamNetWorth(g);
  // 0s / 0-0 means the header stats never got reported — showing
  // "0m 0s · 0-0 kills" reads as a real (absurd) game.
  const gameLine = [
    g.durationSecs > 0
      ? `${Math.floor(g.durationSecs / 60)}m ${g.durationSecs % 60}s`
      : null,
    g.radiantScore + g.direScore > 0
      ? `${g.radiantScore}-${g.direScore} kills`
      : null,
  ].filter(Boolean).join(" · ");
  const metrics = (["netWorth", "kills", "assists", "deaths", "gpm", "lastHits"] as const)
    .filter((key) => g.parsed.some((line) => line[key] != null)) satisfies Array<keyof SortStats>;
  const side = (radiant: boolean) => {
    const id = radiant ? g.radiantTeamId : g.direTeamId;
    // A side wears its team's name and colour only when the game says which
    // of this match's teams played it.
    const name = teamName(id);
    return { name: name ?? (radiant ? "Radiant" : "Dire"), teamId: name ? id : null };
  };
  const radiant = side(true);
  const dire = side(false);
  return (
    <div id={`game-${g.id}`} className="scroll-mt-24 space-y-4 p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 className="text-[0.9375rem] font-semibold leading-snug">
          {label}
          {winnerName ? (
            <span className="text-success [overflow-wrap:anywhere]">{` · ${winnerName} won`}</span>
          ) : null}
        </h2>
        <p className="flex flex-wrap items-center gap-x-4 text-[13px] text-muted">
          {gameLine}
          <a
            href={`https://www.opendota.com/matches/${g.dotaMatchId}`}
            target="_blank"
            rel="noreferrer"
            className={textLink("whitespace-nowrap text-xs")}
          >
            OpenDota <LinkArrow out />
          </a>
        </p>
      </div>
      {net ? (
        <NetWorthAdvantage
          radiantName={radiant.name}
          direName={dire.name}
          radiantNet={net.radiant}
          direNet={net.dire}
        />
      ) : null}
      <BoxScoreOrder gameLabel={label} metrics={metrics}>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {([[radiant, "Radiant"], [dire, "Dire"]] as const).map(([team, name]) => (
            <SidePlayers
              key={name}
              label={team.name}
              side={name}
              sideId={`${name.toLowerCase()}-${g.id}`}
              teamId={team.teamId}
              win={(name === "Radiant") === g.radiantWin}
              mvpId={mvpId}
              players={g.parsed.filter((p) => p.isRadiant === (name === "Radiant"))}
              userName={userName}
              userAvatar={userAvatar}
            />
          ))}
        </div>
      </BoxScoreOrder>
      {story ? (
        <GameStoryPanel
          story={story}
          sides={{ radiant: radiant.name, dire: dire.name }}
          players={new Map(g.parsed.map((p) => [
            p.heroId,
            (p.userId ? userName.get(p.userId) : null) ?? p.personaname ?? "Unknown",
          ]))}
          radiantWin={g.radiantWin}
        />
      ) : null}
      {admin ? <GameIdentityEditor gameId={g.id} /> : null}
    </div>
  );
}
