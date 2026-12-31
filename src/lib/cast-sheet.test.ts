import { expect, it } from "vitest";
import { castStorylines, names, type CastGame, type CastMatch } from "./cast-sheet";

const teams = [{ id: "h", name: "Home" }, { id: "a", name: "Away" }] as const;
const series = (week: number, homeTeamId: string, awayTeamId: string, homeScore: number, awayScore: number): CastMatch => ({
  id: `m${week}${homeTeamId}${awayTeamId}`, week, phase: "REGULAR", scheduledAt: null, status: "COMPLETED",
  homeTeamId, awayTeamId, homeScore, awayScore,
  winnerTeamId: homeScore === awayScore ? null : homeScore > awayScore ? homeTeamId : awayTeamId,
});
const base = { teams, players: [], matches: [], games: [], pastSeats: [], heroName: (id: number) => `Hero ${id}` };

it("has nothing to say about two teams with no history", () => {
  expect(castStorylines(base)).toEqual([]);
  expect(castStorylines({ ...base, matches: [series(1, "h", "x", 2, 0)] })).toEqual([]);
});

it("tells their meetings from the winner's side, and each run", () => {
  expect(castStorylines({ ...base, matches: [
    { ...series(5, "h", "a", 0, 0), status: "SCHEDULED", winnerTeamId: null },
    series(3, "a", "h", 2, 0), series(4, "h", "x", 0, 2), series(4, "a", "x", 2, 1),
    series(1, "h", "a", 1, 1),
  ] })).toEqual([
    "They drew 1–1 in week 1.", "Away beat Home 2–0 in week 3.",
    "Home have lost their last 2 series.", "Away have won their last 2 series.",
  ]);
});

it("finds old teammates on opposite sides only", () => {
  const players = [{ userId: "1", name: "Ann", teamId: "h" }, { userId: "2", name: "Bo", teamId: "a" }, { userId: "3", name: "Cy", teamId: "h" }];
  const seat = (userId: string, teamId: string) => ({ userId, teamId, teamName: "Old Guard", seasonName: "Season 1" });
  expect(castStorylines({ ...base, players, pastSeats: [seat("1", "t"), seat("2", "t"), seat("9", "t")] }))
    .toEqual(["Ann and Bo were teammates on Old Guard in Season 1, and now face each other."]);
  expect(castStorylines({ ...base, players, pastSeats: [seat("1", "t"), seat("3", "t")] })).toEqual([]);
});

it("credits a comeback to the winner and a rampage to the player", () => {
  const hero = { heroId: 7, radiant: false, multi: 5, streak: 0, lane: null, gold10: null, observers: 0, sentries: 0, dewards: 0, stacks: 0 };
  const game: CastGame = {
    matchId: "g", radiantTeamId: "h", direTeamId: "a", radiantWin: false,
    lines: [{ userId: "2", heroId: 7, isRadiant: false }],
    story: { draft: [], gold: [0, 6_200, -300], events: [], heroes: [hero], firstBlood: null },
  };
  const players = [{ userId: "2", name: "Bo", teamId: "a" }];
  expect(castStorylines({ ...base, players, games: [game] })).toEqual([
    "Away won a game this season from 6.2k gold behind.", "Bo has a rampage this season, on Hero 7.",
  ]);
  expect(castStorylines({ ...base, players, games: [{ ...game, story: null }] })).toEqual([]);
});

it("joins names", () => expect([names([]), names(["A"]), names(["A", "B"]), names(["A", "B", "C"])]).toEqual(["", "A", "A and B", "A, B and C"]));
