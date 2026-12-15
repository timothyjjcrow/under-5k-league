import { describe, expect, it } from "vitest";
import { formatLeagueMatchTime } from "./match-time";
import { newsPostError } from "./news";
import { weeklyNews } from "./weekly-news";

type Issue = Parameters<typeof weeklyNews>[0];
type Match = Issue["matches"][number];
type Game = Issue["games"][number];

const teams = ["Foxes", "Owls", "Eels", "Bees"].map((name) => ({
  id: name[0], name, withdrawn: false, groupKey: null,
}));
const opener: Match = {
  id: "m1", phase: "REGULAR", week: 1, status: "COMPLETED",
  homeTeamId: "F", awayTeamId: "O", homeScore: 1, awayScore: 1,
  winnerTeamId: null, bestOf: 2, scheduledAt: null, forfeit: false, bracketSlot: null,
};
function game(startTime: number, radiantWin: boolean): Game {
  return {
    id: `g${startTime}`, matchId: opener.id, startTime, durationSecs: 2500,
    radiantWin, radiantTeamId: "F", direTeamId: "O", winnerTeamId: radiantWin ? "F" : "O",
    players: JSON.stringify(Array.from({ length: 10 }, (_, index) => ({
      userId: `p${index}`, teamId: index < 5 ? "F" : "O", isRadiant: index < 5,
      heroId: 1 + index, kills: index === 1 ? 15 : 3, deaths: 2, assists: 7,
      personaname: "Unknown from OpenDota",
    }))),
  };
}
const early = game(1000, true);
const late = game(5000, false);
const issue: Issue = {
  status: "REGULAR_SEASON", championTeamId: null, formatConfig: null,
  teams, matches: [opener], games: [late, early],
  phase: opener.phase, week: 1, seasonName: "Season 3",
  now: new Date("2026-11-02T14:00:00Z"),
  playerNames: new Map([["p1", "Moon"]]),
};

describe("weeklyNews", () => {
  it("uses game time for the story, official highlights, verified hero picks and a regional next kickoff", () => {
    const kickoff = new Date("2026-11-09T01:00:00Z");
    const next = { ...opener, status: "SCHEDULED", week: 2, id: "m2", scheduledAt: kickoff };
    const discussion = "Three people discussed Roshan.";
    const { title, body } = weeklyNews({
      ...issue, discussion,
      matches: [opener, { ...next, id: "m3", week: 3, scheduledAt: issue.now }, next],
    });
    expect(title).toBe("Week 1 · Owls hit back for a split · Season 3");
    expect(body).toContain("Foxes won Game 1");
    expect(body).toContain("41m 40s");
    expect(body).toContain("Results\nFoxes 1–1 Owls");
    expect(body).toContain("Moon went 15/2/7 on Axe in a win.");
    expect(body).toContain("Anti-Mage featured in both verified drafts and went 1–1.");
    expect(body).toContain("level on 1 point");
    expect(body).toContain(`Around Discord\n${discussion}`);
    expect(body).toContain(`Up next\nWeek 2 · Foxes vs Owls · ${formatLeagueMatchTime(kickoff, "full")}`);
    expect(body).not.toContain("Unknown from OpenDota");
  });

  it("keeps the results but withholds the player highlight when a box score is missing, corrupt or unattributed", () => {
    for (const games of [
      [early],
      [early, { ...late, players: "[]" }],
      [early, { ...late, players: "invalid" }],
      [early, { ...late, players: late.players.replace('"p2"', "null") }],
      [early, { ...late, winnerTeamId: "F" }],
    ]) {
      const { body } = weeklyNews({ ...issue, games });
      expect(body).toContain("Foxes 1–1 Owls");
      expect(body).not.toMatch(/Moon|impact points|Unknown from OpenDota|Around Discord|Up next/);
    }
  });

  it("does not infer a comeback from a missing timestamp or a ruling", () => {
    const { body } = weeklyNews({ ...issue, games: [early, { ...late, startTime: 0 }] });
    expect(body).not.toContain("Game 1");
    const ruled = weeklyNews({
      ...issue, matches: [{ ...opener, homeScore: 2, awayScore: 0, winnerTeamId: "F", forfeit: true }],
      games: [],
    });
    expect(ruled.body).toContain("Foxes 2–0 Owls (ruling)");
    expect(ruled.body).not.toMatch(/Game 1|drafts|impact|sweep/);
  });

  it("reports confirmed match-night changes without implying that a booked stand-in appeared", () => {
    const standins = [{ teamId: "O", standinUserId: "private-name" }];
    const reschedules = [{ id: "a", note: "private-reason" }, { id: "b" }];
    const moved = { ...opener, reschedules };
    const covered = { ...opener, standins, homeScore: 0, awayScore: 2, winnerTeamId: "O" };
    const win = weeklyNews({ ...issue, matches: [covered], games: [] });
    expect(win.body).toContain("Owls had a stand-in booked for their win over Foxes.");
    const { body } = weeklyNews({
      ...issue, matches: [
        { ...moved, standins: [...standins, { teamId: "F" }] },
        { ...moved, id: "ruling", standins, forfeit: true },
        { ...moved, id: "past", week: 4, standins },
      ],
    });
    expect(body).toContain("The rescheduled series finished Foxes 1–1 Owls. Both teams booked stand-ins.");
    expect(body).not.toMatch(/private-|stood in|played for|changed kickoff times/);
  });

  it("counts affected series once each and ignores stand-in assignments for unrelated teams", () => {
    const moved = { ...opener, reschedules: [{ id: "a" }, { id: "b" }] };
    const { body } = weeklyNews({
      ...issue, matches: [
        { ...moved, standins: [{ teamId: "O" }, { teamId: "O" }] },
        { ...moved, id: "second", homeTeamId: "B", awayTeamId: "E", standins: [{ teamId: "E" }] },
        { ...opener, id: "third", standins: [{ teamId: "elsewhere" }] },
      ],
    });
    expect(body).toContain("2 series changed kickoff times. Teams booked stand-ins for 2 series.");
  });

  it("reports sweeps and a change of leader even when no games have box scores", () => {
    const sweep = { ...opener, homeScore: 2, awayScore: 0, winnerTeamId: "F" };
    const other = { ...sweep, id: "b1", homeTeamId: "B", awayTeamId: "E", winnerTeamId: "B" };
    const { title, body } = weeklyNews({
      ...issue, games: [], week: 2, matches: [
        opener, other,
        { ...sweep, week: 2, id: "a2", awayTeamId: "B" },
        { ...sweep, week: 2, id: "b2", homeTeamId: "E", winnerTeamId: "E" },
      ],
    });
    expect(title).toContain("2 sweeps in 2 series");
    expect(body).toContain("Foxes and Eels won without dropping a game.");
    expect(body).toContain("Foxes moved to the top of the table on 4 points");
    expect(body).not.toContain("Inside the games");
  });

  it("respects group boundaries and the week cutoff", () => {
    const groupA = { ...opener, homeScore: 1, awayScore: 0, bestOf: 1, winnerTeamId: "F" };
    const groupB = { ...groupA, id: "b", homeTeamId: "B", awayTeamId: "E", winnerTeamId: "B" };
    const { body } = weeklyNews({
      ...issue, week: 3, games: [],
      teams: teams.map((team, i) => ({ ...team, groupKey: i < 2 ? "A" : "B" })),
      matches: [
        groupA, groupB,
        { ...opener, id: "draw", week: 2 },
        { ...groupB, id: "catchup", week: 2, homeScore: 0, awayScore: 1, winnerTeamId: "E" },
        { ...groupA, id: "week3", week: 3, homeScore: 0, awayScore: 1, winnerTeamId: "O" },
        { ...groupB, id: "second", week: 3, homeScore: 0, awayScore: 1, winnerTeamId: "E" },
        { ...groupA, id: "week4", week: 4 },
      ],
    });
    expect(body).toContain("Owls went into the week 3 points behind Foxes");
    expect(body).toContain("level on 4 points at the top of Group A");
    expect(body).toContain("Group B on 6 points, 3 ahead of Bees");
    expect(body).not.toContain("7 points");
  });

  it("describes the deciding game in the final without awarding regular honors or inferring a champion", () => {
    const final = { ...opener, phase: "FINAL", homeScore: 2, bestOf: 3, winnerTeamId: "F" };
    const { title, body } = weeklyNews({
      ...issue, phase: "FINAL", matches: [final, { ...opener, id: "other" }],
      games: [game(9000, true), game(5000, true), game(1000, false)],
    });
    expect(title).toContain("Grand final · Foxes rally past Owls");
    expect(body).toContain("closing out Game 3 in 41m 40s.");
    expect(body).toContain("Foxes won Game 3 against Owls and finished 27–15 in player kills.");
    expect(body).toContain("Axe had a hand in 22 of those 27 kills (15/2/7).");
    expect(body).not.toMatch(/Standings|champion|impact points|Moon|1–1/);
    const tie = weeklyNews({
      ...issue, phase: "TIEBREAKER", games: [late],
      matches: [{ ...opener, phase: "TIEBREAKER", bestOf: 1, homeScore: 0, winnerTeamId: "O" }],
    });
    expect(tie.title).toMatch(/^Tiebreaker ·/);
    expect(tie.body).toContain("despite trailing 15–27 in player kills");
  });

  it("keeps an upper-bracket loser in the competition, even on a seeding upset", () => {
    const upset = { ...opener, phase: "PLAYOFF", bracketSlot: "R0M0:UQF1!",
      homeScore: 0, awayScore: 2, winnerTeamId: "O" };
    const { title, body } = weeklyNews({
      ...issue, phase: "PLAYOFF", status: "PLAYOFFS", matches: [upset], games: [],
    });
    expect(title).toContain("Upper quarterfinals · Owls upset Foxes");
    expect(body).toContain("Foxes moved to the lower bracket.");
    expect(body).not.toMatch(/knocked out|eliminated|champion/);
  });

  it("tracks both lower rounds in one week, even when one team sweeps both", () => {
    const lower = { ...opener, phase: "PLAYOFF", homeScore: 2, awayScore: 0, winnerTeamId: "F" };
    const { title, body } = weeklyNews({
      ...issue, phase: "PLAYOFF", status: "PLAYOFFS", games: [],
      matches: [
        { ...lower, bracketSlot: "R3M0:LR5!" },
        { ...lower, id: "lower", bracketSlot: "R4M0:LBF!", awayTeamId: "E" },
      ],
    });
    expect(title).toContain("Foxes reach the grand final");
    expect(body).toContain("Foxes won the lower semifinal and the lower final");
    expect(body).toContain("Lower semifinal · Foxes 2–0 Owls");
    expect(body).toContain("Lower final · Foxes 2–0 Eels");
    expect(body).not.toContain("Foxes and Foxes");
  });

  it("distinguishes a forced reset from the authoritative championship result", () => {
    const first = { ...opener, phase: "PLAYOFF", bracketSlot: "R5M0:GF!", bestOf: 3,
      homeScore: 1, awayScore: 2, winnerTeamId: "O" };
    const reset = { ...first, id: "reset", week: 2, phase: "FINAL", bracketSlot: "R6M0:RESET!" };
    const complete = {
      ...issue, games: [], matches: [first, reset], status: "COMPLETE", championTeamId: "O",
    };
    const forced = weeklyNews({ ...complete, phase: "PLAYOFF" });
    expect(forced.title).toContain("Owls force a reset");
    expect(forced.body).toContain("Owls beat Foxes 2–1 to force a deciding series");
    expect(forced.body).not.toContain("champions");
    const titleMatch = { ...complete, phase: "FINAL", week: 2 };
    const won = weeklyNews(titleMatch);
    expect(won.title).toContain("Grand final reset · Owls win the title");
    expect(won.body).toContain("Owls are the Season 3 champions after a 2–1 win over Foxes.");
    expect(weeklyNews({ ...titleMatch, championTeamId: "F" }).body).not.toContain("champions");
    expect(weeklyNews({ ...titleMatch, status: "PLAYOFFS" }).body).not.toContain("champions");
    const single = weeklyNews({ ...complete, phase: "FINAL", matches: [{ ...first, phase: "FINAL", bracketSlot: "R5M0:GF" }] });
    expect(single.body).toContain("Owls are the Season 3 champions");
  });

  it("has a playoff story with only two games and safely fits two long emoji names in the headline", () => {
    const match = { ...opener, phase: "PLAYOFF", homeScore: 2, awayScore: 0, winnerTeamId: "F", bestOf: 3 };
    const { body } = weeklyNews({ ...issue, phase: "PLAYOFF", matches: [match], games: [early, game(4000, true)] });
    expect(body).toContain("Foxes won Game 2 against Owls and finished 27–15 in player kills.");
    expect(body).toContain("Axe had a hand in 22 of those 27 kills");
    const long = weeklyNews({
      ...issue, phase: "PLAYOFF", games: [late, game(8000, true), game(13000, true)],
      teams: teams.map((t) => ({ ...t, name: t.id + "🦊".repeat(50) })),
      seasonName: "💛".repeat(90), matches: [{ ...match, awayScore: 1, bracketSlot: "R1M0:USF1!" }],
    });
    expect(long.title).toContain("rally past");
    expect(long.title).not.toContain("💛");
    expect(long.title).not.toMatch(/[\ud800-\udfff]/u);
    expect(newsPostError(long.title, long.body)).toBeNull();
  });

  it("refuses unfinished or empty slates and keeps unsafe names and overlong copy out of news", () => {
    expect(() => weeklyNews({ ...issue, matches: [] })).toThrow(/completed/);
    expect(() => weeklyNews({ ...issue, matches: [{ ...opener, status: "LIVE" }] })).toThrow(/completed/);
    const unsafe = "[fake](https://evil.test/gif.png)\n@everyone <@12> ";
    const { title, body } = weeklyNews({
      ...issue, seasonName: unsafe,
      teams: teams.map((team) => ({ ...team, name: unsafe + "💛".repeat(70) })),
      matches: Array.from({ length: 100 }, (_, i) => ({ ...opener, id: `match${i}` })),
      discussion: "Three people discussed Roshan.",
    });
    expect(`${title}\n${body}`).not.toMatch(/@|https|evil.test|\[|\]|<|>/);
    expect(body).toContain("more series.");
    expect(body).toContain("Around Discord");
    expect(newsPostError(title, body)).toBeNull();
  });
});
