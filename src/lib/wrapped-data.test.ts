import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import WrappedPage from "@/app/players/[id]/wrapped/page";
import RivalsPage from "@/app/players/[id]/rivals/page";
import { careerView, loadCareer } from "./career-data";
import { careerBests } from "./career-stats";
import { profileAchievements, profileGameFolds } from "./profile-games";
import { loadWrapped } from "./wrapped-data";

const db = vi.hoisted(() => ({
  names: vi.fn(), facts: vi.fn(), matches: vi.fn(), seasonRows: vi.fn(), season: vi.fn(),
}));
vi.mock("./prisma", () => ({
  prisma: {
    user: { findUnique: async () => ({ id: "p", name: "Anna", avatar: null }), findMany: db.names },
    season: { findUnique: db.season },
    match: { findMany: db.matches },
    standinAssignment: { findMany: async () => [] },
  },
}));
vi.mock("./player-activity", () => ({ loadPlayerActivity: async () => undefined }));
vi.mock("./player-game-history", () => ({ getPlayerGameFacts: db.facts }));
vi.mock("./player-roster-history", () => ({
  getRosterHistory: async () => [{ seasonId: "next", seasonCreatedAt: new Date(3) }],
}));
vi.mock("./profile-season-history", () => ({ loadProfileSeasonRows: db.seasonRows }));
vi.mock("./career-stats", { spy: true });
vi.mock("./profile-games", { spy: true });
vi.mock("@/components/season-captains", () => ({ SeasonCaptains: () => null }));

function fixture(id: string, seasonId: string, createdAt: number) {
  const team = { id: "a", name: "A", logoUrl: null };
  return { id, seasonId, phase: "REGULAR", week: 1, status: "COMPLETED",
    season: { name: seasonId, createdAt: new Date(createdAt) }, homeTeam: team, awayTeam: { ...team, id: "b" } };
}

function game(id: string, swap = false) {
  const players = Array.from({ length: 10 }, (_, i) => ({
    userId: i === 0 ? "p" : i === (swap ? 5 : 1) ? "ally" : i === (swap ? 1 : 5) ? "one-time-" + id : null,
    heroId: i + 1, isRadiant: i < 5, kills: 2, assists: 3, deaths: 1, personaname: "private-alias",
  }));
  return { id, matchId: id, players: JSON.stringify(players), radiantWin: true, startTime: 100, durationSecs: 500 };
}

beforeEach(() => {
  vi.clearAllMocks();
  db.season.mockResolvedValue({ isActive: true, status: "REGULAR" });
  db.facts.mockResolvedValue([game("one"), game("two"), game("three")]);
  db.matches.mockResolvedValue([fixture("one", "old", 1), fixture("two", "old", 1), fixture("three", "recent", 2)]);
  db.names.mockResolvedValue([{ id: "ally", name: "Ben" }]);
  db.seasonRows.mockImplementation(async (_, { rosterHistory }) => ({
    rows: rosterHistory.length ? [{ seasonId: "next", seasonName: "Next", teamId: "a", games: 0 }] : [],
    teamLogos: new Map(),
  }));
});

describe("player history across features", () => {
  it("opens the named archived season for guests without falling back to the active story", async () => {
    db.season.mockResolvedValueOnce({ isActive: false, status: "COMPLETE" });
    const html = renderToStaticMarkup(await WrappedPage({
      params: Promise.resolve({ id: "p" }), searchParams: Promise.resolve({ season: "old", slide: "final" }),
    }));
    expect(html).toContain('data-wrap-slide="final"');
    expect(html).toContain('href="/players/p/career?season=old#career-card"');
    expect(html).toContain('href="/players/p/rivals?season=old"');
    expect(html).toContain('href="/players/p?season=old"');
    expect(html).not.toContain("Season so far");
    expect(db.season).toHaveBeenCalledTimes(1);
    expect(db.seasonRows).toHaveBeenCalledTimes(1);
  });

  it("opens only the selected relationship on a mixed pair and rejects ambiguous filters before reads", async () => {
    const params = Promise.resolve({ id: "p" });
    const pair = { season: "old", peer: "ally" };
    for (const side of ["other", ["against", "with"]]) {
      await expect(RivalsPage({ params, searchParams: Promise.resolve({ ...pair, side }) })).rejects.toThrow();
    }
    expect(db.facts).not.toHaveBeenCalled();
    db.facts.mockResolvedValueOnce([game("one"), game("two", true)]);
    const html = renderToStaticMarkup(await RivalsPage({
      params, searchParams: Promise.resolve({ ...pair, side: "against" }),
    }));
    expect(html).toContain('data-rival-game="two"');
    expect(html).not.toContain('data-rival-game="one"');
    expect(html).toContain('href="/players/ally/rivals?season=old&amp;peer=p&amp;side=against#meetings"');
    expect(db.names).toHaveBeenCalledTimes(1);
  });

  it("loads one season's standings and only repeat names while preserving the full season picker", async () => {
    const result = await loadWrapped("p", "old");
    expect(result?.seasons.map(s => s.id)).toEqual(["recent", "old"]);
    expect(result?.story.slides.find(s => s.kind === "partners")?.headline).toBe("Ben");
    expect(JSON.stringify(result)).not.toMatch(/one-time-|private-alias/);
    expect(db.seasonRows).toHaveBeenCalledTimes(1);
    const input = db.seasonRows.mock.calls[0][1];
    expect(input.games).toMatchObject([{ id: "one" }, { id: "two" }]);
    expect(input.rosterHistory).toEqual([]);
    expect(db.names).toHaveBeenCalledWith({ where: { id: { in: ["ally"] } }, select: { id: true, name: true } });
    expect(profileAchievements).toHaveBeenCalledTimes(1);
    expect(profileGameFolds).not.toHaveBeenCalled();
    expect(careerBests).not.toHaveBeenCalled();
  });

  it("defaults to the newest playable season and skips player lookups for a one-game story", async () => {
    expect((await loadWrapped("p"))?.seasonId).toBe("recent");
    expect(db.names).not.toHaveBeenCalled();
    expect(await loadWrapped("p", "missing")).toBeNull();
  });

  it("keeps roster-only stories useful without substituting another season", async () => {
    const html = renderToStaticMarkup(await WrappedPage({
      params: Promise.resolve({ id: "p" }), searchParams: Promise.resolve({ season: "next" }),
    }));
    expect(html).toContain("Anna · Next");
    expect(html).toContain('href="/players/p/career?season=next"');
    expect(html).toContain('href="/players/p/wrapped?season=recent"');
    expect(html).not.toContain("data-wrap-player");
    expect(db.names).not.toHaveBeenCalled();
  });

  it("keeps an existing rivalry through an empty season and links back to its games", async () => {
    const html = renderToStaticMarkup(await RivalsPage({
      params: Promise.resolve({ id: "p" }), searchParams: Promise.resolve({ season: "next", peer: "ally" }),
    }));
    expect(html).toContain("No games with Ben in Next");
    expect(html).toContain('href="/players/p/rivals?season=old&amp;peer=ally"');
    expect(html).toContain('href="/players/p/rivals?peer=ally#meetings"');
    expect(html).not.toContain("data-rival-game=");
    expect(profileAchievements).not.toHaveBeenCalled();
    expect(careerBests).not.toHaveBeenCalled();
  });

  it("only builds a player's record book once when the career page actually reads it", async () => {
    const data = await loadCareer("p");
    const view = careerView(data!, "old")!;
    expect(view.stats.games).toBe(2);
    expect(careerBests).not.toHaveBeenCalled();
    expect(view.bests).toBe(view.bests);
    expect(careerBests).toHaveBeenCalledTimes(1);
  });
});
