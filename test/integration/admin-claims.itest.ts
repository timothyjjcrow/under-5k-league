import { afterEach, describe, expect, it, vi } from "vitest";
import { onceAt, setRaceHook } from "@/lib/race-hook";

// Admin actions are server actions, so auth and cache invalidation are stubbed
// exactly as abort-draft.itest.ts does.
vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
  updateTag: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ requireAdmin: vi.fn(async () => ({ id: "test-admin", name: "Test administrator", role: "ADMIN", steamId: "76561198000000000", avatar: null })), requireUser: vi.fn() }));
vi.mock("@/lib/discord", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/discord")>()),
  getWebhookUrl: vi.fn(async () => ""),
  sendDiscordMessage: vi.fn(async () => true),
}));

import { prisma } from "@/lib/prisma";
import { scoreRevision, weekBaseline, weekMoves } from "@/lib/admin-fixture-review";
import { formatLeagueTime } from "@/lib/zoned-time";
import { sendDiscordMessage } from "@/lib/discord";
import {
  recordResult,
  reopenMatch,
  setMatchTime,
  setWeekNight,
} from "@/app/actions/admin-schedule-results";
import {
  loadRescheduleDeadline,
  proposeReschedule,
  respondReschedule,
} from "@/lib/reschedule-service";
import { createPlayoffBracket } from "@/lib/playoff-service";
import { MATCH_PHASE, MATCH_STATUS, SEASON_STATUS } from "@/lib/constants";
import { announceAdminRetime } from "@/lib/retime-announcement";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { matchNightForWeek, shiftMatchNight } from "@/lib/schedule";
import type { ActionResult } from "@/lib/action-result";
import {
  generateRegularSchedule,
  makeSeason,
  makeTeam,
  raceAll,
  recordMatch as recordMatchDirect,
} from "./factories";

/** The two captains of a specific fixture (a 4-team round robin pairs teams
 *  differently each week, so never assume matches[0] is Home v Away). */
async function captainsOf(matchId: string) {
  const m = await prisma.match.findUniqueOrThrow({
    where: { id: matchId },
    include: {
      homeTeam: { select: { captainId: true } },
      awayTeam: { select: { captainId: true } },
    },
  });
  return { proposer: m.homeTeam.captainId!, responder: m.awayTeam.captainId! };
}

/** FormData from a plain object — server actions take nothing else. */
function fd(values: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  return f;
}

afterEach(() => setRaceHook(null));

async function seasonWithMatches() {
  const season = await makeSeason({ status: SEASON_STATUS.REGULAR_SEASON });
  // FOUR teams, so every week holds two fixtures — a week whose only match is
  // completed has nothing to move and setWeekNight refuses outright, which
  // makes any assertion after it vacuous.
  const home = await makeTeam(season.id, "Home", 0);
  const away = await makeTeam(season.id, "Away", 1);
  await makeTeam(season.id, "Third", 2);
  await makeTeam(season.id, "Fourth", 3);
  const matches = await generateRegularSchedule(season.id);
  const firstNight = new Date(Date.now() + 864e5);
  for (const week of new Set(matches.map((match) => match.week))) {
    await prisma.match.updateMany({
      where: { seasonId: season.id, week },
      data: { scheduledAt: matchNightForWeek(firstNight, week) },
    });
  }
  const withTimes = await prisma.match.findMany({
    where: { seasonId: season.id },
    orderBy: [{ week: "asc" }, { id: "asc" }],
  });
  return { season, home, away, matches: withTimes };
}

// ---------------------------------------------------------------------------
// These claims are DETERMINISTIC to test — the guard's predicate scopes a bulk
// write, so removing it visibly touches rows it should not have. No race
// needed, which makes them the cheapest gaps in the mutation baseline to close.
// ---------------------------------------------------------------------------

describe("admin schedule writes only touch the rows they claim to", () => {
  it("rejects score and time forms opened before a captain moved the fixture", async () => {
    const { season, matches } = await seasonWithMatches();
    const first = matches[0];
    const newTime = new Date(first.scheduledAt!.getTime() + 3600_000);
    await prisma.match.update({
      where: { id: first.id },
      data: { scheduledAt: newTime, scheduleRevision: { increment: 1 } },
    });
    vi.mocked(sendDiscordMessage).mockClear();
    const common = { expectedActiveSeasonId: season.id, matchId: first.id };
    const time = await setMatchTime({}, fd({
      ...common, scheduledAt: "", scheduledAtTs: "", expectedKickoff: String(first.scheduleRevision),
    }));
    expect(time?.error).toMatch(/changed in another tab/);
    const score = await recordResult({}, fd({
      ...common, homeScore: "1", awayScore: "0", forfeit: "on",
      expectedScore: scoreRevision({ ...first, games: [] }),
    }));
    expect(score?.error).toMatch(/changed since you opened/);
    const latest = await prisma.match.findUniqueOrThrow({ where: { id: first.id } });
    expect(latest.scheduledAt).toEqual(newTime);
    expect(latest.status).toEqual(MATCH_STATUS.SCHEDULED);
    expect(sendDiscordMessage).not.toHaveBeenCalled();
  });

  it("rejects the whole previewed cascade if even one later fixture changed", async () => {
    const { season, matches } = await seasonWithMatches();
    const current = matches.filter(match => match.week === 1);
    const later = matches.filter(match => match.week > 1);
    const night = new Date(current[0].scheduledAt!.getTime() + 3600_000);
    const plan = weekMoves(current, later, weekBaseline(current), night);
    await prisma.match.update({
      where: { id: later[0].id },
      data: { scheduledAt: null, scheduleRevision: { increment: 1 } },
    });
    vi.mocked(sendDiscordMessage).mockClear();
    const result = await setWeekNight({}, fd({
      expectedActiveSeasonId: season.id, expectedMoves: plan.revision, week: "1",
      cascade: "on", night: night.toISOString(), nightTs: String(night.getTime()),
    }));
    expect(result?.error).toMatch(/nothing was changed/);
    expect(await prisma.match.findMany({
      where: { seasonId: season.id, week: 1 }, orderBy: { id: "asc" },
    })).toEqual(current);
    expect(sendDiscordMessage).not.toHaveBeenCalled();
  });

  it.each([true, false])("cascades a daylight-saving week move and keeps the playoff anchor (existing anchor: %s)", async (hasAnchor) => {
    const { season } = await seasonWithMatches();
    const dates = ["2026-03-15T19:00:00Z", "2026-03-22T19:00:00Z", "2026-03-29T18:00:00Z"];
    for (const [index, value] of dates.entries()) {
      await prisma.match.updateMany({
        where: { seasonId: season.id, week: index + 1 },
        data: { scheduledAt: new Date(value) },
      });
    }
    await prisma.season.update({
      where: { id: season.id },
      data: { firstMatchNight: hasAnchor ? new Date(dates[0]) : null },
    });
    const night = new Date("2026-03-29T18:00:00Z");
    const result = await setWeekNight({}, fd({
      expectedActiveSeasonId: season.id, week: "2", cascade: "on",
      night: night.toISOString(), nightTs: String(night.getTime()),
    }));
    expect(result).not.toHaveProperty("error");
    const later = await prisma.match.findFirstOrThrow({ where: { seasonId: season.id, week: 3 } });
    expect(later.scheduledAt?.toISOString()).toBe(LEAGUE_CONFIG.region === "eu"
      ? "2026-04-05T18:00:00.000Z" : "2026-04-05T17:00:00.000Z");
    const updated = await prisma.season.findUniqueOrThrow({ where: { id: season.id } });
    expect(updated.firstMatchNight?.toISOString()).toBe(LEAGUE_CONFIG.region === "eu"
      ? "2026-03-22T19:00:00.000Z" : "2026-03-22T18:00:00.000Z");
    expect(matchNightForWeek(updated.firstMatchNight!, 4).toISOString())
      .toBe("2026-04-12T18:00:00.000Z");
  });

  it.each([true, false])("a one-off move of a later week (cascade unticked) keeps the anchor, the reschedule deadline and the playoff night (existing anchor: %s)", async (hasAnchor) => {
    const { season, matches } = await seasonWithMatches();
    const lastWeek = Math.max(...matches.map((m) => m.week));
    expect(lastWeek).toBe(3);
    // A future weekly rhythm on the league's clock, anchored on week 1.
    const anchor = new Date(Math.ceil(Date.now() / 3600e3) * 3600e3 + 2 * 864e5);
    for (let week = 1; week <= lastWeek; week++) {
      await prisma.match.updateMany({
        where: { seasonId: season.id, week },
        data: { scheduledAt: matchNightForWeek(anchor, week) },
      });
    }
    // Without an anchor (a season generated before the first night was
    // required) the move derives one from week 2's night BEFORE the move.
    await prisma.season.update({
      where: { id: season.id },
      data: { firstMatchNight: hasAnchor ? anchor : null },
    });

    // Week 2 alone goes two days later (a holiday), cascade left unticked.
    const oneOff = new Date(matchNightForWeek(anchor, 2).getTime() + 2 * 864e5);
    const result = await setWeekNight({}, fd({
      expectedActiveSeasonId: season.id, week: "2",
      night: oneOff.toISOString(), nightTs: String(oneOff.getTime()),
    }));
    expect(result).not.toHaveProperty("error");
    // Positive control: week 2 really moved, week 3 kept its night.
    for (const m of await prisma.match.findMany({ where: { seasonId: season.id } })) {
      expect(m.scheduledAt?.getTime()).toBe(
        m.week === 2 ? oneOff.getTime() : matchNightForWeek(anchor, m.week).getTime(),
      );
    }

    const updated = await prisma.season.findUniqueOrThrow({ where: { id: season.id } });
    expect(updated.firstMatchNight?.getTime()).toBe(anchor.getTime());
    // A regular match must be played before the tiebreaker week's night;
    // the playoffs start the week after it.
    const tiebreakerNight = matchNightForWeek(anchor, lastWeek + 1);
    const planned = matchNightForWeek(anchor, lastWeek + 2);
    const regular = matches.find((m) => m.week === lastWeek)!;
    expect(
      (await loadRescheduleDeadline(prisma, regular, updated, Date.now()))?.getTime(),
    ).toBe(tiebreakerNight.getTime());

    // Finish the regular season without ties (lower draft order wins), then
    // start the bracket: round one lands on the league's night, not the one-off.
    const teams = await prisma.team.findMany({ where: { seasonId: season.id } });
    const strength = new Map(teams.map((t) => [t.id, t.draftOrder]));
    for (const m of matches) {
      const homeStronger = strength.get(m.homeTeamId)! < strength.get(m.awayTeamId)!;
      await recordMatchDirect(m.id, homeStronger ? 2 : 0, homeStronger ? 0 : 2);
    }
    await createPlayoffBracket(season.id);
    const firstRound = await prisma.match.findMany({
      where: { seasonId: season.id, phase: { in: [MATCH_PHASE.PLAYOFF, MATCH_PHASE.FINAL] } },
    });
    expect(firstRound.length).toBeGreaterThan(0);
    for (const m of firstRound) {
      expect(m.scheduledAt?.getTime()).toBe(planned.getTime());
    }
  });

  it("setWeekNight leaves a COMPLETED match on the night it was played", async () => {
    const { season, matches } = await seasonWithMatches();
    const week = matches[0].week;
    const inWeek = matches.filter((m) => m.week === week);
    expect(inWeek.length).toBeGreaterThan(1); // one to move, one already played

    // One of them has already been played.
    await recordMatchDirect(inWeek[0].id, 2, 0);
    const played = await prisma.match.findUniqueOrThrow({
      where: { id: inWeek[0].id },
    });
    expect(played.status).toBe(MATCH_STATUS.COMPLETED);
    const playedAt = played.scheduledAt;

    const night = new Date(Date.now() + 7 * 864e5);
    const out = await setWeekNight(
      { message: "" },
      fd({
        expectedActiveSeasonId: season.id,
        week: String(week),
        night: night.toISOString(),
        nightTs: String(night.getTime()),
      }),
    );
    // Assert the action SUCCEEDED. Without this the test passes when the form
    // is rejected outright — which is exactly what happened while the field
    // names were wrong, and the assertion below still held vacuously.
    expect(out).not.toHaveProperty("error");

    // The played match keeps its night; moving it would drag a finished series
    // out of its own auto-sync window and wipe the RSVPs that answered for it.
    const after = await prisma.match.findUniqueOrThrow({
      where: { id: inWeek[0].id },
    });
    expect(after.scheduledAt?.getTime()).toBe(playedAt?.getTime());
    // Positive control: the UNPLAYED match in the same week really did move,
    // so the assertion above is about the guard and not about a no-op.
    const moved = await prisma.match.findUniqueOrThrow({
      where: { id: inWeek[1].id },
    });
    expect(moved.scheduledAt?.getTime()).toBe(night.getTime());
    expect(
      (
        await prisma.season.findUniqueOrThrow({ where: { id: season.id } })
      ).firstMatchNight?.getTime(),
    ).toBe(night.getTime());
  });

  it("setWeekNight cancels only the OPEN proposal, not a settled one", async () => {
    const { season, matches } = await seasonWithMatches();
    const target = matches[0];
    const { proposer, responder } = await captainsOf(target.id);

    // A settled (DECLINED) proposal, then a fresh open one.
    // Every fixture sits at now+1d; a proposal must clear the team's other
    // fixtures by four hours.
    await proposeReschedule(proposer, target.id, new Date(Date.now() + 1.5 * 864e5));
    const settled = await prisma.rescheduleRequest.findFirstOrThrow({
      where: { matchId: target.id, status: "PENDING" },
    });
    await respondReschedule(responder, settled.id, false);
    await proposeReschedule(
      proposer,
      target.id,
      new Date(Date.now() + 2 * 864e5),
    );
    await prisma.matchAvailability.create({
      data: { matchId: target.id, userId: proposer, status: "IN" },
    });

    const night = new Date(Date.now() + 5 * 864e5);
    const out = await setWeekNight(
      { message: "" },
      fd({
        expectedActiveSeasonId: season.id,
        week: String(target.week),
        night: night.toISOString(),
        nightTs: String(night.getTime()),
      }),
    );

    expect(out?.message).toMatch(/1 check-in/);
    expect(out?.message).toMatch(/1 open reschedule proposal/i);
    // The new night is restated on the league's clock, zone named.
    expect(out?.message).toContain(
      `Week ${target.week} moved to ${formatLeagueTime(night)}`,
    );

    // The retime kills the live ask; the answered one stays answered, or the
    // audit trail stops recording that the opponent ever said no.
    expect(
      (
        await prisma.rescheduleRequest.findUniqueOrThrow({
          where: { id: settled.id },
        })
      ).status,
    ).toBe("DECLINED");
    expect(
      await prisma.rescheduleRequest.count({
        where: { matchId: target.id, status: "PENDING" },
      }),
    ).toBe(0);
  });

  it("setWeekNight leaves LIVE matches on their real kickoff", async () => {
    const { season, matches } = await seasonWithMatches();
    const week = matches[0].week;
    const inWeek = matches.filter((match) => match.week === week);
    const before = inWeek[0].scheduledAt;
    await prisma.match.update({
      where: { id: inWeek[0].id },
      data: { status: MATCH_STATUS.LIVE, homeScore: 1, awayScore: 0 },
    });
    const night = new Date(Date.now() + 7 * 864e5);

    const out = await setWeekNight(
      {},
      fd({
        expectedActiveSeasonId: season.id,
        week: String(week),
        night: night.toISOString(),
        nightTs: String(night.getTime()),
      }),
    );

    expect(out).not.toHaveProperty("error");
    expect(
      (
        await prisma.match.findUniqueOrThrow({ where: { id: inWeek[0].id } })
      ).scheduledAt?.getTime(),
    ).toBe(before?.getTime());
    expect(
      (
        await prisma.match.findUniqueOrThrow({ where: { id: inWeek[1].id } })
      ).scheduledAt?.getTime(),
    ).toBe(night.getTime());
  });

  it("an unchanged week submit preserves check-ins, proposals, and reminders", async () => {
    const { season, matches } = await seasonWithMatches();
    const target = matches[0];
    const sameNight = target.scheduledAt!;
    const { proposer } = await captainsOf(target.id);
    await prisma.matchAvailability.create({
      data: { matchId: target.id, userId: proposer, status: "IN" },
    });
    const proposal = await prisma.rescheduleRequest.create({
      data: {
        matchId: target.id,
        proposedById: proposer,
        proposedTime: new Date(sameNight.getTime() + 864e5),
      },
    });
    const reminderKey = `weekReminder:${season.id}:${target.week}`;
    await prisma.setting.create({ data: { key: reminderKey, value: "sent" } });

    const out = await setWeekNight(
      {},
      fd({
        expectedActiveSeasonId: season.id,
        week: String(target.week),
        night: sameNight.toISOString(),
        nightTs: String(sameNight.getTime()),
        cascade: "on",
      }),
    );

    expect(out?.message).toMatch(/unchanged/i);
    expect(
      await prisma.matchAvailability.count({ where: { matchId: target.id } }),
    ).toBe(1);
    expect(
      (
        await prisma.rescheduleRequest.findUniqueOrThrow({
          where: { id: proposal.id },
        })
      ).status,
    ).toBe("PENDING");
    expect(
      await prisma.setting.findUnique({ where: { key: reminderKey } }),
    ).not.toBeNull();
  });

  it("a later match completed before the decisive read is not cascaded", async () => {
    const { season, matches } = await seasonWithMatches();
    const firstWeek = Math.min(...matches.map((match) => match.week));
    const later = matches.filter((match) => match.week > firstWeek);
    expect(later.length).toBeGreaterThan(1);
    const landed = later[0];
    const stillScheduled = later[1];
    const original = landed.scheduledAt!;
    setRaceHook(
      onceAt("admin.setWeekNight.beforeTx", async () => {
        await prisma.match.update({
          where: { id: landed.id },
          data: {
            status: MATCH_STATUS.COMPLETED,
            homeScore: 2,
            awayScore: 0,
            winnerTeamId: landed.homeTeamId,
          },
        });
      }),
    );
    const firstWeekNight = matches.find((match) => match.week === firstWeek)!
      .scheduledAt!;
    const night = new Date(firstWeekNight.getTime() + 3 * 864e5);
    // The cascade keeps later fixtures' local clock times
    // (`shiftMatchNight`), so across a clock change the later match moves
    // by 3 days plus or minus an hour, not by 3 * 24 hours.
    const expectedLater = shiftMatchNight(
      stillScheduled.scheduledAt!,
      firstWeekNight,
      night,
    ).getTime();

    const out = await setWeekNight(
      {},
      fd({
        expectedActiveSeasonId: season.id,
        week: String(firstWeek),
        night: night.toISOString(),
        nightTs: String(night.getTime()),
        cascade: "on",
      }),
    );

    expect(out).not.toHaveProperty("error");
    const landedAfter = await prisma.match.findUniqueOrThrow({
      where: { id: landed.id },
    });
    expect(landedAfter.status).toBe(MATCH_STATUS.COMPLETED);
    expect(landedAfter.scheduledAt?.getTime()).toBe(original.getTime());
    expect(
      (
        await prisma.match.findUniqueOrThrow({
          where: { id: stillScheduled.id },
        })
      ).scheduledAt?.getTime(),
    ).toBe(expectedLater);
  });

  it.each([SEASON_STATUS.SIGNUPS, SEASON_STATUS.DRAFT, SEASON_STATUS.COMPLETE])(
    "setWeekNight refuses writes while the season is %s",
    async (status) => {
      const { season, matches } = await seasonWithMatches();
      await prisma.season.update({
        where: { id: season.id },
        data: { status },
      });
      const target = matches[0];
      const before = target.scheduledAt!;
      const night = new Date(before.getTime() + 864e5);

      const out = await setWeekNight(
        {},
        fd({
          expectedActiveSeasonId: season.id,
          week: String(target.week),
          night: night.toISOString(),
          nightTs: String(night.getTime()),
        }),
      );

      expect(out?.error).toMatch(/locked in this league phase/i);
      expect(
        (
          await prisma.match.findUniqueOrThrow({ where: { id: target.id } })
        ).scheduledAt?.getTime(),
      ).toBe(before.getTime());
    },
  );

  it("setMatchTime cancels only the OPEN proposal, not a settled one", async () => {
    const { season, matches } = await seasonWithMatches();
    const target = matches[0];
    const { proposer, responder } = await captainsOf(target.id);

    // Every fixture sits at now+1d; a proposal must clear the team's other
    // fixtures by four hours.
    await proposeReschedule(proposer, target.id, new Date(Date.now() + 1.5 * 864e5));
    const settled = await prisma.rescheduleRequest.findFirstOrThrow({
      where: { matchId: target.id, status: "PENDING" },
    });
    await respondReschedule(responder, settled.id, false);
    await proposeReschedule(
      proposer,
      target.id,
      new Date(Date.now() + 2 * 864e5),
    );

    const when = new Date(Date.now() + 6 * 864e5);
    await setMatchTime(
      {},
      fd({
        matchId: target.id,
        expectedActiveSeasonId: season.id,
        scheduledAt: when.toISOString(),
        scheduledAtTs: String(when.getTime()),
      }),
    );

    expect(
      (
        await prisma.rescheduleRequest.findUniqueOrThrow({
          where: { id: settled.id },
        })
      ).status,
    ).toBe("DECLINED");
  });
});

describe("recordResult won't stamp over a result that landed while it was typed", () => {
  afterEach(() => setRaceHook(null));

  it("refuses the typed score when an import lands mid-call", async () => {
    // Previously left uncovered: the CAS guards the import-lands-FIRST
    // ordering, and racing real calls reliably produced the opposite one. The
    // seam stages it exactly — recordResult reads the match, the import
    // commits, then the swap runs. recordResult is not transactional, so
    // nothing is locked and the rival cannot block.
    const { matches } = await seasonWithMatches();
    const target = matches[0];
    // LIVE at 1-1 so the rival can change the SCORES without touching status —
    // the case the source comment exists for: "a bracket can advance in the
    // gap without this row's status ever changing".
    await prisma.match.update({
      where: { id: target.id },
      data: {
        bestOf: 3,
        status: MATCH_STATUS.LIVE,
        homeScore: 1,
        awayScore: 1,
      },
    });

    let fired = false;
    setRaceHook(
      onceAt("recordResult.beforeSwap", async () => {
        fired = true;
        await prisma.match.update({
          where: { id: target.id },
          data: { homeScore: 1, awayScore: 2, status: MATCH_STATUS.LIVE },
        });
      }),
    );

    const out = await recordResult(
      { message: "" },
      fd({ matchId: target.id, homeScore: "2", awayScore: "1" }),
    );

    expect(fired).toBe(true);
    expect(out).toMatchObject({
      error: expect.stringContaining(
        "a game was imported while you were typing",
      ),
    });
    expect(out).not.toHaveProperty("message");

    const after = await prisma.match.findUniqueOrThrow({
      where: { id: target.id },
    });
    // The import's score stands, and the stale ruling never completed it.
    expect([after.homeScore, after.awayScore]).toEqual([1, 2]);
    expect(after.status).toBe(MATCH_STATUS.LIVE);
  });
});

// Reopening a match is the admin's undo for a manual score — and it is pressed
// on exactly the matches auto-sync is scanning, from any page view in the
// league. The two preconditions it checks (still COMPLETED, no games) are read
// several statements and one admin decision before the write lands.
describe("reopenMatch — the games check is the WHERE, not a read-time if", () => {
  async function completedMatch() {
    const { matches } = await seasonWithMatches();
    const target = matches[0];
    await prisma.match.update({
      where: { id: target.id },
      data: {
        status: MATCH_STATUS.COMPLETED,
        homeScore: 2,
        awayScore: 1,
        winnerTeamId: target.homeTeamId,
      },
    });
    return target;
  }

  it("reopens a manually-scored match with no games", async () => {
    // The path this action exists for — and the reason the claim can't simply
    // refuse everything: an admin fat-fingers a score and needs it back.
    const target = await completedMatch();

    const res = await reopenMatch({ message: "" }, fd({ matchId: target.id }));

    expect(res?.error).toBeUndefined();
    const after = await prisma.match.findUniqueOrThrow({
      where: { id: target.id },
    });
    expect(after.status).toBe(MATCH_STATUS.SCHEDULED);
    expect([after.homeScore, after.awayScore]).toEqual([0, 0]);
    expect(after.winnerTeamId).toBeNull();
    // The empty-scan backoff is cleared too, or auto-sync would ignore the
    // match it was just told to look at again.
    expect(after.autoSyncedAt).toBeNull();
    expect(after.autoSyncAttempts).toBe(0);
  });

  it("refuses — and changes NOTHING — when a game has landed", async () => {
    // The race, made deterministic: an auto-sync import committing between the
    // read and the write is indistinguishable from a game that was already
    // there, because the guard is in the WHERE either way. A blind
    // `update({ where: { id } })` instead leaves the match SCHEDULED at 0-0
    // with a Game row attached — and nothing repairs that: importGameForMatch
    // dedupes on the unique dotaMatchId so the game is never re-imported,
    // recomputeSeries never runs again, and the result is simply gone from the
    // standings with no error anywhere.
    const target = await completedMatch();
    await prisma.game.create({
      data: {
        matchId: target.id,
        dotaMatchId: "7777777777",
        radiantWin: true,
        winnerTeamId: target.homeTeamId,
        players: "[]",
      },
    });

    const res = await reopenMatch({ message: "" }, fd({ matchId: target.id }));

    expect(res?.error).toMatch(/imported games/i);
    const after = await prisma.match.findUniqueOrThrow({
      where: { id: target.id },
    });
    expect(after.status).toBe(MATCH_STATUS.COMPLETED);
    expect([after.homeScore, after.awayScore]).toEqual([2, 1]);
    expect(after.winnerTeamId).toBe(target.homeTeamId);
  });

  it("refuses a match that is no longer final, and says which", async () => {
    // The other predicate in the same WHERE. Zero rows has two causes and an
    // admin can act on neither unless we say which one it was.
    const target = await completedMatch();
    await prisma.match.update({
      where: { id: target.id },
      data: { status: MATCH_STATUS.LIVE },
    });

    const res = await reopenMatch({ message: "" }, fd({ matchId: target.id }));

    expect(res?.error).toMatch(/isn't marked final/i);
    expect(
      (await prisma.match.findUniqueOrThrow({ where: { id: target.id } }))
        .status,
    ).toBe(MATCH_STATUS.LIVE);
  });

  it("is idempotent under a double submit", async () => {
    // Two clicks, or a click and a retry: the second must land on nothing
    // rather than re-zeroing a match someone has since re-scored.
    const target = await completedMatch();
    const [first, second] = await raceAll<ActionResult>([
      () => reopenMatch({ message: "" }, fd({ matchId: target.id })),
      () => reopenMatch({ message: "" }, fd({ matchId: target.id })),
    ]);
    const wins = [first, second].filter((r) => !r?.error).length;
    expect(wins).toBe(1);
    expect(
      (await prisma.match.findUniqueOrThrow({ where: { id: target.id } }))
        .status,
    ).toBe(MATCH_STATUS.SCHEDULED);
  });
});

describe("a manual score and a concurrent import stay self-consistent", () => {
  it("never leaves the stored score and winner disagreeing", async () => {
    // HONEST SCOPE: this does NOT cover recordResult's compare-and-swap. The
    // CAS guards the import-lands-first ordering, and in this harness the
    // import reliably commits AFTER recordResult, which is a legitimate
    // supersede rather than the bug. Forcing the other ordering needs an
    // interleaving no deterministic test can stage, so that claim is left
    // unprotected on purpose rather than covered by an assertion that passes
    // either way. What IS worth pinning is that whoever wins, the row is never
    // internally contradictory — a match page reading 2-1 HOME while the
    // recorded winner is AWAY.
    for (let run = 0; run < 6; run++) {
      const { matches } = await seasonWithMatches();
      const target = matches[0];
      await prisma.match.update({
        where: { id: target.id },
        data: { bestOf: 3 },
      });

      await raceAll<unknown>([
        () =>
          recordResult(
            { message: "" },
            fd({ matchId: target.id, homeScore: "2", awayScore: "1" }),
          ),
        () => recordMatchDirect(target.id, 0, 2),
      ]);

      const after = await prisma.match.findUniqueOrThrow({
        where: { id: target.id },
      });
      if (after.homeScore != null && after.awayScore != null) {
        const expected =
          after.homeScore > after.awayScore
            ? target.homeTeamId
            : after.awayScore > after.homeScore
              ? target.awayTeamId
              : null;
        expect(after.winnerTeamId).toBe(expected);
      }
      // Each loop iteration is an independent league-history scenario.
      // Archive it before constructing the next one so this test obeys the
      // production database's one-active-season invariant.
      await prisma.season.update({
        where: { id: target.seasonId },
        data: { isActive: false },
      });
    }
  });
});

describe("setWeekNight releases the reminder marker for EVERY retimed week", () => {
  // The cascade retimes LATER weeks too (and wipes their RSVPs/proposals),
  // but only the moved week's weekReminder marker was released — a cascaded
  // week whose reminder had already fired kept a stale marker, so it never
  // re-announced with its new kickoff.
  it("cascade on: both the moved and the shifted week's markers are released", async () => {
    const { season, matches } = await seasonWithMatches();
    const weeks = [...new Set(matches.map((m) => m.week))].sort(
      (a, b) => a - b,
    );
    expect(weeks.length).toBeGreaterThan(1);
    const [w1, w2] = weeks;
    await prisma.setting.createMany({
      data: [
        { key: `weekReminder:${season.id}:${w1}`, value: "sent" },
        { key: `weekReminder:${season.id}:${w2}`, value: "sent" },
        {
          key: `weekReminder:${season.id}:${w2}:kickoff-cluster`,
          value: "sent",
        },
      ],
    });

    const night = new Date(Date.now() + 3 * 864e5);
    const out = await setWeekNight(
      { message: "" },
      fd({
        expectedActiveSeasonId: season.id,
        week: String(w1),
        night: night.toISOString(),
        nightTs: String(night.getTime()),
        cascade: "on",
      }),
    );
    expect(out).not.toHaveProperty("error");

    expect(
      await prisma.setting.findUnique({
        where: { key: `weekReminder:${season.id}:${w1}` },
      }),
    ).toBeNull();
    expect(
      await prisma.setting.findUnique({
        where: { key: `weekReminder:${season.id}:${w2}` },
      }),
    ).toBeNull();
    expect(
      await prisma.setting.findUnique({
        where: {
          key: `weekReminder:${season.id}:${w2}:kickoff-cluster`,
        },
      }),
    ).toBeNull();
  });

  it("cascade off: only the moved week's marker is released", async () => {
    const { season, matches } = await seasonWithMatches();
    const weeks = [...new Set(matches.map((m) => m.week))].sort(
      (a, b) => a - b,
    );
    const [w1, w2] = weeks;
    await prisma.setting.createMany({
      data: [
        { key: `weekReminder:${season.id}:${w1}`, value: "sent" },
        { key: `weekReminder:${season.id}:${w2}`, value: "sent" },
        {
          key: `weekReminder:${season.id}:${w2}:kickoff-cluster`,
          value: "sent",
        },
      ],
    });

    const night = new Date(Date.now() + 3 * 864e5);
    const out = await setWeekNight(
      { message: "" },
      fd({
        expectedActiveSeasonId: season.id,
        week: String(w1),
        night: night.toISOString(),
        nightTs: String(night.getTime()),
      }),
    );
    expect(out).not.toHaveProperty("error");

    expect(
      await prisma.setting.findUnique({
        where: { key: `weekReminder:${season.id}:${w1}` },
      }),
    ).toBeNull();
    // The untouched week keeps its marker — releasing it would re-announce a
    // week whose kickoff never moved.
    expect(
      await prisma.setting.findUnique({
        where: { key: `weekReminder:${season.id}:${w2}` },
      }),
    ).not.toBeNull();
    expect(
      await prisma.setting.findUnique({
        where: {
          key: `weekReminder:${season.id}:${w2}:kickoff-cluster`,
        },
      }),
    ).not.toBeNull();
  });
});

describe("admin retimes announce on Discord", () => {
  async function linkCaptains(matchId: string) {
    const { proposer, responder } = await captainsOf(matchId);
    await prisma.user.update({ where: { id: proposer }, data: { discordId: "900000000000000001" } });
    await prisma.user.update({ where: { id: responder }, data: { discordId: "900000000000000002" } });
  }

  it("setMatchTime posts the new kickoff and mentions both captains", async () => {
    const { season, matches } = await seasonWithMatches();
    const target = matches[0];
    await linkCaptains(target.id);
    const send = vi.mocked(sendDiscordMessage);
    send.mockClear();

    const when = new Date(Date.now() + 6 * 864e5);
    const out = await setMatchTime(
      {},
      fd({
        matchId: target.id,
        expectedActiveSeasonId: season.id,
        scheduledAt: when.toISOString(),
        scheduledAtTs: String(when.getTime()),
      }),
    );

    expect(send).toHaveBeenCalledTimes(1);
    const [content, mentions] = send.mock.calls[0];
    expect(content).toContain("Kickoff moved");
    expect(content).toContain(`<t:${Math.floor(when.getTime() / 1000)}:F>`);
    expect(content).toContain(`/matches/${target.id}`);
    expect(mentions?.users?.slice().sort()).toEqual([
      "900000000000000001",
      "900000000000000002",
    ]);
    expect(out?.message).toContain("Discord accepted the kickoff notice for delivery");
  });

  it("reports an unqueued kickoff notice without retrying or undoing a saved retime", async () => {
    const { season, matches } = await seasonWithMatches();
    const target = matches[0];
    const send = vi.mocked(sendDiscordMessage);
    send.mockClear().mockResolvedValueOnce(false);
    const when = new Date(target.scheduledAt!.getTime() + 3600_000);
    const out = await setMatchTime({}, fd({
      matchId: target.id, expectedActiveSeasonId: season.id,
      expectedKickoff: String(target.scheduleRevision),
      scheduledAt: when.toISOString(), scheduledAtTs: String(when.getTime()),
    }));
    expect(out?.error).toBeUndefined();
    expect(out?.message).toContain("Tell captains and booked standins directly");
    expect(send).toHaveBeenCalledTimes(1);
    expect((await prisma.match.findUniqueOrThrow({ where: { id: target.id } })).scheduledAt).toEqual(when);
  });

  it("setWeekNight posts one message for the whole move", async () => {
    const { season, matches } = await seasonWithMatches();
    const week = matches[0].week;
    const send = vi.mocked(sendDiscordMessage);
    send.mockClear();

    const night = new Date(Date.now() + 5 * 864e5);
    await setWeekNight(
      { message: "" },
      fd({
        expectedActiveSeasonId: season.id,
        week: String(week),
        night: night.toISOString(),
        nightTs: String(night.getTime()),
      }),
    );

    const moved = matches.filter((m) => m.week === week);
    expect(moved.length).toBe(2);
    expect(send).toHaveBeenCalledTimes(1);
    const [content] = send.mock.calls[0];
    expect(content).toContain("Schedule moved");
    expect(content.match(/<t:\d+:F>/g)?.length).toBe(2);
  });

  it("setMatchTime on a fixture with no time says the kickoff is set, not moved", async () => {
    const { season, matches } = await seasonWithMatches();
    const target = matches[0];
    await prisma.match.update({
      where: { id: target.id },
      data: { scheduledAt: null },
    });
    const send = vi.mocked(sendDiscordMessage);
    send.mockClear();

    const when = new Date(Date.now() + 6 * 864e5);
    await setMatchTime(
      {},
      fd({
        matchId: target.id,
        expectedActiveSeasonId: season.id,
        scheduledAt: when.toISOString(),
        scheduledAtTs: String(when.getTime()),
      }),
    );

    expect(send).toHaveBeenCalledTimes(1);
    const [content] = send.mock.calls[0];
    expect(content).toContain("Kickoff set");
    expect(content).toContain(`plays <t:${Math.floor(when.getTime() / 1000)}:F>`);
    expect(content).not.toMatch(/moved/i);
  });

  it("names a playoff fixture's round in the retime post", async () => {
    const { season } = await seasonWithMatches();
    const teams = await prisma.team.findMany({
      where: { seasonId: season.id },
      orderBy: { draftOrder: "asc" },
    });
    // A 4-team bracket: its two first-round slots are the semifinals.
    const [semi] = await Promise.all(
      ["R0M0", "R0M1"].map((bracketSlot, i) =>
        prisma.match.create({
          data: {
            seasonId: season.id,
            week: 9,
            phase: MATCH_PHASE.PLAYOFF,
            bracketSlot,
            homeTeamId: teams[i * 2].id,
            awayTeamId: teams[i * 2 + 1].id,
            scheduledAt: new Date(Date.now() + 9 * 864e5),
          },
        }),
      ),
    );
    const send = vi.mocked(sendDiscordMessage);
    send.mockClear();

    expect(await announceAdminRetime([semi.id], 0)).toBe(true);
    const [content] = send.mock.calls[0];
    expect(content).toContain("Semifinal: **Home** vs **Away** now plays");
    expect(content).not.toContain("Playoffs:");
  });

  it("setWeekNight on an untimed week says the kickoffs are set", async () => {
    const { season, matches } = await seasonWithMatches();
    const week = matches[0].week;
    await prisma.match.updateMany({
      where: { seasonId: season.id, week },
      data: { scheduledAt: null },
    });
    const send = vi.mocked(sendDiscordMessage);
    send.mockClear();

    const night = new Date(Date.now() + 5 * 864e5);
    await setWeekNight(
      { message: "" },
      fd({
        expectedActiveSeasonId: season.id,
        week: String(week),
        night: night.toISOString(),
        nightTs: String(night.getTime()),
      }),
    );

    expect(send).toHaveBeenCalledTimes(1);
    const [content] = send.mock.calls[0];
    expect(content).toContain("Kickoffs set");
    expect(content).toContain("2 matches now have kickoff times");
    expect(content).not.toMatch(/moved/i);
  });

  it("an unchanged kickoff posts nothing", async () => {
    const { season, matches } = await seasonWithMatches();
    const target = matches[0];
    const send = vi.mocked(sendDiscordMessage);
    send.mockClear();
    await setMatchTime(
      {},
      fd({
        matchId: target.id,
        expectedActiveSeasonId: season.id,
        scheduledAt: target.scheduledAt!.toISOString(),
        scheduledAtTs: String(target.scheduledAt!.getTime()),
      }),
    );
    expect(send).not.toHaveBeenCalled();
  });
});
