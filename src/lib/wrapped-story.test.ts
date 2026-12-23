import { describe, expect, it, vi } from "vitest";
import type { CareerGame, CareerView } from "./career-data";
import { careerBests, careerStats } from "./career-stats";
import { profileGameFolds, profileGameRows } from "./profile-games";
import { wrappedCopy } from "./wrapped-playback";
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
    seasonId: "s1", label: "Season 1", teams: [], bests: careerBests("user", games), titles: 0, badges: profileGameFolds("user", games).badges,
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
    expect(slides[0]).toMatchObject({ headline: expect.stringContaining("$27"), stat: "2h 00m" });
    expect(slides[1]).toMatchObject({ stat: "3", unit: "wins in a row" });
    expect(slides[2]).toMatchObject({ headline: "Axe", stat: "3", link: { href: "/meta/axe?season=s1" } });
    expect(slides[3]).toMatchObject({ stat: "12/0/21", eyebrow: "Grand final · Match MVP", body: expect.stringContaining("Lotus"),
      link: { href: "/matches/match-decider#game-decider" } });
    expect(slides[4]).toMatchObject({ headline: "friend", stat: "4", link: { href: "/players/user/rivals?season=s1&peer=friend#meetings" } });
    expect(slides[5].facts).toContainEqual({ label: "Wins against", value: "3" });
    expect(slides[6].headline).toBe("Match MVP");
    expect(slides[6].link?.href).toBe("/matches/match-decider#game-decider");
    expect(slides[7]).toMatchObject({ headline: "Championship season", link: { href: "/players/user/career?season=s1#career-card" } });
    expect(slides.every(s => s.facts.length <= 3)).toBe(true);
    expect(wrappedStory(season, people, false)!.slides.at(-1)?.headline).toBe("The story so far");
    expect(JSON.stringify(slides)).not.toMatch(/private-|949494|12345|unpublished-provider-id/);
  });

  it("keeps a one-game story short without making a single teammate a season trend", () => {
    const season = view(game("1", false, { heroId: 9000, teamId: null, assists: 3 }));
    const story = wrappedStory(season, people, false)!;
    expect(story.slides.map(s => s.kind)).toEqual(["intro", "record", "moment", "final"]);
    expect(story.slides[0].eyebrow).toBe("Season so far");
    expect(story.slides[0].link?.href).toBe("/matches/match-1#game-1");
    expect(story.slides[2].body).toContain("Roshan vs Lotus");
    expect(story.slides[2].body).not.toContain("against");
    expect(JSON.stringify(story)).not.toMatch(/NaN|undefined|Infinity/);
  });

  it("links an earned badge in a single game and shows only complete season totals", () => {
    const first = game("one", true, { heroId: 5, heroHealing: 6482, heroDamage: 17000, assists: 3 });
    const { slides } = wrappedStory(view(first), people, false)!;
    expect(slides.find(s => s.kind === "honors")).toMatchObject({
      headline: "Lifesaver", link: { href: "/matches/match-one#game-one" },
    });
    const second = game("two", false, { heroId: 3, heroHealing: 700, assists: 3 });
    const season = wrappedStory(view(second, first), people, false)!;
    const impact = season.slides.find(s => s.kind === "impact");
    expect(impact).toMatchObject({
      stat: "7,182", unit: "hero healing", body: expect.stringContaining("6,482 on Crystal Maiden against Lotus"),
      link: { href: "/matches/match-one#game-one" },
    });
    expect(impact?.facts).toContainEqual({ label: "Kill participation", value: "58%" });
    expect(impact?.facts.some(f => f.label === "Hero damage")).toBe(false);
    expect(season.slides[1].results?.map(g => g.href)).toEqual(["/matches/match-one#game-one", "/matches/match-two#game-two"]);
    const undated = wrappedStory(view({ ...second, startTime: 0 }, first), people, false)!;
    expect(undated.slides[1].results).toBeUndefined();
  });

  it("labels recent pubs, signup favorites, lifetime hero picks and both ladders separately", () => {
    const season = view(game("only", false));
    season.activity = {
      pubs: {
        games: 80, wins: 44, losses: 36, winRate: 55, checkedAt: Date.UTC(2026, 11, 16),
        ranked: 60, turbo: 15, scoutGames: 100, signature: { heroId: 1, games: 350, wins: 210 },
      },
      favoriteHeroId: 5,
      inhouse: {
        games: 10, wins: 6, losses: 4, winRate: 60, durationSecs: 7200, mvps: 2,
        signature: { heroId: 2, games: 4, wins: 3 },
      },
      duels: { games: 3, wins: 2, losses: 1, winRate: 67, durationSecs: 777, signature: null },
    };
    const story = wrappedStory(season, people, true)!;
    const pubs = story.slides.find(s => s.kind === "pubs")!;
    expect(pubs).toMatchObject({ headline: "Last 80 pubs", stat: "55%", eyebrow: "Pubs · Checked Dec 16, 2026" });
    expect(pubs.body).toMatch(/Anti-Mage.*all-time.*350 games.*60%.*signup.*Crystal Maiden/);
    expect(pubs.facts).toContainEqual({ label: "Ranked in last 100", value: "60" });
    expect(wrappedCopy(story, story.slides.indexOf(pubs), "user", "s1", "https://example.org")).toContain("Checked Dec 16, 2026");
    const ladder = story.slides.find(s => s.kind === "inhouse");
    expect(ladder).toMatchObject({
      eyebrow: "Inhouse 5v5 · All time", stat: "6W 4L", body: expect.stringMatching(/Axe.*3W 1L.*2 inhouse MVPs/),
      link: { href: "/inhouse/history?player=user" },
    });
    expect(ladder?.facts).toContainEqual({ label: "5v5 time", value: "2h 00m" });
    expect(ladder?.facts).toContainEqual({ label: "1v1 record", value: "2W 1L" });
    expect(story.slides[1].stat).toBe("0W 1L");
    expect(story.slides.at(-1)?.facts[0].value).toBe("0W 1L");
  });

  it("keeps a Turbo-only window free of fake win rates and can show just 1v1 mid", () => {
    const season = view(game("only", true));
    season.activity = {
      pubs: {
        games: 0, wins: 0, losses: 0, winRate: null, checkedAt: Date.UTC(2026, 11, 16),
        ranked: 0, turbo: 18, scoutGames: 18, signature: null,
      },
      favoriteHeroId: null, inhouse: null,
      duels: { games: 3, wins: 2, losses: 1, winRate: 67, durationSecs: 777, signature: null },
    };
    const { slides } = wrappedStory(season, people, false)!;
    const pubs = slides.find(s => s.kind === "pubs");
    expect(pubs).toMatchObject({ stat: "18", unit: "recent pubs" });
    expect(JSON.stringify(pubs)).not.toMatch(/%|0W 0L/);
    expect(slides.find(s => s.kind === "inhouse")).toMatchObject({
      eyebrow: "Inhouse 1v1 · All time", stat: "2W 1L", link: { href: "/inhouse/history/duels?player=user" },
    });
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
