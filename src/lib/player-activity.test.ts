import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadDuelActivity, loadInhouseActivity, loadPlayerActivity, pubSnapshotDate, signupActivity } from "./player-activity";
import { GRADE_VERSION } from "./player-grades";
import { PUB_SCOUT_VERSION } from "./pub-scout";
import { poolPubRecord } from "./pub-stats";

const db = vi.hoisted(() => ({ season: vi.fn(), signup: vi.fn(), seats: vi.fn(), duels: vi.fn() }));
vi.mock("./season", () => ({ getActiveSeason: db.season }));
vi.mock("./prisma", () => ({ prisma: {
  registration: { findUnique: db.signup },
  inhouseLobbyPlayer: { findMany: db.seats },
  inhouseDuel: { findMany: db.duels },
} }));

beforeEach(() => {
  vi.clearAllMocks();
  db.season.mockResolvedValue({ id: "now" });
  db.signup.mockResolvedValue(null);
  db.seats.mockResolvedValue([]);
  db.duels.mockResolvedValue([]);
});

const checked = new Date("2026-12-16T00:05:00Z");
const pub = {
  totalGames: 3982, recentWins: 5, recentLosses: 2,
  topHeroes: [{ heroId: 2, games: 381, wins: 213 }],
  scout: { v: PUB_SCOUT_VERSION, games: 100, ranked: 28, turbo: 72 },
};

describe("public signup context", () => {
  it("requires a current active signup and separates the W/L window, mode window, hero and favorite", async () => {
    db.signup.mockResolvedValue({
      favoriteHeroes: "Unknown, Lion, Axe",
      user: { pubStats: JSON.stringify(pub), pubStatsAt: checked },
    });
    const activity = await loadPlayerActivity("p");
    expect(db.signup).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        seasonId_userId: { seasonId: "now", userId: "p" },
        status: "ACTIVE", season: { isActive: true },
      },
    }));
    expect(activity).toEqual({
      favoriteHeroId: 26,
      pubs: {
        checkedAt: checked.getTime(), games: 7, wins: 5, losses: 2, winRate: 71,
        signature: pub.topHeroes[0], scoutGames: 100, ranked: 28, turbo: 72,
      },
      inhouse: null, duels: null,
    });
    expect(pubSnapshotDate(activity.pubs!.checkedAt)).toBe("Dec 16, 2026");
  });

  it("omits pub context without an active signup, a visible game or a valid date", async () => {
    db.season.mockResolvedValue(null);
    expect(await loadPlayerActivity("p")).toEqual({ favoriteHeroId: null, pubs: null, inhouse: null, duels: null });
    expect(db.signup).not.toHaveBeenCalled();
    expect(signupActivity(poolPubRecord(JSON.stringify(pub), null), "Axe"))
      .toEqual({ favoriteHeroId: 2, pubs: null });
    const hidden = { ...pub, recentWins: 0, recentLosses: 0, scout: undefined };
    for (const raw of [null, "bad data", JSON.stringify(hidden), JSON.stringify({ ...pub, recentWins: 1000 })]) {
      expect(signupActivity(poolPubRecord(raw, checked), "").pubs).toBeNull();
    }
  });

  it("does not assign a win rate to a Turbo-only snapshot or a hero with impossible totals", () => {
    const turbo = {
      ...pub, recentWins: 0, recentLosses: 0,
      topHeroes: [{ heroId: 2, games: 4, wins: 5 }],
      scout: { v: PUB_SCOUT_VERSION, games: 16, turbo: 16 },
    };
    expect(signupActivity(poolPubRecord(JSON.stringify(turbo), checked), "").pubs)
      .toMatchObject({ games: 0, winRate: null, scoutGames: 16, turbo: 16, signature: null });
  });
});

const mine = {
  userId: "p", name: "Player", team: 2, isRadiant: true, heroId: 26,
  kills: 12, deaths: 2, assists: 9, netWorth: null, lastHits: null, gpm: null,
};
const seat = {
  team: 2, lobby: { radiantTeam: 2, winnerTeam: 2, durationSecs: 2400, boxScore: JSON.stringify([mine]) },
};

describe("5v5 inhouse context", () => {
  it("counts only decided games for this seat, including a Radiant win on team 2", async () => {
    db.seats.mockResolvedValue([
      seat,
      { ...seat, lobby: { ...seat.lobby, winnerTeam: 1, boxScore: JSON.stringify([{ ...mine, heroId: 2 }]) } },
      { ...seat, team: null },
      { ...seat, lobby: { ...seat.lobby, winnerTeam: null } },
    ]);
    expect(await loadInhouseActivity("p")).toEqual({
      games: 2, wins: 1, losses: 1, winRate: 50, durationSecs: 4800, mvps: 2,
      signature: { heroId: 26, games: 1, wins: 1 },
    });
    expect(db.seats).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: "p", lobby: { status: "COMPLETED" } },
    }));
  });

  it("keeps the ladder results for unmapped and legacy games and omits an incomplete duration", async () => {
    db.seats.mockResolvedValue([
      { ...seat, lobby: { ...seat.lobby, durationSecs: 0, boxScore: "bad" } },
      { ...seat, lobby: { ...seat.lobby, boxScore: JSON.stringify([{ ...mine, userId: null }]) } },
      { ...seat, lobby: { ...seat.lobby, boxScore: JSON.stringify([mine, mine]) } },
    ]);
    expect(await loadPlayerActivity("p")).toEqual({
      favoriteHeroId: null, pubs: null, duels: null,
      inhouse: { games: 3, wins: 3, losses: 0, winRate: 100, durationSecs: null, signature: null, mvps: 0 },
    });
  });

  it("respects the stored grade MVP even when another player has more impact points", async () => {
    const grade = {
      v: GRADE_VERSION, score: 70, game: 70, hero: null, mmr: null, role: "core", letter: "B", areas: {},
    };
    const boxScore = JSON.stringify([
      { ...mine, grade: { ...grade, awards: [] } },
      { ...mine, userId: "other", kills: 1, grade: { ...grade, awards: ["mvp"] } },
    ]);
    db.seats.mockResolvedValue([{ ...seat, lobby: { ...seat.lobby, boxScore } }]);
    expect(await loadInhouseActivity("p")).toMatchObject({ games: 1, mvps: 0 });
  });
});

describe("1v1 mid context", () => {
  const duel = {
    radiantUserId: "p", direUserId: "other", winnerTeam: 1,
    radiantHeroId: 26, direHeroId: 2, durationSecs: 400,
  };

  it("counts verified results from either side and keeps 1v1 separate from the 5v5 ladder", async () => {
    db.duels.mockResolvedValue([
      duel,
      { ...duel, radiantUserId: "other", direUserId: "p", winnerTeam: 2 },
      { ...duel, winnerTeam: 2 },
    ]);
    db.seats.mockResolvedValue([seat]);
    expect(await loadPlayerActivity("p")).toMatchObject({
      inhouse: { games: 1, wins: 1, durationSecs: 2400 },
      duels: { games: 3, wins: 2, losses: 1, winRate: 67, durationSecs: 1200,
        signature: { heroId: 26, games: 2, wins: 1 } },
    });
    expect(db.duels).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        status: "COMPLETED", OR: [{ radiantUserId: "p" }, { direUserId: "p" }],
        dotaMatchId: { not: null }, durationSecs: { gt: 0 },
      },
    }));
  });

  it("skips impossible pairings and unknown winners, but a missing hero does not erase the result", async () => {
    db.duels.mockResolvedValue([
      { ...duel, winnerTeam: 3 },
      { ...duel, direUserId: "p" },
      { ...duel, winnerTeam: 2, radiantHeroId: null },
    ]);
    expect(await loadDuelActivity("p")).toEqual({
      games: 1, wins: 0, losses: 1, winRate: 0, durationSecs: 400, signature: null,
    });
  });
});
