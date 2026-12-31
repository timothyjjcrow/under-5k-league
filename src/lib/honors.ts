// Weekly honors — pure and unit-tested. When a week's results are in, crown
// the Player of the Week (best fantasy score across the week's games — the
// same scoring identity the fantasy league uses) and the Team of the Week
// (most game wins, summed player points as the tiebreak).

import { fantasyPoints, type FantasyStatLine } from "./fantasy";

export type HonorsGame = {
  radiantWin: boolean;
  players: (FantasyStatLine & {
    userId?: string | null;
    isRadiant: boolean;
    heroId?: number;
    /** Team the line was credited to AT IMPORT TIME — preferred over the
     *  live roster map so a mid-season release+sign can't retroactively
     *  move past weeks' points (and wins) to the player's new team. */
    teamId?: string | null;
  })[];
};

export type WeeklyHonors = {
  player: { userId: string; points: number; heroId: number | null } | null;
  team: { teamId: string; gameWins: number; points: number } | null;
};

/**
 * Compute one week's honors from its imported games. `teamOf` maps league
 * players to their team. Returns null honors when there's nothing to grade.
 */
export function weeklyHonors(
  games: HonorsGame[],
  teamOf: Map<string, string>,
  /** Wins from games with no box score (HonorWeekReadiness.unrecordedWins). */
  unrecordedWins: readonly (readonly [teamId: string, wins: number])[] = [],
): WeeklyHonors {
  const playerPoints = new Map<
    string,
    {
      points: number;
      /** Hero from this player's best single game in the week. */
      heroId: number | null;
      heroPoints: number | null;
    }
  >();
  const teamPoints = new Map<string, number>();
  const teamWins = new Map<string, number>(unrecordedWins);

  for (const g of games) {
    const winningTeams = new Set<string>();
    for (const p of g.players) {
      if (!p.userId) continue;
      const won = p.isRadiant === g.radiantWin;
      const pts = fantasyPoints(p, won);
      const prev = playerPoints.get(p.userId);
      const heroId = p.heroId ?? null;
      const heroWinsTie =
        heroId != null && (prev?.heroId == null || heroId < prev.heroId);
      const newHeroBest =
        heroId != null &&
        (prev?.heroPoints == null ||
          pts > prev.heroPoints ||
          (pts === prev.heroPoints && heroWinsTie));
      playerPoints.set(p.userId, {
        points: Math.round(((prev?.points ?? 0) + pts) * 10) / 10,
        heroId: newHeroBest ? heroId : (prev?.heroId ?? null),
        heroPoints: newHeroBest ? pts : (prev?.heroPoints ?? null),
      });
      const teamId = p.teamId ?? teamOf.get(p.userId);
      if (teamId) {
        teamPoints.set(
          teamId,
          Math.round(((teamPoints.get(teamId) ?? 0) + pts) * 10) / 10,
        );
        if (won) winningTeams.add(teamId);
      }
    }
    for (const t of winningTeams) {
      teamWins.set(t, (teamWins.get(t) ?? 0) + 1);
    }
  }

  let player: WeeklyHonors["player"] = null;
  for (const [userId, v] of playerPoints) {
    if (
      !player ||
      v.points > player.points ||
      (v.points === player.points && userId.localeCompare(player.userId) < 0)
    ) {
      player = { userId, points: v.points, heroId: v.heroId };
    }
  }

  let team: WeeklyHonors["team"] = null;
  for (const [teamId, points] of teamPoints) {
    const gameWins = teamWins.get(teamId) ?? 0;
    if (
      !team ||
      gameWins > team.gameWins ||
      (gameWins === team.gameWins && points > team.points) ||
      (gameWins === team.gameWins &&
        points === team.points &&
        teamId.localeCompare(team.teamId) < 0)
    ) {
      team = { teamId, gameWins, points };
    }
  }

  return { player, team };
}

/** One game line: the hero and K/D/A behind "12/2/18 on Tiny". */
export type HonorBestGame = {
  heroId: number;
  kills: number;
  deaths: number;
  assists: number;
};

/**
 * A player's best single game of the week: the one weeklyHonors takes the
 * Player of the Week's hero from (most points, then the lower hero id), with
 * its K/D/A. Lines without a hero never count, as there. Kept apart from
 * weeklyHonors on purpose: its result is hashed into the Discord announcement
 * marker, so a new field there would read as a changed award.
 */
export function honorBestGame(
  games: HonorsGame[],
  userId: string,
): HonorBestGame | null {
  let best: (HonorBestGame & { points: number }) | null = null;
  for (const g of games) {
    for (const p of g.players) {
      if (p.userId !== userId || p.heroId == null) continue;
      const points = fantasyPoints(p, p.isRadiant === g.radiantWin);
      const better =
        !best ||
        points > best.points ||
        (points === best.points &&
          (p.heroId < best.heroId ||
            (p.heroId === best.heroId &&
              // Same hero, same points: a stable pick, whatever the order.
              (p.deaths < best.deaths ||
                (p.deaths === best.deaths &&
                  (p.kills > best.kills ||
                    (p.kills === best.kills && p.assists > best.assists)))))));
      if (better) {
        best = {
          heroId: p.heroId,
          kills: p.kills,
          deaths: p.deaths,
          assists: p.assists,
          points,
        };
      }
    }
  }
  if (!best) return null;
  const { points: _points, ...line } = best;
  return line;
}
