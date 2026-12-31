import { expect, it } from "vitest";
import { draftHabits, hasHabits, type DraftHabitGame } from "./draft-habits";

const step = (heroId: number, radiant: boolean, pick: boolean) => ({ heroId, radiant, pick });
/** Radiant bans 1, Dire bans 2, then Radiant picks first: 11, 21, 12, 22, 13, 23. */
const draft = [
  step(1, true, false), step(2, false, false),
  step(11, true, true), step(21, false, true), step(12, true, true), step(22, false, true), step(13, true, true), step(23, false, true),
];
const game = (radiantTeamId: string, direTeamId: string, radiantWin: boolean): DraftHabitGame =>
  ({ radiantTeamId, direTeamId, radiantWin, story: { draft } });

it("counts a team's own side of each draft, whichever side it played", () => {
  const games = [game("a", "b", true), game("a", "c", false), game("b", "a", false), game("b", "c", true)];
  expect(draftHabits("a", games)).toEqual({
    games: 3,
    bans: [{ heroId: 1, times: 2, wins: 1 }],
    openers: [{ heroId: 11, times: 2, wins: 1 }, { heroId: 12, times: 2, wins: 1 }],
    bannedAgainst: [{ heroId: 2, times: 2, wins: 1 }],
    firstPick: { games: 2, wins: 1 },
  });
});

it("shows no habit from one game, or from a mode with no draft", () => {
  expect(hasHabits(draftHabits("a", [game("a", "b", true)]))).toBe(false);
  expect(draftHabits("a", [{ ...game("a", "b", true), story: { draft: [] } }]).games).toBe(0);
});
