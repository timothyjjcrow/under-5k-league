import { INHOUSE_STATUS } from "./constants";
import { HEROES } from "./heroes";
import { inhousePlayedAt } from "./inhouse-history";
import {
  inhouseHeroGames,
  inhouseHeroMeta,
  inhouseLeaderTable,
  inhouseStatGame,
} from "./inhouse-stats-pages";
import { prisma } from "./prisma";
import { createPublicSnapshot } from "./public-cache";

// The Stats pages' Inhouse side: every finished 5v5 inhouse game with a
// complete box score, all time. Each entry is a small derived answer under
// the public game revision (a recorded or voided inhouse game stamps it), so
// a page view reads no box score.

const known = new Set(HEROES.map((hero) => hero.id));

async function lobbies(boxScore: { not: string } | { contains: string } = { not: "[]" }) {
  const rows = await prisma.inhouseLobby.findMany({
    where: { status: INHOUSE_STATUS.COMPLETED, winnerTeam: { not: null }, boxScore },
    select: {
      id: true, winnerTeam: true, radiantTeam: true, durationSecs: true, boxScore: true,
      matchStartTime: true, startedAt: true, createdAt: true,
    },
  });
  return rows
    .map((row) => ({ game: inhouseStatGame(row), at: inhousePlayedAt(row).getTime() }))
    .flatMap(({ game, at }) => (game ? [{ game, at }] : []))
    .sort((a, b) => b.at - a.at || a.game.id.localeCompare(b.game.id));
}

export async function fetchInhouseLeaders() {
  const games = (await lobbies()).map(({ game }) => game);
  return { games: games.length, table: inhouseLeaderTable(games) };
}
const leaders = createPublicSnapshot("inhouse-leaders-v1", () => fetchInhouseLeaders());
export const getInhouseLeaders = () => leaders(null);

export async function fetchInhouseHeroMeta() {
  return inhouseHeroMeta((await lobbies()).map(({ game }) => game), known);
}
const meta = createPublicSnapshot("inhouse-hero-meta-v1", () => fetchInhouseHeroMeta());
export const getInhouseHeroMeta = () => meta(null);

/** One hero's inhouse games, newest first. Reads only the box scores that
 *  name the hero; the JSON is written by JSON.stringify, so the text is exact. */
export async function fetchInhouseHeroGames(heroId: number) {
  const rows = await lobbies({ contains: `"heroId":${heroId},` });
  const at = new Map(rows.map((row) => [row.game.id, row.at]));
  const view = inhouseHeroGames(heroId, rows.map(({ game }) => game), known);
  return { ...view, rows: view.rows.map((row) => ({ ...row, at: at.get(row.id) ?? 0 })) };
}
const heroGames = createPublicSnapshot("inhouse-hero-games-v1", (heroId) => fetchInhouseHeroGames(Number(heroId)));
export const getInhouseHeroGames = (heroId: number) => heroGames(String(heroId));
