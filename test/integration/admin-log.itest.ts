/**
 * The audit log and the season export — the two safety nets that answer
 * "what did I press?" and "is the data still anywhere?".
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
  updateTag: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({
  // Staff actions ask requireStaff; here it is the same mock as requireAdmin.
  get requireStaff(): unknown { return (this as unknown as { requireAdmin: unknown }).requireAdmin; },
  requireAdmin: vi.fn(async () => ({ id: "admin1", name: "Boss" })),
  requireUser: vi.fn(),
  getSessionUser: vi.fn(async () => ({ id: "admin1", name: "Boss" })),
}));
vi.mock("@/lib/discord", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/discord")>()),
  getWebhookUrl: vi.fn(async () => ""),
  sendDiscordMessage: vi.fn(async () => true),
}));

import { prisma } from "@/lib/prisma";
import { logAdminAction, recentAdminActions } from "@/lib/admin-log";
import { removeCaptain } from "@/app/actions/admin-captains-draft";
import { assignStandin, removeStandin } from "@/app/actions/admin-roster";
import {
  generateSchedule,
  recordResult,
  removeGame,
  setMatchTime,
  setWeekNight,
} from "@/app/actions/admin-schedule-results";
import { SEASON_STATUS } from "@/lib/constants";
import type { ActionResult } from "@/lib/action-result";
import {
  addGameToMatch,
  generateRegularSchedule,
  makeSeason,
  makeTeam,
  makeUser,
  resetDb,
  scheduleClaim,
} from "./factories";

const fd = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.append(k, v);
  return f;
};
const empty: ActionResult = {};

beforeEach(resetDb);

describe("logAdminAction", () => {
  it("records the actor from the session without being passed one", async () => {
    await logAdminAction({ action: "testThing", summary: "did a thing" });
    const [row] = await recentAdminActions(5);
    expect(row.actorName).toBe("Boss");
    expect(row.actorId).toBe("admin1");
    expect(row.action).toBe("testThing");
  });

  it("can preserve the actor across a break-glass session revocation", async () => {
    await logAdminAction({
      action: "revokeAllSessions",
      summary: "revoked sessions",
      actor: { id: "admin-before-revoke", name: "Safety Admin" },
    });
    const [row] = await recentAdminActions(1);
    expect(row.actorId).toBe("admin-before-revoke");
    expect(row.actorName).toBe("Safety Admin");
  });

  // Rule 1: a missing log line is a far smaller problem than a mutation that
  // fails halfway because its logging threw.
  it("never throws, even when the write fails", async () => {
    const spy = vi
      .spyOn(prisma.adminAction, "create")
      .mockRejectedValueOnce(new Error("db gone"));
    await expect(
      logAdminAction({ action: "x", summary: "y" }),
    ).resolves.toBeUndefined();
    spy.mockRestore();
  });

  it("returns newest first", async () => {
    await logAdminAction({ action: "first", summary: "1" });
    await logAdminAction({ action: "second", summary: "2" });
    const rows = await recentAdminActions(5);
    expect(rows[0].action).toBe("second");
  });

  it("truncates a runaway summary rather than refusing to log", async () => {
    await logAdminAction({ action: "big", summary: "x".repeat(2000) });
    const [row] = await recentAdminActions(1);
    expect(row.summary.length).toBeLessThanOrEqual(500);
  });
});

describe("destructive actions leave a trail", () => {
  async function seasonWithSchedule() {
    const season = await makeSeason({ status: SEASON_STATUS.DRAFT });
    for (let i = 0; i < 4; i++)
      await makeTeam(season.id, `Team ${i + 1}`, i + 1);
    await prisma.draft.create({
      data: { seasonId: season.id, status: "COMPLETE" },
    });
    const matches = await generateRegularSchedule(season.id);
    return { season, matches };
  }

  it("generateSchedule records the collateral it cleared", async () => {
    const { season, matches } = await seasonWithSchedule();
    const player = await makeUser("RSVP");
    await prisma.matchAvailability.create({
      data: { matchId: matches[0].id, userId: player.id, status: "IN" },
    });

    await generateSchedule(
      empty,
      fd({
        firstNight: "2026-10-07T20:00",
        firstNightTs: String(Date.now() + 7 * 864e5),
        ...(await scheduleClaim(season.id)),
      }),
    );

    const [row] = await recentAdminActions(1);
    expect(row.action).toBe("generateSchedule");
    expect(row.summary).toMatch(/1 check-in/);
    expect(row.seasonId).toBe(season.id);
  });

  it("removeCaptain records that it cleared the whole schedule", async () => {
    const { season } = await seasonWithSchedule();
    await prisma.draft.delete({ where: { seasonId: season.id } });
    await prisma.season.update({
      where: { id: season.id },
      data: { status: SEASON_STATUS.SIGNUPS },
    });
    const doomed = await prisma.team.findFirstOrThrow({
      where: { seasonId: season.id },
    });

    await removeCaptain(
      empty,
      fd({ teamId: doomed.id, expectedActiveSeasonId: season.id }),
    );

    const [row] = await recentAdminActions(1);
    expect(row.action).toBe("removeCaptain");
    expect(row.summary).toMatch(/whole schedule was cleared/i);
  });

  // The record of a deletion has to OUTLIVE the thing deleted — AdminAction
  // deliberately has no FK to Season, or the cascade would erase the one line
  // explaining where the season went.
  it("a deletion record survives the season it describes", async () => {
    const season = await makeSeason({ status: SEASON_STATUS.COMPLETE });
    await logAdminAction({
      action: "deleteSeason",
      summary: `PERMANENTLY DELETED season "${season.name}"`,
      seasonId: season.id,
    });
    await prisma.season.delete({ where: { id: season.id } });

    const [row] = await recentAdminActions(1);
    expect(row.action).toBe("deleteSeason");
    expect(row.seasonId).toBe(season.id);
  });
});

describe("the activity card's copy is honest about results and week moves", () => {
  // page.tsx's empty state says "Season, draft, schedule, playoff and result
  // changes are logged here" — but recordResult (a manual score that can
  // override an auto-import) and setWeekNight (retimes a whole week, wipes
  // RSVPs and open proposals) left no line, while the repair paths around
  // them did. setMatchTime is logged too (it resets that match's check-ins
  // and proposals); its test is below.
  async function seasonWithSchedule() {
    const season = await makeSeason({ status: SEASON_STATUS.REGULAR_SEASON });
    for (let i = 0; i < 4; i++)
      await makeTeam(season.id, `Team ${i + 1}`, i + 1);
    const matches = await generateRegularSchedule(season.id);
    return { season, matches };
  }

  it("recordResult leaves a line naming the teams and score", async () => {
    const { season, matches } = await seasonWithSchedule();
    const target = matches[0];

    const res = await recordResult(
      empty,
      fd({ matchId: target.id, homeScore: "2", awayScore: "0" }),
    );
    expect(res).not.toHaveProperty("error");

    const [row] = await recentAdminActions(1);
    expect(row.action).toBe("recordResult");
    expect(row.summary).toMatch(/2–0/);
    expect(row.summary).toMatch(/week 1/i);
    expect(row.seasonId).toBe(season.id);
  });

  it("setWeekNight leaves a line with the counts, never a formatted datetime", async () => {
    const { season, matches } = await seasonWithSchedule();
    const week = matches[0].week;
    const night = new Date(Date.now() + 3 * 864e5);

    const res = await setWeekNight(
      empty,
      fd({
        expectedActiveSeasonId: season.id,
        week: String(week),
        night: night.toISOString(),
        nightTs: String(night.getTime()),
      }),
    );
    expect(res).not.toHaveProperty("error");

    const [row] = await recentAdminActions(1);
    expect(row.action).toBe("setWeekNight");
    expect(row.summary).toMatch(/Moved week 1/);
    expect(row.summary).toMatch(/cleared 0 check-in/);
    // The server-TZ rule: counts only, no formatted datetime.
    expect(row.summary).not.toMatch(/\d{1,2}:\d{2}/);
    expect(row.seasonId).toBe(season.id);
  });
});

describe("log lines name the fixture, never an internal id", () => {
  // The log has no foreign keys on purpose (a row must outlive what it
  // describes), so "kickoff for match cm9…" could never be read back. The
  // names are written in at the time instead.
  async function namedSchedule() {
    const season = await makeSeason({ status: SEASON_STATUS.REGULAR_SEASON });
    await makeTeam(season.id, "Alpha", 1);
    await makeTeam(season.id, "Bravo", 2);
    const [match] = await generateRegularSchedule(season.id);
    const teams = await prisma.team.findMany({ where: { seasonId: season.id } });
    const name = (id: string) => teams.find((t) => t.id === id)!.name;
    return {
      season,
      match,
      label: `Week 1: ${name(match.homeTeamId)} vs ${name(match.awayTeamId)}`,
    };
  }

  it("setMatchTime", async () => {
    const { season, match, label } = await namedSchedule();
    const when = new Date(Date.now() + 3 * 864e5);
    const res = await setMatchTime(
      empty,
      fd({
        expectedActiveSeasonId: season.id,
        matchId: match.id,
        scheduledAt: when.toISOString(),
        scheduledAtTs: String(when.getTime()),
      }),
    );
    expect(res).not.toHaveProperty("error");

    const [row] = await recentAdminActions(1);
    expect(row.action).toBe("setMatchTime");
    expect(row.summary).toContain(`Set the kickoff for ${label}`);
    expect(row.summary).not.toContain(match.id);
  });

  it("assignStandin and removeStandin", async () => {
    const { season, match, label } = await namedSchedule();
    const home = await prisma.team.findUniqueOrThrow({
      where: { id: match.homeTeamId },
    });
    const covered = await makeUser("Covered Carl");
    await prisma.teamMember.create({
      data: { seasonId: season.id, teamId: home.id, userId: covered.id, price: 1 },
    });
    // A signup level with the standin's: within the standin MMR rule, so the
    // line is the plain booking (an over-the-rule one says so; standins.itest).
    await prisma.registration.create({
      data: { seasonId: season.id, userId: covered.id, mmr: 3000 },
    });
    const sub = await makeUser("Standin Sam");
    await prisma.registration.create({
      data: {
        seasonId: season.id,
        userId: sub.id,
        type: "STANDIN",
        status: "ACTIVE",
        mmr: 3000,
      },
    });

    const assigned = await assignStandin(
      empty,
      fd({ matchId: match.id, standinUserId: sub.id, replacingUserId: covered.id }),
    );
    expect(assigned).not.toHaveProperty("error");
    const [assignRow] = await recentAdminActions(1);
    expect(assignRow.action).toBe("assignStandin");
    expect(assignRow.summary).toBe(
      `Assigned Standin Sam to cover Covered Carl for ${home.name} in ${label}`,
    );
    // Filed under the match's season, not as season-independent work.
    expect(assignRow.seasonId).toBe(season.id);

    const assignment = await prisma.standinAssignment.findFirstOrThrow({
      where: { matchId: match.id },
    });
    const removed = await removeStandin(
      empty,
      fd({ assignmentId: assignment.id }),
    );
    expect(removed).not.toHaveProperty("error");
    const [removeRow] = await recentAdminActions(1);
    expect(removeRow.action).toBe("removeStandin");
    expect(removeRow.summary).toBe(
      `Removed Standin Sam's cover for ${home.name} in ${label}`,
    );
    expect(removeRow.summary).not.toContain(assignment.id);
    expect(removeRow.seasonId).toBe(season.id);
  });

  it("removeGame", async () => {
    const { match, label } = await namedSchedule();
    const game = await addGameToMatch(match.id, "888001", match.homeTeamId);

    const res = await removeGame(empty, fd({ gameId: game.id }));
    expect(res?.error).toBeUndefined();

    const [row] = await recentAdminActions(1);
    expect(row.action).toBe("removeGame");
    expect(row.summary).toContain(`Removed Dota game 888001 from ${label}`);
    expect(row.summary).not.toContain(match.id);
  });
});
