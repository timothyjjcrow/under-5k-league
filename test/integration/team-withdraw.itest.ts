import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

// withdrawTeam is the tool for the most common amateur-league disaster — a
// whole team quitting mid-season. Before it existed the admin hand-typed a
// forfeit score for every remaining fixture, week after week, while the dead
// team stayed in the standings math, pick'em and the reminders, and got
// seeded into the playoff bracket on its banked points.
vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
  updateTag: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({
  // Staff actions ask requireStaff; here it is the same mock as requireAdmin.
  get requireStaff(): unknown { return (this as unknown as { requireAdmin: unknown }).requireAdmin; },
  requireAdmin: vi.fn(async () => ({ id: "test-admin", name: "Test administrator", role: "ADMIN", steamId: "76561198000000000", avatar: null })),
  requireUser: vi.fn(),
  getSessionUser: vi.fn(async () => null),
}));
vi.mock("@/lib/discord", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/discord")>()),
  getWebhookUrl: vi.fn(async () => ""),
  sendDiscordMessage: vi.fn(async () => true),
}));

import { reinstateTeam, withdrawTeam } from "@/app/actions/admin-roster";
import { onceAt, setRaceHook } from "@/lib/race-hook";
import { createPlayoffBracket } from "@/lib/playoff-service";
import { prisma } from "@/lib/prisma";
import { sendDiscordMessage } from "@/lib/discord";
import { resultAnnouncedKey, resultNudgeKey } from "@/lib/settings";
import {
  deliverLeagueAnnouncements,
  enqueueLeagueAnnouncement,
  LEAGUE_ANNOUNCEMENT_STATUS,
} from "@/lib/league-announcement-outbox";
import {
  MATCH_PHASE,
  MATCH_STATUS,
  SCRIM_STATUS,
  SEASON_STATUS,
} from "@/lib/constants";
import {
  generateRegularSchedule,
  makeSeason,
  makeTeam,
  makeUser,
  ON_POSTGRES,
  recordMatch,
} from "./factories";

const mockSend = vi.mocked(sendDiscordMessage);

function fd(fields: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

function teamFd(team: { id: string; seasonId: string }): FormData {
  return fd({
    teamId: team.id,
    expectedActiveSeasonId: team.seasonId,
  });
}

async function midSeason(teamCount = 4) {
  const season = await makeSeason({ status: SEASON_STATUS.REGULAR_SEASON });
  const teams = [];
  for (let i = 0; i < teamCount; i++) {
    teams.push(await makeTeam(season.id, `WD Team ${i}`, i));
  }
  const matches = await generateRegularSchedule(season.id);
  return { season, teams, matches };
}

const WITHDRAW_STATUS_TRIGGER = "test_withdraw_status_claim";
const WITHDRAW_STATUS_FUNCTION = "test_withdraw_status_claim_fn";

function safePgId(value: string): string {
  if (!/^[a-z0-9_-]+$/i.test(value)) {
    throw new Error("test fixture id is not safe for PostgreSQL DDL");
  }
  return value;
}

async function dropWithdrawStatusTrigger() {
  await prisma.$executeRawUnsafe(
    `DROP TRIGGER IF EXISTS "${WITHDRAW_STATUS_TRIGGER}" ON "Team"`,
  );
  await prisma.$executeRawUnsafe(
    `DROP FUNCTION IF EXISTS "${WITHDRAW_STATUS_FUNCTION}"()`,
  );
}

/**
 * Deterministically change one Match inside withdrawTeam's transaction after
 * its open-match read but before its per-match updateMany claim. An AFTER
 * trigger on the preceding Team flag write is a PostgreSQL-only test seam: it
 * avoids timing sleeps and makes the final status predicate independently
 * observable rather than relying on the earlier read filter.
 */
async function installWithdrawStatusTrigger(input: {
  teamId: string;
  matchId: string;
  winnerTeamId: string;
  homeScore: number;
  awayScore: number;
}) {
  const teamId = safePgId(input.teamId);
  const matchId = safePgId(input.matchId);
  const winnerTeamId = safePgId(input.winnerTeamId);
  await dropWithdrawStatusTrigger();
  await prisma.$executeRawUnsafe(`
    CREATE FUNCTION "${WITHDRAW_STATUS_FUNCTION}"() RETURNS trigger
    LANGUAGE plpgsql AS $body$
    BEGIN
      IF NEW."id" = '${teamId}' AND NEW."withdrawn" = TRUE AND OLD."withdrawn" = FALSE THEN
        UPDATE "Match"
        SET "status" = '${MATCH_STATUS.COMPLETED}',
            "forfeit" = FALSE,
            "homeScore" = ${input.homeScore},
            "awayScore" = ${input.awayScore},
            "winnerTeamId" = '${winnerTeamId}'
        WHERE "id" = '${matchId}';
      END IF;
      RETURN NEW;
    END;
    $body$
  `);
  await prisma.$executeRawUnsafe(`
    CREATE TRIGGER "${WITHDRAW_STATUS_TRIGGER}"
    AFTER UPDATE OF "withdrawn" ON "Team"
    FOR EACH ROW EXECUTE FUNCTION "${WITHDRAW_STATUS_FUNCTION}"()
  `);
}

describe("withdrawTeam", () => {
  afterEach(() => setRaceHook(null));

  it("drops a queued result nudge on a fixture it forfeits", async () => {
    const { teams, matches } = await midSeason();
    const quitter = teams[0];
    const doomed = matches.find(
      (m) => m.homeTeamId === quitter.id || m.awayTeamId === quitter.id,
    )!;
    // Queued by the worker, not yet delivered: marker finalized, row pending.
    const key = resultNudgeKey(doomed.id, 0);
    const eventId = randomUUID();
    await prisma.setting.create({
      data: { key, value: `sent:v2:${eventId}:${Date.now()}` },
    });
    const queued = await enqueueLeagueAnnouncement({
      content: "We couldn't find the games — captains: report them",
      dedupeKey: `nudge-source-${doomed.id}`,
      marker: { key, eventId },
    });

    await withdrawTeam(null, teamFd(quitter));

    const send = vi.fn(async () => true);
    await deliverLeagueAnnouncements({ send, limit: 1 });
    expect(send).not.toHaveBeenCalled();
    expect(
      await prisma.leagueAnnouncement.findUniqueOrThrow({
        where: { id: queued.id },
      }),
    ).toMatchObject({
      status: LEAGUE_ANNOUNCEMENT_STATUS.CANCELLED,
      lastErrorCode: "STALE_SOURCE",
    });
  });

  it("forfeits every unplayed fixture to the opponent and flags the team", async () => {
    const { teams, matches } = await midSeason();
    const quitter = teams[0];
    const mine = matches.filter(
      (m) => m.homeTeamId === quitter.id || m.awayTeamId === quitter.id,
    );
    // One match already PLAYED for real — its result must survive untouched.
    const played = mine[0];
    await recordMatch(played.id, 2, 0);
    // A pending proposal on a doomed fixture — nobody should be left waiting
    // on an answer about a match that just got ruled.
    const doomed = mine[1];
    await prisma.rescheduleRequest.create({
      data: {
        matchId: doomed.id,
        proposedById: quitter.captainId,
        proposedTime: new Date(Date.now() + 3600_000),
      },
    });
    const scrims = await Promise.all([
      prisma.scrim.create({
        data: {
          seasonId: quitter.seasonId,
          hostTeamId: quitter.id,
          createdById: quitter.captainId,
          scheduledAt: new Date(Date.now() + 2 * 3600_000),
          status: SCRIM_STATUS.OPEN,
        },
      }),
      prisma.scrim.create({
        data: {
          seasonId: quitter.seasonId,
          hostTeamId: quitter.id,
          opponentTeamId: teams[1].id,
          createdById: quitter.captainId,
          scheduledAt: new Date(Date.now() + 3 * 3600_000),
          status: SCRIM_STATUS.SCHEDULED,
        },
      }),
      prisma.scrim.create({
        data: {
          seasonId: quitter.seasonId,
          hostTeamId: teams[1].id,
          opponentTeamId: quitter.id,
          createdById: teams[1].captainId,
          scheduledAt: new Date(Date.now() - 3600_000),
          status: SCRIM_STATUS.LIVE,
        },
      }),
    ]);
    mockSend.mockClear();

    const res = await withdrawTeam(null, teamFd(quitter));

    expect(res).toMatchObject({
      message: expect.stringMatching(/withdrawn · 2 fixture\(s\) forfeited/),
    });
    // The team is flagged; roster/rows kept.
    expect(
      (await prisma.team.findUniqueOrThrow({ where: { id: quitter.id } }))
        .withdrawn,
    ).toBe(true);
    // Unplayed fixtures: COMPLETED, forfeit, 0-N to the opponent.
    for (const m of mine.slice(1)) {
      const row = await prisma.match.findUniqueOrThrow({ where: { id: m.id } });
      expect(row.status).toBe(MATCH_STATUS.COMPLETED);
      expect(row.forfeit).toBe(true);
      const opponent =
        m.homeTeamId === quitter.id ? m.awayTeamId : m.homeTeamId;
      expect(row.winnerTeamId).toBe(opponent);
      const quitterScore =
        m.homeTeamId === quitter.id ? row.homeScore : row.awayScore;
      const opponentScore =
        m.homeTeamId === quitter.id ? row.awayScore : row.homeScore;
      expect(quitterScore).toBe(0);
      expect(opponentScore).toBe(Math.floor(row.bestOf / 2) + 1);
      expect(
        await prisma.setting.findUnique({
          where: { key: resultAnnouncedKey(m.id) },
        }),
      ).toMatchObject({
        value: expect.stringMatching(/^suppressed:team-withdrawal:/),
      });
    }
    // The real result was never rewritten.
    const kept = await prisma.match.findUniqueOrThrow({
      where: { id: played.id },
    });
    expect(kept.forfeit).toBe(false);
    expect(kept.homeScore).toBe(2);
    expect(
      await prisma.setting.findUnique({
        where: { key: resultAnnouncedKey(played.id) },
      }),
    ).toBeNull();
    // The stranded proposal was cancelled with its fixture.
    expect(
      (
        await prisma.rescheduleRequest.findFirstOrThrow({
          where: { matchId: doomed.id },
        })
      ).status,
    ).toBe("CANCELLED");
    // One broadcast, naming the withdrawal — not N result pings.
    const sent = mockSend.mock.calls.map((c) => String(c[0]));
    expect(sent.some((m) => m.includes("withdrawn from the season"))).toBe(
      true,
    );
    // The record outlives the click.
    const log = await prisma.adminAction.findFirst({
      where: { action: "withdrawTeam" },
      orderBy: { createdAt: "desc" },
    });
    expect(log?.summary).toMatch(/2 remaining fixture\(s\) forfeited/);
    expect(log?.summary).toMatch(/2 unplayed scrim\(s\) cancelled/);
    const scrimStatuses = new Map(
      (
        await prisma.scrim.findMany({
          where: { id: { in: scrims.map((scrim) => scrim.id) } },
          select: { id: true, status: true },
        })
      ).map((scrim) => [scrim.id, scrim.status]),
    );
    expect(scrims.map((scrim) => scrimStatuses.get(scrim.id))).toEqual([
      SCRIM_STATUS.CANCELLED,
      SCRIM_STATUS.CANCELLED,
      SCRIM_STATUS.LIVE,
    ]);
  });

  it("names the forfeited series that were past kickoff, and only those", async () => {
    // A series past its kickoff may have been played with its games still
    // waiting on the import, which the forfeit now refuses: the toast and the
    // log name each one so the admin can check it.
    const { teams, matches } = await midSeason();
    const quitter = teams[0];
    const mine = matches.filter(
      (m) => m.homeTeamId === quitter.id || m.awayTeamId === quitter.id,
    );
    expect(mine).toHaveLength(3);
    const [pastKickoff, live, later] = mine;
    await prisma.match.update({
      where: { id: pastKickoff.id },
      data: { scheduledAt: new Date(Date.now() - 2 * 3600_000) },
    });
    await prisma.match.update({
      where: { id: live.id },
      data: { status: MATCH_STATUS.LIVE },
    });
    await prisma.match.update({
      where: { id: later.id },
      data: { scheduledAt: new Date(Date.now() + 24 * 3600_000) },
    });
    const nameOf = new Map(teams.map((t) => [t.id, t.name]));
    const label = (m: (typeof mine)[number]) =>
      `week ${m.week} v ${nameOf.get(m.homeTeamId === quitter.id ? m.awayTeamId : m.homeTeamId)}`;

    const res = await withdrawTeam(null, teamFd(quitter));

    const message = res?.message ?? "";
    expect(message).toContain(
      `3 fixture(s) forfeited to the opponents · 2 of them were past kickoff with no result yet (${label(pastKickoff)}, ${label(live)}): if one was actually played, fix it in Schedule & results`,
    );
    expect(message).not.toContain(label(later));
    const log = await prisma.adminAction.findFirst({
      where: { action: "withdrawTeam" },
      orderBy: { createdAt: "desc" },
    });
    expect(log?.summary).toContain(
      `2 of the forfeited fixture(s) were past kickoff with no result (${label(pastKickoff)}, ${label(live)})`,
    );
  });

  it("says 'was' for a single series past kickoff", async () => {
    const { teams, matches } = await midSeason();
    const quitter = teams[0];
    const first = matches.find(
      (m) => m.homeTeamId === quitter.id || m.awayTeamId === quitter.id,
    )!;
    await prisma.match.update({
      where: { id: first.id },
      data: { scheduledAt: new Date(Date.now() - 3600_000) },
    });

    const res = await withdrawTeam(null, teamFd(quitter));

    expect(res?.message ?? "").toMatch(
      /3 fixture\(s\) forfeited to the opponents · 1 of them was past kickoff with no result yet \(week \d+ v WD Team \d\)/,
    );
    const log = await prisma.adminAction.findFirst({
      where: { action: "withdrawTeam" },
      orderBy: { createdAt: "desc" },
    });
    expect(log?.summary).toMatch(
      /1 of the forfeited fixture\(s\) was past kickoff with no result/,
    );
  });

  it("says nothing about kickoff when no forfeited series had started", async () => {
    const { teams } = await midSeason();

    const res = await withdrawTeam(null, teamFd(teams[0]));

    expect(res).toMatchObject({
      message: expect.stringMatching(/3 fixture\(s\) forfeited/),
    });
    expect(res?.message ?? "").not.toMatch(/past kickoff/);
  });

  it("is REGULAR_SEASON-only, with the right pointer per phase", async () => {
    const { teams } = await midSeason();
    await prisma.season.updateMany({ data: { status: SEASON_STATUS.SIGNUPS } });
    const early = await withdrawTeam(null, teamFd(teams[0]));
    expect(early).toMatchObject({
      error: expect.stringMatching(/remove the captain/i),
    });
    await prisma.season.updateMany({
      data: { status: SEASON_STATUS.PLAYOFFS },
    });
    const late = await withdrawTeam(null, teamFd(teams[0]));
    expect(late).toMatchObject({
      error: expect.stringMatching(/Save as final/),
    });
  });

  it("refuses a stale control after the active season changes", async () => {
    const { teams } = await midSeason();
    const staleTeam = teams[0];
    await prisma.season.update({
      where: { id: staleTeam.seasonId },
      data: { isActive: false },
    });
    await makeSeason({
      name: "Replacement season",
      status: SEASON_STATUS.REGULAR_SEASON,
    });

    const res = await withdrawTeam(null, teamFd(staleTeam));

    expect(res).toMatchObject({
      error: expect.stringMatching(/active season changed/i),
    });
    expect(
      (await prisma.team.findUniqueOrThrow({ where: { id: staleTeam.id } }))
        .withdrawn,
    ).toBe(false);
    expect(
      await prisma.adminAction.count({ where: { action: "withdrawTeam" } }),
    ).toBe(0);
  });

  it("a phase change before the write refuses the stale withdrawal atomically", async () => {
    const { season, teams, matches } = await midSeason();
    const quitter = teams[0];
    let fired = false;
    setRaceHook(
      onceAt("admin.withdrawTeam.beforeTx", async () => {
        fired = true;
        await prisma.season.update({
          where: { id: season.id },
          data: { status: SEASON_STATUS.PLAYOFFS },
        });
      }),
    );

    const res = await withdrawTeam(null, teamFd(quitter));

    expect(fired).toBe(true);
    expect(res).toMatchObject({
      error: expect.stringMatching(/phase changed/i),
    });
    expect(
      (await prisma.team.findUniqueOrThrow({ where: { id: quitter.id } }))
        .withdrawn,
    ).toBe(false);
    expect(
      await prisma.match.count({
        where: {
          id: { in: matches.map((match) => match.id) },
          forfeit: true,
        },
      }),
    ).toBe(0);
    expect(
      await prisma.adminAction.count({ where: { action: "withdrawTeam" } }),
    ).toBe(0);
  });

  it("a withdrawn team is excluded from playoff seeding, whatever it banked", async () => {
    const { season, teams, matches } = await midSeason();
    const quitter = teams[0];
    // The quitter WINS its early games — banked points that would seed it.
    for (const m of matches) {
      const home = m.homeTeamId === quitter.id;
      const away = m.awayTeamId === quitter.id;
      if (home) await recordMatch(m.id, 2, 0);
      else if (away) await recordMatch(m.id, 0, 2);
    }
    await withdrawTeam(null, teamFd(quitter));
    // Finish the rest of the slate for real.
    for (const m of matches) {
      const row = await prisma.match.findUniqueOrThrow({ where: { id: m.id } });
      if (row.status !== MATCH_STATUS.COMPLETED) await recordMatch(m.id, 2, 0);
    }

    await createPlayoffBracket(season.id);

    const bracket = await prisma.match.findMany({
      where: { seasonId: season.id, phase: { not: MATCH_PHASE.REGULAR } },
    });
    expect(bracket.length).toBeGreaterThan(0);
    for (const b of bracket) {
      expect(b.homeTeamId).not.toBe(quitter.id);
      expect(b.awayTeamId).not.toBe(quitter.id);
    }
    // 3 alive teams → a size-2 bracket (single grand final).
    expect(bracket).toHaveLength(1);
    expect(bracket[0].phase).toBe(MATCH_PHASE.FINAL);
  });

  it("reinstateTeam flips the flag back (and only when withdrawn)", async () => {
    const { teams } = await midSeason();
    const target = teams[1];
    expect(await reinstateTeam(null, teamFd(target))).toMatchObject({
      error: expect.stringMatching(/isn't withdrawn/i),
    });
    await withdrawTeam(null, teamFd(target));
    const res = await reinstateTeam(null, teamFd(target));
    expect(res).toMatchObject({
      message: expect.stringMatching(/reinstated/i),
    });
    expect(
      (await prisma.team.findUniqueOrThrow({ where: { id: target.id } }))
        .withdrawn,
    ).toBe(false);
    expect(
      await prisma.adminAction.count({ where: { action: "reinstateTeam" } }),
    ).toBe(1);
  });

  it("keeps reinstatement locked after playoff seeding", async () => {
    const { season, teams } = await midSeason();
    const target = teams[0];
    await prisma.team.update({
      where: { id: target.id },
      data: { withdrawn: true },
    });
    await prisma.season.update({
      where: { id: season.id },
      data: { status: SEASON_STATUS.PLAYOFFS },
    });

    const res = await reinstateTeam(null, teamFd(target));

    expect(res).toMatchObject({
      error: expect.stringMatching(/bracket is already seeded/i),
    });
    expect(
      (await prisma.team.findUniqueOrThrow({ where: { id: target.id } }))
        .withdrawn,
    ).toBe(true);
    expect(
      await prisma.adminAction.count({ where: { action: "reinstateTeam" } }),
    ).toBe(0);
  });

  it("a phase change before the write refuses stale reinstatement atomically", async () => {
    const { season, teams } = await midSeason();
    const target = teams[0];
    await prisma.team.update({
      where: { id: target.id },
      data: { withdrawn: true },
    });
    let fired = false;
    setRaceHook(
      onceAt("admin.reinstateTeam.beforeTx", async () => {
        fired = true;
        await prisma.season.update({
          where: { id: season.id },
          data: { status: SEASON_STATUS.COMPLETE },
        });
      }),
    );

    const res = await reinstateTeam(null, teamFd(target));

    expect(fired).toBe(true);
    expect(res).toMatchObject({
      error: expect.stringMatching(/phase changed/i),
    });
    expect(
      (await prisma.team.findUniqueOrThrow({ where: { id: target.id } }))
        .withdrawn,
    ).toBe(true);
    expect(
      await prisma.adminAction.count({ where: { action: "reinstateTeam" } }),
    ).toBe(0);
  });

  it("a REAL result landing mid-withdrawal wins — the forfeit claim is skipped", async () => {
    // RACED, not staged: staging a completed match before the call is caught
    // by the action's own read-time filter, so the test would pass against a
    // blind write (verified — that sabotage survived the staged version).
    // Here the rival commits in the gap the seam holds open, which is exactly
    // auto-sync importing from a visitor's page view mid-click.
    const { teams, matches } = await midSeason();
    const quitter = teams[0];
    const mine = matches.filter(
      (m) => m.homeTeamId === quitter.id || m.awayTeamId === quitter.id,
    );
    const sniped = mine[0];
    let fired = false;
    setRaceHook(
      onceAt("admin.withdrawTeam.beforeTx", async () => {
        fired = true;
        // The quitter actually turned up and WON this one before quitting.
        const asHome = sniped.homeTeamId === quitter.id;
        await recordMatch(sniped.id, asHome ? 2 : 0, asHome ? 0 : 2);
      }),
    );

    const res = await withdrawTeam(null, teamFd(quitter));

    expect(fired).toBe(true);
    // The real result STANDS — not overwritten by the forfeit ruling.
    const row = await prisma.match.findUniqueOrThrow({
      where: { id: sniped.id },
    });
    expect(row.forfeit).toBe(false);
    expect(row.winnerTeamId).toBe(quitter.id);
    // …and the toast counts it honestly rather than claiming it forfeited.
    expect(res).toMatchObject({
      message: expect.stringMatching(/completed for real while you clicked/),
    });
  });

  it.runIf(ON_POSTGRES)(
    "the per-match status claim preserves a result written after the open-set read",
    async () => {
      // The existing beforeTx seam completes the match before `open` is read,
      // so that test remains green if the final updateMany status predicate is
      // deleted. This trigger fires on the preceding Team flag update: `open`
      // already contains the match, but the claim must now observe COMPLETED.
      const { teams, matches } = await midSeason();
      const quitter = teams[0];
      const sniped = matches.find(
        (match) =>
          match.homeTeamId === quitter.id || match.awayTeamId === quitter.id,
      )!;
      const asHome = sniped.homeTeamId === quitter.id;
      // Past kickoff, yet played for real: the toast names only forfeits.
      await prisma.match.update({
        where: { id: sniped.id },
        data: { scheduledAt: new Date(Date.now() - 2 * 3600_000) },
      });
      // A standin request there closes only where the forfeit claim won.
      const standin = await makeUser("Trigger Ask");
      const ask = await prisma.standinRequest.create({
        data: {
          matchId: sniped.id,
          teamId: quitter.id,
          standinUserId: standin.id,
          replacingUserId: null,
          requestedById: quitter.captainId,
          standinMmr: 4000,
          baselineMmr: 3000,
        },
      });
      await installWithdrawStatusTrigger({
        teamId: quitter.id,
        matchId: sniped.id,
        winnerTeamId: quitter.id,
        homeScore: asHome ? 2 : 0,
        awayScore: asHome ? 0 : 2,
      });

      let result;
      try {
        result = await withdrawTeam(null, teamFd(quitter));
      } finally {
        await dropWithdrawStatusTrigger();
      }

      const preserved = await prisma.match.findUniqueOrThrow({
        where: { id: sniped.id },
      });
      expect(preserved.status).toBe(MATCH_STATUS.COMPLETED);
      expect(preserved.forfeit).toBe(false);
      expect(preserved.winnerTeamId).toBe(quitter.id);
      expect(preserved.homeScore).toBe(asHome ? 2 : 0);
      expect(preserved.awayScore).toBe(asHome ? 0 : 2);
      expect(result).toMatchObject({
        message: expect.stringMatching(/completed for real while you clicked/),
      });
      expect(result?.message ?? "").not.toMatch(/past kickoff/);
      expect(
        (await prisma.standinRequest.findUniqueOrThrow({ where: { id: ask.id } }))
          .status,
      ).toBe("PENDING");
    },
  );

  it("withdrawing twice is refused by the CLAIM, not a read-time check", async () => {
    // There is deliberately no read-time `if (team.withdrawn)` — it would be
    // strictly weaker (the forfeit legs would still run) and would make the
    // claim untestable. Deleting the `withdrawn: false` predicate turns this
    // red, which is the whole point.
    const { teams, matches } = await midSeason();
    const quitter = teams[0];
    await withdrawTeam(null, teamFd(quitter));
    const scoresAfterFirst = await prisma.match.findMany({
      where: { id: { in: matches.map((m) => m.id) } },
      select: { id: true, homeScore: true, awayScore: true, forfeit: true },
      orderBy: { id: "asc" },
    });

    const again = await withdrawTeam(null, teamFd(quitter));

    expect(again).toMatchObject({
      error: expect.stringMatching(/already withdrawn/i),
    });
    // …and nothing moved on the second pass.
    const scoresAfterSecond = await prisma.match.findMany({
      where: { id: { in: matches.map((m) => m.id) } },
      select: { id: true, homeScore: true, awayScore: true, forfeit: true },
      orderBy: { id: "asc" },
    });
    expect(scoresAfterSecond).toEqual(scoresAfterFirst);
    expect(
      await prisma.adminAction.count({ where: { action: "withdrawTeam" } }),
    ).toBe(1); // no second log line, no second Discord broadcast
  });

  it("only OPEN proposals are cancelled — a settled one keeps its status", async () => {
    const { teams, matches } = await midSeason();
    const quitter = teams[0];
    const mine = matches.filter(
      (m) => m.homeTeamId === quitter.id || m.awayTeamId === quitter.id,
    );
    const settled = await prisma.rescheduleRequest.create({
      data: {
        matchId: mine[0].id,
        proposedById: quitter.captainId,
        proposedTime: new Date(Date.now() + 3600_000),
        status: "ACCEPTED",
      },
    });
    const open = await prisma.rescheduleRequest.create({
      data: {
        matchId: mine[1].id,
        proposedById: quitter.captainId,
        proposedTime: new Date(Date.now() + 3600_000),
      },
    });

    await withdrawTeam(null, teamFd(quitter));

    // The ACCEPTED record of what the captains agreed is history — rewriting
    // it to CANCELLED would erase why the fixture moved.
    expect(
      (
        await prisma.rescheduleRequest.findUniqueOrThrow({
          where: { id: settled.id },
        })
      ).status,
    ).toBe("ACCEPTED");
    expect(
      (
        await prisma.rescheduleRequest.findUniqueOrThrow({
          where: { id: open.id },
        })
      ).status,
    ).toBe("CANCELLED");
  });
});

describe("withdrawTeam — booked standins are stood down with their fixtures", () => {
  afterEach(() => setRaceHook(null));

  /** A linked standin booked to cover a seat (either side) on one fixture. */
  async function bookCover(
    matchId: string,
    teamId: string,
    name: string,
    discordId: string,
  ) {
    const standin = await makeUser(name);
    await prisma.user.update({
      where: { id: standin.id },
      data: { discordId },
    });
    await prisma.standinAssignment.create({
      data: { matchId, teamId, standinUserId: standin.id, replacingUserId: null },
    });
    return standin;
  }

  it("a standin on a doomed fixture is stood down by name, with a ping — and the toast says so", async () => {
    // Pins the post-commit stand-down loop: every booking on a forfeited
    // fixture gets standinRemovedMessage + mentionsOf([discordId]). The human
    // holds a live @-mentioned instruction to show up, and the row vanishing
    // from /me (pendingCoverWhere filters COMPLETED) can't correct them.
    const { teams, matches } = await midSeason();
    const quitter = teams[0];
    const doomed = matches.find(
      (m) => m.homeTeamId === quitter.id || m.awayTeamId === quitter.id,
    )!;
    await bookCover(doomed.id, quitter.id, "Moot Cover", "800000000000000001");
    mockSend.mockClear();

    const res = await withdrawTeam(null, teamFd(quitter));

    const standDown = mockSend.mock.calls.find(([m]) =>
      String(m).includes("stand down"),
    );
    expect(standDown, "the booked standin must be stood down").toBeTruthy();
    expect(String(standDown![0])).toContain("Moot Cover");
    // …and PINGED — they were @-mentioned when told to show up.
    expect(standDown![1]).toEqual({ users: ["800000000000000001"] });
    expect(res).toMatchObject({
      message: expect.stringMatching(
        /1 standin booking\(s\) on those fixtures stood down/,
      ),
    });
  });

  it("deletes the stood-down booking, so no profile credit and no Reopen revival", async () => {
    // recordResult's no-game forfeit rule. A kept row on the COMPLETED
    // forfeit credited the standin with "Stood in" for a series nobody
    // played, couldn't be removed (the match is played), and came back live
    // when an admin reopened the fixture.
    const { teams, matches } = await midSeason();
    const quitter = teams[0];
    const doomed = matches.find(
      (m) => m.homeTeamId === quitter.id || m.awayTeamId === quitter.id,
    )!;
    await bookCover(doomed.id, quitter.id, "Gone Cover", "800000000000000006");

    await withdrawTeam(null, teamFd(quitter));

    expect(
      await prisma.match.findUnique({ where: { id: doomed.id } }),
    ).toMatchObject({ status: MATCH_STATUS.COMPLETED, forfeit: true });
    expect(
      await prisma.standinAssignment.count({ where: { matchId: doomed.id } }),
    ).toBe(0);
  });

  it("a doomed series that already has games keeps its cover as history", async () => {
    // A LIVE series is forfeited too, but a standin who played its games is
    // in the box score; only a no-game ruling cancels the fixture's cover.
    const { teams, matches } = await midSeason();
    const quitter = teams[0];
    const live = matches.find(
      (m) => m.homeTeamId === quitter.id || m.awayTeamId === quitter.id,
    )!;
    await prisma.match.update({
      where: { id: live.id },
      data: { status: MATCH_STATUS.LIVE },
    });
    await prisma.game.create({
      data: {
        matchId: live.id,
        dotaMatchId: `withdraw-live-${randomUUID()}`,
        radiantWin: true,
        radiantTeamId: live.homeTeamId,
        direTeamId: live.awayTeamId,
        winnerTeamId: live.homeTeamId,
      },
    });
    await bookCover(live.id, quitter.id, "Played Some", "800000000000000007");
    mockSend.mockClear();

    const res = await withdrawTeam(null, teamFd(quitter));

    // The withdrawal really ruled the series...
    expect(res).toMatchObject({ message: expect.stringMatching(/withdrawn/) });
    expect(
      await prisma.match.findUnique({ where: { id: live.id } }),
    ).toMatchObject({ status: MATCH_STATUS.COMPLETED, forfeit: true });
    // ...and stood the standin down for the games left, but kept the booking.
    const standDown = mockSend.mock.calls.find(([m]) =>
      String(m).includes("stand down"),
    );
    expect(standDown![1]).toEqual({ users: ["800000000000000007"] });
    expect(
      await prisma.standinAssignment.count({ where: { matchId: live.id } }),
    ).toBe(1);
  });

  it("cover on the OPPONENT's side of a doomed fixture dies with it too", async () => {
    // The fixture is dead for BOTH sides — mootCover keys on the match, never
    // on the withdrawing team's side of it, and the message names the team
    // the standin was actually covering for.
    const { teams, matches } = await midSeason();
    const quitter = teams[0];
    const doomed = matches.find(
      (m) => m.homeTeamId === quitter.id || m.awayTeamId === quitter.id,
    )!;
    const opponentId =
      doomed.homeTeamId === quitter.id ? doomed.awayTeamId : doomed.homeTeamId;
    const opponent = teams.find((t) => t.id === opponentId)!;
    await bookCover(doomed.id, opponentId, "Rival Cover", "800000000000000002");
    mockSend.mockClear();

    await withdrawTeam(null, teamFd(quitter));

    const standDown = mockSend.mock.calls.find(([m]) =>
      String(m).includes("stand down"),
    );
    expect(standDown, "the opponent's cover must be stood down too").toBeTruthy();
    expect(String(standDown![0])).toContain("Rival Cover");
    expect(String(standDown![0])).toContain(
      `no longer standing in for **${opponent.name}**`,
    );
    expect(standDown![1]).toEqual({ users: ["800000000000000002"] });
  });

  it("a booking on an already-played fixture is untouched — no send, no toast note", async () => {
    // The stand-down list is scoped to the OPEN fixtures the withdraw dooms:
    // cover on a series that completed beforehand is history (its standin may
    // well have played it) and must not be told to stand down.
    const { teams, matches } = await midSeason();
    const quitter = teams[0];
    const mine = matches.filter(
      (m) => m.homeTeamId === quitter.id || m.awayTeamId === quitter.id,
    );
    const played = mine[0];
    await recordMatch(played.id, 2, 0);
    await bookCover(played.id, quitter.id, "Played Cover", "800000000000000003");
    mockSend.mockClear();

    const res = await withdrawTeam(null, teamFd(quitter));

    expect(
      mockSend.mock.calls.some(([m]) => String(m).includes("stand down")),
    ).toBe(false);
    expect(res).toMatchObject({
      message: expect.not.stringMatching(/stood down/),
    });
    // …and the booking row survives as the record of who played.
    expect(
      await prisma.standinAssignment.count({ where: { matchId: played.id } }),
    ).toBe(1);
  });

  it("a fixture completed for real mid-click keeps its booking un-stood-down (seam)", async () => {
    // matchClaims is index-aligned with `open`: only bookings whose forfeit
    // claim WON may send. The rival is auto-sync completing the fixture from
    // a visitor's page view in the gap — that series happened, its standin
    // may have played it, and mootCover was fetched BEFORE the rival landed,
    // so without the claim filter the send fires anyway.
    const { teams, matches } = await midSeason();
    const quitter = teams[0];
    const mine = matches.filter(
      (m) => m.homeTeamId === quitter.id || m.awayTeamId === quitter.id,
    );
    const sniped = mine[0];
    const doomed = mine[1];
    await bookCover(sniped.id, quitter.id, "Sniped Cover", "800000000000000004");
    await bookCover(doomed.id, quitter.id, "Doomed Cover", "800000000000000005");
    let fired = false;
    setRaceHook(
      onceAt("admin.withdrawTeam.beforeTx", async () => {
        fired = true;
        const asHome = sniped.homeTeamId === quitter.id;
        await recordMatch(sniped.id, asHome ? 2 : 0, asHome ? 0 : 2);
      }),
    );
    mockSend.mockClear();

    const res = await withdrawTeam(null, teamFd(quitter));

    expect(fired).toBe(true);
    const standDowns = mockSend.mock.calls.filter(([m]) =>
      String(m).includes("stand down"),
    );
    // Exactly one: the genuinely forfeited fixture's cover, never the played one.
    expect(standDowns).toHaveLength(1);
    expect(String(standDowns[0][0])).toContain("Doomed Cover");
    expect(String(standDowns[0][0])).not.toContain("Sniped Cover");
    expect(res).toMatchObject({
      message: expect.stringMatching(
        /1 standin booking\(s\) on those fixtures stood down/,
      ),
    });
  });
});

describe("withdrawTeam — waiting standin requests close with their fixtures", () => {
  /** A PENDING (or answered) request, as the MMR rule files one. */
  async function requestOn(
    matchId: string,
    team: { id: string; captainId: string },
    name: string,
    status = "PENDING",
  ) {
    const standin = await makeUser(name);
    return prisma.standinRequest.create({
      data: {
        matchId,
        teamId: team.id,
        standinUserId: standin.id,
        replacingUserId: null,
        requestedById: team.captainId,
        standinMmr: 4000,
        baselineMmr: 3000,
        status,
      },
    });
  }

  async function statusOf(id: string) {
    return (await prisma.standinRequest.findUniqueOrThrow({ where: { id } }))
      .status;
  }

  it("cancels the requests on the forfeited fixtures only, without a post", async () => {
    // Nobody has to line up anyone else for a ruled fixture, so these close
    // in silence; the toast and the log count them for the admin.
    const { teams, matches } = await midSeason();
    const quitter = teams[0];
    const mine = matches.filter(
      (m) => m.homeTeamId === quitter.id || m.awayTeamId === quitter.id,
    );
    const played = mine[0];
    const doomed = mine[1];
    await recordMatch(played.id, 2, 0);
    const opponentId =
      doomed.homeTeamId === quitter.id ? doomed.awayTeamId : doomed.homeTeamId;
    const opponent = teams.find((t) => t.id === opponentId)!;
    const elsewhere = matches.find(
      (m) => m.homeTeamId !== quitter.id && m.awayTeamId !== quitter.id,
    )!;
    const elsewhereTeam = teams.find((t) => t.id === elsewhere.homeTeamId)!;

    // Both sides of the doomed fixture lose theirs.
    const quitterAsk = await requestOn(doomed.id, quitter, "Quitter Ask");
    const opponentAsk = await requestOn(doomed.id, opponent, "Opponent Ask");
    // Answered already: its answer is history.
    const answered = await requestOn(
      doomed.id,
      opponent,
      "Answered Ask",
      "DECLINED",
    );
    // A series that was played, and a fixture the quitter isn't in.
    const playedAsk = await requestOn(played.id, quitter, "Played Ask");
    const otherAsk = await requestOn(elsewhere.id, elsewhereTeam, "Other Ask");
    mockSend.mockClear();

    const res = await withdrawTeam(null, teamFd(quitter));

    for (const id of [quitterAsk.id, opponentAsk.id]) {
      expect(
        await prisma.standinRequest.findUniqueOrThrow({ where: { id } }),
      ).toMatchObject({
        status: "CANCELLED",
        decidedById: "test-admin",
        decidedAt: expect.any(Date),
      });
    }
    expect(await statusOf(answered.id)).toBe("DECLINED");
    expect(await statusOf(playedAsk.id)).toBe("PENDING");
    expect(await statusOf(otherAsk.id)).toBe("PENDING");
    expect(
      mockSend.mock.calls.some(([m]) => String(m).includes("is off")),
    ).toBe(false);
    expect(res).toMatchObject({
      message: expect.stringMatching(
        /2 standin request\(s\) waiting on those fixtures cancelled/,
      ),
    });
    const log = await prisma.adminAction.findFirstOrThrow({
      where: { action: "withdrawTeam" },
    });
    expect(log.summary).toMatch(/2 pending standin request\(s\) on them cancelled/);
  });

  it("a fixture completed for real mid-click keeps its request (seam)", async () => {
    // The rival is auto-sync completing the fixture in the gap: that series
    // happened, so the withdrawal rules nothing there and closes nothing.
    const { teams, matches } = await midSeason();
    const quitter = teams[0];
    const mine = matches.filter(
      (m) => m.homeTeamId === quitter.id || m.awayTeamId === quitter.id,
    );
    const sniped = mine[0];
    const doomed = mine[1];
    const snipedAsk = await requestOn(sniped.id, quitter, "Sniped Ask");
    const doomedAsk = await requestOn(doomed.id, quitter, "Doomed Ask");
    let fired = false;
    setRaceHook(
      onceAt("admin.withdrawTeam.beforeTx", async () => {
        fired = true;
        const asHome = sniped.homeTeamId === quitter.id;
        await recordMatch(sniped.id, asHome ? 2 : 0, asHome ? 0 : 2);
      }),
    );

    const res = await withdrawTeam(null, teamFd(quitter));

    expect(fired).toBe(true);
    expect(await statusOf(snipedAsk.id)).toBe("PENDING");
    expect(await statusOf(doomedAsk.id)).toBe("CANCELLED");
    expect(res).toMatchObject({
      message: expect.stringMatching(
        /1 standin request\(s\) waiting on those fixtures cancelled/,
      ),
    });
  });

  it("says nothing about requests when none were waiting", async () => {
    const { teams } = await midSeason();
    const res = await withdrawTeam(null, teamFd(teams[0]));
    expect(res).toMatchObject({
      message: expect.not.stringMatching(/standin request/),
    });
  });
});
