import { Prisma } from "@prisma/client";
import {
  bracketSeries, fillBracket, keptPicks, PLAYOFF_GAME,
  playoffGamesOpen, type BracketPicks, type PlayoffGame, type PlayoffGameMatch,
} from "./bracket-pickem";
import { FANTASY, MATCH_PHASE, SEASON_STATUS } from "./constants";
import { fantasyCap, fantasyPrices, validateFantasyPicks } from "./fantasy";
import { prisma } from "./prisma";
import { isSerializationConflict, isUniqueViolation } from "./prisma-errors";
import { raceHook } from "./race-hook";
import { retrySerializable } from "./serializable-retry";
import { claimOpenPredictionMatch, claimSideGameSeason } from "./side-game-claims";
import { UserFacingError } from "./user-facing-error";

const PLAYOFF_PHASES = { in: [MATCH_PHASE.PLAYOFF, MATCH_PHASE.FINAL] as string[] };
type Db = Prisma.TransactionClient | typeof prisma;

export function loadPlayoffMatches(seasonId: string, db: Db = prisma): Promise<PlayoffGameMatch[]> {
  return db.match.findMany({
    where: { seasonId, phase: PLAYOFF_PHASES },
    select: {
      id: true, phase: true, bracketSlot: true, status: true, homeTeamId: true, awayTeamId: true,
      winnerTeamId: true, scheduledAt: true,
    },
    orderBy: [{ week: "asc" }, { bracketSlot: "asc" }, { id: "asc" }],
  });
}

/** Everyone rostered on a team in the bracket, priced like the season's game. */
export async function loadPlayoffPool(seasonId: string, matches: readonly PlayoffGameMatch[], db: Db = prisma) {
  const teamIds = [...new Set(matches.flatMap((match) => [match.homeTeamId, match.awayTeamId]))];
  const [members, registrations] = await Promise.all([
    db.teamMember.findMany({ where: { seasonId, teamId: { in: teamIds } }, select: { userId: true } }),
    db.registration.findMany({ where: { seasonId, status: "ACTIVE" }, select: { userId: true, mmr: true } }),
  ]);
  const mmr = new Map(registrations.map((row) => [row.userId, row.mmr]));
  const prices = fantasyPrices(new Map(members.map((row) => [row.userId, mmr.get(row.userId) ?? 0])));
  return { prices, cap: fantasyCap([...prices.values()]) };
}

export type PlayoffEntryView = { userId: string; name: string; avatar: string | null };

/** Entries of one game. Before the lock only the viewer's own is readable. */
export async function loadPlayoffEntries(seasonId: string, game: PlayoffGame, viewerId: string | null, open: boolean) {
  const [count, rows] = await Promise.all([
    prisma.playoffEntry.count({ where: { seasonId, game } }),
    open && !viewerId ? [] : prisma.playoffEntry.findMany({
      where: { seasonId, game, ...(open ? { userId: viewerId! } : {}) },
      select: { userId: true, picks: true, user: { select: { name: true, avatar: true } } },
      orderBy: { userId: "asc" },
    }),
  ]);
  return {
    count,
    entries: rows.map(({ userId, picks, user }) => ({ userId, picks, name: user.name, avatar: user.avatar })),
  };
}

/** Which of the two games a player of side games hasn't entered yet. */
export async function openPlayoffGames(seasonId: string, userId: string, matches: readonly PlayoffGameMatch[], now: Date): Promise<PlayoffGame[]> {
  if (!playoffGamesOpen(matches, now)) return [];
  const made = await prisma.playoffEntry.findMany({ where: { seasonId, userId }, select: { game: true } });
  const games = bracketSeries(matches) ? [PLAYOFF_GAME.BRACKET, PLAYOFF_GAME.FIVE] : [PLAYOFF_GAME.FIVE];
  return games.filter((game) => !made.some((row) => row.game === game));
}

const CLOSED = "The playoffs have started, so picks are locked";
const CHANGED = "The bracket changed while you saved. Reload and check your picks";

/**
 * Save a playoff five or a called bracket. Both close at the first playoff
 * kickoff, so the write claims EVERY series as still open, by the rule a
 * single pick uses, in one Serializable transaction with the season.
 */
async function savePlayoffEntry(
  input: { userId: string; seasonId: string; game: PlayoffGame },
  picksFor: (matches: PlayoffGameMatch[], tx: Prisma.TransactionClient) => Promise<string>,
): Promise<void> {
  const { userId, seasonId, game } = input;
  try {
    await retrySerializable(() => prisma.$transaction(async (tx) => {
      const [season, matches] = await Promise.all([
        tx.season.findUnique({ where: { id: seasonId }, select: { id: true, status: true, isActive: true } }),
        loadPlayoffMatches(seasonId, tx),
      ]);
      if (!season?.isActive) throw new UserFacingError("That season is over. Reload the page");
      if (season.status !== SEASON_STATUS.PLAYOFFS || matches.length === 0) {
        throw new UserFacingError("This opens when the playoff bracket is set");
      }
      if (!playoffGamesOpen(matches)) throw new UserFacingError(CLOSED);
      const picks = await picksFor(matches, tx);
      await raceHook("playoffGames.save.afterLockRead");
      if (!(await claimSideGameSeason(tx, season))) throw new UserFacingError(CHANGED);
      for (const match of matches) {
        if (!(await claimOpenPredictionMatch(tx, { ...match, seasonId }))) throw new UserFacingError(CLOSED);
      }
      await tx.playoffEntry.upsert({
        where: { seasonId_userId_game: { seasonId, userId, game } },
        create: { seasonId, userId, game, picks },
        update: { picks },
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
  } catch (error) {
    if (isUniqueViolation(error) || isSerializationConflict(error)) throw new UserFacingError(CHANGED);
    throw error;
  }
}

export function savePlayoffFive(userId: string, seasonId: string, picks: string[]): Promise<void> {
  return savePlayoffEntry({ userId, seasonId, game: PLAYOFF_GAME.FIVE }, async (matches, tx) => {
    const { prices, cap } = await loadPlayoffPool(seasonId, matches, tx);
    const problem = validateFantasyPicks(picks, prices, cap, FANTASY.SLOTS);
    if (problem) throw new UserFacingError(problem);
    return JSON.stringify(picks);
  });
}

export function saveBracket(userId: string, seasonId: string, picks: BracketPicks): Promise<void> {
  return savePlayoffEntry({ userId, seasonId, game: PLAYOFF_GAME.BRACKET }, async (matches) => {
    const series = bracketSeries(matches);
    if (!series) throw new UserFacingError("This bracket can't be called series by series");
    const kept = keptPicks(fillBracket(series, picks));
    if (!kept.complete) throw new UserFacingError("Pick a winner for every series first");
    return JSON.stringify(kept.picks);
  });
}

