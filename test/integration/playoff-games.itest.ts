/**
 * The playoff five and the whole-bracket Pick'em. Both close at the first
 * playoff kickoff, claimed on every series at the write; only PostgreSQL
 * interleaves a rival, so the seam tests at the end run there.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), updateTag: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireUser: vi.fn(), requireAdmin: vi.fn() }));

import { saveBracketAction, savePlayoffFiveAction } from "@/app/actions/playoff-games";
import { requireUser } from "@/lib/auth";
import { MATCH_STATUS, SEASON_STATUS } from "@/lib/constants";
import { loadPlayoffEntries, loadPlayoffMatches, openPlayoffGames } from "@/lib/playoff-games-service";
import { prisma } from "@/lib/prisma";
import { onceAt, setRaceHook } from "@/lib/race-hook";
import { makePlayer, makeSeason, makeTeam, makeUser, ON_POSTGRES, resetDb, sessionFor } from "./factories";

beforeEach(resetDb);
afterEach(() => setRaceHook(null));

const HOUR = 3_600_000;
const form = (fields: Record<string, string | string[]>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) for (const item of [value].flat()) data.append(key, item);
  return data;
};

/** Four teams in two semifinals tomorrow, and a fifth that missed out. */
async function playoffs() {
  const season = await makeSeason({ status: SEASON_STATUS.PLAYOFFS });
  const teams = [];
  for (let i = 0; i < 5; i++) teams.push(await makeTeam(season.id, `T${i}`, i));
  const players: string[] = [];
  for (let i = 0; i < 6; i++) {
    const player = await makePlayer(season.id, `P${i}`, 3000);
    // P5 is on the team that missed the bracket.
    await prisma.teamMember.create({ data: { seasonId: season.id, teamId: teams[i === 5 ? 4 : i % 4].id, userId: player.id, price: 1 } });
    players.push(player.id);
  }
  const [a, b, c, d] = teams.map((team) => team.id);
  const semi = (slot: string, homeTeamId: string, awayTeamId: string) => prisma.match.create({ data: {
    seasonId: season.id, week: 6, phase: "PLAYOFF", bracketSlot: slot, homeTeamId, awayTeamId, scheduledAt: new Date(Date.now() + 24 * HOUR),
  } });
  const semis = [await semi("R0M0", a, d), await semi("R0M1", b, c)];
  const viewer = await makeUser("Viewer");
  vi.mocked(requireUser).mockResolvedValue(sessionFor(viewer));
  const five = (picks = players.slice(0, 5)) => savePlayoffFiveAction({}, form({ expectedSeasonId: season.id, picks }));
  const bracket = (picks: Record<string, string> = { R0M0: a, R0M1: b, R1M0: a }) =>
    saveBracketAction({}, form({ expectedSeasonId: season.id, picks: JSON.stringify(picks) }));
  return { season, a, b, c, d, players, semis, viewer, five, bracket };
}

describe("saving", () => {
  it("keeps one entry a game, and the last save wins", async () => {
    const { a, b, c, players, five, bracket } = await playoffs();
    expect(await five()).toEqual({ message: "Playoff five saved" });
    expect(await five([...players.slice(1, 5), players[0]])).toEqual({ message: "Playoff five saved" });
    expect(await bracket()).toEqual({ message: "Bracket saved" });
    expect(await bracket({ R0M0: a, R0M1: c, R1M0: c, junk: b })).toEqual({ message: "Bracket saved" });
    const rows = await prisma.playoffEntry.findMany({ orderBy: { game: "asc" } });
    expect(rows.map((row) => [row.game, JSON.parse(row.picks)])).toEqual([
      ["BRACKET", { R0M0: a, R0M1: c, R1M0: c }],
      ["FIVE", [...players.slice(1, 5), players[0]]],
    ]);
  });

  it("refuses a half-called bracket, and a winner who can't be there", async () => {
    const { a, b, d, bracket } = await playoffs();
    expect((await bracket({ R0M0: a, R0M1: b }))?.error).toMatch(/every series/);
    expect((await bracket({ R0M0: a, R0M1: b, R1M0: d }))?.error).toMatch(/every series/);
    expect(await prisma.playoffEntry.count()).toBe(0);
  });

  it("takes only players on a team in the bracket", async () => {
    const { players, five } = await playoffs();
    expect((await five([...players.slice(0, 4), players[5]]))?.error).toBeTruthy();
    expect(await prisma.playoffEntry.count()).toBe(0);
  });

  it.each([
    ["a series is live", { status: MATCH_STATUS.LIVE }],
    ["a kickoff has passed", { scheduledAt: new Date(Date.now() - HOUR) }],
    ["a series is finished", { status: MATCH_STATUS.COMPLETED }],
  ])("locks both games once %s", async (_name, data) => {
    const { semis, five, bracket } = await playoffs();
    await prisma.match.update({ where: { id: semis[1].id }, data });
    expect((await five())?.error).toMatch(/locked/);
    expect((await bracket())?.error).toMatch(/locked/);
    expect(await prisma.playoffEntry.count()).toBe(0);
  });

  it("waits for the bracket, and never writes to an archived season", async () => {
    const { season, five } = await playoffs();
    await prisma.season.update({ where: { id: season.id }, data: { status: SEASON_STATUS.REGULAR_SEASON } });
    expect((await five())?.error).toMatch(/when the playoff bracket is set/);
    await prisma.season.update({ where: { id: season.id }, data: { status: SEASON_STATUS.PLAYOFFS, isActive: false } });
    expect((await five())?.error).toMatch(/season is over/);
    expect(await prisma.playoffEntry.count()).toBe(0);
  });
});

describe("reading", () => {
  it("shows only your own entry until the lock, then everyone's", async () => {
    const { season, viewer, bracket } = await playoffs();
    await bracket();
    const other = await makeUser("Other");
    vi.mocked(requireUser).mockResolvedValue(sessionFor(other));
    await bracket();
    const names = async (viewerId: string | null, open: boolean) => {
      const { count, entries } = await loadPlayoffEntries(season.id, "BRACKET", viewerId, open);
      return [count, entries.map((entry) => entry.name).sort()];
    };
    expect(await names(viewer.id, true)).toEqual([2, ["Viewer"]]);
    expect(await names(null, true)).toEqual([2, []]);
    expect(await names(null, false)).toEqual([2, ["Other", "Viewer"]]);
  });

  it("names the games still to enter, until they lock", async () => {
    const { season, viewer, five } = await playoffs();
    const matches = await loadPlayoffMatches(season.id);
    const left = (now: Date) => openPlayoffGames(season.id, viewer.id, matches, now);
    expect(await left(new Date())).toEqual(["BRACKET", "FIVE"]);
    await five();
    expect(await left(new Date())).toEqual(["BRACKET"]);
    expect(await left(new Date(Date.now() + 48 * HOUR))).toEqual([]);
  });
});

describe.skipIf(!ON_POSTGRES)("a rival between the read and the write", () => {
  it.each([["five"], ["bracket"]] as const)("loses the %s to a series that goes live", async (game) => {
    const setup = await playoffs();
    let fired = false;
    setRaceHook(onceAt("playoffGames.save.afterLockRead", async () => {
      await prisma.match.update({ where: { id: setup.semis[1].id }, data: { status: MATCH_STATUS.LIVE } });
      fired = true;
    }));
    expect((await setup[game]())?.error).toBeTruthy();
    expect(fired).toBe(true);
    expect(await prisma.playoffEntry.count()).toBe(0);
  });

  it("refuses when the season leaves the playoffs", async () => {
    const { season, five } = await playoffs();
    let fired = false;
    setRaceHook(onceAt("playoffGames.save.afterLockRead", async () => {
      await prisma.season.update({ where: { id: season.id }, data: { status: SEASON_STATUS.REGULAR_SEASON } });
      fired = true;
    }));
    expect((await five())?.error).toBeTruthy();
    expect(fired).toBe(true);
    expect(await prisma.playoffEntry.count()).toBe(0);
  });
});
