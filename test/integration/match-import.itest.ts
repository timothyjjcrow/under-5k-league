import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { onceAt, setRaceHook } from "@/lib/race-hook";
import { prisma } from "@/lib/prisma";
import { steamIdToAccountId } from "@/lib/dota";
import { MATCH_PHASE, SEASON_STATUS } from "@/lib/constants";
import { resultNudgeKey, SETTING_KEYS } from "@/lib/settings";
import {
  deliverLeagueAnnouncements,
  enqueueLeagueAnnouncement,
  LEAGUE_ANNOUNCEMENT_STATUS,
} from "@/lib/league-announcement-outbox";
import {
  autoDetectGamesForMatch,
  gatherTeamAccounts,
  importGameForMatch,
  recomputeSeries,
  enrichStoredGames,
} from "@/lib/match-import";
import { anonymousBoxScorePlayers, makeSeason, makeTeam, makeUser } from "./factories";

// Keep the real module (steamIdToAccountId etc.) but stub the network fetches.
vi.mock("@/lib/dota", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/dota")>();
  return {
    ...actual,
    fetchOpenDotaMatch: vi.fn(),
    fetchRecentMatchIds: vi.fn(async () => [] as number[]),
  };
});
import { fetchOpenDotaMatch, fetchRecentMatchIds } from "@/lib/dota";

async function regularMatch(seasonId: string, homeId: string, awayId: string) {
  // A league match can only accept imported games after the auction has moved
  // into a playing phase. Keep every import fixture honest about that lifecycle
  // instead of relying on the old results-blind importer.
  await prisma.season.update({
    where: { id: seasonId },
    data: { status: "REGULAR_SEASON" },
  });
  return prisma.match.create({
    data: {
      seasonId,
      week: 1,
      phase: MATCH_PHASE.REGULAR,
      homeTeamId: homeId,
      awayTeamId: awayId,
    },
  });
}

async function addGame(
  matchId: string,
  dotaMatchId: string,
  winnerTeamId: string,
) {
  return prisma.game.create({
    data: {
      matchId,
      dotaMatchId,
      radiantWin: true,
      winnerTeamId,
      players: "[]",
    },
  });
}

async function addMember(seasonId: string, teamId: string, name: string) {
  const user = await makeUser(name);
  await prisma.teamMember.create({
    data: { seasonId, teamId, userId: user.id, isCaptain: false, price: 0 },
  });
  return steamIdToAccountId(user.steamId)!;
}

/**
 * A result nudge the outbox accepted but has not delivered yet (the queue
 * paused or backing off), as result-nudge-service leaves it.
 */
async function queueResultNudge(matchId: string) {
  const key = resultNudgeKey(matchId, 0);
  const eventId = randomUUID();
  await prisma.setting.create({
    data: { key, value: `sent:v2:${eventId}:${Date.now()}` },
  });
  return enqueueLeagueAnnouncement({
    content: "We couldn't find the games — captains: report them",
    dedupeKey: `nudge-source-${matchId}`,
    marker: { key, eventId },
  });
}

/** Delivery drops the nudge instead of posting it. */
async function expectNudgeDropped(queuedId: string) {
  const send = vi.fn(async () => true);
  await deliverLeagueAnnouncements({ send, limit: 1 });
  expect(send).not.toHaveBeenCalled();
  expect(
    await prisma.leagueAnnouncement.findUniqueOrThrow({
      where: { id: queuedId },
    }),
  ).toMatchObject({
    status: LEAGUE_ANNOUNCEMENT_STATUS.CANCELLED,
    lastErrorCode: "STALE_SOURCE",
  });
}

describe("recomputeSeries", () => {
  // The seam is global state — a hook left armed would fire inside an
  // unrelated test's recompute.
  afterEach(() => setRaceHook(null));

  it("rolls games up into the match series score + winner", async () => {
    const season = await makeSeason();
    const home = await makeTeam(season.id, "Home", 0);
    const away = await makeTeam(season.id, "Away", 1);
    const match = await regularMatch(season.id, home.id, away.id);
    await addGame(match.id, "1", home.id);
    await addGame(match.id, "2", home.id);
    await addGame(match.id, "3", away.id);

    await recomputeSeries(match.id);
    const m = await prisma.match.findUniqueOrThrow({ where: { id: match.id } });
    expect(m.homeScore).toBe(2);
    expect(m.awayScore).toBe(1);
    expect(m.winnerTeamId).toBe(home.id);
    expect(m.status).toBe("COMPLETED");
  });

  it("drops a queued 'we couldn't find your games' nudge when the series moves", async () => {
    const season = await makeSeason();
    const home = await makeTeam(season.id, "Home", 0);
    const away = await makeTeam(season.id, "Away", 1);
    const match = await regularMatch(season.id, home.id, away.id);
    const queued = await queueResultNudge(match.id);
    await addGame(match.id, "n1", home.id);

    await recomputeSeries(match.id);
    await expectNudgeDropped(queued.id);
  });

  it("reverts a match to SCHEDULED when it has no games", async () => {
    const season = await makeSeason();
    const home = await makeTeam(season.id, "Home", 0);
    const away = await makeTeam(season.id, "Away", 1);
    const match = await regularMatch(season.id, home.id, away.id);
    await recomputeSeries(match.id);
    const m = await prisma.match.findUniqueOrThrow({ where: { id: match.id } });
    expect(m.status).toBe("SCHEDULED");
    expect(m.winnerTeamId).toBeNull();
  });

  it("stays LIVE until a team clinches a best-of-3, then completes", async () => {
    const season = await makeSeason();
    const home = await makeTeam(season.id, "Home", 0);
    const away = await makeTeam(season.id, "Away", 1);
    const match = await prisma.match.create({
      data: {
        seasonId: season.id,
        week: 1,
        phase: MATCH_PHASE.REGULAR,
        homeTeamId: home.id,
        awayTeamId: away.id,
        bestOf: 3,
      },
    });

    await addGame(match.id, "g1", home.id); // 1-0: not clinched (needs 2)
    await recomputeSeries(match.id);
    let m = await prisma.match.findUniqueOrThrow({ where: { id: match.id } });
    expect(m.status).toBe("LIVE");
    expect(m.winnerTeamId).toBeNull();

    await addGame(match.id, "g2", home.id); // 2-0: clinched
    await recomputeSeries(match.id);
    m = await prisma.match.findUniqueOrThrow({ where: { id: match.id } });
    expect(m.status).toBe("COMPLETED");
    expect(m.winnerTeamId).toBe(home.id);
    expect(m.homeScore).toBe(2);
  });

  it("completes a best-of-2 as a draw when it ends 1-1", async () => {
    const season = await makeSeason();
    const home = await makeTeam(season.id, "Home", 0);
    const away = await makeTeam(season.id, "Away", 1);
    const match = await prisma.match.create({
      data: {
        seasonId: season.id,
        week: 1,
        phase: MATCH_PHASE.REGULAR,
        homeTeamId: home.id,
        awayTeamId: away.id,
        bestOf: 2,
      },
    });

    await addGame(match.id, "g1", home.id); // 1-0: Bo2 not finished yet
    await recomputeSeries(match.id);
    let m = await prisma.match.findUniqueOrThrow({ where: { id: match.id } });
    expect(m.status).toBe("LIVE");

    await addGame(match.id, "g2", away.id); // 1-1: all games played → draw
    await recomputeSeries(match.id);
    m = await prisma.match.findUniqueOrThrow({ where: { id: match.id } });
    expect(m.status).toBe("COMPLETED");
    expect(m.winnerTeamId).toBeNull();
    expect(m.homeScore).toBe(1);
    expect(m.awayScore).toBe(1);
  });

  // THE STALE-CALLER RACE. The series score is DERIVED from the game list, so
  // two callers holding different lists are not interchangeable: the one that
  // read fewer games must never write last. Games 2 and 3 of a Bo3 genuinely
  // do arrive together (a captain report next to an auto-sync scan, or two
  // /api/sync pings), and with a blind `update({ where: { id } })` the stale
  // caller reverted a COMPLETED 2-0 to a LIVE 1-0 that had already announced
  // itself and advanced the bracket — with no repair path, since auto-sync only
  // ever looks for NEW games and there were none left to find.
  //
  // Racing two real calls cannot produce this: whoever reads second reads the
  // full list, and the losing order showed up too rarely to test on. So the
  // rival commits AT the seam, between this caller's read and its swap.
  it("does not let a stale caller revert a series the rival just completed", async () => {
    const season = await makeSeason();
    const home = await makeTeam(season.id, "Home", 0);
    const away = await makeTeam(season.id, "Away", 1);
    const match = await prisma.match.create({
      data: {
        seasonId: season.id,
        week: 1,
        phase: MATCH_PHASE.REGULAR,
        homeTeamId: home.id,
        awayTeamId: away.id,
        bestOf: 3,
      },
    });
    await addGame(match.id, "g1", home.id); // 1-0, not yet rolled up

    let fired = false;
    setRaceHook(
      onceAt("match-import.recomputeSeries.beforeSwap", async () => {
        fired = true;
        // The rival's import of game 2 lands and clinches the Bo3. onceAt
        // keeps this from re-firing inside the rival's own recompute — or on
        // the outer caller's retry, which must see the real row.
        await addGame(match.id, "g2", home.id);
        await recomputeSeries(match.id);
      }),
    );

    // This caller read ONE game and is about to write 1-0 LIVE over 2-0.
    await recomputeSeries(match.id);

    expect(fired).toBe(true); // the seam was reached — not a vacuous pass
    const m = await prisma.match.findUniqueOrThrow({ where: { id: match.id } });
    expect(m.status).toBe("COMPLETED");
    expect(m.homeScore).toBe(2);
    expect(m.awayScore).toBe(0);
    expect(m.winnerTeamId).toBe(home.id);
  });

  // The other half of the CAS contract: a lost swap RETRIES rather than
  // giving up, because "who wrote last" says nothing about who read more.
  // Here the rival writes a score no game list supports, so only a recompute
  // from the current rows converges on the truth.
  it("recomputes from fresh rows after losing the swap", async () => {
    const season = await makeSeason();
    const home = await makeTeam(season.id, "Home", 0);
    const away = await makeTeam(season.id, "Away", 1);
    const match = await prisma.match.create({
      data: {
        seasonId: season.id,
        week: 1,
        phase: MATCH_PHASE.REGULAR,
        homeTeamId: home.id,
        awayTeamId: away.id,
        bestOf: 3,
      },
    });
    await addGame(match.id, "g1", home.id);

    let fired = false;
    setRaceHook(
      onceAt("match-import.recomputeSeries.beforeSwap", async () => {
        fired = true;
        // A rival moved the row off the values this caller read, but left the
        // game list alone — the first swap must lose and the retry must win.
        await prisma.match.update({
          where: { id: match.id },
          data: { homeScore: 9, awayScore: 9, status: "LIVE" },
        });
      }),
    );

    await recomputeSeries(match.id);

    expect(fired).toBe(true);
    const m = await prisma.match.findUniqueOrThrow({ where: { id: match.id } });
    expect(m.homeScore).toBe(1);
    expect(m.awayScore).toBe(0);
    expect(m.status).toBe("LIVE");
  });
});

describe("gatherTeamAccounts", () => {
  it("puts a standin's account into the team they fill for", async () => {
    const season = await makeSeason({ teamSize: 3 });
    const home = await makeTeam(season.id, "Home", 0);
    const away = await makeTeam(season.id, "Away", 1);
    const homePlayer = await makeUser("HomePlayer");
    await prisma.teamMember.create({
      data: {
        seasonId: season.id,
        teamId: home.id,
        userId: homePlayer.id,
        isCaptain: false,
        price: 0,
      },
    });
    const match = await regularMatch(season.id, home.id, away.id);
    const standin = await makeUser("Standin");
    await prisma.standinAssignment.create({
      data: {
        matchId: match.id,
        teamId: home.id,
        standinUserId: standin.id,
        replacingUserId: homePlayer.id,
      },
    });

    const { homeSet, awaySet } = await gatherTeamAccounts({
      id: match.id,
      seasonId: season.id,
      homeTeamId: home.id,
      awayTeamId: away.id,
      phase: match.phase,
    });
    const standinAcc = steamIdToAccountId(standin.steamId)!;
    expect(homeSet.has(standinAcc)).toBe(true);
    expect(awaySet.has(standinAcc)).toBe(false);
  });
});

describe("importGameForMatch", () => {
  afterEach(() => vi.mocked(fetchOpenDotaMatch).mockReset());

  it("refuses a valid-looking game before the league reaches a playing phase", async () => {
    const season = await makeSeason({
      teamSize: 3,
      status: "DRAFT",
    });
    const home = await makeTeam(season.id, "Home", 0);
    const away = await makeTeam(season.id, "Away", 1);
    const homeAccts: number[] = [];
    const awayAccts: number[] = [];
    for (let i = 0; i < 3; i++) {
      homeAccts.push(await addMember(season.id, home.id, `EarlyH${i}`));
      awayAccts.push(await addMember(season.id, away.id, `EarlyA${i}`));
    }
    const match = await prisma.match.create({
      data: {
        seasonId: season.id,
        week: 1,
        phase: MATCH_PHASE.REGULAR,
        homeTeamId: home.id,
        awayTeamId: away.id,
      },
    });
    vi.mocked(fetchOpenDotaMatch).mockResolvedValue({
      match_id: 554,
      radiant_win: true,
      duration: 2000,
      start_time: 1,
      players: [
        ...anonymousBoxScorePlayers(homeAccts.length, awayAccts.length),
        ...homeAccts.map((account_id, index) => ({
          account_id,
          player_slot: index,
          hero_id: 1,
          isRadiant: true,
          kills: 1,
          deaths: 0,
          assists: 0,
        })),
        ...awayAccts.map((account_id, index) => ({
          account_id,
          player_slot: 128 + index,
          hero_id: 2,
          isRadiant: false,
          kills: 0,
          deaths: 1,
          assists: 0,
        })),
      ],
    });

    const result = await importGameForMatch(match.id, "554");

    expect(result.ok).toBe(false);
    if (result.ok)
      throw new Error("expected the phase race to reject the import");
    expect(result.error).toMatch(/results are locked/i);
    expect(await prisma.game.count({ where: { matchId: match.id } })).toBe(0);
    expect(vi.mocked(fetchOpenDotaMatch)).not.toHaveBeenCalled();
  });

  it.each([
    [SEASON_STATUS.PLAYOFFS, MATCH_PHASE.REGULAR],
    [SEASON_STATUS.REGULAR_SEASON, MATCH_PHASE.PLAYOFF],
  ])(
    "refuses a %s season / %s fixture phase mismatch before fetching",
    async (seasonStatus, matchPhase) => {
      const season = await makeSeason({ status: seasonStatus });
      const home = await makeTeam(season.id, "Home", 0);
      const away = await makeTeam(season.id, "Away", 1);
      const match = await prisma.match.create({
        data: {
          seasonId: season.id,
          week: 1,
          phase: matchPhase,
          homeTeamId: home.id,
          awayTeamId: away.id,
        },
      });

      const result = await importGameForMatch(match.id, "553");

      expect(result).toEqual({
        ok: false,
        error: expect.stringMatching(/results are locked/i),
      });
      expect(await prisma.game.count({ where: { matchId: match.id } })).toBe(0);
      expect(vi.mocked(fetchOpenDotaMatch)).not.toHaveBeenCalled();
    },
  );

  it("commits the game, series projection, and result cursor together, then dedupes", async () => {
    const season = await makeSeason({ teamSize: 3 });
    const home = await makeTeam(season.id, "Home", 0);
    const away = await makeTeam(season.id, "Away", 1);
    const homeAccts: number[] = [];
    const awayAccts: number[] = [];
    for (let i = 0; i < 3; i++)
      homeAccts.push(await addMember(season.id, home.id, `H${i}`));
    for (let i = 0; i < 3; i++)
      awayAccts.push(await addMember(season.id, away.id, `A${i}`));
    const match = await regularMatch(season.id, home.id, away.id);
    const oldCursor = "2000-01-01T00:00:00.000Z";
    await prisma.setting.create({
      data: { key: SETTING_KEYS.RESULT_CHANGED_AT, value: oldCursor },
    });

    vi.mocked(fetchOpenDotaMatch).mockResolvedValue({
      match_id: 555,
      radiant_win: true,
      duration: 2000,
      start_time: 1,
      radiant_score: 30,
      dire_score: 20,
      players: [
        ...anonymousBoxScorePlayers(homeAccts.length, awayAccts.length),
        ...homeAccts.map((a, i) => ({
          account_id: a,
          player_slot: i,
          hero_id: 1,
          isRadiant: true,
          kills: 1,
          deaths: 0,
          assists: 0,
        })),
        ...awayAccts.map((a, i) => ({
          account_id: a,
          player_slot: 128 + i,
          hero_id: 2,
          isRadiant: false,
          kills: 0,
          deaths: 1,
          assists: 0,
        })),
      ],
    });

    const r = await importGameForMatch(match.id, "555");
    expect(r).toMatchObject({
      ok: true,
      homeScore: 1,
      awayScore: 0,
      winnerTeamId: home.id,
      status: "COMPLETED",
      decided: true,
    });

    // Read all three durable effects in one snapshot immediately after the
    // single import call returns. No follow-up recompute/cursor repair call is
    // needed to make the result coherent to another request.
    const snapshot = await prisma.$transaction(async (tx) => ({
      game: await tx.game.findUnique({ where: { dotaMatchId: "555" } }),
      match: await tx.match.findUniqueOrThrow({ where: { id: match.id } }),
      season: await tx.season.findUniqueOrThrow({ where: { id: season.id } }),
      cursor: await tx.setting.findUnique({
        where: { key: SETTING_KEYS.RESULT_CHANGED_AT },
      }),
    }));
    expect(snapshot.game).toMatchObject({
      matchId: match.id,
      winnerTeamId: home.id,
    });
    expect(snapshot.match).toMatchObject({
      winnerTeamId: home.id,
      homeScore: 1,
      awayScore: 0,
      status: "COMPLETED",
    });
    expect(snapshot.season.fantasyLockedAt).toBeInstanceOf(Date);
    expect(snapshot.cursor?.value).not.toBe(oldCursor);
    expect(Date.parse(snapshot.cursor?.value ?? "")).toBeGreaterThan(
      Date.parse(oldCursor),
    );

    // Same dota match id can't be imported twice.
    const dup = await importGameForMatch(match.id, "555");
    expect(dup.ok).toBe(false);
    expect(
      (await prisma.game.findMany({ where: { matchId: match.id } })).length,
    ).toBe(1);
  });

  it("keeps a freshly fetched nine-player box score out of the series", async () => {
    const season = await makeSeason({ teamSize: 3 });
    const home = await makeTeam(season.id, "Home", 0);
    const away = await makeTeam(season.id, "Away", 1);
    const match = await regularMatch(season.id, home.id, away.id);
    const players = anonymousBoxScorePlayers(0, 0);
    for (const [side, team] of [home, away].entries()) {
      for (let i = 0; i < 3; i++) {
        const account = await addMember(season.id, team.id, `Player ${side}-${i}`);
        Object.assign(players[5 * side + i], { account_id: account });
      }
    }
    vi.mocked(fetchOpenDotaMatch).mockResolvedValue({
      match_id: 557, start_time: 1, duration: 2000, radiant_win: true, players: players.slice(0, 9),
    });
    expect(await importGameForMatch(match.id, "557")).toMatchObject({
      ok: false, code: "RETRYABLE", error: expect.stringMatching(/complete final box score/),
    });
    expect(await prisma.game.count({ where: { matchId: match.id } })).toBe(0);
    expect(await prisma.match.findUniqueOrThrow({ where: { id: match.id } }))
      .toMatchObject({ status: "SCHEDULED", homeScore: 0, awayScore: 0 });
  });

  it("rejects a game that isn't between the two teams", async () => {
    const season = await makeSeason({ teamSize: 3 });
    const home = await makeTeam(season.id, "Home", 0);
    const away = await makeTeam(season.id, "Away", 1);
    for (let i = 0; i < 3; i++) await addMember(season.id, home.id, `H${i}`);
    for (let i = 0; i < 3; i++) await addMember(season.id, away.id, `A${i}`);
    const match = await regularMatch(season.id, home.id, away.id);

    // Ten unrelated accounts.
    vi.mocked(fetchOpenDotaMatch).mockResolvedValue({
      match_id: 777,
      radiant_win: true,
      duration: 2000,
      start_time: 1,
      players: Array.from({ length: 10 }, (_, i) => ({
        account_id: 900000 + i,
        player_slot: i < 5 ? i : 123 + i,
        hero_id: 1,
        isRadiant: i < 5,
        kills: 0,
        deaths: 0,
        assists: 0,
      })),
    });

    const r = await importGameForMatch(match.id, "777");
    expect(r.ok).toBe(false);
    expect(await prisma.game.count({ where: { matchId: match.id } })).toBe(0);
  });

  it("drops a queued 'we couldn't find your games' nudge once the game imports", async () => {
    const season = await makeSeason({ teamSize: 3 });
    const home = await makeTeam(season.id, "Home", 0);
    const away = await makeTeam(season.id, "Away", 1);
    const homeAccts: number[] = [];
    const awayAccts: number[] = [];
    for (let i = 0; i < 3; i++)
      homeAccts.push(await addMember(season.id, home.id, `H${i}`));
    for (let i = 0; i < 3; i++)
      awayAccts.push(await addMember(season.id, away.id, `A${i}`));
    const match = await regularMatch(season.id, home.id, away.id);
    const queued = await queueResultNudge(match.id);

    vi.mocked(fetchOpenDotaMatch).mockResolvedValue({
      match_id: 556,
      radiant_win: true,
      duration: 2000,
      start_time: 1,
      players: [
        ...anonymousBoxScorePlayers(homeAccts.length, awayAccts.length),
        ...homeAccts.map((a, i) => ({
          account_id: a,
          player_slot: i,
          hero_id: 1,
          isRadiant: true,
          kills: 1,
          deaths: 0,
          assists: 0,
        })),
        ...awayAccts.map((a, i) => ({
          account_id: a,
          player_slot: 128 + i,
          hero_id: 2,
          isRadiant: false,
          kills: 0,
          deaths: 1,
          assists: 0,
        })),
      ],
    });

    expect((await importGameForMatch(match.id, "556")).ok).toBe(true);
    await expectNudgeDropped(queued.id);
  });
});

describe("autoDetectGamesForMatch", () => {
  afterEach(() => {
    vi.mocked(fetchOpenDotaMatch).mockReset();
    vi.mocked(fetchRecentMatchIds).mockReset();
  });

  // An OpenDota match with the given accounts on each side.
  function gameOf(
    matchId: number,
    radiant: number[],
    dire: number[],
    radiantWin: boolean,
    startTime = 1_700_000_000,
  ) {
    return {
      match_id: matchId,
      radiant_win: radiantWin,
      duration: 2100,
      start_time: startTime,
      radiant_score: 25,
      dire_score: 18,
      players: [
        ...radiant.map((a, i) => ({
          account_id: a,
          player_slot: i,
          hero_id: i + 1,
          isRadiant: true,
          kills: 5,
          deaths: 2,
          assists: 7,
        })),
        ...dire.map((a, i) => ({
          account_id: a,
          player_slot: 128 + i,
          hero_id: i + 20,
          isRadiant: false,
          kills: 2,
          deaths: 5,
          assists: 4,
        })),
      ],
    };
  }

  async function roster(
    seasonId: string,
    teamId: string,
    prefix: string,
    n: number,
  ) {
    const accts: number[] = [];
    for (let i = 0; i < n; i++)
      accts.push(await addMember(seasonId, teamId, `${prefix}${i}`));
    return accts;
  }

  it("finds the real match from the players who played and skips an unrelated pub", async () => {
    const season = await makeSeason({
      teamSize: 5,
      status: "REGULAR_SEASON",
    });
    const home = await makeTeam(season.id, "Home", 0);
    const away = await makeTeam(season.id, "Away", 1);
    const homeAccts = await roster(season.id, home.id, "H", 5);
    const awayAccts = await roster(season.id, away.id, "A", 5);
    const match = await regularMatch(season.id, home.id, away.id);

    const REAL = 8001;
    const PUB = 9999; // a 4-stack pub some home players queued — must be ignored
    const recent = new Map<number, number[]>();
    homeAccts.forEach((a, i) => recent.set(a, i < 4 ? [REAL, PUB] : [REAL]));
    awayAccts.forEach((a) => recent.set(a, [REAL]));
    vi.mocked(fetchRecentMatchIds).mockImplementation(
      async (acc) => recent.get(acc) ?? [],
    );

    vi.mocked(fetchOpenDotaMatch).mockImplementation(async (id) => {
      if (id === String(REAL)) return gameOf(REAL, homeAccts, awayAccts, true);
      if (id === String(PUB))
        // Home 4-stack + 6 strangers: classifyGame can't find the away team.
        return gameOf(
          PUB,
          homeAccts.slice(0, 4),
          [70001, 70002, 70003, 70004, 70005, 70006],
          true,
        );
      return null;
    });

    const res = await autoDetectGamesForMatch(match.id);
    expect(res.imported).toBe(1); // only the real match, not the pub

    const games = await prisma.game.findMany({ where: { matchId: match.id } });
    expect(games).toHaveLength(1);
    expect(games[0].dotaMatchId).toBe(String(REAL));
    const m = await prisma.match.findUniqueOrThrow({ where: { id: match.id } });
    expect(m.winnerTeamId).toBe(home.id); // home = Radiant, Radiant won
    expect(m.status).toBe("COMPLETED");
  });

  it("attributes a standin's game to the team they filled in for", async () => {
    const season = await makeSeason({ teamSize: 5 });
    const home = await makeTeam(season.id, "Home", 0);
    const away = await makeTeam(season.id, "Away", 1);
    // Home fields 4 regulars + a benched 5th who a standin replaces this week.
    const homeRegulars = await roster(season.id, home.id, "H", 4);
    const benched = await makeUser("Benched");
    await prisma.teamMember.create({
      data: {
        seasonId: season.id,
        teamId: home.id,
        userId: benched.id,
        isCaptain: false,
        price: 0,
      },
    });
    const awayAccts = await roster(season.id, away.id, "A", 5);
    const match = await regularMatch(season.id, home.id, away.id);

    const standin = await makeUser("Standin");
    const standinAcc = steamIdToAccountId(standin.steamId)!;
    await prisma.standinAssignment.create({
      data: {
        matchId: match.id,
        teamId: home.id,
        standinUserId: standin.id,
        replacingUserId: benched.id,
      },
    });

    // The lineup that actually played: 4 regulars + the standin (benched sat out).
    const homeOnField = [...homeRegulars, standinAcc];
    const REAL = 8100;
    const recent = new Map<number, number[]>();
    [...homeOnField, ...awayAccts].forEach((a) => recent.set(a, [REAL]));
    vi.mocked(fetchRecentMatchIds).mockImplementation(
      async (acc) => recent.get(acc) ?? [],
    );
    vi.mocked(fetchOpenDotaMatch).mockImplementation(async (id) =>
      id === String(REAL) ? gameOf(REAL, homeOnField, awayAccts, false) : null,
    );

    const res = await autoDetectGamesForMatch(match.id);
    expect(res.imported).toBe(1);

    const game = await prisma.game.findFirstOrThrow({
      where: { matchId: match.id },
    });
    const players = JSON.parse(game.players) as {
      userId: string | null;
      teamId: string | null;
    }[];
    const standinRow = players.find((p) => p.userId === standin.id);
    expect(standinRow?.teamId).toBe(home.id); // counted for the team they covered
    const m = await prisma.match.findUniqueOrThrow({ where: { id: match.id } });
    expect(m.winnerTeamId).toBe(away.id); // home was Radiant, Radiant lost
  });

  it("imports every game of a best-of-3 and rolls the series up", async () => {
    const season = await makeSeason({
      teamSize: 5,
      status: "REGULAR_SEASON",
    });
    const home = await makeTeam(season.id, "Home", 0);
    const away = await makeTeam(season.id, "Away", 1);
    const homeAccts = await roster(season.id, home.id, "H", 5);
    const awayAccts = await roster(season.id, away.id, "A", 5);
    const match = await prisma.match.create({
      data: {
        seasonId: season.id,
        week: 1,
        phase: MATCH_PHASE.REGULAR,
        homeTeamId: home.id,
        awayTeamId: away.id,
        bestOf: 3,
      },
    });

    const G1 = 8201;
    const G2 = 8202;
    const recent = new Map<number, number[]>();
    [...homeAccts, ...awayAccts].forEach((a) => recent.set(a, [G1, G2]));
    vi.mocked(fetchRecentMatchIds).mockImplementation(
      async (acc) => recent.get(acc) ?? [],
    );
    vi.mocked(fetchOpenDotaMatch).mockImplementation(async (id) => {
      if (id === String(G1)) return gameOf(G1, homeAccts, awayAccts, true); // home wins
      if (id === String(G2)) return gameOf(G2, homeAccts, awayAccts, true); // home wins
      return null;
    });

    const res = await autoDetectGamesForMatch(match.id);
    expect(res.imported).toBe(2);
    const m = await prisma.match.findUniqueOrThrow({ where: { id: match.id } });
    expect(m.homeScore).toBe(2);
    expect(m.awayScore).toBe(0);
    expect(m.winnerTeamId).toBe(home.id);
    expect(m.status).toBe("COMPLETED");
  });

  it("never mistakes an older game with the same players for the one just played", async () => {
    const season = await makeSeason({ teamSize: 5 });
    const home = await makeTeam(season.id, "Home", 0);
    const away = await makeTeam(season.id, "Away", 1);
    const homeAccts = await roster(season.id, home.id, "H", 5);
    const awayAccts = await roster(season.id, away.id, "A", 5);
    const match = await regularMatch(season.id, home.id, away.id); // bestOf 1

    // The exact same 10 players appear in TWO games in everyone's recent list:
    // an old meeting (last month) and the one they just played.
    const OLD = 8400;
    const NEW = 8401;
    const recent = new Map<number, number[]>();
    [...homeAccts, ...awayAccts].forEach((a) => recent.set(a, [NEW, OLD]));
    vi.mocked(fetchRecentMatchIds).mockImplementation(
      async (acc) => recent.get(acc) ?? [],
    );
    vi.mocked(fetchOpenDotaMatch).mockImplementation(async (id) => {
      if (id === String(OLD))
        return gameOf(OLD, awayAccts, homeAccts, true, 1_600_000_000); // away won the old one
      if (id === String(NEW))
        return gameOf(NEW, homeAccts, awayAccts, true, 1_700_000_000); // home won today
      return null;
    });

    const res = await autoDetectGamesForMatch(match.id);
    expect(res.imported).toBe(1); // bestOf 1 → only the most recent valid game

    const games = await prisma.game.findMany({ where: { matchId: match.id } });
    expect(games).toHaveLength(1);
    expect(games[0].dotaMatchId).toBe(String(NEW)); // the game just played, not the old one
    const m = await prisma.match.findUniqueOrThrow({ where: { id: match.id } });
    expect(m.winnerTeamId).toBe(home.id); // today's result, not last month's
  });

  it("won't re-attribute a game already recorded for another match", async () => {
    const season = await makeSeason({ teamSize: 5 });
    const home = await makeTeam(season.id, "Home", 0);
    const away = await makeTeam(season.id, "Away", 1);
    const homeAccts = await roster(season.id, home.id, "H", 5);
    const awayAccts = await roster(season.id, away.id, "A", 5);
    // Same two teams meet twice (e.g. regular season + a playoff rematch).
    const week1 = await regularMatch(season.id, home.id, away.id);
    const rematch = await regularMatch(season.id, home.id, away.id);

    const REAL = 8300;
    vi.mocked(fetchOpenDotaMatch).mockImplementation(async (id) =>
      id === String(REAL) ? gameOf(REAL, homeAccts, awayAccts, true) : null,
    );
    // The week-1 game is recorded against week 1.
    expect((await importGameForMatch(week1.id, String(REAL))).ok).toBe(true);

    // Auto-detecting the rematch must NOT steal week 1's game.
    const recent = new Map<number, number[]>();
    [...homeAccts, ...awayAccts].forEach((a) => recent.set(a, [REAL]));
    vi.mocked(fetchRecentMatchIds).mockImplementation(
      async (acc) => recent.get(acc) ?? [],
    );

    const res = await autoDetectGamesForMatch(rematch.id);
    expect(res.imported).toBe(0);
    expect(await prisma.game.count({ where: { matchId: rematch.id } })).toBe(0);
    expect(await prisma.game.count({ where: { matchId: week1.id } })).toBe(1);
  });

  it("stops at the first player OpenDota can't answer, before asking the rest", async () => {
    const season = await makeSeason({ teamSize: 5, status: "REGULAR_SEASON" });
    const home = await makeTeam(season.id, "Home", 0);
    const away = await makeTeam(season.id, "Away", 1);
    const homeAccts = await roster(season.id, home.id, "H", 5);
    const awayAccts = await roster(season.id, away.id, "A", 5);
    const match = await regularMatch(season.id, home.id, away.id);

    // The second lookup times out (null). The other nine would all list the
    // game, but a scan missing one history can't prove the series, so asking
    // them would only wait out more timeouts.
    const REAL = 8501;
    let asked = 0;
    vi.mocked(fetchRecentMatchIds).mockImplementation(async () => {
      asked++;
      return asked === 2 ? null : [REAL];
    });
    vi.mocked(fetchOpenDotaMatch).mockImplementation(async (id) =>
      id === String(REAL) ? gameOf(REAL, homeAccts, awayAccts, true) : null,
    );

    const res = await autoDetectGamesForMatch(match.id);
    expect(res).toMatchObject({
      imported: 0,
      scanned: 2,
      unreachable: true,
      pending: true,
    });
    expect(asked).toBe(2);
    expect(fetchOpenDotaMatch).not.toHaveBeenCalled();
    expect(await prisma.game.count({ where: { matchId: match.id } })).toBe(0);
  });
});

describe("enrichStoredGames", () => {
  afterEach(() => vi.mocked(fetchOpenDotaMatch).mockReset());

  const LEGACY_LINE = {
    accountId: 111,
    heroId: 7,
    isRadiant: true,
    kills: 3,
    deaths: 1,
    assists: 9,
    personaname: "old",
    netWorth: 12000,
    gpm: 480,
    lastHits: 150,
    userId: "user-legacy",
    teamId: "team-legacy",
  };

  async function legacyGame(
    dotaMatchId: string,
    lines: unknown[] = [LEGACY_LINE],
  ) {
    // Each game gets its own season, and only one season can be active.
    // Backfill reads every season's games, so the earlier ones are archived.
    await prisma.season.updateMany({
      where: { isActive: true },
      data: { isActive: false },
    });
    const season = await makeSeason();
    const home = await makeTeam(season.id, "Home", 0);
    const away = await makeTeam(season.id, "Away", 1);
    const match = await regularMatch(season.id, home.id, away.id);
    return prisma.game.create({
      data: {
        matchId: match.id,
        dotaMatchId,
        radiantWin: true,
        winnerTeamId: home.id,
        players: JSON.stringify(lines),
      },
    });
  }

  it("merges report-card fields into legacy lines without touching attribution", async () => {
    const game = await legacyGame("9001");
    vi.mocked(fetchOpenDotaMatch).mockResolvedValue({
      match_id: 9001,
      radiant_win: true,
      duration: 2000,
      start_time: 1,
      players: [
        {
          account_id: 111,
          player_slot: 0,
          hero_id: 7,
          isRadiant: true,
          kills: 3,
          deaths: 1,
          assists: 9,
          xp_per_min: 610,
          denies: 12,
          hero_damage: 24000,
          benchmarks: { gold_per_min: { raw: 480, pct: 0.66 } },
        },
      ],
    });

    const res = await enrichStoredGames();
    expect(res.enriched).toBe(1);
    expect(res.failed).toBe(0);
    expect(res.remaining).toBe(0);

    const stored = await prisma.game.findUniqueOrThrow({
      where: { id: game.id },
    });
    const lines = JSON.parse(stored.players);
    expect(lines[0]).toMatchObject({
      // attribution and original stats untouched
      userId: "user-legacy",
      teamId: "team-legacy",
      kills: 3,
      netWorth: 12000,
      // new fields merged in
      xpm: 610,
      denies: 12,
      heroDamage: 24000,
      benchmarks: { gold_per_min: { raw: 480, pct: 0.66 } },
    });
    expect(await prisma.setting.findUnique({ where: { key: SETTING_KEYS.PUBLIC_GAME_REVISION } }))
      .toMatchObject({ value: expect.any(String) });
    expect(await prisma.setting.findUnique({ where: { key: SETTING_KEYS.RESULT_CHANGED_AT } }))
      .toMatchObject({ value: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/) });

    // Second run finds nothing left to enrich and never hits the network.
    vi.mocked(fetchOpenDotaMatch).mockClear();
    const again = await enrichStoredGames();
    expect(again.enriched).toBe(0);
    expect(again.remaining).toBe(0);
    expect(vi.mocked(fetchOpenDotaMatch)).not.toHaveBeenCalled();
  });

  const OD_ITEMS = {
    item_0: 1,
    item_1: 63,
    item_2: 0,
    item_3: 116,
    item_4: 0,
    item_5: 0,
    backpack_0: 36,
    backpack_1: 0,
    backpack_2: 0,
    item_neutral: 359,
    item_neutral2: 1583,
  };

  it("backfills end-of-game items, keeping a stored report card", async () => {
    const benchmarks = { gold_per_min: { raw: 480, pct: 0.5 } };
    const game = await legacyGame("9011", [{ ...LEGACY_LINE, xpm: 600, benchmarks }]);
    vi.mocked(fetchOpenDotaMatch).mockResolvedValue({
      match_id: 9011,
      radiant_win: true,
      duration: 2000,
      start_time: 1,
      players: [
        {
          account_id: 111,
          player_slot: 0,
          hero_id: 7,
          isRadiant: true,
          kills: 3,
          deaths: 1,
          assists: 9,
          xp_per_min: 999,
          // A later fetch without percentiles must not wipe the stored ones.
          benchmarks: null,
          ...OD_ITEMS,
        },
      ],
    });

    // Benchmarks alone no longer make a game "done": it lacks items.
    expect(await enrichStoredGames()).toMatchObject({ enriched: 1, remaining: 0 });
    const [line] = JSON.parse(
      (await prisma.game.findUniqueOrThrow({ where: { id: game.id } })).players,
    );
    expect(line).toMatchObject({
      userId: "user-legacy",
      xpm: 600,
      benchmarks,
      items: [1, 63, 0, 116, 0, 0],
      backpack: [36, 0, 0],
      neutral: 359,
      neutralEnchantment: 1583,
    });

    vi.mocked(fetchOpenDotaMatch).mockClear();
    expect(await enrichStoredGames()).toMatchObject({ enriched: 0, remaining: 0 });
    expect(vi.mocked(fetchOpenDotaMatch)).not.toHaveBeenCalled();
  });

  it("never replaces items a line already has", async () => {
    const stored = { items: [41, 0, 0, 0, 0, 0], backpack: [0, 0, 0], neutral: null, neutralEnchantment: null };
    const game = await legacyGame("9012", [{ ...LEGACY_LINE, ...stored }]);
    vi.mocked(fetchOpenDotaMatch).mockResolvedValue({
      match_id: 9012,
      radiant_win: true,
      duration: 2000,
      start_time: 1,
      players: [
        {
          account_id: 111,
          player_slot: 0,
          hero_id: 7,
          isRadiant: true,
          kills: 3,
          deaths: 1,
          assists: 9,
          benchmarks: { gold_per_min: { raw: 480, pct: 0.66 } },
          ...OD_ITEMS,
        },
      ],
    });

    expect(await enrichStoredGames()).toMatchObject({ enriched: 1, remaining: 0 });
    const [line] = JSON.parse(
      (await prisma.game.findUniqueOrThrow({ where: { id: game.id } })).players,
    );
    expect(line).toMatchObject({ ...stored, benchmarks: { gold_per_min: { raw: 480, pct: 0.66 } } });
  });

  // What an import from saved evidence stored while that evidence dropped
  // the item fields: a full report card and no build.
  const NO_BUILD = { items: null, backpack: null, neutral: null, neutralEnchantment: null };

  it("re-checks a null build once and fills it from OpenDota", async () => {
    const benchmarks = { gold_per_min: { raw: 480, pct: 0.5 } };
    const game = await legacyGame("9014", [{ ...LEGACY_LINE, xpm: 600, benchmarks, ...NO_BUILD }]);
    vi.mocked(fetchOpenDotaMatch).mockResolvedValue({
      match_id: 9014,
      radiant_win: true,
      duration: 2000,
      start_time: 1,
      players: [
        {
          account_id: 111,
          player_slot: 0,
          hero_id: 7,
          isRadiant: true,
          kills: 3,
          deaths: 1,
          assists: 9,
          xp_per_min: 999,
          benchmarks: null,
          ...OD_ITEMS,
        },
      ],
    });

    expect(await enrichStoredGames()).toMatchObject({ enriched: 1, remaining: 0 });
    const [line] = JSON.parse(
      (await prisma.game.findUniqueOrThrow({ where: { id: game.id } })).players,
    );
    expect(line).toEqual({
      ...LEGACY_LINE,
      xpm: 600,
      benchmarks,
      denies: null,
      level: null,
      heroDamage: null,
      towerDamage: null,
      heroHealing: null,
      items: [1, 63, 0, 116, 0, 0],
      backpack: [36, 0, 0],
      neutral: 359,
      neutralEnchantment: 1583,
    });

    vi.mocked(fetchOpenDotaMatch).mockClear();
    expect(await enrichStoredGames()).toMatchObject({ enriched: 0, remaining: 0 });
    expect(vi.mocked(fetchOpenDotaMatch)).not.toHaveBeenCalled();
  });

  it("asks about a null build only once when OpenDota has none", async () => {
    const benchmarks = { gold_per_min: { raw: 480, pct: 0.5 } };
    const game = await legacyGame("9015", [{ ...LEGACY_LINE, benchmarks, ...NO_BUILD }]);
    vi.mocked(fetchOpenDotaMatch).mockResolvedValue({
      match_id: 9015,
      radiant_win: true,
      duration: 2000,
      start_time: 1,
      players: [
        { account_id: 111, player_slot: 0, hero_id: 7, isRadiant: true, kills: 3, deaths: 1, assists: 9 },
      ],
    });

    expect(await enrichStoredGames()).toMatchObject({ enriched: 1, remaining: 0 });
    const [line] = JSON.parse(
      (await prisma.game.findUniqueOrThrow({ where: { id: game.id } })).players,
    );
    expect(line).toMatchObject({ ...NO_BUILD, benchmarks, itemsChecked: true });

    vi.mocked(fetchOpenDotaMatch).mockClear();
    expect(await enrichStoredGames()).toMatchObject({ enriched: 0, remaining: 0 });
    expect(vi.mocked(fetchOpenDotaMatch)).not.toHaveBeenCalled();
  });

  it("asks about a null build only once when OpenDota no longer has the game", async () => {
    const benchmarks = { gold_per_min: { raw: 480, pct: 0.5 } };
    const game = await legacyGame("9016", [{ ...LEGACY_LINE, benchmarks, ...NO_BUILD }]);
    vi.mocked(fetchOpenDotaMatch).mockImplementation(async (_id, _o, report) => {
      if (report) report.missing = true;
      return null;
    });

    expect(await enrichStoredGames()).toMatchObject({ failed: 1, remaining: 0 });
    const [line] = JSON.parse(
      (await prisma.game.findUniqueOrThrow({ where: { id: game.id } })).players,
    );
    expect(line).toEqual({ ...LEGACY_LINE, benchmarks, ...NO_BUILD, itemsChecked: true });

    vi.mocked(fetchOpenDotaMatch).mockClear();
    expect(await enrichStoredGames()).toMatchObject({ failed: 0, remaining: 0 });
    expect(vi.mocked(fetchOpenDotaMatch)).not.toHaveBeenCalled();
  });

  it("keeps a stored report card when OpenDota no longer has the game", async () => {
    const benchmarks = { gold_per_min: { raw: 480, pct: 0.5 } };
    const game = await legacyGame("9013", [{ ...LEGACY_LINE, benchmarks }]);
    vi.mocked(fetchOpenDotaMatch).mockImplementation(async (_id, _o, report) => {
      if (report) report.missing = true;
      return null;
    });

    expect(await enrichStoredGames()).toMatchObject({ failed: 1, remaining: 0 });
    const [line] = JSON.parse(
      (await prisma.game.findUniqueOrThrow({ where: { id: game.id } })).players,
    );
    expect(line).toEqual({
      ...LEGACY_LINE,
      benchmarks,
      items: null,
      backpack: null,
      neutral: null,
      neutralEnchantment: null,
      itemsChecked: true,
    });
  });

  it("matches an accountless line by side + hero and stamps benchmarks: null", async () => {
    const game = await legacyGame("9002", [
      { ...LEGACY_LINE, accountId: null, heroId: 42, isRadiant: false },
    ]);
    vi.mocked(fetchOpenDotaMatch).mockResolvedValue({
      match_id: 9002,
      radiant_win: true,
      duration: 2000,
      start_time: 1,
      players: [
        {
          account_id: null,
          player_slot: 128,
          hero_id: 42,
          isRadiant: false,
          kills: 0,
          deaths: 0,
          assists: 0,
          xp_per_min: 333,
          // no benchmarks from OpenDota for this one
        },
      ],
    });

    const res = await enrichStoredGames();
    expect(res.enriched).toBe(1);
    const stored = await prisma.game.findUniqueOrThrow({
      where: { id: game.id },
    });
    const lines = JSON.parse(stored.players);
    expect(lines[0].xpm).toBe(333);
    // the null marker still lands, so this game never rescans
    expect(lines[0].benchmarks).toBeNull();
    expect(await enrichStoredGames()).toMatchObject({
      enriched: 0,
      remaining: 0,
    });
  });

  it("counts a game OpenDota can't return as failed and leaves it for retry", async () => {
    await legacyGame("9003");
    vi.mocked(fetchOpenDotaMatch).mockResolvedValue(null);

    const res = await enrichStoredGames();
    expect(res.enriched).toBe(0);
    expect(res.failed).toBe(1);
    expect(res.remaining).toBe(1); // still waiting on OpenDota

    // The stored JSON is untouched — no benchmarks marker was stamped.
    const count = await prisma.game.count({
      where: { NOT: { players: { contains: '"benchmarks":' } } },
    });
    expect(count).toBe(1);
    expect(await prisma.setting.findUnique({ where: { key: SETTING_KEYS.PUBLIC_GAME_REVISION } }))
      .toMatchObject({ value: expect.any(String) });
  });

  it("marks a game OpenDota no longer has as done, so it isn't fetched again", async () => {
    const game = await legacyGame("9004");
    vi.mocked(fetchOpenDotaMatch).mockImplementation(async (_id, _o, report) => {
      if (report) report.missing = true;
      return null;
    });

    expect(await enrichStoredGames()).toMatchObject({
      enriched: 0,
      failed: 1,
      remaining: 0,
    });
    const [line] = JSON.parse(
      (await prisma.game.findUniqueOrThrow({ where: { id: game.id } })).players,
    );
    // The done markers and nothing else: attribution and stats as they were.
    expect(line).toEqual({
      ...LEGACY_LINE,
      benchmarks: null,
      items: null,
      backpack: null,
      neutral: null,
      neutralEnchantment: null,
      itemsChecked: true,
    });

    vi.mocked(fetchOpenDotaMatch).mockClear();
    expect(await enrichStoredGames()).toMatchObject({ failed: 0, remaining: 0 });
    expect(vi.mocked(fetchOpenDotaMatch)).not.toHaveBeenCalled();
  });

  it("a missing game doesn't stop a stopOnFailure batch; a refusal does", async () => {
    // Queue order is fetchedAt, oldest first.
    for (const [i, id] of ["9005", "9006", "9007"].entries()) {
      const game = await legacyGame(id);
      await prisma.game.update({
        where: { id: game.id },
        data: { fetchedAt: new Date(Date.now() - (10 - i) * 60_000) },
      });
    }
    vi.mocked(fetchOpenDotaMatch).mockImplementation(async (id, _o, report) => {
      if (id === "9005" && report) report.missing = true;
      return null;
    });

    const res = await enrichStoredGames(3, { stopOnFailure: true });

    // 9005 is marked done and the batch carries on to 9006, which OpenDota
    // refuses: that ends the batch before 9007.
    expect(res).toMatchObject({ failed: 2, remaining: 2, stoppedOnFailure: true });
    expect(vi.mocked(fetchOpenDotaMatch).mock.calls.map(([id]) => id)).toEqual([
      "9005",
      "9006",
    ]);
  });

  it("preserves an identity correction committed during the provider lookup", async () => {
    const game = await legacyGame("9006");
    const corrected = JSON.stringify([{ ...LEGACY_LINE, userId: "corrected-user", teamId: "corrected-team" }]);
    vi.mocked(fetchOpenDotaMatch).mockImplementation(async () => {
      await prisma.game.update({ where: { id: game.id }, data: { players: corrected } });
      return { match_id: 9006, radiant_win: true, duration: 2000, start_time: 1, players: [] };
    });

    expect(await enrichStoredGames()).toMatchObject({ enriched: 0, failed: 1, remaining: 1 });
    expect((await prisma.game.findUniqueOrThrow({ where: { id: game.id } })).players).toBe(corrected);
    expect(await prisma.setting.findUnique({ where: { key: SETTING_KEYS.PUBLIC_GAME_REVISION } })).toBeNull();
  });

  it("does not requeue or stamp a newer boxscore after a failed provider lookup", async () => {
    const game = await legacyGame("9007");
    const originalFetchedAt = new Date(Date.now() - 60_000);
    await prisma.game.update({ where: { id: game.id }, data: { fetchedAt: originalFetchedAt } });
    const corrected = JSON.stringify([{ ...LEGACY_LINE, userId: "corrected-user" }]);
    vi.mocked(fetchOpenDotaMatch).mockImplementation(async () => {
      await prisma.game.update({ where: { id: game.id }, data: { players: corrected } });
      return null;
    });

    expect(await enrichStoredGames()).toMatchObject({ enriched: 0, failed: 1, remaining: 1 });
    expect(await prisma.game.findUniqueOrThrow({ where: { id: game.id } }))
      .toMatchObject({ players: corrected, fetchedAt: originalFetchedAt });
    expect(await prisma.setting.findUnique({ where: { key: SETTING_KEYS.PUBLIC_GAME_REVISION } })).toBeNull();
  });

  it("tolerates a game removed during provider IO and reports the actual remaining queue", async () => {
    const game = await legacyGame("9008");
    vi.mocked(fetchOpenDotaMatch).mockImplementation(async () => {
      await prisma.game.delete({ where: { id: game.id } });
      return { match_id: 9008, radiant_win: true, duration: 2000, start_time: 1, players: [] };
    });

    expect(await enrichStoredGames()).toMatchObject({ enriched: 0, failed: 1, remaining: 0 });
    expect(await prisma.game.count()).toBe(0);
    expect(await prisma.setting.findUnique({ where: { key: SETTING_KEYS.PUBLIC_GAME_REVISION } })).toBeNull();
  });

  it("rotates a failing game to the back so it can't starve the batch", async () => {
    // The dead game is the OLDEST candidate — without rotation it would own
    // the head slot of a limit-1 batch forever and 9005 would never enrich.
    // Both fetchedAts sit firmly in the past so the requeue's "now" can't
    // collide with them within a millisecond.
    const dead = await legacyGame("9004");
    await prisma.game.update({
      where: { id: dead.id },
      data: { fetchedAt: new Date(Date.now() - 60_000) },
    });
    const alive9005 = await legacyGame("9005");
    await prisma.game.update({
      where: { id: alive9005.id },
      data: { fetchedAt: new Date(Date.now() - 30_000) },
    });
    vi.mocked(fetchOpenDotaMatch).mockImplementation(async (id) =>
      id === "9005"
        ? {
            match_id: 9005,
            radiant_win: true,
            duration: 1,
            start_time: 1,
            players: [],
          }
        : null,
    );

    const first = await enrichStoredGames(1);
    expect(first).toMatchObject({ enriched: 0, failed: 1 });

    const second = await enrichStoredGames(1);
    expect(second).toMatchObject({ enriched: 1, failed: 0 });
    const alive = await prisma.game.findUniqueOrThrow({
      where: { dotaMatchId: "9005" },
    });
    expect(alive.players).toContain('"benchmarks":');
  });
});
