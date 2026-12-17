import { cache } from "react";
import { INHOUSE_DUEL_STATUS, INHOUSE_STATUS, REGISTRATION_STATUS } from "./constants";
import { heroById, parseHeroList } from "./heroes";
import { inhouseGameMvp, parseInhouseBox } from "./inhouse-box";
import { duelWinnerUserId } from "./inhouse-duel";
import type { HeroTally } from "./player-stats";
import { prisma } from "./prisma";
import { poolPubRecord, pubWinRate, type PoolPub } from "./pub-stats";
import { getActiveSeason } from "./season";

type InhouseRecord = {
  games: number;
  wins: number;
  losses: number;
  winRate: number;
  durationSecs: number | null;
  signature: HeroTally | null;
};

/** Context beside the league record. Neither source belongs to a league
 * season. Rates are whole percentages, like the career stats. */
export type PlayerActivity = {
  favoriteHeroId: number | null;
  pubs: {
    /** OpenDota's recent W/L window, which can be empty for Turbo players. */
    games: number;
    wins: number;
    losses: number;
    winRate: number | null;
    checkedAt: number;
    /** All-time most played, separate from the favorite on the signup. */
    signature: HeroTally | null;
    /** A different recent window covering all modes, including Turbo. */
    scoutGames: number | null;
    ranked: number | null;
    turbo: number | null;
  } | null;
  inhouse: (InhouseRecord & { mvps: number }) | null;
  duels?: InhouseRecord | null;
};

const snapshotDate = new Intl.DateTimeFormat("en-US", {
  month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
});

/** Absolute dates keep the snapshot age clear even on a saved image. */
export function pubSnapshotDate(ms: number): string {
  return snapshotDate.format(ms);
}

function pubActivity(pub: PoolPub | null): PlayerActivity["pubs"] {
  if (!pub || pub.checkedAt == null || !Number.isFinite(pub.checkedAt)) return null;
  const { recentWins: wins, recentLosses: losses, checkedAt } = pub;
  const games = wins + losses;
  if (!Number.isInteger(wins) || !Number.isInteger(losses) || games > 100) return null;
  const scout = pub.scout && pub.scout.games > 0 && pub.scout.games <= 100 &&
    pub.scout.ranked + pub.scout.turbo <= pub.scout.games ? pub.scout : null;
  if (!games && !scout) return null;
  const rate = pubWinRate(pub);
  const top = pub.topHeroes[0];
  return {
    games, wins, losses, checkedAt,
    winRate: rate === null ? null : Math.round(rate * 100),
    signature: top && heroById(top.heroId) && top.games > 0 && top.wins <= top.games &&
      Number.isSafeInteger(top.games) && Number.isSafeInteger(top.wins) ? top : null,
    scoutGames: scout?.games ?? null,
    ranked: scout?.ranked ?? null,
    turbo: scout?.turbo ?? null,
  };
}

/** The profile already has both fields gated on the current active signup. */
export function signupActivity(pub: PoolPub | null, favoriteHeroes: string | null | undefined) {
  return {
    pubs: pubActivity(pub),
    favoriteHeroId: parseHeroList(favoriteHeroes).matched.at(0)?.id ?? null,
  };
}

export type SignupActivity = ReturnType<typeof signupActivity>;

export async function loadSignupActivity(userId: string) {
  const season = await getActiveSeason();
  const signup = season && await prisma.registration.findUnique({
    where: {
      seasonId_userId: { seasonId: season.id, userId },
      status: REGISTRATION_STATUS.ACTIVE,
      season: { isActive: true },
    },
    select: {
      favoriteHeroes: true,
      user: { select: { pubStats: true, pubStatsAt: true } },
    },
  });
  return signupActivity(
    signup ? poolPubRecord(signup.user.pubStats, signup.user.pubStatsAt) : null,
    signup?.favoriteHeroes,
  );
}

type Result = { won: boolean; durationSecs: number | null; heroId: number | null };

/** Fold one ladder at a time. A missing hero or duration never erases a
 * result, and a partial time never reads as a player's total. */
function ladderRecord(results: readonly Result[]): InhouseRecord | null {
  const games = results.length;
  if (!games) return null;
  let wins = 0;
  let durationSecs: number | null = 0;
  const heroes = new Map<number, HeroTally>();
  for (const { won, durationSecs: seconds, heroId } of results) {
    if (won) wins++;
    if (seconds == null || seconds <= 0) durationSecs = null;
    else if (durationSecs !== null) durationSecs += seconds;
    if (heroId == null || !heroById(heroId)) continue;
    const hero = heroes.get(heroId) ?? { heroId, games: 0, wins: 0 };
    hero.games++;
    if (won) hero.wins++;
    heroes.set(heroId, hero);
  }
  // Match summarizePlayerGames' hero order, without inventing 1v1 K/D/A.
  const [signature] = [...heroes.values()].sort(
    (a, b) => b.games - a.games || b.wins - a.wins || a.heroId - b.heroId,
  );
  return {
    games, wins, losses: games - wins, winRate: Math.round((wins / games) * 100),
    durationSecs, signature: signature ?? null,
  };
}

type Seat = {
  team: number | null;
  lobby: { winnerTeam: number | null; radiantTeam: number; durationSecs: number | null; boxScore: string };
};

/** As on the ladder, the settled seat and winner decide W/L, even in legacy
 * games without box scores. Only a mapped line can earn a hero pick or MVP. */
function inhouseActivity(userId: string, seats: readonly Seat[]): PlayerActivity["inhouse"] {
  const results: Result[] = [];
  let mvps = 0;
  for (const { team, lobby } of seats) {
    const { winnerTeam, radiantTeam, durationSecs } = lobby;
    if ((team !== 1 && team !== 2) || (winnerTeam !== 1 && winnerTeam !== 2)) continue;
    const box = parseInhouseBox(lobby.boxScore);
    const mine = box.filter(p => p.userId === userId);
    const linked = mine.length === 1 && (radiantTeam === 1 || radiantTeam === 2) &&
      mine[0].isRadiant === (team === radiantTeam);
    if (linked && inhouseGameMvp(box, winnerTeam === radiantTeam) === userId) mvps++;
    results.push({ won: winnerTeam === team, durationSecs, heroId: linked ? mine[0].heroId : null });
  }
  const record = ladderRecord(results);
  return record && { ...record, mvps };
}

/** Use the player index. No scan of unrelated lobbies or ladder rebuild. */
export const loadInhouseActivity = cache(async (userId: string) => {
  const seats = await prisma.inhouseLobbyPlayer.findMany({
    where: { userId, lobby: { status: INHOUSE_STATUS.COMPLETED } },
    select: {
      team: true,
      lobby: { select: { winnerTeam: true, radiantTeam: true, durationSecs: true, boxScore: true } },
    },
  });
  return inhouseActivity(userId, seats);
});

/** applyDuelResult writes the verified Dota match and rewrites both sides
 * to the ones actually played. Never count a bot report or a pending game. */
export const loadDuelActivity = cache(async (userId: string) => {
  const duels = await prisma.inhouseDuel.findMany({
    where: {
      status: INHOUSE_DUEL_STATUS.COMPLETED,
      OR: [{ radiantUserId: userId }, { direUserId: userId }],
      dotaMatchId: { not: null },
      durationSecs: { gt: 0 },
    },
    select: {
      radiantUserId: true, direUserId: true, winnerTeam: true,
      radiantHeroId: true, direHeroId: true, durationSecs: true,
    },
  });
  return ladderRecord(duels.flatMap(duel => {
    const winner = duelWinnerUserId(duel);
    if (!winner || duel.radiantUserId === duel.direUserId) return [];
    return [{
      won: winner === userId,
      durationSecs: duel.durationSecs,
      heroId: duel.radiantUserId === userId ? duel.radiantHeroId : duel.direHeroId,
    }];
  }));
});

export const loadPlayerActivity = cache(async (userId: string, snapshot?: SignupActivity): Promise<PlayerActivity> => {
  const [signup, inhouse, duels] = await Promise.all([
    snapshot ?? loadSignupActivity(userId), loadInhouseActivity(userId), loadDuelActivity(userId),
  ]);
  return { ...signup, inhouse, duels };
});
