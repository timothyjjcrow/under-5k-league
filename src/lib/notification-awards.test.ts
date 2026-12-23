import { beforeEach, describe, expect, it, vi } from "vitest";
import { rankByCell } from "./leader-ranking";
import { buildLeaderTable } from "./leader-table";
import { awardNotices } from "./notification-awards";
import type { NotificationContext, NotificationKind } from "./notification-types";
import { decodeGamePlayers, trustedGamePlayers } from "./player-stats";

const db = vi.hoisted(() => ({
  match: { findMany: vi.fn(), findFirst: vi.fn() },
  game: { findMany: vi.fn(), findFirst: vi.fn() },
  highlight: { findMany: vi.fn() },
  draft: { findUnique: vi.fn() },
  teamMember: { findUnique: vi.fn(), count: vi.fn() },
  team: { findMany: vi.fn() },
  fantasyRoster: { findMany: vi.fn() },
}));
const reads = vi.hoisted(() => ({
  entered: vi.fn(), matches: vi.fn(), career: vi.fn(), signals: vi.fn(),
}));
vi.mock("./game-participants", () => ({ participantUncoveredWhere: () => ({ participantSource: null }) }));
vi.mock("./prisma", () => ({ prisma: db }));
vi.mock("./queries", () => ({ getViewerFantasyEntered: reads.entered, getSeasonMatches: reads.matches }));
vi.mock("./player-game-history", () => ({ getPlayerGameFacts: reads.career }));
vi.mock("./public-read-signals", () => ({ getPublicReadSignals: reads.signals }));

const now = Date.parse("2026-12-17T15:00:00Z");
const day = 86_400_000;
const season = { id: "s", name: "Season 1", status: "REGULAR_SEASON", isActive: true, formatConfig: null,
  updatedAt: new Date(now - day), fantasyLockedAt: null } as NonNullable<NotificationContext["season"]>;
const ctx = (...kinds: NotificationKind[]): NotificationContext => ({
  now, userId: "u0", enabled: k => kinds.includes(k), season, follows: [],
});
function game(id: string, at: number, kills: number) {
  return {
    id, matchId: "m", startTime: Math.floor(at / 1000), fetchedAt: new Date(at),
    radiantWin: true, radiantTeamId: "a", direTeamId: "b", winnerTeamId: "a",
    players: JSON.stringify(Array.from({ length: 10 }, (_, i) => ({
      heroId: i + 1, teamId: i < 5 ? "a" : "b", isRadiant: i < 5, userId: "u" + i,
      kills: i ? 1 : kills, deaths: 1, assists: 0,
    }))),
  };
}
const old = game("old", now - 10 * day, 9);
const next = game("new", now - day, 15);
const match = {
  id: "m", phase: "REGULAR", status: "COMPLETED", week: 4, games: [next],
  homeTeamId: "a", awayTeamId: "b", homeScore: 1, awayScore: 0, winnerTeamId: "a",
  bestOf: 1, forfeit: false, completedAt: new Date(now - 1000),
};

beforeEach(() => {
  vi.resetAllMocks();
  db.match.findMany.mockResolvedValue([match]);
  db.match.findFirst.mockResolvedValue(null);
  db.draft.findUnique.mockResolvedValue(null);
  db.game.findFirst.mockResolvedValue(null);
  db.game.findMany.mockResolvedValue([{ id: "new" }, { id: "tie" }]);
  db.teamMember.count.mockResolvedValue(10);
  reads.entered.mockResolvedValue(false);
  reads.career.mockResolvedValue([next, old]);
  reads.signals.mockResolvedValue({ publicGameRevision: "legacy" });
});

describe("personal award notices", () => {
  it("does no work for disabled features", async () => {
    expect(await awardNotices(ctx("kickoff"))).toEqual([]);
    for (const read of [...Object.values(reads), ...Object.values(db).flatMap(m => Object.values(m))]) {
      expect(read).not.toHaveBeenCalled();
    }
  });

  it("uses trusted career lines, skips a tie and awards each badge only once", async () => {
    const tie = game("tie", now - 1000, 15);
    reads.career.mockResolvedValue([{ ...tie, players: "[]" }, tie, next, old]);
    const items = await awardNotices(ctx("mvp", "personalBest", "achievement"));
    expect(items.filter(i => i.kind === "mvp").map(i => i.key)).toEqual(["mvp:new", "mvp:tie"]);
    expect(items.filter(i => i.kind === "personalBest")).toMatchObject([{
      at: now - day, href: "/matches/m#game-new", detail: "15 in a game, up from 9",
    }]);
    expect(items.filter(i => i.kind === "achievement")).toMatchObject([{
      key: "achievement:new", detail: expect.stringContaining("Killing spree"),
    }]);
    expect(JSON.stringify(items)).not.toContain("Match MVP ·");
    reads.career.mockResolvedValue([next]);
    expect(await awardNotices(ctx("personalBest"))).toEqual([]);
  });

  it("doesn't load careers on quiet weeks and credits a milestone on the game that crossed it", async () => {
    db.game.findMany.mockResolvedValueOnce([]);
    expect(await awardNotices(ctx("achievement"))).toEqual([]);
    expect(reads.career).not.toHaveBeenCalled();
    reads.career.mockResolvedValue([
      game("new", now - day, 10),
      ...Array.from({ length: 9 }, (_, i) => game("previous" + i, now - (i + 8) * day, 10)),
    ]);
    expect(await awardNotices(ctx("achievement"))).toMatchObject([{
      detail: "Veteran · Centurion", at: now - day, href: "/matches/m#game-new",
    }]);
  });

  it("links to the exact approved clip without its potentially spoiling title", async () => {
    db.highlight.findMany.mockResolvedValue([{ id: "abc", updatedAt: new Date(now), title: "The winner!" }]);
    const result = await awardNotices({ ...ctx("highlight"), season: null });
    expect(db.highlight.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { playerId: "u0", status: "APPROVED", updatedAt: { gte: new Date(now - 7 * day), lte: new Date(now) } },
    }));
    expect(result).toMatchObject([{ href: "/highlights?clip=abc", at: now }]);
    expect(JSON.stringify(result)).not.toContain("winner");
  });

  it("needs a finished season and a trusted appearance for Wrapped", async () => {
    expect(await awardNotices(ctx("wrapped"))).toEqual([]);
    const wrapped = { ...ctx("wrapped"), season: { ...season, status: "COMPLETE" } };
    db.match.findFirst.mockResolvedValue(match);
    db.game.findMany.mockResolvedValueOnce([{ id: "unknown" }]);
    expect(await awardNotices(wrapped)).toEqual([]);
    expect(await awardNotices(wrapped)).toMatchObject([{ at: now - 1000, href: "/players/u0/wrapped?season=s" }]);
    expect(await awardNotices({ ...wrapped, now: now + 8 * day })).toEqual([]);
  });

  it("records top-five entries, not every time a leader stays there, and invalidates corrections", async () => {
    reads.signals.mockResolvedValue({ publicGameRevision: "a" });
    db.game.findMany.mockResolvedValue([old, next]);
    expect(await awardNotices(ctx("leaderboard"))).toEqual([]);
    expect(await awardNotices(ctx("leaderboard"))).toEqual([]);
    expect(db.game.findMany).toHaveBeenCalledTimes(1);
    reads.signals.mockResolvedValue({ publicGameRevision: "b" });
    db.game.findMany.mockResolvedValue([next]);
    const ranked = rankByCell(buildLeaderTable([{
      radiantWin: true, lines: trustedGamePlayers(decodeGamePlayers(next.players)),
    }]).rows, row => row.cells.impact);
    for (const { row, rank } of ranked) {
      const result = await awardNotices({ ...ctx("leaderboard"), userId: row.id });
      expect(result.length).toBe(rank <= 5 ? 1 : 0);
      if (result.length) expect(result[0]).toMatchObject({ at: now - day, href: "/leaders?season=s&stat=impact#rankings" });
    }
    expect(db.game.findMany).toHaveBeenCalledTimes(2);
  });

  it("waits for a publishable slate, credits the team at import and respects fantasy ties", async () => {
    const both = ctx("weeklyHonors", "fantasyWin");
    reads.entered.mockResolvedValue(true);
    db.match.findMany.mockResolvedValue([{ ...match, homeScore: 2 }]);
    expect(await awardNotices(both)).toEqual([]);
    expect(db.fantasyRoster.findMany).not.toHaveBeenCalled();
    db.match.findMany.mockResolvedValue([match]);
    db.fantasyRoster.findMany.mockResolvedValue(["u0", "manager"].map(userId => ({
      userId, picks: [0, 1, 2, 3, 4].map(i => ({ userId: "u" + i })),
    })));
    expect(await awardNotices(both)).toMatchObject([
      { kind: "weeklyHonors", title: "You won both weekly honors", at: now - 1000, href: "/seasons/s/weeks/4#honors" },
      { kind: "fantasyWin", title: "You tied for first in Week 4 fantasy" },
    ]);
    expect(await awardNotices({ ...ctx("weeklyHonors"), userId: "u1" })).toMatchObject([{ title: "You played for Team of the Week" }]);
    expect(await awardNotices({ ...ctx("weeklyHonors"), userId: "u5" })).toEqual([]);
  });

  it("checks the real standings for a clinch before the bracket exists", async () => {
    db.teamMember.findUnique.mockResolvedValue({ teamId: "a", team: { withdrawn: false, name: "One" } });
    db.team.findMany.mockResolvedValue(["a", "b", "c", "d", "e"].map(id => ({ id, withdrawn: false, groupKey: null })));
    reads.matches.mockResolvedValue([match]);
    expect(await awardNotices(ctx("playoffs"))).toMatchObject([{ key: "playoffs:a", href: "/schedule#standings" }]);
    reads.matches.mockResolvedValue([{ ...match, status: "SCHEDULED", completedAt: null }]);
    expect(await awardNotices(ctx("playoffs"))).toEqual([]);
  });

  it("uses the actual bracket after seeding and never notifies withdrawn teams", async () => {
    const playoffs = { ...ctx("playoffs"), season: { ...season, status: "PLAYOFFS" } };
    db.teamMember.findUnique.mockResolvedValue({ teamId: "a", team: { withdrawn: false, name: "One" } });
    reads.matches.mockResolvedValue([match]);
    expect(await awardNotices(playoffs)).toEqual([]);
    reads.matches.mockResolvedValue([{ ...match, phase: "PLAYOFF", createdAt: new Date(now - day) }]);
    expect(await awardNotices(playoffs)).toMatchObject([{ key: "playoffs:a", href: "/schedule#playoff-bracket" }]);
    db.teamMember.findUnique.mockResolvedValue({ teamId: "a", team: { withdrawn: true } });
    expect(await awardNotices(playoffs)).toEqual([]);
  });
});

describe("missing side-game entries", () => {
  it("checks the durable lock and actual imports and never asks for a second five", async () => {
    const fantasy = ctx("fantasyLock");
    expect(await awardNotices(fantasy)).toMatchObject([{ action: true, href: "/fantasy#lineup" }]);
    expect(await awardNotices({ ...fantasy, season: { ...season, fantasyLockedAt: new Date(now) } })).toEqual([]);
    reads.entered.mockResolvedValueOnce(true);
    expect(await awardNotices(fantasy)).toEqual([]);
    db.game.findFirst.mockResolvedValue({ id: "g" });
    expect(await awardNotices(fantasy)).toEqual([]);
  });

  it("requires an open draft phase and a missing pick with a future lock in the next day", async () => {
    const picks = ctx("picksLock");
    expect(await awardNotices({ ...picks, season: { ...season, status: "DRAFT" } })).toEqual([]);
    expect(db.match.findFirst).not.toHaveBeenCalled();
    db.match.findFirst.mockResolvedValue({ id: "m", scheduledAt: new Date(now + 1000), createdAt: new Date(now - 2 * day) });
    expect(await awardNotices(picks)).toMatchObject([{ action: true, href: "/pickem#pick-m", time: now + 1000 }]);
    expect(db.match.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: {
      seasonId: "s", status: { notIn: ["COMPLETED", "LIVE"] },
      OR: [{ scheduledAt: null }, { scheduledAt: { gt: new Date(now) } }],
      scheduledAt: { lte: new Date(now + day) }, predictions: { none: { userId: "u0" } },
    } }));
  });
});
