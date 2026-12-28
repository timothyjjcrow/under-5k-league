import { redirect, notFound } from "next/navigation";
import { PlayerPageHeader } from "@/components/player-page-header";
import { ProfileMatchHistory } from "@/components/profile-match-history";
import { ProfilePerformance } from "@/components/profile-performance";
import { reportVerdicts } from "@/lib/benchmarks";
import { getSessionUser } from "@/lib/auth";
import { playedSeasons } from "@/lib/career-data";
import { careerProfilePath, playerGamesPath } from "@/lib/career-links";
import { MATCH_PHASE } from "@/lib/constants";
import { heroById } from "@/lib/heroes";
import { getRosterHistory } from "@/lib/player-roster-history";
import { loadProfileFixtures } from "@/lib/player-game-history";
import { loadPlayoffRoundsBySeason } from "@/lib/playoff-rounds";
import { prisma } from "@/lib/prisma";
import { profileGameFolds, profileGameRows } from "@/lib/profile-games";
import {
  groupBySeries,
  historyGameForm,
  pickStandout,
  recordedAverage,
  seasonHistoryView,
  seriesOpponent,
  seriesOutcome,
} from "@/lib/profile-history";
import { matchRoundLabel } from "@/lib/schedule";
import { singleSearchParam } from "@/lib/search-params";
import { shareMetadata } from "@/lib/share-metadata";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ season?: string | string[] }> };

async function readPlayer(params: Props["params"]) {
  const { id } = await params;
  const player = await prisma.user.findUnique({ where: { id }, select: { id: true, name: true } });
  if (!player) notFound();
  return player;
}

export async function generateMetadata({ params }: Props) {
  const player = await readPlayer(params);
  return {
    ...shareMetadata(player.name + " · Games", "Match history, form and report card.", playerGamesPath(player.id)),
    robots: { index: false, follow: true },
  };
}

/** Everything about how they play: each series, averages, the KDA trend and
 * the report card. */
export default async function PlayerGamesPage({ params, searchParams }: Props) {
  const [player, query, viewer] = await Promise.all([readPlayer(params), searchParams, getSessionUser()]);
  const { id } = player;
  const seasonParam = singleSearchParam(query.season);
  if (seasonParam === null) notFound();
  const { games } = await loadProfileFixtures(id, null);
  const gameRows = profileGameRows(id, games);
  // Nothing to list: their overview says so, and holds what there is.
  if (!gameRows.length) redirect(careerProfilePath(id));
  const rounds = await loadPlayoffRoundsBySeason(
    games.filter(g => g.match.phase === MATCH_PHASE.PLAYOFF).map(g => g.match.seasonId),
  );
  const round = (match: (typeof games)[number]["match"]) =>
    matchRoundLabel(match, rounds.get(match.seasonId) ?? 0);

  // One entry per series (how the league scores), latest first. gameRows is
  // newest-first, so series and seasons keep that order.
  const series = groupBySeries(
    gameRows.map(row => ({ ...row, matchId: row.game.matchId, startTime: row.game.startTime })),
  ).map(({ matchId, games: seriesGames }) => {
    const match = seriesGames[0].game.match;
    // The team they played for in this series (a standin's covered team).
    const teamId = seriesGames.map(row => row.stat.teamId)
      .find(t => t === match.homeTeamId || t === match.awayTeamId) ?? null;
    const firstPlayed = seriesGames.find(row => row.game.startTime > 0);
    return {
      matchId,
      match,
      games: seriesGames,
      outcome: seriesOutcome(match, teamId, seriesGames),
      opponentName: seriesOpponent(match, teamId),
      round: round(match),
      playedAt: firstPlayed ? new Date(firstPlayed.game.startTime * 1000) : match.scheduledAt,
    };
  });
  const history = seasonHistoryView(series, seasonParam);
  // A season they were rostered in but have no games from is still a fair
  // question; anything else in the address falls back to every season.
  const empty = seasonParam && !history.selected
    ? (await getRosterHistory(id)).find(t => t.seasonId === seasonParam) : undefined;
  const selected = history.selected?.seasonId ?? empty?.seasonId;
  const scope = history.selected?.seasonName ?? empty?.seasonName;
  const shown = selected ? gameRows.filter(row => row.game.match.seasonId === selected) : gameRows;

  // Net worth, GPM and last hits are optional per game (older imports may
  // lack them), so each average covers only the games that have it.
  const avgNet = recordedAverage(shown.map(r => r.stat.netWorth));
  const avgGpm = recordedAverage(shown.map(r => r.stat.gpm));
  const avgLh = recordedAverage(shown.map(r => r.stat.lastHits));
  const { reportCard } = profileGameFolds(id, shown);
  // Their best game by impact points (the Match MVP rating), so a support's
  // big game can stand out, not just the richest one.
  const best = pickStandout(shown);
  const showPerformance = avgNet != null || avgGpm != null;
  return (
    <div className="space-y-5">
      <PlayerPageHeader player={player} active="games" seasonId={selected}
        subtitle={"Games · " + (scope ?? "All seasons")}
        story={playedSeasons(shown)[0]} />
      <ProfileMatchHistory playerId={id} history={history} form={historyGameForm(shown)}
        emptySeason={empty?.seasonName} />
      {showPerformance || reportCard.graded > 0 ? (
        <ProfilePerformance
          scope={scope}
          showPerformance={showPerformance}
          showReportCard={reportCard.graded > 0}
          avgNet={avgNet}
          avgGpm={avgGpm}
          avgLh={avgLh}
          trend={[...shown].reverse().map(({ game, stat, won }) => ({
            id: game.id, match: game.matchId, heroId: stat.heroId, won,
            round: round(game.match), opponent: seriesOpponent(game.match, stat.teamId),
            kda: Math.round(((stat.kills + stat.assists) / Math.max(1, stat.deaths)) * 10) / 10,
            gpm: stat.gpm, net: stat.netWorth, hits: stat.lastHits,
          }))}
          bestView={best && {
            matchId: best.game.matchId,
            gameId: best.game.id,
            hero: heroById(best.stat.heroId),
            heroId: best.stat.heroId,
            won: best.won,
            kills: best.stat.kills,
            deaths: best.stat.deaths,
            assists: best.stat.assists,
            netWorth: best.stat.netWorth,
            gpm: best.stat.gpm,
            round: round(best.game.match),
            opponent: seriesOpponent(best.game.match, best.stat.teamId),
          }}
          reportCard={reportCard}
          // No letter grades until there are enough graded games to mean
          // something, and "Work on" only for the player themselves.
          verdicts={reportVerdicts(reportCard, viewer?.id === id)}
        />
      ) : null}
    </div>
  );
}
