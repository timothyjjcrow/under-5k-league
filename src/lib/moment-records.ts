// The Record book's "Big moments": marks only a read replay can give (multi
// kills, streaks, wards, the gold graph). Kept apart from records.ts on
// purpose: those records are announced, watched and shown on profiles, and
// these fill in over days as replays are read.

import { comeback, gameClock, multiKillName, parseGameStory, type StoryHero } from "./game-story";
import { decodeGamePlayers, trustedGamePlayers } from "./player-stats";

export type MomentGame = {
  id: string;
  matchId: string;
  seasonId: string;
  radiantWin: boolean;
  startTime: number;
  players: string;
  story: string;
};

export type MomentMark = {
  value: string;
  gameId: string;
  matchId: string;
  seasonId: string;
  /** Null on a match mark. */
  userId: string | null;
  heroId: number | null;
};

export type MomentRow = { key: string; title: string; emoji: string; marks: MomentMark[] };

const TOP = 5;
/** Every rampage is worth a line, not only the first five. */
const MAX_RAMPAGES = 20;

type Metric = { key: string; title: string; emoji: string; of: (h: StoryHero) => number; min: number; show: (n: number) => string };
const METRICS: Metric[] = [
  { key: "multi", title: "Biggest multi-kill", emoji: "⚔️", of: (h) => h.multi, min: 4, show: multiKillName },
  { key: "streak", title: "Longest kill streak", emoji: "🔥", of: (h) => h.streak, min: 3, show: (n) => `${n} kills` },
  { key: "wards", title: "Most wards placed", emoji: "👁️", of: (h) => h.observers + h.sentries, min: 1, show: String },
  { key: "dewards", title: "Most wards cleared", emoji: "🧹", of: (h) => h.dewards, min: 1, show: String },
  { key: "stacks", title: "Most camps stacked", emoji: "🌲", of: (h) => h.stacks, min: 1, show: String },
];

type Scored = MomentMark & { score: number; at: number };
/** Best first; equal marks go to whoever got there first. */
const best = (marks: Scored[], keep: number): MomentMark[] =>
  marks
    .sort((a, b) => b.score - a.score || a.at - b.at || a.gameId.localeCompare(b.gameId) || (a.heroId ?? 0) - (b.heroId ?? 0))
    .slice(0, keep)
    .map(({ value, gameId, matchId, seasonId, userId, heroId }) => ({ value, gameId, matchId, seasonId, userId, heroId }));

/** The moment ladders over these games. A row with nothing in it is left out. */
export function momentRecords(games: MomentGame[]): { rows: MomentRow[]; games: number } {
  const byMetric = new Map<string, Scored[]>(METRICS.map(({ key }) => [key, []]));
  const firstBloods: Scored[] = [];
  const comebacks: Scored[] = [];
  let read = 0;
  for (const game of games) {
    const story = parseGameStory(game.story);
    const lines = trustedGamePlayers(decodeGamePlayers(game.players));
    if (!story?.gold.length || !lines.length) continue;
    read++;
    const player = new Map(lines.map((line) => [line.heroId, line.userId]));
    const base = { gameId: game.id, matchId: game.matchId, seasonId: game.seasonId, at: game.startTime };
    for (const h of story.heroes) {
      const userId = player.get(h.heroId);
      // A player with no league account holds no record, as in the main book.
      if (!userId) continue;
      for (const { key, of, min, show } of METRICS) {
        const score = of(h);
        if (score >= min) byMetric.get(key)!.push({ ...base, userId, heroId: h.heroId, score, value: show(score) });
      }
    }
    const fb = story.firstBlood;
    const fbUser = fb && player.get(fb.heroId);
    if (fb && fbUser) {
      firstBloods.push({ ...base, userId: fbUser, heroId: fb.heroId, score: -fb.at, value: gameClock(fb.at) });
    }
    const back = comeback(story, game.radiantWin);
    if (back) {
      comebacks.push({ ...base, userId: null, heroId: null, score: back.gold, value: `${(back.gold / 1000).toFixed(1)}k` });
    }
  }
  const rows: MomentRow[] = METRICS.map(({ key, title, emoji }) => {
    const marks = byMetric.get(key)!;
    const rampages = key === "multi" ? marks.filter((m) => m.score === 5).length : 0;
    return { key, title, emoji, marks: best(marks, Math.max(TOP, Math.min(MAX_RAMPAGES, rampages))) };
  });
  rows.splice(2, 0, { key: "firstBlood", title: "Fastest first blood", emoji: "🩸", marks: best(firstBloods, TOP) });
  rows.push({ key: "comeback", title: "Biggest comeback", emoji: "🔄", marks: best(comebacks, TOP) });
  return { rows: rows.filter((row) => row.marks.length), games: read };
}
