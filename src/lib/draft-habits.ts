import type { GameStory } from "./game-story";

/**
 * How a team drafts, from its own games: what it bans, what it opens with,
 * what others ban against it. For a captain preparing a match and for a
 * caster's sheet. Counts only, and only from games whose draft is stored.
 */

export type DraftHabitGame = {
  radiantTeamId: string | null;
  direTeamId: string | null;
  radiantWin: boolean;
  story: Pick<GameStory, "draft">;
};

export type HabitHero = { heroId: number; times: number; wins: number };

export type DraftHabits = {
  /** The team's games with a stored draft. */
  games: number;
  bans: HabitHero[];
  /** Heroes among its first two picks. */
  openers: HabitHero[];
  bannedAgainst: HabitHero[];
  /** Games where it had the first pick. */
  firstPick: { games: number; wins: number };
};

/** Once is a one-off; a habit needs a second time. */
export const HABIT_MIN = 2;
const OPENING_PICKS = 2;

export function draftHabits(teamId: string, games: DraftHabitGame[], limit = 5): DraftHabits {
  const bans = new Map<number, HabitHero>();
  const openers = new Map<number, HabitHero>();
  const against = new Map<number, HabitHero>();
  const firstPick = { games: 0, wins: 0 };
  let counted = 0;
  const add = (to: Map<number, HabitHero>, heroId: number, won: boolean) => {
    const row = to.get(heroId) ?? { heroId, times: 0, wins: 0 };
    row.times++;
    if (won) row.wins++;
    to.set(heroId, row);
  };
  for (const game of games) {
    const radiant = game.radiantTeamId === teamId ? true : game.direTeamId === teamId ? false : null;
    const picks = game.story.draft.filter((step) => step.pick);
    if (radiant === null || !picks.length) continue;
    counted++;
    const won = game.radiantWin === radiant;
    for (const step of game.story.draft) {
      if (!step.pick) add(step.radiant === radiant ? bans : against, step.heroId, won);
    }
    for (const step of picks.filter((p) => p.radiant === radiant).slice(0, OPENING_PICKS)) add(openers, step.heroId, won);
    if (picks[0].radiant === radiant) {
      firstPick.games++;
      if (won) firstPick.wins++;
    }
  }
  const top = (rows: Map<number, HabitHero>) => [...rows.values()]
    .filter((row) => row.times >= HABIT_MIN)
    .sort((a, b) => b.times - a.times || b.wins - a.wins || a.heroId - b.heroId)
    .slice(0, limit);
  return { games: counted, bans: top(bans), openers: top(openers), bannedAgainst: top(against), firstPick };
}

export const hasHabits = (h: DraftHabits) => h.bans.length + h.openers.length + h.bannedAgainst.length > 0;
