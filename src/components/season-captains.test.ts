import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { CareerRow, CareerView } from "@/lib/career-data";
import { careerStats } from "@/lib/career-stats";
import type { ProfileSeasonRow } from "@/lib/profile-seasons";
import { rivalPeers } from "@/lib/rivalries";
import { seasonCaptains } from "@/lib/season-captains";
import { SeasonCaptains } from "./season-captains";

const findMany = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ prisma: { team: { findMany } } }));

const player = { id: "me", name: "Player", avatarUrl: null };
const captain = { id: "lead", name: "Current", avatar: null };
const earlier = { id: "before", name: "Previous", avatar: null };
const played = (teamId: string, seasonId = "s1", games = 1): ProfileSeasonRow => ({
  key: teamId, teamId, seasonId, games, teamName: "Team " + teamId, seasonName: seasonId,
  role: null, champion: false, stoodIn: 0, series: null,
});
const team = (id: string, seasonId = "s1") => ({ id, seasonId, captain, rosterTenures: [] });
const original = {
  teamId: "A", seasonId: "s1", endReason: null, isCaptainAtJoin: true, user: earlier,
};
function game(time: number, together: boolean, seasonId = "s1"): CareerRow {
  const stat = { userId: player.id, isRadiant: false };
  return {
    game: { id: "g" + time, matchId: "m" + time, startTime: time, match: { seasonId } },
    stat, parsed: [stat, { userId: captain.id, isRadiant: !together }], won: together,
  } as CareerRow;
}
const base: CareerView = {
  player, seasonId: null, teams: [played("A")], games: [], label: "Career",
  stats: careerStats([]), badges: [], bests: [], titles: 0,
};

describe("public team captains", () => {
  it("keeps the listed captain and earlier designation once, excluding a voided or unrelated designation", () => {
    const [listed, former] = seasonCaptains(base, [], [{
      ...team("A"), rosterTenures: [
        original, original, { ...original, user: captain },
        { ...original, user: null }, { ...original, isCaptainAtJoin: null },
      ],
    }]);
    expect(listed.captain).toEqual(captain);
    expect(listed.teams.map(t => t.earlier)).toEqual([false]);
    expect(former.captain).toEqual(earlier);
    expect(former.teams.map(t => t.earlier)).toEqual([true]);
    for (const tenure of [
      { ...original, endReason: "PRE_DRAFT_CAPTAIN_CHANGED" },
      { ...original, endReason: "DRAFT_ABORT" },
      { ...original, teamId: "other" },
      { ...original, seasonId: "other" },
      { ...original, isCaptainAtJoin: null },
    ]) {
      expect(seasonCaptains(base, [], [{ ...team("A"), rosterTenures: [tenure] }])).toHaveLength(1);
    }
  });

  it("respects season scope, captain self, stand-in appearances and repeated team memberships", () => {
    const teams = [played("A"), played("B", "s2"), played("C", "s1", 0), played("D"), played("E")];
    const source = [
      team("A"), team("B", "s2"), team("C"), { ...team("D"), captain: { ...captain, id: "me" } },
      team("E", "other"),
    ];
    const rows = seasonCaptains({ ...base, teams }, [], source);
    expect(rows.map(r => r.captain.id)).toEqual(["lead"]);
    expect(rows[0].teams.map(t => t.id)).toEqual(["A", "B"]);
    expect(seasonCaptains({ ...base, teams, seasonId: "s2" }, [], source)[0].teams.map(t => t.id)).toEqual(["B"]);
  });

  it("only links a later opposition game when timestamps establish the order", () => {
    const latest = (games: CareerRow[]) => seasonCaptains(
      { ...base, seasonId: "s1", games }, [], [team("A")],
    )[0].laterMeeting;
    expect(latest([game(3, false), game(4, false), game(2, true), game(5, true, "s2")]))
      .toEqual({ gameId: "g4", matchId: "m4" });
    expect(latest([game(2, false), game(4, true)])).toBeNull();
    expect(latest([game(2, false), game(2, true)])).toBeNull();
    expect(latest([game(7, false), game(0, true), game(4, true)])).toBeNull();
    expect(latest([game(7, false)])).toBeNull();
  });

  it("shows actual shared games, public identities, team and season-specific links", async () => {
    const games = [game(5, false), game(4, true), game(3, true)];
    const peers = rivalPeers(games, new Map([[captain.id, captain]]));
    findMany.mockResolvedValueOnce([{ ...team("A"), rosterTenures: [original] }]);
    const html = renderToStaticMarkup(await SeasonCaptains({
      view: { ...base, seasonId: "s1", games }, peers,
    }));
    expect(findMany).toHaveBeenCalledOnce();
    expect(html).toContain("Together · 2 games");
    expect(html).toContain("2W 0L");
    expect(html).toContain("Against · 1 game");
    expect(html).toContain("0W 1L");
    expect(html).toContain("No shared games recorded");
    expect(html).toContain('href="/players/me/rivals?season=s1&amp;peer=lead#meetings"');
    expect(html).not.toContain("peer=before");
    expect(html).toContain('href="/players/before"');
    expect(html).toContain('href="/teams/A"');
    expect(html).toContain('href="/matches/m5#game-g5"');
  });

  it("omits the entire card and query for a roster seat without an appearance", async () => {
    findMany.mockClear();
    expect(await SeasonCaptains({
      view: { ...base, teams: [played("A", "s1", 0)] }, peers: [],
    })).toBeNull();
    expect(findMany).not.toHaveBeenCalled();
  });
});
