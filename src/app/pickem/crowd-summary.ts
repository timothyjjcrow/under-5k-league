import { calledItCount, type PickemMatchLike, type PredictionLike } from "@/lib/pickem";

/** The browser receives aggregate results from decided matches only. */
export function crowdResults<T extends PickemMatchLike & {
  homeTeamId: string;
  awayTeamId: string;
  week: number;
}>(matches: T[], predictions: PredictionLike[]) {
  const picks = new Map<string, PredictionLike[]>();
  for (const pick of predictions) {
    const group = picks.get(pick.matchId);
    if (group) group.push(pick);
    else picks.set(pick.matchId, [pick]);
  }
  return matches.flatMap(match => {
    const votes = calledItCount(picks.get(match.id) ?? [], match);
    if (!votes || !match.winnerTeamId) return [];
    const loser = match.winnerTeamId === match.homeTeamId ? match.awayTeamId : match.homeTeamId;
    return [{
      match, winner: match.winnerTeamId, loser,
      ...votes, upset: votes.called * 2 < votes.total,
    }];
  }).sort((a, b) => b.match.week - a.match.week ||
    (b.match.scheduledAt?.getTime() ?? 0) - (a.match.scheduledAt?.getTime() ?? 0));
}
