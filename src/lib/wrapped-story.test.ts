import { describe, expect, it, vi } from "vitest";
import type { CareerGame, CareerView } from "./career-data";
import { careerStats } from "./career-stats";
import { profileGameFolds, profileGameRows } from "./profile-games";
import { wrappedStory } from "./wrapped-story";

vi.mock("./prisma", () => ({ prisma: {} }));

function game(id: string, won: boolean, mine: Record<string, unknown> = {}, swap = false): CareerGame {
  const homeTeam = { id: "home", name: "Roshan", logoUrl: null };
  const awayTeam = { id: "away", name: "Lotus", logoUrl: null };
  const players = Array.from({ length: 10 }, (_, i) => ({
    heroId: 50 + i, isRadiant: i < 5, kills: 2, deaths: 4, assists: 2,
    userId: i === 1 ? (swap ? "opponent" : "friend") : i === 5 ? (swap ? "friend" : "opponent") : null,
    ...(i === 0 ? {
      userId: "user", teamId: "home", heroId: 2, kills: 4, assists: 10,
      ratingSnapshot: 12345, personaname: "private-alias", accountId: 949494, ...mine,
    } : {}),
  }));
  return {
    id, matchId: "match-" + id, dotaMatchId: "unpublished-provider-id", startTime: 1, radiantWin: won,
    durationSecs: 1800, radiantScore: 25, direScore: 26, radiantTeamId: "home", direTeamId: "away",
    winnerTeamId: won ? "home" : "away", fetchedAt: new Date(0), players: JSON.stringify(players),
    match: {
      seasonId: "s1", season: { name: "Season 1", createdAt: new Date(0) },
      homeTeam, awayTeam, status: "COMPLETED", phase: "REGULAR", week: 2,
    },
  };
}

function view(...raw: CareerGame[]): CareerView {
  const games = profileGameRows("user", raw);
  return {
    games, stats: careerStats(games), player: { id: "user", name: "Spark", avatarUrl: "private-avatar" },
    seasonId: "s1", label: "Season 1", teams: [], bests: [], titles: 0, badges: profileGameFolds("user", games).badges,
  };
}

const people = new Map(["friend", "opponent"].map(id => [id, { id, name: id, avatar: "private-picture" }]));

describe("season Wrapped", () => {
  it("rejects multi-season views, absent games and untrusted boxes", () => {
    const season = view(game("1", true));
    expect(wrappedStory({ ...season, seasonId: null }, people, false)).toBeNull();
    expect(wrappedStory({ ...season, seasonId: "s2" }, people, false)).toBeNull();
    expect(wrappedStory(view(), people, false)).toBeNull();
    expect(wrappedStory(view(game("bad", true, { kills: -1 })), people, false)).toBeNull();
  });

  it("links a season's draft, hot streak, signature pick, standout, teammates, rivals and title", () => {
    const standout = game("decider", true, { kills: 12, deaths: 0, assists: 21 });
    standout.match.phase = "FINAL";
    const season = view(standout, game("3", true), game("2", true), game("1", false, { heroId: 1 }));
    season.teams = [{
      seasonId: "s1", key: "1", seasonName: "Season 1", teamId: "home", teamName: "Roshan", games: 4,
      role: { kind: "drafted", price: 27 }, champion: true, series: null, stoodIn: 0,
    }];
    const { slides } = wrappedStory(season, people, true)!;
    expect(slides.map(s => s.slug)).toEqual(["intro", "record", "heroes", "moment", "partners", "rivals", "honors", "final"]);
    expect(slides[0]).toMatchObject({ headline: expect.stringContaining("$27"), stat: "2h 0m" });
    expect(slides[1]).toMatchObject({ stat: "3", unit: "wins in a row" });
    expect(slides[2]).toMatchObject({ headline: "Axe", stat: "3", link: { href: "/meta/axe?season=s1" } });
    expect(slides[3]).toMatchObject({ stat: "12/0/21", eyebrow: "Grand final · Match MVP", body: expect.stringContaining("Lotus"),
      link: { href: "/matches/match-decider#game-decider" } });
    expect(slides[4]).toMatchObject({ headline: "friend", stat: "4", link: { href: "/players/user/rivals?season=s1&peer=friend#meetings" } });
    expect(slides[5].facts).toContainEqual({ label: "Wins against", value: "3" });
    expect(slides[6].headline).toBe("Match MVP");
    expect(slides[6].link?.href).toBe("/players/user/career?season=s1#career-achievements");
    expect(slides[7]).toMatchObject({ headline: "Championship season", link: { href: "/players/user/career?season=s1#career-card" } });
    expect(slides.every(s => s.facts.length <= 3)).toBe(true);
    expect(wrappedStory(season, people, false)!.slides.at(-1)?.headline).toBe("The story so far");
    expect(JSON.stringify(slides)).not.toMatch(/private-|949494|12345|unpublished-provider-id/);
  });

  it("keeps a one-game story short without making a single teammate a season trend", () => {
    const season = view(game("1", false, { heroId: 9000, teamId: null }));
    const story = wrappedStory(season, people, false)!;
    expect(story.slides.map(s => s.kind)).toEqual(["intro", "record", "moment", "final"]);
    expect(story.slides[0].eyebrow).toBe("Season so far");
    expect(story.slides[0].link?.href).toBe("/matches/match-1#game-1");
    expect(story.slides[2].body).toContain("Roshan vs Lotus");
    expect(story.slides[2].body).not.toContain("against");
    expect(JSON.stringify(story)).not.toMatch(/NaN|undefined|Infinity/);
  });

  it("skips incomplete clocks and unlisted identities, and distinguishes a hero pool with no repeats", () => {
    const season = view(game("2", true), { ...game("1", true, { heroId: 3 }), durationSecs: 0 });
    season.player.name = "Spark\n\u202e" + "⭐".repeat(50);
    const story = wrappedStory(season, new Map(), false)!;
    expect(story.player).toMatch(/^Spark .*…$/u);
    expect(story.slides[0]).toMatchObject({ stat: "2", unit: "league games" });
    expect(story.slides[2]).toMatchObject({ headline: "A new pick every game", body: expect.stringContaining("2 heroes") });
    expect(story.slides.some(s => s.kind === "partners" || s.kind === "rivals")).toBe(false);
  });

  it("splits games with and against the same person and reports the selected player's wins", () => {
    const season = view(game("4", true), game("3", true), game("2", false, {}, true), game("1", false, {}, true));
    const { slides } = wrappedStory(season, new Map([["friend", people.get("friend")!]]), false)!;
    expect(slides.find(s => s.kind === "partners")?.facts[0].value).toBe("2");
    const rivals = slides.find(s => s.kind === "rivals")!;
    expect(slides.find(s => s.kind === "partners")?.link?.href).toBe("/players/user/rivals?season=s1&peer=friend&side=with#meetings");
    expect(rivals.link?.href).toBe("/players/user/rivals?season=s1&peer=friend&side=against#meetings");
    expect(rivals.stat).toBe("2");
    expect(rivals.facts[0].value).toBe("0");
    expect(rivals.body).toContain("teammates for 2 games");
  });
});
