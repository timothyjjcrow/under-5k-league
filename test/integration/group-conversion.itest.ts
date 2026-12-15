import { describe, expect, it, vi } from "vitest";
import type { Season } from "@prisma/client";
import { convertToGroups, saveDoubleEliminationSettings } from "@/app/actions/admin-group-conversion";
import { DEFAULT_DOUBLE_SETTINGS } from "@/lib/double-elimination";
import { groupConversionPlans } from "@/lib/group-conversion";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { prisma } from "@/lib/prisma";
import { roundNight } from "@/lib/schedule";
import { formatToken } from "@/lib/season-builder";
import { serializeFormatConfig } from "@/lib/season-format";
import { weekReminderKey } from "@/lib/settings";
import { zonedDatetimeLocalToEpoch } from "@/lib/zoned-time";
import { generateRegularSchedule, makeSeason, makeTeam, makeUser } from "./factories";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), updateTag: vi.fn() }));
vi.mock("@/lib/auth", () => ({
  requireAdmin: vi.fn(async () => ({ id: "admin", name: "Admin" })),
  getSessionUser: vi.fn(async () => ({ id: "admin", name: "Admin" })),
}));

function form(season: Season, claim = "") {
  const fd = new FormData();
  fd.set("expectedActiveSeasonId", season.id);
  fd.set("expectedSeasonUpdatedAt", season.updatedAt.toISOString());
  fd.set("expectedFormat", formatToken(season.formatConfig));
  fd.set("conversionClaim", claim);
  fd.set("confirmationName", season.name);
  fd.set("doubleElimination", JSON.stringify(DEFAULT_DOUBLE_SETTINGS));
  return fd;
}

const firstNight = new Date(zonedDatetimeLocalToEpoch("2036-12-13T21:00", LEAGUE_CONFIG.timeZone)!);
async function table() {
  const season = await makeSeason({ status: "REGULAR_SEASON", firstMatchNight: firstNight, regularBestOf: 2 });
  const teams = [];
  for (let i = 1; i <= 8; i++) teams.push(await makeTeam(season.id, `Team ${i}`, i));
  await generateRegularSchedule(season.id);
  for (let week = 1; week <= 7; week++) {
    await prisma.match.updateMany({
      where: { seasonId: season.id, week }, data: { scheduledAt: roundNight(firstNight, week, []) },
    });
  }
  const fixtures = await prisma.match.findMany({ where: { seasonId: season.id }, include: { _count: true } });
  const plans = groupConversionPlans(season, teams, fixtures, Date.now());
  expect(plans).toHaveLength(6);
  expect(new Set(plans.map(p => p.claim)).size).toBe(6);
  const plan = plans[1];
  const fd = form(season, plan.claim);
  return { season, teams, fixtures, plan, fd };
}

describe("convert a published table to two groups", () => {
  it("keeps Week 1, all 12 surviving IDs, predictions and unchanged kickoffs, with exactly three matches per team", async () => {
    const { season, fixtures, plan, fd } = await table();
    const opener = fixtures.find(m => m.week === 1)!;
    const matchId = opener.id;
    const teamId = opener.homeTeamId;
    const { id: userId } = await makeUser("Standin");
    await prisma.standinAssignment.create({ data: { matchId, teamId, standinUserId: userId } });
    await prisma.matchAvailability.create({ data: { matchId, userId, status: "IN" } });
    await prisma.rescheduleRequest.create({ data: { matchId, proposedById: userId, proposedTime: firstNight } });
    const moved = fixtures.find(m => m.id === plan.moves[0].id)!;
    for (const m of [opener, moved]) {
      await prisma.prediction.create({ data: { userId, matchId: m.id, pickedTeamId: m.homeTeamId } });
    }
    for (const week of [1, 2]) {
      await prisma.setting.create({ data: { key: weekReminderKey(season.id, week, firstNight.getTime()), value: "sent" } });
    }
    const loadOpening = () => prisma.match.findMany({
      where: { week: 1 }, orderBy: { id: "asc" },
      include: { availability: true, standins: true, predictions: true, reschedules: true },
    });
    const before = await loadOpening();
    expect((await convertToGroups(null, fd))?.message).toMatch(/Converted/);
    expect(await loadOpening()).toEqual(before);
    const after = await prisma.match.findMany();
    expect(after).toHaveLength(12);
    for (const week of [1, 2, 3]) {
      const games = after.filter(m => m.week === week);
      expect(games).toHaveLength(4);
      expect(new Set(games.flatMap(m => [m.homeTeamId, m.awayTeamId])).size).toBe(8);
      for (const m of games) {
        const old = fixtures.find(old => old.id === m.id)!;
        expect([m.homeTeamId, m.awayTeamId, m.bestOf]).toEqual([old.homeTeamId, old.awayTeamId, old.bestOf]);
        expect(plan.groupA.includes(m.homeTeamId)).toBe(plan.groupA.includes(m.awayTeamId));
        expect(m.scheduleRevision).toBe(old.week === week ? 0 : 1);
        expect(m.scheduledAt).toEqual(roundNight(firstNight, week, []));
      }
    }
    const teams = await prisma.team.findMany();
    for (const t of teams) expect(t.groupKey).toBe(plan.groupA.includes(t.id) ? "A" : "B");
    expect(await prisma.prediction.count()).toBe(2);
    expect(await prisma.setting.count({ where: { key: { startsWith: `weekReminder:${season.id}:` } } })).toBe(1);
    expect(await prisma.setting.findUnique({ where: { key: weekReminderKey(season.id, 1, firstNight.getTime()) } })).not.toBeNull();
    expect((await prisma.season.findUniqueOrThrow({ where: { id: season.id } })).formatConfig).toBe(
      serializeFormatConfig({ groups: 2, meet: 1, playoffs: 8, doubleElimination: DEFAULT_DOUBLE_SETTINGS }),
    );
    expect(await prisma.adminAction.count({ where: { action: "convertToGroups" } })).toBe(1);
    expect(await prisma.leagueAnnouncement.count()).toBe(0);
    expect((await convertToGroups(null, fd))?.error).toBeTruthy();
  });

  it("refuses new picks on a removed match and new standin offers on a move", async () => {
    const { plan, fd } = await table();
    const { id: userId } = await makeUser("Player");
    const m = await prisma.match.findUniqueOrThrow({ where: { id: plan.removed[0] } });
    const pick = await prisma.prediction.create({ data: { matchId: m.id, userId, pickedTeamId: m.homeTeamId } });
    expect((await convertToGroups(null, fd))?.error).toMatch(/activity/);
    expect(await prisma.prediction.count()).toBe(1);
    await prisma.prediction.delete({ where: { id: pick.id } });
    const move = await prisma.match.findUniqueOrThrow({ where: { id: plan.moves[0].id } });
    await prisma.standinOffer.create({ data: { matchId: move.id, teamId: move.homeTeamId, userId } });
    expect((await convertToGroups(null, fd))?.error).toBeTruthy();
    expect(await prisma.standinOffer.count()).toBe(1);
    expect(await prisma.match.count()).toBe(28);
    expect(await prisma.team.count({ where: { groupKey: null } })).toBe(8);
    expect(await prisma.adminAction.count()).toBe(0);
  });

  it("needs a fresh explicit confirmation for lost activity and clears only obsolete records", async () => {
    const { season, teams, fixtures, plan } = await table();
    const { id: userId } = await makeUser("Voter");
    await prisma.prediction.createMany({ data: fixtures.map(m => ({
      userId, matchId: m.id, pickedTeamId: m.homeTeamId,
    })) });
    const preview = async () => groupConversionPlans(season, teams, await prisma.match.findMany({
      where: { seasonId: season.id }, include: { _count: true },
    }), Date.now())[1];
    const earlier = await preview();
    expect(earlier.picks).toBe(16);
    expect((await convertToGroups(null, form(season, earlier.claim)))?.error).toMatch(/confirm/);
    const stale = form(season, earlier.claim);
    stale.set("clearActivity", "yes");
    await prisma.matchAvailability.createMany({ data: fixtures.map(m => ({
      userId, matchId: m.id, status: "IN",
    })) });
    expect((await convertToGroups(null, stale))?.error).toMatch(/changed/);
    expect(await prisma.matchAvailability.count()).toBe(28);
    const draw = await preview();
    expect(draw.checkins).toBe(16 + draw.moves.length);
    const reviewed = form(season, draw.claim);
    reviewed.set("clearActivity", "yes");
    expect((await convertToGroups(null, reviewed))?.message).toMatch(/Cleared 16 picks/);
    const remaining = await prisma.match.findMany({ include: { predictions: true, availability: true } });
    expect(remaining).toHaveLength(12);
    for (const m of remaining) {
      expect(plan.removed).not.toContain(m.id);
      expect(m.predictions).toHaveLength(1);
      expect(m.availability).toHaveLength(m.scheduleRevision === 0 ? 1 : 0);
    }
  });

  it("rolls back a staged conversion if a new kickoff collides with a scrim", async () => {
    const { season, teams, plan, fd } = await table();
    const move = plan.moves[0];
    const match = await prisma.match.findUniqueOrThrow({ where: { id: move.id } });
    await prisma.scrim.create({ data: {
      seasonId: season.id, scheduledAt: move.scheduledAt, status: "SCHEDULED",
      hostTeamId: match.homeTeamId, opponentTeamId: match.awayTeamId, createdById: teams[0].captainId,
    } });
    expect((await convertToGroups(null, fd))?.error).toMatch(/scrim/);
    expect(await prisma.match.count()).toBe(28);
    expect(await prisma.match.count({ where: { scheduleRevision: 0 } })).toBe(28);
    expect((await prisma.season.findUniqueOrThrow({ where: { id: season.id } })).formatConfig).toBeNull();
  });

  it("rejects forged settings, stale plans, missing confirmation and started fixtures", async () => {
    const { season, plan, fixtures, fd } = await table();
    for (const [key, value] of [
      ["confirmationName", ""], ["expectedActiveSeasonId", "another"], ["conversionClaim", "fake"],
      ["doubleElimination", "{}"], ["doubleElimination", JSON.stringify({ ...DEFAULT_DOUBLE_SETTINGS, earlyTime: "20:00" })],
    ]) {
      const bad = form(season, plan.claim);
      bad.set(key, value);
      expect((await convertToGroups(null, bad))?.error).toBeTruthy();
    }
    await prisma.match.update({ where: { id: fixtures[0].id }, data: { status: "LIVE" } });
    expect((await convertToGroups(null, fd))?.error).toBeTruthy();
    expect(await prisma.match.count()).toBe(28);
    expect(await prisma.adminAction.count()).toBe(0);
  });

  it("changes only playoff settings after results and locks when a tiebreaker exists", async () => {
    const { season, fd } = await table();
    expect((await convertToGroups(null, fd))?.error).toBeUndefined();
    const load = () => prisma.season.findUniqueOrThrow({ where: { id: season.id } });
    const m = await prisma.match.findFirstOrThrow();
    await prisma.match.update({
      where: { id: m.id }, data: { status: "COMPLETED", homeScore: 2, winnerTeamId: m.homeTeamId },
    });
    const before = await prisma.match.findMany({ orderBy: { id: "asc" } });
    const edit = form(await load());
    const settings = { reset: false, compact: false, earlyTime: "15:30", tiebreakWeek: true };
    edit.set("doubleElimination", JSON.stringify(settings));
    expect((await saveDoubleEliminationSettings(null, edit))?.message).toMatch(/Saved/);
    expect((await load()).formatConfig).toBe(serializeFormatConfig({
      groups: 2, meet: 1, playoffs: 8, doubleElimination: settings,
    }));
    expect(await prisma.match.findMany({ orderBy: { id: "asc" } })).toEqual(before);
    expect((await saveDoubleEliminationSettings(null, edit))?.error).toBeTruthy();
    await prisma.match.create({ data: {
      seasonId: season.id, phase: "TIEBREAKER", week: 4, homeTeamId: m.homeTeamId, awayTeamId: m.awayTeamId,
    } });
    expect((await saveDoubleEliminationSettings(null, form(await load())))?.error).toMatch(/tiebreaker/);
  });
});
