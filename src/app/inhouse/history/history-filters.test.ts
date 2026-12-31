import { afterEach, describe, expect, it, vi } from "vitest";
import { duelWhere, historyFilters, historyHref, ladderReturnHref, lobbyWhere } from "./history-filters";

describe("inhouse history search", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("links back to the original monthly or duel board without passing arbitrary destinations", () => {
    const filters = historyFilters({ player: "a&b", ladder: "month" }, false);
    expect(historyHref("/inhouse/history", filters, 2)).toBe("/inhouse/history?player=a%26b&ladder=month&page=2");
    const past = historyFilters({ player: "a&b", ladder: "month", month: "2026-11" }, false);
    expect(historyHref("/inhouse/history", past)).toBe("/inhouse/history?player=a%26b&ladder=month&month=2026-11");
    expect(ladderReturnHref(past, false)).toBe("/inhouse?ladder=month&month=2026-11&rankPlayer=a%26b#inhouse-ladder-row");
    expect(historyFilters({ player: "a", ladder: "month", month: "nov" }, false).month).toBeUndefined();
    expect(ladderReturnHref(filters, false)).toBe("/inhouse?ladder=month&rankPlayer=a%26b#inhouse-ladder-row");
    expect(ladderReturnHref(filters, true)).toBe("/inhouse?duelist=a%26b#inhouse-1v1-row");
  });

  it.each(["postgres:", "postgresql:", "file:"])("searches 5v5 and both 1v1 sides by name with %s", (provider) => {
    vi.stubEnv("DATABASE_URL", provider + "fixture");
    const filters = { q: "mOoN", mine: false };
    const name = provider === "file:"
      ? { contains: filters.q }
      : { contains: filters.q, mode: "insensitive" };
    expect(lobbyWhere(filters).OR).toEqual([
      { dotaMatchId: filters.q },
      { players: { some: { user: { name } } } },
    ]);
    expect(duelWhere(filters).OR).toEqual([
      { dotaMatchId: filters.q },
      { radiantUser: { name } },
      { direUser: { name } },
    ]);
  });

  it("bounds search terms, ignores repeated keys and never treats visitors as players", () => {
    expect(historyFilters({ mine: "1", q: "   Lee " }, false)).toEqual({ mine: false, q: "Lee" });
    expect(historyFilters({ q: ["a", "b"], mine: ["1", "1"] }, true)).toEqual({ mine: false, q: "" });
    expect(historyFilters({ q: "x".repeat(100) }, true).q).toHaveLength(80);
  });

  it("keeps the viewer restriction when finding games with another player or by match ID", () => {
    const filters = { q: "maya", mine: true };
    const match = lobbyWhere(filters, "viewer");
    expect(match).toMatchObject({
      status: "COMPLETED",
      players: { some: { userId: "viewer" } },
      OR: [
        { dotaMatchId: "maya" },
        { players: { some: { user: { name: { contains: "maya" } } } } },
      ],
    });
    expect(duelWhere(filters, "viewer")).toMatchObject({
      status: "COMPLETED",
      AND: { OR: [{ radiantUserId: "viewer" }, { direUserId: "viewer" }] },
      OR: [
        { dotaMatchId: "maya" },
        { radiantUser: { name: { contains: "maya" } } },
        { direUser: { name: { contains: "maya" } } },
      ],
    });
  });

  it("preserves the search through paging and expansion without disclosing a viewer ID", () => {
    expect(historyHref("/inhouse/history", { q: "a&b", mine: true }, 2, "game#1"))
      .toBe("/inhouse/history?q=a%26b&mine=1&page=2&game=game%231");
    expect(historyHref("/inhouse/history", { q: "", mine: false })).toBe("/inhouse/history");
  });

  it("keeps an exact ladder player separate from a name search and the signed-in viewer", () => {
    const filters = historyFilters({ player: "p", q: "Lee", mine: "1" }, true);
    expect(historyHref("/inhouse/history", filters, 2)).toBe("/inhouse/history?player=p&q=Lee&mine=1&page=2");
    expect(lobbyWhere(filters, "v")).toMatchObject({
      AND: { players: { some: { userId: "p" } } },
      players: { some: { userId: "v" } },
    });
    expect(duelWhere(filters, "v").AND).toEqual(["p", "v"].map(id => ({
      OR: [{ radiantUserId: id }, { direUserId: id }],
    })));
    expect(historyFilters({ player: ["a", "b"] }, true).player).toBeUndefined();
  });
});
