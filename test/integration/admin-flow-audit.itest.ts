/**
 * The 2026-07-28 admin-flow audit fixes.
 *
 * Every claim below came back from that audit with `existingCoverage: NONE` —
 * the engines in this repo are heavily tested, the ADMIN ACTIONS that call them
 * were not, and that is exactly where the defects were. Each test names the
 * damage the guard prevents, because "an admin clicked the button the panel
 * offered and the league quietly broke" is the shape all six shared.
 */
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
  // logAdminAction resolves the actor itself; an undefined mock throws inside
  // its try/catch and silently skips the rows the forfeit test asserts on.
  getSessionUser: vi.fn(async () => null),
}));
vi.mock("@/lib/discord", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/discord")>()),
  getWebhookUrl: vi.fn(async () => ""),
  sendDiscordMessage: vi.fn(async () => true),
}));

import { prisma } from "@/lib/prisma";
import { scoreRevision } from "@/lib/admin-fixture-review";
import { formatLeagueTime } from "@/lib/zoned-time";
import { matchNightForWeek } from "@/lib/schedule";
import { setLeagueId, setSeasonPhase } from "@/app/actions/admin-season";
import { removeCaptain, startDraft } from "@/app/actions/admin-captains-draft";
import {
  assignStandin,
  renameTeam,
  releasePlayer,
  signFreeAgent,
  reinstateSignup,
  withdrawSignup,
} from "@/app/actions/admin-roster";
import {
  generateSchedule,
  removeGame,
  reopenMatch,
  setMatchTime,
  setWeekNight,
  recordResult,
} from "@/app/actions/admin-schedule-results";
import { nominatePlayer } from "@/lib/draft-service";
import { advancePlayoffBracket } from "@/lib/playoff-service";
import { sendDiscordMessage } from "@/lib/discord";
import { getWebhookUrl } from "@/lib/discord";
import { updateTag } from "next/cache";
import { onceAt, setRaceHook } from "@/lib/race-hook";
import { recomputeSeries } from "@/lib/match-import";
import { loadImportSkips } from "@/lib/match-import";
import {
  getSetting,
  honorsAnnouncedKey,
  missingTicketKey,
  resultAnnouncedKey,
  resultNudgeKey,
  setSetting,
  SETTING_KEYS,
  weekReminderKey,
} from "@/lib/settings";
import {
  deliverLeagueAnnouncements,
  enqueueLeagueAnnouncement,
  LEAGUE_ANNOUNCEMENT_STATUS,
} from "@/lib/league-announcement-outbox";
import {
  DRAFT_STATUS,
  MATCH_PHASE,
  MATCH_STATUS,
  SEASON_STATUS,
} from "@/lib/constants";
import type { ActionResult } from "@/lib/action-result";
import {
  addGameToMatch,
  generateRegularSchedule,
  makeCaptain,
  makePlayer,
  makeSeason,
  makeTeam,
  makeUser,
  ON_POSTGRES,
  raceN,
  recordMatch,
  resetDb,
  scheduleClaim,
  sessionFor,
  startDraftState,
} from "./factories";
import {
  adminPageFiles,
  declarationSource,
  haystackOf,
  sourceFile,
  stripLineComments,
} from "../support/source-files";

const fd = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.append(k, v);
  return f;
};
const empty: ActionResult = {};
/** generateSchedule's required first match night, a week from now. */
const firstNightFields = () => {
  const first = new Date(Date.now() + 7 * 864e5);
  return {
    firstNight: "2026-10-07T20:00",
    firstNightTs: String(first.getTime()),
  };
};

beforeEach(resetDb);
afterEach(() => {
  vi.restoreAllMocks();
  setRaceHook(null);
});

/** A season with 4 teams and a generated round robin. */
async function seasonWithSchedule(
  status: string = SEASON_STATUS.REGULAR_SEASON,
) {
  const season = await makeSeason({ status });
  for (let i = 0; i < 4; i++) {
    await makeTeam(season.id, `Team ${i + 1}`, i + 1);
  }
  if (status === SEASON_STATUS.DRAFT) {
    await prisma.draft.create({
      data: { seasonId: season.id, status: DRAFT_STATUS.COMPLETE },
    });
  }
  const matches = await generateRegularSchedule(season.id);
  return { season, matches };
}

describe("renameTeam — cached record matchups", () => {
  it("expires the shared games tag after the guarded rename commits", async () => {
    const { season, matches } = await seasonWithSchedule();
    await setSetting(SETTING_KEYS.PUBLIC_GAME_REVISION, "before-rename");
    vi.mocked(updateTag).mockClear();

    const res = await renameTeam(
      empty,
      fd({
        expectedActiveSeasonId: season.id,
        teamId: matches[0].homeTeamId,
        name: "Renamed Radiants",
      }),
    );

    expect(res?.error).toBeUndefined();
    expect(
      await prisma.team.findUniqueOrThrow({
        where: { id: matches[0].homeTeamId },
      }),
    ).toMatchObject({ name: "Renamed Radiants" });
    expect(vi.mocked(updateTag)).toHaveBeenCalledWith("games");
    expect(await getSetting(SETTING_KEYS.PUBLIC_GAME_REVISION)).not.toBe("before-rename");
  });

  it("saves and clears a validated team logo", async () => {
    const { season, matches } = await seasonWithSchedule();
    const teamId = matches[0].homeTeamId;

    const saved = await renameTeam(
      empty,
      fd({
        expectedActiveSeasonId: season.id,
        teamId,
        name: "Radiant Crests",
        logoUrl: " https://cdn.example/radiant.png ",
      }),
    );
    expect(saved?.error).toBeUndefined();
    expect(
      await prisma.team.findUniqueOrThrow({ where: { id: teamId } }),
    ).toMatchObject({
      name: "Radiant Crests",
      logoUrl: "https://cdn.example/radiant.png",
    });

    const rejected = await renameTeam(
      empty,
      fd({
        expectedActiveSeasonId: season.id,
        teamId,
        name: "Must Stay",
        logoUrl: "http://cdn.example/insecure.png",
      }),
    );
    expect(rejected?.error).toMatch(/HTTPS/);
    expect(
      await prisma.team.findUniqueOrThrow({ where: { id: teamId } }),
    ).toMatchObject({
      name: "Radiant Crests",
      logoUrl: "https://cdn.example/radiant.png",
    });

    const cleared = await renameTeam(
      empty,
      fd({
        expectedActiveSeasonId: season.id,
        teamId,
        name: "Radiant Crests",
        logoUrl: "",
      }),
    );
    expect(cleared?.error).toBeUndefined();
    expect(
      await prisma.team.findUniqueOrThrow({ where: { id: teamId } }),
    ).toMatchObject({ logoUrl: null });
  });

  it("cannot use the active-season form to change a historical team's logo", async () => {
    const { season } = await seasonWithSchedule();
    const historicalSeason = await makeSeason({
      name: "Historical season",
      status: SEASON_STATUS.COMPLETE,
      isActive: false,
    });
    const historicalTeam = await makeTeam(
      historicalSeason.id,
      "Historical team",
      0,
    );

    const result = await renameTeam(
      empty,
      fd({
        expectedActiveSeasonId: season.id,
        teamId: historicalTeam.id,
        name: "Cross-season edit",
        logoUrl: "https://cdn.example/wrong-season.png",
      }),
    );

    expect(result?.error).toBe("Unknown team");
    expect(
      await prisma.team.findUniqueOrThrow({ where: { id: historicalTeam.id } }),
    ).toMatchObject({ name: "Historical team", logoUrl: null });
  });
});

describe("removeGame — the removal must survive automatic re-import", () => {
  // The defect: both importers decide "already recorded" from the Game rows
  // themselves, so deleting the row made the game a fresh candidate again and
  // the next /api/sync ping (from any page view, the admin's own tab included)
  // re-imported it inside a minute. Silently — the removal had toasted success.
  it("remembers the removed dotaMatchId so auto-sync will not re-add it", async () => {
    const { season, matches } = await seasonWithSchedule();
    const target = matches[0];
    const game = await addGameToMatch(target.id, "777001", target.homeTeamId);
    const honorsMarker = honorsAnnouncedKey(season.id, target.week);
    await setSetting(honorsMarker, "sent:old-award");

    const res = await removeGame(empty, fd({ gameId: game.id }));

    expect(res?.error).toBeUndefined();
    expect(await prisma.game.findUnique({ where: { id: game.id } })).toBeNull();
    const skips = await loadImportSkips(season.id);
    expect(skips.has("777001")).toBe(true);
    expect(await getSetting(honorsMarker)).toMatch(/^stale:/);
    expect(await prisma.adminAction.findMany({ where: { action: "removeGame" } })).toEqual([
      expect.objectContaining({ actorId: "test-admin", actorName: "Test administrator", seasonId: season.id, summary: expect.stringContaining("777001") }),
    ]);
  });

  it("rolls back the removal and suppression if the required audit boundary fails", async () => {
    const { season, matches } = await seasonWithSchedule();
    const game = await addGameToMatch(matches[0].id, "777001-audit-failure", matches[0].homeTeamId);
    setRaceHook(onceAt("admin.removeGame.beforeAudit", async () => { throw new Error("required audit unavailable"); }));
    await expect(removeGame(empty, fd({ gameId: game.id }))).rejects.toThrow("required audit unavailable");
    expect(await prisma.game.findUnique({ where: { id: game.id } })).not.toBeNull();
    expect(await prisma.importSuppression.count({ where: { seasonId: season.id } })).toBe(0);
    expect(await prisma.adminAction.count({ where: { action: "removeGame" } })).toBe(0);
  });

  it("does not reopen Fantasy when the last legacy game is removed", async () => {
    const { season, matches } = await seasonWithSchedule();
    const game = await addGameToMatch(
      matches[0].id,
      "777001-fantasy-lock",
      matches[0].homeTeamId,
    );
    const afterInsert = await prisma.season.findUniqueOrThrow({
      where: { id: season.id },
    });
    if (ON_POSTGRES) {
      // Production deploys the additive schema before the new binary. During
      // that rollback window an old binary can insert Game without knowing
      // about fantasyLockedAt, so the compatibility trigger must lock it.
      expect(afterInsert.fantasyLockedAt).toBeInstanceOf(Date);
    }

    // Reconstruct the stale marker this removeGame repair specifically guards:
    // a legacy/local Game row may predate the durable lock. PostgreSQL's
    // rollback trigger correctly prevents a newly inserted row from naturally
    // reaching this state, so the fixture must create it explicitly rather
    // than treating a working trigger as a product failure.
    await prisma.season.update({
      where: { id: season.id },
      data: { fantasyLockedAt: null },
    });
    expect(
      (await prisma.season.findUniqueOrThrow({ where: { id: season.id } }))
        .fantasyLockedAt,
    ).toBeNull();

    const res = await removeGame(empty, fd({ gameId: game.id }));

    expect(res?.error).toBeUndefined();
    expect(
      (await prisma.season.findUniqueOrThrow({ where: { id: season.id } }))
        .fantasyLockedAt,
    ).toBeInstanceOf(Date);
    expect(
      await prisma.game.count({ where: { match: { seasonId: season.id } } }),
    ).toBe(0);
  });

  it("says so in the toast — silence is what made this invisible", async () => {
    const { matches } = await seasonWithSchedule();
    const game = await addGameToMatch(
      matches[0].id,
      "777002",
      matches[0].homeTeamId,
    );
    const res = await removeGame(empty, fd({ gameId: game.id }));
    expect(res?.message).toMatch(/re-import/i);
  });

  it("keeps the committed removal visible and reports a failed post-commit effect honestly", async () => {
    const { matches } = await seasonWithSchedule();
    const target = matches[0];
    await addGameToMatch(target.id, "777002-home-a", target.homeTeamId);
    await addGameToMatch(target.id, "777002-home-b", target.homeTeamId);
    const losingGame = await addGameToMatch(
      target.id,
      "777002-away",
      target.awayTeamId,
    );
    await prisma.match.update({
      where: { id: target.id },
      data: {
        bestOf: 3,
        status: MATCH_STATUS.COMPLETED,
        homeScore: 2,
        awayScore: 1,
        winnerTeamId: target.homeTeamId,
      },
    });
    vi.mocked(getWebhookUrl).mockResolvedValue("https://discord.invalid/hook");
    vi.mocked(sendDiscordMessage).mockRejectedValueOnce(
      new Error("Discord unavailable"),
    );
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const res = await removeGame(empty, fd({ gameId: losingGame.id }));

    expect(res?.error).toBeUndefined();
    expect(res?.message).toMatch(/removal is saved/i);
    expect(res?.message).toMatch(/result announcement/i);
    expect(
      await prisma.game.findUnique({ where: { id: losingGame.id } }),
    ).toBeNull();
    expect(vi.mocked(updateTag)).toHaveBeenCalledWith("games");
  });

  it("keeps intentional exclusions per-season without evicting prior removals", async () => {
    const { season, matches } = await seasonWithSchedule();
    const a = await addGameToMatch(
      matches[0].id,
      "777003",
      matches[0].homeTeamId,
    );
    const b = await addGameToMatch(
      matches[1].id,
      "777004",
      matches[1].homeTeamId,
    );
    await removeGame(empty, fd({ gameId: a.id }));
    await removeGame(empty, fd({ gameId: b.id }));
    const skips = await loadImportSkips(season.id);
    expect([...skips].sort()).toEqual(["777003", "777004"]);
  });

  it("records a removal independently but fails automatic reads closed for corrupt legacy memory", async () => {
    const { season, matches } = await seasonWithSchedule();
    await setSetting(`importSkip:${season.id}`, "{not json");
    const game = await addGameToMatch(
      matches[0].id,
      "777005",
      matches[0].homeTeamId,
    );
    const res = await removeGame(empty, fd({ gameId: game.id }));
    expect(res?.error).toBeUndefined();
    expect(await prisma.importSuppression.findUnique({ where: { seasonId_dotaMatchId: { seasonId: season.id, dotaMatchId: "777005" } } })).not.toBeNull();
    await expect(loadImportSkips(season.id)).rejects.toThrow();
  });

  it("deletes the game, recomputes the series, clears the ruling, and bumps the cursor together", async () => {
    const { matches } = await seasonWithSchedule();
    const target = matches[0];
    await prisma.match.update({
      where: { id: target.id },
      data: {
        bestOf: 3,
        status: MATCH_STATUS.COMPLETED,
        homeScore: 2,
        awayScore: 0,
        winnerTeamId: target.homeTeamId,
        forfeit: true,
      },
    });
    const removed = await addGameToMatch(
      target.id,
      "777006",
      target.homeTeamId,
    );
    const remaining = await addGameToMatch(
      target.id,
      "777007",
      target.homeTeamId,
    );
    const oldCursor = "1999-01-01T00:00:00.000Z";
    await setSetting(SETTING_KEYS.RESULT_CHANGED_AT, oldCursor);
    await setSetting(SETTING_KEYS.PUBLIC_GAME_REVISION, "before-removal");

    const res = await removeGame(empty, fd({ gameId: removed.id }));

    expect(res?.error).toBeUndefined();
    const snapshot = await prisma.$transaction(async (tx) => ({
      removed: await tx.game.findUnique({ where: { id: removed.id } }),
      remaining: await tx.game.findUnique({ where: { id: remaining.id } }),
      match: await tx.match.findUniqueOrThrow({ where: { id: target.id } }),
      cursor: await tx.setting.findUnique({
        where: { key: SETTING_KEYS.RESULT_CHANGED_AT },
      }),
    }));
    expect(snapshot.removed).toBeNull();
    expect(snapshot.remaining).not.toBeNull();
    expect(snapshot.match).toMatchObject({
      homeScore: 1,
      awayScore: 0,
      winnerTeamId: null,
      status: MATCH_STATUS.LIVE,
      forfeit: false,
    });
    expect(snapshot.cursor?.value).not.toBe(oldCursor);
    expect(await getSetting(SETTING_KEYS.PUBLIC_GAME_REVISION)).not.toBe("before-removal");
    expect(Date.parse(snapshot.cursor?.value ?? "")).toBeGreaterThan(
      Date.parse(oldCursor),
    );
  });

  it.each([
    ["an archived season", { isActive: false }],
    [
      "a regular fixture after Playoffs starts",
      { status: SEASON_STATUS.PLAYOFFS },
    ],
  ])("refuses to correct %s", async (_label, seasonChange) => {
    const { season, matches } = await seasonWithSchedule();
    const target = matches[0];
    await prisma.match.update({
      where: { id: target.id },
      data: {
        bestOf: 3,
        status: MATCH_STATUS.LIVE,
        homeScore: 1,
        awayScore: 0,
      },
    });
    const game = await addGameToMatch(
      target.id,
      `777-blocked-${"isActive" in seasonChange ? "archive" : "phase"}`,
      target.homeTeamId,
    );
    const oldCursor = "1999-01-01T00:00:00.000Z";
    await setSetting(SETTING_KEYS.RESULT_CHANGED_AT, oldCursor);
    await prisma.season.update({
      where: { id: season.id },
      data: seasonChange,
    });

    const res = await removeGame(empty, fd({ gameId: game.id }));

    expect(res?.error).toMatch(/active Regular season phase/i);
    expect(
      await prisma.game.findUnique({ where: { id: game.id } }),
    ).not.toBeNull();
    expect(
      await prisma.match.findUniqueOrThrow({ where: { id: target.id } }),
    ).toMatchObject({
      homeScore: 1,
      awayScore: 0,
      winnerTeamId: null,
      status: MATCH_STATUS.LIVE,
      forfeit: false,
    });
    expect(await getSetting(SETTING_KEYS.RESULT_CHANGED_AT)).toBe(oldCursor);
    expect(await loadImportSkips(season.id)).toEqual(new Set());
  });
});

describe("reopenMatch — the retraction is one guarded command", () => {
  const oldCursor = "1999-01-01T00:00:00.000Z";

  async function manuallyFinalMatch() {
    const { season, matches } = await seasonWithSchedule();
    const target = matches[0];
    const autoSyncedAt = new Date("2026-07-31T03:00:00.000Z");
    const markerKey = `resultAnnounced:${target.id}`;
    const markerValue = "2026-07-31T03:01:00.000Z";
    await prisma.match.update({
      where: { id: target.id },
      data: {
        status: MATCH_STATUS.COMPLETED,
        homeScore: 2,
        awayScore: 0,
        winnerTeamId: target.homeTeamId,
        forfeit: true,
        autoSyncedAt,
        autoSyncAttempts: 4,
      },
    });
    await setSetting(markerKey, markerValue);
    await setSetting(SETTING_KEYS.RESULT_CHANGED_AT, oldCursor);
    return {
      season,
      matches,
      target,
      markerKey,
      markerValue,
      autoSyncedAt,
    };
  }

  async function coordinationSnapshot(matchId: string, markerKey: string) {
    return prisma.$transaction(async (tx) => ({
      match: await tx.match.findUniqueOrThrow({ where: { id: matchId } }),
      marker: await tx.setting.findUnique({ where: { key: markerKey } }),
      cursor: await tx.setting.findUnique({
        where: { key: SETTING_KEYS.RESULT_CHANGED_AT },
      }),
    }));
  }

  it("resets the match, releases its announcement, and advances freshness together", async () => {
    const { season, target, markerKey } = await manuallyFinalMatch();
    const honorsMarker = honorsAnnouncedKey(season.id, target.week);
    await setSetting(honorsMarker, "sent:old-award");

    const res = await reopenMatch(
      empty,
      fd({ matchId: target.id, expectedActiveSeasonId: season.id }),
    );

    expect(res?.error).toBeUndefined();
    const snapshot = await coordinationSnapshot(target.id, markerKey);
    expect(snapshot.match).toMatchObject({
      status: MATCH_STATUS.SCHEDULED,
      homeScore: 0,
      awayScore: 0,
      winnerTeamId: null,
      forfeit: false,
      autoSyncedAt: null,
      autoSyncAttempts: 0,
    });
    expect(snapshot.marker).toBeNull();
    expect(await getSetting(honorsMarker)).toMatch(/^stale:/);
    expect(snapshot.cursor?.value).not.toBe(oldCursor);
    expect(Date.parse(snapshot.cursor?.value ?? "")).toBeGreaterThan(
      Date.parse(oldCursor),
    );
  });

  it("leaves the match, announcement marker, and cursor untouched when a game exists", async () => {
    const { season, target, markerKey, markerValue, autoSyncedAt } =
      await manuallyFinalMatch();
    await addGameToMatch(target.id, "reopen-command-game", target.homeTeamId);

    const res = await reopenMatch(
      empty,
      fd({ matchId: target.id, expectedActiveSeasonId: season.id }),
    );

    expect(res?.error).toMatch(/imported games/i);
    const snapshot = await coordinationSnapshot(target.id, markerKey);
    expect(snapshot.match).toMatchObject({
      status: MATCH_STATUS.COMPLETED,
      homeScore: 2,
      awayScore: 0,
      winnerTeamId: target.homeTeamId,
      forfeit: true,
      autoSyncedAt,
      autoSyncAttempts: 4,
    });
    expect(snapshot.marker?.value).toBe(markerValue);
    expect(snapshot.cursor?.value).toBe(oldCursor);
  });

  it.each([
    [
      "an archived regular season",
      { isActive: false },
      MATCH_PHASE.REGULAR,
      /archived season/i,
    ],
    [
      "a regular match after playoffs start",
      { status: SEASON_STATUS.PLAYOFFS },
      MATCH_PHASE.REGULAR,
      /active Regular season phase/i,
    ],
    [
      "a playoff match while the season is still regular",
      { status: SEASON_STATUS.REGULAR_SEASON },
      MATCH_PHASE.PLAYOFF,
      /active season is in Playoffs/i,
    ],
    [
      "a playoff match after a manual Complete close-out",
      { status: SEASON_STATUS.COMPLETE },
      MATCH_PHASE.PLAYOFF,
      /marked Complete.*Move it back to Playoffs/i,
    ],
  ])(
    "refuses %s without releasing its coordination state",
    async (_label, seasonData, phase, error) => {
      const { season, target, markerKey, markerValue } =
        await manuallyFinalMatch();
      await prisma.season.update({
        where: { id: season.id },
        data: seasonData,
      });
      await prisma.match.update({
        where: { id: target.id },
        data: {
          phase,
          bracketSlot: phase === MATCH_PHASE.REGULAR ? null : "R0M0",
        },
      });

      const res = await reopenMatch(
        empty,
        fd({ matchId: target.id, expectedActiveSeasonId: season.id }),
      );

      expect(res?.error).toMatch(error);
      const snapshot = await coordinationSnapshot(target.id, markerKey);
      expect(snapshot.match).toMatchObject({
        status: MATCH_STATUS.COMPLETED,
        homeScore: 2,
        awayScore: 0,
        winnerTeamId: target.homeTeamId,
        forfeit: true,
      });
      expect(snapshot.marker?.value).toBe(markerValue);
      expect(snapshot.cursor?.value).toBe(oldCursor);
    },
  );

  it("atomically un-crowns and reopens the authoritative grand final", async () => {
    const { season, target, markerKey } = await manuallyFinalMatch();
    await prisma.season.update({
      where: { id: season.id },
      data: {
        status: SEASON_STATUS.COMPLETE,
        championTeamId: target.homeTeamId,
      },
    });
    await prisma.match.update({
      where: { id: target.id },
      data: { phase: MATCH_PHASE.FINAL, bracketSlot: "R1M0" },
    });

    const res = await reopenMatch(
      empty,
      fd({ matchId: target.id, expectedActiveSeasonId: season.id }),
    );

    expect(res?.error).toBeUndefined();
    const snapshot = await coordinationSnapshot(target.id, markerKey);
    expect(snapshot.match.status).toBe(MATCH_STATUS.SCHEDULED);
    expect(snapshot.marker).toBeNull();
    expect(snapshot.cursor?.value).not.toBe(oldCursor);
    expect(
      await prisma.season.findUniqueOrThrow({ where: { id: season.id } }),
    ).toMatchObject({
      status: SEASON_STATUS.PLAYOFFS,
      championTeamId: null,
    });
  });

  it("refuses a stale result form whose expected active season differs", async () => {
    const { target, markerKey, markerValue } = await manuallyFinalMatch();
    const staleSeason = await makeSeason({ isActive: false });

    const res = await reopenMatch(
      empty,
      fd({ matchId: target.id, expectedActiveSeasonId: staleSeason.id }),
    );

    expect(res?.error).toMatch(/active season changed/i);
    const snapshot = await coordinationSnapshot(target.id, markerKey);
    expect(snapshot.match.status).toBe(MATCH_STATUS.COMPLETED);
    expect(snapshot.marker?.value).toBe(markerValue);
    expect(snapshot.cursor?.value).toBe(oldCursor);
  });

  it("refuses a playoff source after a later bracket round exists", async () => {
    const { season, matches, target, markerKey, markerValue } =
      await manuallyFinalMatch();
    const descendant = matches.find((match) => match.id !== target.id)!;
    await prisma.season.update({
      where: { id: season.id },
      data: { status: SEASON_STATUS.PLAYOFFS },
    });
    await prisma.match.update({
      where: { id: target.id },
      data: { phase: MATCH_PHASE.PLAYOFF, bracketSlot: "R0M0" },
    });
    await prisma.match.update({
      where: { id: descendant.id },
      data: { phase: MATCH_PHASE.FINAL, bracketSlot: "R1M0" },
    });

    const res = await reopenMatch(
      empty,
      fd({ matchId: target.id, expectedActiveSeasonId: season.id }),
    );

    expect(res?.error).toMatch(/already advanced the bracket/i);
    const snapshot = await coordinationSnapshot(target.id, markerKey);
    expect(snapshot.match.status).toBe(MATCH_STATUS.COMPLETED);
    expect(snapshot.marker?.value).toBe(markerValue);
    expect(snapshot.cursor?.value).toBe(oldCursor);
    expect(
      await prisma.match.findUnique({ where: { id: descendant.id } }),
    ).toMatchObject({ phase: MATCH_PHASE.FINAL, bracketSlot: "R1M0" });
  });

  it("maps a Serializable conflict to reload-and-retry guidance", async () => {
    const { season, target, markerKey, markerValue } =
      await manuallyFinalMatch();
    vi.spyOn(prisma, "$transaction").mockRejectedValueOnce(
      Object.assign(new Error("write conflict"), { code: "P2034" }),
    );

    const res = await reopenMatch(
      empty,
      fd({ matchId: target.id, expectedActiveSeasonId: season.id }),
    );

    expect(res?.error).toMatch(/changed.*reload and try again/i);
    expect(res).not.toHaveProperty("message");
    const snapshot = await coordinationSnapshot(target.id, markerKey);
    expect(snapshot.match.status).toBe(MATCH_STATUS.COMPLETED);
    expect(snapshot.marker?.value).toBe(markerValue);
    expect(snapshot.cursor?.value).toBe(oldCursor);
  });

  it.skipIf(!ON_POSTGRES)(
    "loses cleanly when real bracket advancement builds a descendant mid-reopen",
    async () => {
      const { season, matches } = await seasonWithSchedule();
      const roundZero = matches
        .filter((match) => match.week === matches[0].week)
        .slice(0, 2);
      expect(roundZero).toHaveLength(2);
      await prisma.season.update({
        where: { id: season.id },
        data: { status: SEASON_STATUS.PLAYOFFS },
      });
      for (const [index, match] of roundZero.entries()) {
        await prisma.match.update({
          where: { id: match.id },
          data: {
            phase: MATCH_PHASE.PLAYOFF,
            bracketSlot: `R0M${index}`,
            bestOf: 1,
            status: MATCH_STATUS.COMPLETED,
            homeScore: 1,
            awayScore: 0,
            winnerTeamId: match.homeTeamId,
          },
        });
      }

      let advanced = false;
      setRaceHook(
        onceAt("admin.reopenMatch.beforeWrite", async () => {
          await advancePlayoffBracket(season.id);
          advanced = true;
        }),
      );

      const res = await reopenMatch(
        empty,
        fd({
          matchId: roundZero[0].id,
          expectedActiveSeasonId: season.id,
        }),
      );

      expect(advanced).toBe(true);
      expect(res?.error).toMatch(/changed.*reload and try again/i);
      expect(
        await prisma.match.findUniqueOrThrow({
          where: { id: roundZero[0].id },
        }),
      ).toMatchObject({
        status: MATCH_STATUS.COMPLETED,
        homeScore: 1,
        winnerTeamId: roundZero[0].homeTeamId,
      });
      expect(
        await prisma.match.count({
          where: { seasonId: season.id, bracketSlot: "R1M0" },
        }),
      ).toBe(1);
    },
  );
});

describe("removeCaptain — the season-wide match delete needs a results guard", () => {
  // The delete is `deleteMany({ where: { seasonId } })` — the WHOLE season. Its
  // only lock was Draft.status !== NOT_STARTED, and a NULL Draft row passes.
  // Legacy seasons may have reached REGULAR_SEASON without pressing Start
  // draft; the current transition policy blocks that new jump, but this action
  // still has to defend old and repaired data.
  it("refuses once a result is recorded, instead of erasing the schedule", async () => {
    const { season, matches } = await seasonWithSchedule(SEASON_STATUS.SIGNUPS);
    await recordMatch(matches[0].id, 2, 0);
    const doomed = await prisma.team.findFirstOrThrow({
      where: { seasonId: season.id },
    });

    const res = await removeCaptain(
      empty,
      fd({ teamId: doomed.id, expectedActiveSeasonId: season.id }),
    );

    expect(res?.error).toMatch(/result landed/i);
    expect(await prisma.match.count({ where: { seasonId: season.id } })).toBe(
      matches.length,
    );
    expect(await prisma.team.count({ where: { seasonId: season.id } })).toBe(4);
  });

  it("refuses on an imported GAME too, not just a decided series", async () => {
    // Opening night is routinely "one series LIVE at 1-0" — counting only
    // COMPLETED matches left exactly that window open.
    const { season, matches } = await seasonWithSchedule(SEASON_STATUS.SIGNUPS);
    await addGameToMatch(matches[0].id, "778001", matches[0].homeTeamId);
    const doomed = await prisma.team.findFirstOrThrow({
      where: { seasonId: season.id },
    });

    const res = await removeCaptain(
      empty,
      fd({ teamId: doomed.id, expectedActiveSeasonId: season.id }),
    );

    expect(res?.error).toMatch(/result landed/i);
    expect(await prisma.match.count({ where: { seasonId: season.id } })).toBe(
      matches.length,
    );
  });

  it("still works on a clean pre-results season, clearing the fixtures", async () => {
    // The guard must not break the case it was always for: captains are still
    // being sorted out and the round robin has to be regenerated anyway.
    const { season, matches } = await seasonWithSchedule(SEASON_STATUS.SIGNUPS);
    expect(matches.length).toBeGreaterThan(0);
    const doomed = await prisma.team.findFirstOrThrow({
      where: { seasonId: season.id },
    });

    const res = await removeCaptain(
      empty,
      fd({ teamId: doomed.id, expectedActiveSeasonId: season.id }),
    );

    expect(res?.error).toBeUndefined();
    expect(res?.message).toMatch(/schedule was cleared/i);
    expect(await prisma.team.count({ where: { seasonId: season.id } })).toBe(3);
    expect(await prisma.match.count({ where: { seasonId: season.id } })).toBe(
      0,
    );
  });
});

describe("generateSchedule — the collateral must be named, not silent", () => {
  // The results counts protect games, but NOT the night-specific state hanging
  // off a fixture id. The regenerated fixtures are the same pairings with NEW
  // ids, so cover the captains already arranged is gone and nothing said so.
  it("reports the check-ins, picks, bookings and proposals it cleared", async () => {
    const { season, matches } = await seasonWithSchedule(SEASON_STATUS.DRAFT);
    const player = await makeUser("RSVP Player");
    await prisma.matchAvailability.create({
      data: { matchId: matches[0].id, userId: player.id, status: "IN" },
    });
    await prisma.prediction.create({
      data: {
        matchId: matches[0].id,
        userId: player.id,
        pickedTeamId: matches[0].homeTeamId,
      },
    });

    const res = await generateSchedule(
      empty,
      fd({ ...firstNightFields(), ...(await scheduleClaim(season.id)) }),
    );

    expect(res?.error).toBeUndefined();
    expect(res?.message).toMatch(/1 check-in/);
    expect(res?.message).toMatch(/1 pick'em pick/);
    expect(
      await prisma.matchAvailability.count({
        where: { match: { seasonId: season.id } },
      }),
    ).toBe(0);
  });

  // The rebuild also cascades the waiting standin requests away (the toast
  // and log count them: standin-request-teardown.itest.ts), so the confirm
  // has to say so BEFORE the click, beside the bookings it already names.
  it("states the waiting standin requests it cancels in both Regenerate confirms on /admin", () => {
    const page = stripLineComments(haystackOf(adminPageFiles()));
    const card = stripLineComments(
      declarationSource(adminPageFiles(), "ScheduleControls"),
    );
    // Counted per render from the PENDING requests the page already loads,
    // on the regular-season fixtures only.
    expect(page).toMatch(/collateral: \{[^}]*\brequests\b[^}]*\}/);
    expect(page).toMatch(
      /standinRequests\.filter\(\(request\) =>\s*regularMatchIds\.has\(request\.matchId\),?\s*\)\.length/,
    );
    const line =
      "`${collateral.requests} waiting standin request(s) are cancelled — captains will have to ask again.`";
    // One list of what a rebuild destroys, handed to both confirms that
    // rebuild: the season builder's Regenerate schedule and the format box's
    // Swap teams. The builder's Regenerate spreads it into its consequences.
    const list = card.slice(card.indexOf("const regenerateConsequences = ["));
    expect(list.slice(0, list.indexOf("];")).split(line).length - 1).toBe(1);
    expect(card.match(/regenerateConsequences=\{regenerateConsequences\}/g)).toHaveLength(2);
    const builder = stripLineComments(
      sourceFile("src/components/admin/season-format-builder.tsx").text,
    );
    expect(builder).toContain("...regenerateConsequences,");
  });

  // Two admins open /admin before either generates. The second click came
  // from a page that showed no schedule and a plain confirm: it must not
  // replace the schedule the first admin just made (new ids, wiped
  // check-ins) behind it. The claim is the fixtures the form was rendered
  // with, so a later rebuild from the same stale tab refuses too.
  it("refuses a schedule form rendered before another admin generated or rebuilt", async () => {
    const season = await makeSeason({ status: SEASON_STATUS.DRAFT });
    for (let i = 0; i < 4; i++) await makeTeam(season.id, `T${i}`, i + 1);
    await prisma.draft.create({
      data: { seasonId: season.id, status: DRAFT_STATUS.COMPLETE },
    });
    const staleTab = await scheduleClaim(season.id);
    const first = await generateSchedule(
      empty,
      fd({ ...firstNightFields(), ...(await scheduleClaim(season.id)) }),
    );
    expect(first?.error).toBeUndefined();
    const built = await prisma.match.findMany({
      where: { seasonId: season.id },
      select: { id: true },
      orderBy: { id: "asc" },
    });

    const stale = await generateSchedule(empty, fd({ ...firstNightFields(), ...staleTab }));
    expect(stale?.error).toBe(
      "The schedule was generated or rebuilt while this page was open. Nothing was changed; reload to see it.",
    );
    expect(
      await prisma.match.findMany({
        where: { seasonId: season.id },
        select: { id: true },
        orderBy: { id: "asc" },
      }),
    ).toEqual(built);

    // A form with no claim at all (rendered before the claim existed).
    const unclaimed = await generateSchedule(
      empty,
      fd({ ...firstNightFields(), expectedActiveSeasonId: season.id }),
    );
    expect(unclaimed?.error).toMatch(/stale/);
  });

  it("reads exactly as before on a first-ever generate (no zeros in the toast)", async () => {
    const season = await makeSeason({ status: SEASON_STATUS.DRAFT });
    for (let i = 0; i < 4; i++) await makeTeam(season.id, `T${i}`, i + 1);
    await prisma.draft.create({
      data: { seasonId: season.id, status: DRAFT_STATUS.COMPLETE },
    });

    const res = await generateSchedule(
      empty,
      fd({ ...firstNightFields(), ...(await scheduleClaim(season.id)) }),
    );

    expect(res?.error).toBeUndefined();
    expect(res?.message).toMatch(/Schedule generated/);
    expect(res?.message).not.toMatch(/clearing/);
    expect(res?.message).not.toMatch(/\b0 /);
  });

  it("restates week 1's kickoff on the league's clock", async () => {
    const season = await makeSeason({ status: SEASON_STATUS.DRAFT });
    for (let i = 0; i < 4; i++) await makeTeam(season.id, `Clock${i}`, i + 1);
    await prisma.draft.create({
      data: { seasonId: season.id, status: DRAFT_STATUS.COMPLETE },
    });
    const first = new Date(Date.now() + 7 * 864e5);

    const res = await generateSchedule(
      empty,
      fd({
        firstNight: "2026-10-07T20:00",
        firstNightTs: String(first.getTime()),
        ...(await scheduleClaim(season.id)),
      }),
    );

    expect(res?.error).toBeUndefined();
    expect(res?.message).toContain(`week 1: ${formatLeagueTime(first)}, then weekly`);
  });

  // Fixtures without a kickoff get no check-in, reminder or automatic
  // results, and filling times in afterwards took one form per week.
  it("refuses to generate without a first match night", async () => {
    const season = await makeSeason({ status: SEASON_STATUS.DRAFT });
    for (let i = 0; i < 4; i++) await makeTeam(season.id, `Untimed${i}`, i + 1);
    await prisma.draft.create({
      data: { seasonId: season.id, status: DRAFT_STATUS.COMPLETE },
    });

    const res = await generateSchedule(
      empty,
      fd({ firstNight: "", ...(await scheduleClaim(season.id)) }),
    );

    expect(res?.error).toMatch(/Set the first match night/);
    expect(await prisma.match.count({ where: { seasonId: season.id } })).toBe(
      0,
    );
  });

  // A week 1 in the past schedules kickoffs that already happened: no
  // check-in window, an instant "result due", pick'em locked from the start.
  it("refuses a first match night that has already passed", async () => {
    const season = await makeSeason({ status: SEASON_STATUS.DRAFT });
    for (let i = 0; i < 4; i++) await makeTeam(season.id, `Past${i}`, i + 1);
    await prisma.draft.create({
      data: { seasonId: season.id, status: DRAFT_STATUS.COMPLETE },
    });
    const past = new Date(Date.now() - 864e5);

    const res = await generateSchedule(
      empty,
      fd({
        firstNight: "2026-10-01T20:00",
        firstNightTs: String(past.getTime()),
        ...(await scheduleClaim(season.id)),
      }),
    );

    expect(res?.error).toMatch(/has already passed/);
    expect(await prisma.match.count({ where: { seasonId: season.id } })).toBe(
      0,
    );
  });

  it("gives every generated fixture a kickoff, a week apart", async () => {
    const season = await makeSeason({ status: SEASON_STATUS.DRAFT });
    for (let i = 0; i < 4; i++) await makeTeam(season.id, `Timed${i}`, i + 1);
    await prisma.draft.create({
      data: { seasonId: season.id, status: DRAFT_STATUS.COMPLETE },
    });
    const fields = firstNightFields();

    const res = await generateSchedule(
      empty,
      fd({ ...fields, ...(await scheduleClaim(season.id)) }),
    );

    expect(res?.error).toBeUndefined();
    const matches = await prisma.match.findMany({
      where: { seasonId: season.id },
    });
    // Four teams play everyone twice (season-format.ts).
    expect(matches).toHaveLength(12);
    for (const match of matches) {
      expect(match.scheduledAt?.getTime()).toBe(
        matchNightForWeek(new Date(Number(fields.firstNightTs)), match.week).getTime(),
      );
    }
  });

  it("refuses to expose a schedule while the auction is still live", async () => {
    const season = await makeSeason({ status: SEASON_STATUS.DRAFT });
    for (let i = 0; i < 4; i++) await makeTeam(season.id, `Live${i}`, i + 1);
    await prisma.draft.create({
      data: { seasonId: season.id, status: DRAFT_STATUS.IN_PROGRESS },
    });

    const res = await generateSchedule(
      empty,
      fd({ ...firstNightFields(), ...(await scheduleClaim(season.id)) }),
    );

    if (!res) throw new Error("generateSchedule returned no action result");
    expect(res.error).toMatch(/finish the auction/i);
    expect(await prisma.match.count({ where: { seasonId: season.id } })).toBe(
      0,
    );
  });

  it("releases the week reminder markers so they re-fire on the new slate", async () => {
    // The reminders quoted kickoffs for fixtures that no longer exist, and
    // Discord edits notify nobody.
    const { season } = await seasonWithSchedule(SEASON_STATUS.DRAFT);
    await setSetting(`weekReminder:${season.id}:1`, new Date().toISOString());

    await generateSchedule(
      empty,
      fd({ ...firstNightFields(), ...(await scheduleClaim(season.id)) }),
    );

    expect(await getSetting(`weekReminder:${season.id}:1`)).toBeNull();
  });

  it("refuses to generate around a withdrawn team instead of silently scheduling it", async () => {
    const season = await makeSeason({ status: SEASON_STATUS.DRAFT });
    for (let i = 0; i < 4; i++) await makeTeam(season.id, `Active ${i}`, i + 1);
    await prisma.draft.create({
      data: { seasonId: season.id, status: DRAFT_STATUS.COMPLETE },
    });
    const withdrawn = await prisma.team.findFirstOrThrow({
      where: { seasonId: season.id },
    });
    await prisma.team.update({
      where: { id: withdrawn.id },
      data: { withdrawn: true },
    });

    const res = await generateSchedule(
      empty,
      fd({ ...firstNightFields(), ...(await scheduleClaim(season.id)) }),
    );

    expect(res?.error).toMatch(/reinstate/i);
    expect(res?.error).toContain(withdrawn.name);
    expect(await prisma.match.count({ where: { seasonId: season.id } })).toBe(
      0,
    );
  });

  it("builds from the decisive team list and series length inside the transaction", async () => {
    const season = await makeSeason({
      status: SEASON_STATUS.DRAFT,
      regularBestOf: 2,
    });
    for (let i = 0; i < 4; i++)
      await makeTeam(season.id, `Original ${i}`, i + 1);
    await prisma.draft.create({
      data: { seasonId: season.id, status: DRAFT_STATUS.COMPLETE },
    });
    setRaceHook(
      onceAt("admin.generateSchedule.beforeTx", async () => {
        await makeTeam(season.id, "Late authoritative team", 5);
        await prisma.season.update({
          where: { id: season.id },
          data: { regularBestOf: 3 },
        });
      }),
    );

    const res = await generateSchedule(
      empty,
      fd({ ...firstNightFields(), ...(await scheduleClaim(season.id)) }),
    );

    expect(res?.error).toBeUndefined();
    const matches = await prisma.match.findMany({
      where: { seasonId: season.id },
    });
    expect(matches).toHaveLength(10);
    expect(matches.every((match) => match.bestOf === 3)).toBe(true);
  });
});

describe("schedule controls — stale season claims", () => {
  it("requires an active-season claim on every schedule mutation", async () => {
    const { matches } = await seasonWithSchedule();
    const when = new Date(Date.now() + 864e5);

    const generated = await generateSchedule(empty, fd({ firstNight: "" }));
    const week = await setWeekNight(
      empty,
      fd({
        week: String(matches[0].week),
        night: when.toISOString(),
        nightTs: String(when.getTime()),
      }),
    );
    const match = await setMatchTime(
      empty,
      fd({
        matchId: matches[0].id,
        scheduledAt: when.toISOString(),
        scheduledAtTs: String(when.getTime()),
      }),
    );

    expect(generated?.error).toMatch(/form is stale/i);
    expect(week?.error).toMatch(/form is stale/i);
    expect(match?.error).toMatch(/form is stale/i);
  });

  it("refuses generate, week move, and match retime forms from an archived tab", async () => {
    const { season, matches } = await seasonWithSchedule();
    const original = new Date(Date.now() + 864e5);
    await prisma.match.updateMany({
      where: { seasonId: season.id },
      data: { scheduledAt: original },
    });
    await prisma.season.update({
      where: { id: season.id },
      data: { isActive: false },
    });
    await makeSeason({
      name: "Replacement season",
      status: SEASON_STATUS.REGULAR_SEASON,
    });
    const moved = new Date(original.getTime() + 7 * 864e5);

    const generated = await generateSchedule(
      empty,
      fd({ ...firstNightFields(), ...(await scheduleClaim(season.id)) }),
    );
    const week = await setWeekNight(
      empty,
      fd({
        expectedActiveSeasonId: season.id,
        week: String(matches[0].week),
        night: moved.toISOString(),
        nightTs: String(moved.getTime()),
      }),
    );
    const match = await setMatchTime(
      empty,
      fd({
        expectedActiveSeasonId: season.id,
        matchId: matches[0].id,
        scheduledAt: moved.toISOString(),
        scheduledAtTs: String(moved.getTime()),
      }),
    );

    expect(generated?.error).toMatch(/active season changed/i);
    expect(week?.error).toMatch(/active season changed/i);
    expect(match?.error).toMatch(/active season changed/i);
    expect(
      await prisma.match.count({
        where: { id: { in: matches.map((row) => row.id) } },
      }),
    ).toBe(matches.length);
    expect(
      (
        await prisma.match.findUniqueOrThrow({
          where: { id: matches[0].id },
        })
      ).scheduledAt?.getTime(),
    ).toBe(original.getTime());
  });

  it("maps serializable write conflicts to retry guidance", async () => {
    const { season, matches } = await seasonWithSchedule();
    const when = new Date(Date.now() + 864e5);
    const conflict = Object.assign(new Error("write conflict"), {
      code: "P2034",
    });
    const transaction = vi.spyOn(prisma, "$transaction");

    transaction.mockRejectedValueOnce(conflict);
    const generated = await generateSchedule(
      empty,
      fd({ ...firstNightFields(), ...(await scheduleClaim(season.id)) }),
    );
    transaction.mockRejectedValueOnce(conflict);
    const week = await setWeekNight(
      empty,
      fd({
        expectedActiveSeasonId: season.id,
        week: String(matches[0].week),
        night: when.toISOString(),
        nightTs: String(when.getTime()),
      }),
    );
    transaction.mockRejectedValueOnce(conflict);
    const match = await setMatchTime(
      empty,
      fd({
        expectedActiveSeasonId: season.id,
        matchId: matches[0].id,
        scheduledAt: when.toISOString(),
        scheduledAtTs: String(when.getTime()),
      }),
    );

    expect(generated?.error).toMatch(/reload and try again/i);
    expect(week?.error).toMatch(/reload and try again/i);
    expect(match?.error).toMatch(/reload and try again/i);
  });
});

describe("setMatchTime — a retime must report itself", () => {
  it("releases only its old kickoff's reminder marker, so Discord can re-announce", async () => {
    const { season, matches } = await seasonWithSchedule();
    const target = matches[0];
    const kickoff = new Date(Date.now() + 864e5);
    const lone = new Date(kickoff.getTime() + 3 * 3600e3);
    // The target sits alone at `lone`; the week's other fixture keeps its own
    // kickoff, whose post did not move.
    await prisma.match.update({
      where: { id: target.id },
      data: { scheduledAt: lone },
    });
    const mate = matches.find(
      (m) => m.week === target.week && m.id !== target.id,
    )!;
    await prisma.match.update({
      where: { id: mate.id },
      data: { scheduledAt: kickoff },
    });
    const movedKey = weekReminderKey(season.id, target.week, lone.getTime());
    const mateKey = weekReminderKey(season.id, target.week, kickoff.getTime());
    const otherWeekKey = weekReminderKey(season.id, target.week + 10, lone.getTime());
    for (const key of [movedKey, mateKey, otherWeekKey]) {
      await setSetting(key, new Date().toISOString());
    }
    const when = new Date(Date.now() + 6 * 864e5);

    const res = await setMatchTime(
      empty,
      fd({
        matchId: target.id,
        expectedActiveSeasonId: season.id,
        scheduledAt: when.toISOString(),
        scheduledAtTs: String(when.getTime()),
      }),
    );

    expect(res?.error).toBeUndefined();
    expect(await getSetting(movedKey)).toBeNull();
    expect(await getSetting(mateKey)).not.toBeNull();
    expect(await getSetting(otherWeekKey)).not.toBeNull();
    // The toast promises only what the release does: one reminder for the
    // new kickoff, never a re-send of the week's.
    expect(res?.message).toMatch(
      /reminder posts for the new kickoff unless that kickoff's reminder already went out/,
    );
    expect(res?.message).not.toMatch(/week's Discord reminder/);
  });

  it("names the check-ins it wiped", async () => {
    const { season, matches } = await seasonWithSchedule();
    const target = matches[0];
    for (const n of ["A", "B", "C"]) {
      const u = await makeUser(`Checkin ${n}`);
      await prisma.matchAvailability.create({
        data: { matchId: target.id, userId: u.id, status: "IN" },
      });
    }
    const captain = await prisma.team.findUniqueOrThrow({
      where: { id: target.homeTeamId },
      select: { captainId: true },
    });
    await prisma.rescheduleRequest.create({
      data: {
        matchId: target.id,
        proposedById: captain.captainId,
        proposedTime: new Date(Date.now() + 10 * 864e5),
      },
    });
    const when = new Date(Date.now() + 6 * 864e5);

    const res = await setMatchTime(
      empty,
      fd({
        matchId: target.id,
        expectedActiveSeasonId: season.id,
        scheduledAt: when.toISOString(),
        scheduledAtTs: String(when.getTime()),
      }),
    );

    expect(res?.message).toMatch(/3 check-in/);
    expect(res?.message).toMatch(/1 open reschedule proposal/i);
    // Restated on the league's clock, zone named.
    expect(res?.message).toContain(`Kickoff time set to ${formatLeagueTime(when)}`);
    expect(
      await prisma.matchAvailability.count({ where: { matchId: target.id } }),
    ).toBe(0);
  });

  it("reports a cleared kickoff separately from a retime", async () => {
    const { season, matches } = await seasonWithSchedule();
    const target = matches[0];
    const before = new Date(Date.now() + 6 * 864e5);
    await prisma.match.update({
      where: { id: target.id },
      data: { scheduledAt: before },
    });

    const res = await setMatchTime(
      empty,
      fd({
        matchId: target.id,
        expectedActiveSeasonId: season.id,
        scheduledAt: "",
      }),
    );

    expect(res?.error).toBeUndefined();
    expect(res?.message).toMatch(/kickoff time cleared/i);
    expect(res?.message).toMatch(/now unscheduled/i);
    expect(res?.message).toMatch(/0 check-in/);
    expect(res?.message).toMatch(/0 open reschedule proposal/);
    expect(
      (await prisma.match.findUniqueOrThrow({ where: { id: target.id } }))
        .scheduledAt,
    ).toBeNull();
  });

  it("an unchanged resubmit wipes nothing and says nothing was changed", async () => {
    // The `changed` branch is the thing most likely to regress: a stray resubmit
    // must not cost the team its check-ins.
    const { season, matches } = await seasonWithSchedule();
    const target = matches[0];
    const when = new Date(Date.now() + 6 * 864e5);
    await prisma.match.update({
      where: { id: target.id },
      data: { scheduledAt: when },
    });
    const u = await makeUser("Steady");
    await prisma.matchAvailability.create({
      data: { matchId: target.id, userId: u.id, status: "IN" },
    });
    const captain = await prisma.team.findUniqueOrThrow({
      where: { id: target.homeTeamId },
      select: { captainId: true },
    });
    const proposal = await prisma.rescheduleRequest.create({
      data: {
        matchId: target.id,
        proposedById: captain.captainId,
        proposedTime: new Date(when.getTime() + 864e5),
      },
    });
    // The kickoff's own cluster marker: the one a real retime of this
    // fixture would release (releaseRetimedReminderMarker).
    const markerKey = weekReminderKey(season.id, target.week, when.getTime());
    await setSetting(markerKey, new Date().toISOString());

    const res = await setMatchTime(
      empty,
      fd({
        matchId: target.id,
        expectedActiveSeasonId: season.id,
        scheduledAt: when.toISOString(),
        scheduledAtTs: String(when.getTime()),
      }),
    );

    expect(res?.message).toMatch(/unchanged/i);
    expect(
      await prisma.matchAvailability.count({ where: { matchId: target.id } }),
    ).toBe(1);
    expect(await getSetting(markerKey)).not.toBeNull();
    expect(
      (
        await prisma.rescheduleRequest.findUniqueOrThrow({
          where: { id: proposal.id },
        })
      ).status,
    ).toBe("PENDING");
  });

  it("refuses an unparseable time instead of silently leaving it alone", async () => {
    const { season, matches } = await seasonWithSchedule();
    const res = await setMatchTime(
      empty,
      fd({
        matchId: matches[0].id,
        expectedActiveSeasonId: season.id,
        scheduledAt: "not a date",
      }),
    );
    expect(res?.error).toMatch(/valid date/i);
  });

  it.each([MATCH_STATUS.LIVE, MATCH_STATUS.COMPLETED])(
    "refuses to retime a %s match and preserves its kickoff",
    async (status) => {
      const { season, matches } = await seasonWithSchedule();
      const target = matches[0];
      const before = new Date(Date.now() + 864e5);
      const after = new Date(before.getTime() + 864e5);
      await prisma.match.update({
        where: { id: target.id },
        data: { scheduledAt: before, status },
      });

      const res = await setMatchTime(
        empty,
        fd({
          matchId: target.id,
          expectedActiveSeasonId: season.id,
          scheduledAt: after.toISOString(),
          scheduledAtTs: String(after.getTime()),
        }),
      );

      expect(res?.error).toMatch(/only a scheduled match/i);
      expect(
        (
          await prisma.match.findUniqueOrThrow({ where: { id: target.id } })
        ).scheduledAt?.getTime(),
      ).toBe(before.getTime());
    },
  );

  it.each([SEASON_STATUS.SIGNUPS, SEASON_STATUS.COMPLETE])(
    "refuses kickoff edits while the season is %s",
    async (status) => {
      const { season, matches } = await seasonWithSchedule(status);
      const target = matches[0];
      const when = new Date(Date.now() + 864e5);

      const res = await setMatchTime(
        empty,
        fd({
          matchId: target.id,
          expectedActiveSeasonId: season.id,
          scheduledAt: when.toISOString(),
          scheduledAtTs: String(when.getTime()),
        }),
      );

      expect(res?.error).toMatch(/locked in this league phase/i);
      expect(
        (await prisma.match.findUniqueOrThrow({ where: { id: target.id } }))
          .scheduledAt,
      ).toBeNull();
    },
  );
});

describe("setLeagueId — a bogus id disables ALL result import", () => {
  it("refuses a pasted dota2.com URL rather than storing league '2'", async () => {
    const season = await makeSeason({ status: SEASON_STATUS.REGULAR_SEASON });

    const res = await setLeagueId(
      empty,
      fd({
        dotaLeagueId: "https://www.dota2.com/leagues/17119",
        expectedActiveSeasonId: season.id,
        expectedSeasonUpdatedAt: season.updatedAt.toISOString(),
      }),
    );

    expect(res?.error).toBeUndefined();
    const after = await prisma.season.findUniqueOrThrow({
      where: { id: season.id },
    });
    expect(after.dotaLeagueId).toBe("17119");
  });

  it("leaves a working id alone when the new input is junk", async () => {
    const season = await makeSeason({
      status: SEASON_STATUS.REGULAR_SEASON,
    });
    const current = await prisma.season.update({
      where: { id: season.id },
      data: { dotaLeagueId: "17119" },
    });

    const res = await setLeagueId(
      empty,
      fd({
        dotaLeagueId: "dota2.com",
        expectedActiveSeasonId: current.id,
        expectedSeasonUpdatedAt: current.updatedAt.toISOString(),
      }),
    );

    expect(res?.error).toMatch(/doesn't look like a league id/i);
    const after = await prisma.season.findUniqueOrThrow({
      where: { id: season.id },
    });
    expect(after.dotaLeagueId).toBe("17119");
  });

  it("treats an empty submit as an explicit clear", async () => {
    const season = await makeSeason({
      status: SEASON_STATUS.REGULAR_SEASON,
    });
    const current = await prisma.season.update({
      where: { id: season.id },
      data: { dotaLeagueId: "17119" },
    });

    const res = await setLeagueId(
      empty,
      fd({
        dotaLeagueId: "  ",
        expectedActiveSeasonId: current.id,
        expectedSeasonUpdatedAt: current.updatedAt.toISOString(),
      }),
    );

    expect(res?.message).toMatch(/cleared/i);
    const after = await prisma.season.findUniqueOrThrow({
      where: { id: season.id },
    });
    expect(after.dotaLeagueId).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The minor items from the same audit. Same theme: each was a control or a
// message that told the admin something untrue, or an effect nothing reported.
// ---------------------------------------------------------------------------

describe("resultAnnounced marker — a corrected result must be able to announce", () => {
  // announceSeriesResultOnce is idempotent through this marker, and the
  // result-sync retry sweep only re-claims values starting with "failed:" — so
  // once a wrong score reached Discord, NOTHING could ever correct the channel.
  it("reopenMatch releases the marker", async () => {
    const { matches } = await seasonWithSchedule();
    const target = matches[0];
    await recordMatch(target.id, 2, 0);
    await setSetting(`resultAnnounced:${target.id}`, new Date().toISOString());

    const res = await reopenMatch(empty, fd({ matchId: target.id }));

    expect(res?.error).toBeUndefined();
    expect(await getSetting(`resultAnnounced:${target.id}`)).toBeNull();
  });

  it("removeGame releases it via recomputeSeries when the series stops being decided", async () => {
    const { matches } = await seasonWithSchedule();
    const target = matches[0];
    // bestOf 1 in the factory season, so one game decides it.
    const game = await addGameToMatch(target.id, "779001", target.homeTeamId);
    await recomputeSeries(target.id);
    await setSetting(`resultAnnounced:${target.id}`, new Date().toISOString());

    await removeGame(empty, fd({ gameId: game.id }));

    expect(await getSetting(`resultAnnounced:${target.id}`)).toBeNull();
    const after = await prisma.match.findUniqueOrThrow({
      where: { id: target.id },
    });
    expect(after.status).not.toBe(MATCH_STATUS.COMPLETED);
  });

  it("leaves the marker alone while the series is still decided", async () => {
    // The release must key on "no longer decided", not on "recompute ran" —
    // otherwise every later import would re-announce a settled series.
    const { matches } = await seasonWithSchedule();
    const target = matches[0];
    await addGameToMatch(target.id, "779002", target.homeTeamId);
    await recomputeSeries(target.id);
    const marker = new Date().toISOString();
    await setSetting(`resultAnnounced:${target.id}`, marker);

    await recomputeSeries(target.id);

    expect(await getSetting(`resultAnnounced:${target.id}`)).toBe(marker);
  });
});

describe("setSeasonPhase — Complete belongs to authoritative crowning", () => {
  it("refuses to mark an unfinished bracket Complete", async () => {
    const { season, matches } = await seasonWithSchedule();
    for (const m of matches) await recordMatch(m.id, 1, 0);
    await prisma.season.update({
      where: { id: season.id },
      data: { status: SEASON_STATUS.PLAYOFFS },
    });
    await prisma.match.create({
      data: {
        seasonId: season.id,
        week: 99,
        phase: MATCH_PHASE.FINAL,
        homeTeamId: matches[0].homeTeamId,
        awayTeamId: matches[0].awayTeamId,
        bracketSlot: "R0M0",
        bestOf: 1,
      },
    });

    const res = await setSeasonPhase(
      empty,
      fd({
        phase: SEASON_STATUS.COMPLETE,
        expectedActiveSeasonId: season.id,
      }),
    );

    expect(res?.error).toMatch(/automatically.*grand final/i);
    expect(
      await prisma.season.findUniqueOrThrow({ where: { id: season.id } }),
    ).toMatchObject({
      status: SEASON_STATUS.PLAYOFFS,
      championTeamId: null,
    });
  });

  it("also refuses a manual Complete when no bracket exists", async () => {
    const { season, matches } = await seasonWithSchedule();
    for (const m of matches) await recordMatch(m.id, 1, 0);
    await prisma.season.update({
      where: { id: season.id },
      data: { status: SEASON_STATUS.PLAYOFFS },
    });

    const res = await setSeasonPhase(
      empty,
      fd({
        phase: SEASON_STATUS.COMPLETE,
        expectedActiveSeasonId: season.id,
      }),
    );

    expect(res?.error).toMatch(/automatically.*grand final/i);
    expect(
      await prisma.season.findUniqueOrThrow({ where: { id: season.id } }),
    ).toMatchObject({
      status: SEASON_STATUS.PLAYOFFS,
      championTeamId: null,
    });
  });
});

describe("withdrawSignup is reachable after SIGNUPS", () => {
  // The action was always phase-agnostic; only its single render site was
  // gated, so from the first moment of the draft an admin could not remove a
  // signup at all — including the ghosted player the auction then buys.
  it("removes an unrostered signup during REGULAR_SEASON", async () => {
    const season = await makeSeason({ status: SEASON_STATUS.REGULAR_SEASON });
    const ghost = await makePlayer(season.id, "Ghost", 3000);
    const reg = await prisma.registration.findFirstOrThrow({
      where: { seasonId: season.id, userId: ghost.id },
    });

    const res = await withdrawSignup(empty, fd({ registrationId: reg.id }));

    expect(res?.error).toBeUndefined();
    const after = await prisma.registration.findUniqueOrThrow({
      where: { id: reg.id },
    });
    expect(after.status).toBe("REMOVED");
  });
});

describe("the auction can't be bypassed before it runs", () => {
  // `if (draftRow && draftRow.status !== COMPLETE)` fell straight through on a
  // NULL Draft row — and a season only gets one when Start draft is pressed.
  // The safe Signups → Draft waiting-room transition intentionally preserves
  // that pre-start state, so the downstream action must still reject it.
  it("signFreeAgent refuses in the DRAFT phase when no draft row exists", async () => {
    const season = await makeSeason({ status: SEASON_STATUS.DRAFT });
    const team = await makeTeam(season.id, "Alpha", 0);
    const free = await makePlayer(season.id, "Undrafted", 4000);

    const res = await signFreeAgent(
      empty,
      fd({ teamId: team.id, userId: free.id }),
    );

    expect(res?.error).toMatch(/hasn't run yet/i);
    expect(await prisma.teamMember.count({ where: { teamId: team.id } })).toBe(
      0,
    );
  });

  it("releasePlayer refuses in the same state", async () => {
    const season = await makeSeason({ status: SEASON_STATUS.DRAFT });
    const team = await makeTeam(season.id, "Alpha", 0);
    const p = await makePlayer(season.id, "Rostered", 3000);
    const member = await prisma.teamMember.create({
      data: {
        seasonId: season.id,
        teamId: team.id,
        userId: p.id,
        price: 5,
      },
    });

    const res = await releasePlayer(empty, fd({ memberId: member.id }));

    expect(res?.error).toMatch(/hasn't run yet/i);
    expect(
      await prisma.teamMember.findUnique({ where: { id: member.id } }),
    ).not.toBeNull();
  });

  it("still allows a signing once the auction has COMPLETED", async () => {
    // The guard must not break the pool-dry top-up window it exists for.
    const season = await makeSeason({ status: SEASON_STATUS.DRAFT });
    const team = await makeTeam(season.id, "Alpha", 0);
    const free = await makePlayer(season.id, "Late Joiner", 3000);
    await prisma.draft.create({
      data: { seasonId: season.id, status: "COMPLETE" },
    });

    // An empty roster has no known MMR to judge against, so the free-agent
    // MMR rule needs the admin's box (roster-moves.itest.ts covers the rule).
    const res = await signFreeAgent(
      empty,
      fd({ teamId: team.id, userId: free.id, overMmrRule: "on" }),
    );

    expect(res?.error).toBeUndefined();
    expect(await prisma.teamMember.count({ where: { teamId: team.id } })).toBe(
      1,
    );
  });
});

describe("assignStandin unpacks the empty-seat option from the form", () => {
  // One <select> carries both cases: a plain userId covers that player,
  // `seat:<teamId>` fills an open roster seat. That string transform is the
  // only untested link between the UI and the service, and getting it wrong
  // would silently send "seat:abc" through as a replacingUserId.
  async function shortTeamMatch() {
    const season = await makeSeason({
      status: SEASON_STATUS.REGULAR_SEASON,
      teamSize: 3,
    });
    const home = await makeTeam(season.id, "Home", 0);
    const away = await makeTeam(season.id, "Away", 1);
    // Home carries only its captain → 2 open seats.
    const sub = await makeUser("Seat Filler");
    await prisma.registration.create({
      data: {
        seasonId: season.id,
        userId: sub.id,
        type: "STANDIN",
        status: "ACTIVE",
        mmr: 3000,
      },
    });
    const match = await prisma.match.create({
      data: {
        seasonId: season.id,
        week: 1,
        phase: MATCH_PHASE.REGULAR,
        homeTeamId: home.id,
        awayTeamId: away.id,
        scheduledAt: new Date(Date.now() + 3600_000),
      },
    });
    return { season, home, sub, match };
  }

  it("stores a null replacingUserId for a seat: value", async () => {
    const { home, sub, match } = await shortTeamMatch();

    const res = await assignStandin(
      empty,
      fd({
        matchId: match.id,
        standinUserId: sub.id,
        replacingUserId: `seat:${home.id}`,
      }),
    );

    expect(res?.error).toBeUndefined();
    const row = await prisma.standinAssignment.findFirstOrThrow({
      where: { matchId: match.id },
    });
    expect(row.replacingUserId).toBeNull();
    expect(row.teamId).toBe(home.id);
  });

  it("still treats a plain userId as the covered player", async () => {
    const { season, home, sub, match } = await shortTeamMatch();
    const covered = await makeUser("Covered");
    await prisma.teamMember.create({
      data: {
        seasonId: season.id,
        teamId: home.id,
        userId: covered.id,
        price: 1,
      },
    });

    const res = await assignStandin(
      empty,
      fd({
        matchId: match.id,
        standinUserId: sub.id,
        replacingUserId: covered.id,
      }),
    );

    expect(res?.error).toBeUndefined();
    const row = await prisma.standinAssignment.findFirstOrThrow({
      where: { matchId: match.id },
    });
    expect(row.replacingUserId).toBe(covered.id);
  });
});

describe("reinstateSignup medal advisory", () => {
  // The flag flow is one-way: refreshPlayerData names over-ceiling signups in
  // its own toast and expects a withdraw — nothing warned when the same admin
  // later REINSTATED a flagged signup. Advisory only, never a gate: the
  // mutation must succeed either way (operator's call).
  async function removedSignup(rankTier: number | null) {
    const season = await makeSeason({ status: SEASON_STATUS.SIGNUPS });
    const user = await prisma.user.create({
      data: {
        steamId: `7656119${Math.floor(Math.random() * 1e10)}`,
        name: "Flagged",
        rankTier,
      },
    });
    const reg = await prisma.registration.create({
      data: {
        seasonId: season.id,
        userId: user.id,
        type: "PLAYER",
        status: "REMOVED",
        mmr: 4000,
      },
    });
    return { season, user, reg };
  }

  it("appends the over-ceiling warning for an Immortal medal", async () => {
    const { reg } = await removedSignup(80); // Immortal
    const res = await reinstateSignup(empty, fd({ registrationId: reg.id }));
    expect(res?.error).toBeUndefined();
    expect(res?.message).toContain("⚠️");
    expect(res?.message).toContain("review before the draft");
    const after = await prisma.registration.findUniqueOrThrow({
      where: { id: reg.id },
    });
    expect(after.status).toBe("ACTIVE"); // never a gate
  });

  it("keeps the plain message for an ordinary medal", async () => {
    const { reg } = await removedSignup(44); // Archon 4
    const res = await reinstateSignup(empty, fd({ registrationId: reg.id }));
    expect(res?.error).toBeUndefined();
    expect(res?.message).toBe("Flagged is back in the pool");
  });
});

describe("generateSchedule — the results gate (both halves)", () => {
  // The guard protecting against "Regenerate erases the season" had ZERO
  // coverage in either shape — the read-time refusal and the in-transaction
  // count-then-throw are both invisible to the mutation ratchet (it models
  // only updateMany WHERE-claims). Verified non-vacuous by sabotage: deleting
  // either half turns its test red.
  afterEach(() => setRaceHook(null));

  it("refuses to regenerate once a series result is recorded", async () => {
    const { season, matches } = await seasonWithSchedule(
      SEASON_STATUS.REGULAR_SEASON,
    );
    await prisma.match.update({
      where: { id: matches[0].id },
      data: {
        status: MATCH_STATUS.COMPLETED,
        homeScore: 2,
        awayScore: 0,
        winnerTeamId: matches[0].homeTeamId,
      },
    });

    const res = await generateSchedule(
      empty,
      fd({ ...firstNightFields(), ...(await scheduleClaim(season.id)) }),
    );

    expect(res?.error).toMatch(/results are already recorded/i);
    // The old slate survives untouched — same rows, same ids.
    expect(
      await prisma.match.count({
        where: { id: { in: matches.map((m) => m.id) } },
      }),
    ).toBe(matches.length);
    void season;
  });

  it("refuses on an imported game alone, before any series is decided", async () => {
    const { season, matches } = await seasonWithSchedule(
      SEASON_STATUS.REGULAR_SEASON,
    );
    await addGameToMatch(matches[0].id, "8666000001", matches[0].homeTeamId);

    const res = await generateSchedule(
      empty,
      fd({ ...firstNightFields(), ...(await scheduleClaim(season.id)) }),
    );

    expect(res?.error).toMatch(/results are already recorded/i);
    expect(
      await prisma.match.count({
        where: { id: { in: matches.map((m) => m.id) } },
      }),
    ).toBe(matches.length);
  });

  it("a result landing mid-generate rolls the whole regeneration back", async () => {
    // Auto-sync imports from any visitor's page view, so "no results yet" can
    // stop being true between the read-time gate and the deleteMany it
    // authorizes. The in-tx re-count throws; the fixtures the delete would
    // have cascaded away must survive with their original ids.
    const { season, matches } = await seasonWithSchedule(
      SEASON_STATUS.REGULAR_SEASON,
    );
    let fired = false;
    setRaceHook(
      onceAt("admin.generateSchedule.beforeTx", async () => {
        fired = true;
        await prisma.match.update({
          where: { id: matches[0].id },
          data: {
            status: MATCH_STATUS.COMPLETED,
            homeScore: 2,
            awayScore: 0,
            winnerTeamId: matches[0].homeTeamId,
          },
        });
      }),
    );

    const res = await generateSchedule(
      empty,
      fd({ ...firstNightFields(), ...(await scheduleClaim(season.id)) }),
    );

    expect(fired).toBe(true);
    expect(res?.error).toMatch(/result landed/i);
    // Original fixtures intact — nothing was deleted or recreated…
    expect(
      await prisma.match.count({
        where: { id: { in: matches.map((m) => m.id) } },
      }),
    ).toBe(matches.length);
    // …and the result that interrupted the regenerate survives too.
    expect(
      (await prisma.match.findUniqueOrThrow({ where: { id: matches[0].id } }))
        .status,
    ).toBe(MATCH_STATUS.COMPLETED);
  });
});

describe("generateSchedule — the saved layout decides, not a stray field", () => {
  // The double round robin was a checkbox (wired 2026-07-28 after the lib
  // had it for weeks). Since the season format (2026-10-19) the layout
  // decides it: with none saved, Recommended plays four teams or fewer
  // twice and five to nine once (season-builder.ts saves another).
  it("plays four teams twice, every pairing mirrored home/away", async () => {
    const season = await makeSeason({ status: SEASON_STATUS.DRAFT });
    for (let i = 0; i < 4; i++) await makeTeam(season.id, `RR${i}`, i + 1);
    await prisma.draft.create({
      data: { seasonId: season.id, status: DRAFT_STATUS.COMPLETE },
    });

    const res = await generateSchedule(
      empty,
      fd({ ...firstNightFields(), ...(await scheduleClaim(season.id)) }),
    );

    expect(res?.error).toBeUndefined();
    expect(res?.message).toMatch(/One table, played twice · all 4 teams make the playoffs · 12 matches over 6 week\(s\)/);
    const matches = await prisma.match.findMany({
      where: { seasonId: season.id },
    });
    expect(matches).toHaveLength(12);
    expect(new Set(matches.map((m) => m.week)).size).toBe(6);
    // Every pairing appears exactly twice, once each way around.
    const key = (h: string, a: string) => `${h}>${a}`;
    const seen = new Map<string, number>();
    for (const m of matches) {
      seen.set(
        key(m.homeTeamId, m.awayTeamId),
        (seen.get(key(m.homeTeamId, m.awayTeamId)) ?? 0) + 1,
      );
    }
    for (const [k, n] of seen) {
      expect(n).toBe(1); // no repeated identical fixture…
      const [h, a] = k.split(">");
      expect(seen.get(key(a, h))).toBe(1); // …and the mirror exists
    }
  });

  it("plays six teams once, whatever a stale form still sends", async () => {
    const season = await makeSeason({ status: SEASON_STATUS.DRAFT });
    for (let i = 0; i < 6; i++) await makeTeam(season.id, `SR${i}`, i + 1);
    await prisma.draft.create({
      data: { seasonId: season.id, status: DRAFT_STATUS.COMPLETE },
    });

    const res = await generateSchedule(
      empty,
      fd({
        ...firstNightFields(),
        doubleRound: "on",
        ...(await scheduleClaim(season.id)),
      }),
    );

    expect(res?.error).toBeUndefined();
    expect(res?.message).toMatch(/One table · the top 4 make the playoffs · 15 matches over 5 week\(s\)/);
    expect(await prisma.match.count({ where: { seasonId: season.id } })).toBe(
      15,
    );
  });
});

describe("recordResult — lifecycle and imported-game authority", () => {
  it.each([
    [
      "an inactive season even when its status still says Regular season",
      false,
      SEASON_STATUS.REGULAR_SEASON,
      MATCH_PHASE.REGULAR,
      /active Regular season phase/i,
    ],
    [
      "a regular fixture after the season enters Playoffs",
      true,
      SEASON_STATUS.PLAYOFFS,
      MATCH_PHASE.REGULAR,
      /active Regular season phase/i,
    ],
    [
      "a playoff fixture while the season is still Regular season",
      true,
      SEASON_STATUS.REGULAR_SEASON,
      MATCH_PHASE.PLAYOFF,
      /active season is in Playoffs/i,
    ],
  ])(
    "refuses a direct write to %s",
    async (_label, isActive, seasonStatus, matchPhase, error) => {
      const { season, matches } = await seasonWithSchedule();
      const target = matches[0];
      await prisma.season.update({
        where: { id: season.id },
        data: { isActive, status: seasonStatus },
      });
      await prisma.match.update({
        where: { id: target.id },
        data: { phase: matchPhase },
      });

      const res = await recordResult(
        empty,
        fd({ matchId: target.id, homeScore: "2", awayScore: "0" }),
      );

      expect(res?.error).toMatch(error);
      expect(
        await prisma.match.findUniqueOrThrow({ where: { id: target.id } }),
      ).toMatchObject({
        status: MATCH_STATUS.SCHEDULED,
        homeScore: 0,
        awayScore: 0,
        winnerTeamId: null,
        forfeit: false,
      });
      expect(
        await prisma.adminAction.count({ where: { action: "recordResult" } }),
      ).toBe(0);
    },
  );

  it("does not let a non-forfeit final overwrite an imported series", async () => {
    const { matches } = await seasonWithSchedule();
    const target = matches[0];
    await prisma.match.update({
      where: { id: target.id },
      data: { bestOf: 3 },
    });
    const game = await addGameToMatch(target.id, "889001", target.homeTeamId);
    await recomputeSeries(target.id);

    const res = await recordResult(
      empty,
      fd({ matchId: target.id, homeScore: "2", awayScore: "0" }),
    );

    expect(res?.error).toMatch(/score is derived from them/i);
    expect(
      await prisma.game.findUnique({ where: { id: game.id } }),
    ).not.toBeNull();
    expect(
      await prisma.match.findUniqueOrThrow({ where: { id: target.id } }),
    ).toMatchObject({
      status: MATCH_STATUS.LIVE,
      homeScore: 1,
      awayScore: 0,
      winnerTeamId: null,
      forfeit: false,
    });
  });

  it("rejects an early played Bo3 final unless it is explicitly ruled a forfeit", async () => {
    const { matches } = await seasonWithSchedule();
    const target = matches[0];
    await prisma.match.update({
      where: { id: target.id },
      data: { bestOf: 3 },
    });

    const played = await recordResult(
      empty,
      fd({ matchId: target.id, homeScore: "1", awayScore: "0" }),
    );
    expect(played?.error).toMatch(/reaches 2 wins.*forfeit\/ruling/i);
    expect(
      await prisma.match.findUniqueOrThrow({ where: { id: target.id } }),
    ).toMatchObject({
      status: MATCH_STATUS.SCHEDULED,
      homeScore: 0,
      awayScore: 0,
    });

    const ruled = await recordResult(
      empty,
      fd({
        matchId: target.id,
        homeScore: "1",
        awayScore: "0",
        forfeit: "on",
      }),
    );
    expect(ruled?.error).toBeUndefined();
    expect(
      await prisma.match.findUniqueOrThrow({ where: { id: target.id } }),
    ).toMatchObject({
      status: MATCH_STATUS.COMPLETED,
      homeScore: 1,
      awayScore: 0,
      winnerTeamId: target.homeTeamId,
      forfeit: true,
    });
  });

  it("does not let a forfeit ruling erase either side's imported game wins", async () => {
    const { matches } = await seasonWithSchedule();
    const target = matches[0];
    await prisma.match.update({
      where: { id: target.id },
      data: { bestOf: 3 },
    });
    await addGameToMatch(target.id, "889002", target.homeTeamId);
    await addGameToMatch(target.id, "889003", target.awayTeamId);
    await recomputeSeries(target.id);

    const res = await recordResult(
      empty,
      fd({
        matchId: target.id,
        homeScore: "2",
        awayScore: "0",
        forfeit: "on",
      }),
    );

    expect(res?.error).toMatch(/cannot erase imported game wins/i);
    expect(await prisma.game.count({ where: { matchId: target.id } })).toBe(2);
    expect(
      await prisma.match.findUniqueOrThrow({ where: { id: target.id } }),
    ).toMatchObject({
      status: MATCH_STATUS.LIVE,
      homeScore: 1,
      awayScore: 1,
      winnerTeamId: null,
      forfeit: false,
    });
  });
});

describe("regular Bo2 with one missing box score", () => {
  const read = (id: string) => prisma.match.findUniqueOrThrow({
    where: { id }, include: { games: true },
  });

  async function setup(homeWon = true) {
    const { season, matches: [target] } = await seasonWithSchedule();
    const winner = homeWon ? target.homeTeamId : target.awayTeamId;
    const game = await addGameToMatch(target.id, "889011", winner);
    await prisma.game.update({
      where: { id: game.id },
      data: { durationSecs: 2134, players: JSON.stringify([{ kills: 7 }]) },
    });
    await recomputeSeries(target.id);
    const live = await read(target.id);
    const fields = {
      matchId: target.id, expectedActiveSeasonId: season.id,
      expectedScore: scoreRevision(live), missingBoxScore: "on",
      homeScore: "2", awayScore: "0",
    };
    return { live, fields };
  }

  it.each([
    { homeWon: true, home: 2, away: 0 },
    { homeWon: false, home: 0, away: 2 },
    { homeWon: true, home: 1, away: 1 },
    { homeWon: false, home: 1, away: 1 },
  ])("saves a played $home–$away, then reopens to the original win (home won $homeWon)",
    async ({ homeWon, home, away }) => {
      const { live, fields } = await setup(homeWon);
      await setSetting(SETTING_KEYS.PUBLIC_GAME_REVISION, "before");
      const saved = await recordResult(empty, fd({
        ...fields, homeScore: String(home), awayScore: String(away),
      }));
      expect(saved?.message).toMatch(/one box score missing/i);
      const final = await read(live.id);
      expect(final).toMatchObject({
        status: MATCH_STATUS.COMPLETED, homeScore: home, awayScore: away,
        winnerTeamId: home === away ? null : live.games[0].winnerTeamId,
        completedAt: expect.any(Date), forfeit: false,
      });
      expect(final.games).toEqual(live.games);
      const revision = await getSetting(SETTING_KEYS.PUBLIC_GAME_REVISION);
      expect(revision).not.toBe("before");
      const audit = await prisma.adminAction.findFirstOrThrow({ where: { action: "recordResult" } });
      expect(audit.summary).toMatch(/one box score missing/i);
      await setSetting(resultAnnouncedKey(live.id), "sent");
      const reopen = { matchId: live.id, expectedActiveSeasonId: live.seasonId };
      expect((await reopenMatch(empty, fd(reopen)))?.error).toMatch(/reload/i);
      expect((await reopenMatch(empty, fd({ ...reopen, expectedScore: fields.expectedScore })))?.error).toMatch(/reload/i);
      expect(await read(live.id)).toEqual(final);
      const reopened = await reopenMatch(empty, fd({ ...reopen, expectedScore: scoreRevision(final) }));
      expect(reopened?.message).toMatch(/imported game kept/i);
      const restored = await read(live.id);
      expect(restored).toMatchObject({
        status: MATCH_STATUS.LIVE, homeScore: live.homeScore, awayScore: live.awayScore,
        winnerTeamId: null, forfeit: false, completedAt: null, autoSyncedAt: null, autoSyncAttempts: 0,
      });
      expect(restored.games).toEqual(live.games);
      expect(await getSetting(SETTING_KEYS.PUBLIC_GAME_REVISION)).not.toBe(revision);
      expect(await getSetting(resultAnnouncedKey(live.id))).toBeNull();
      expect(await loadImportSkips(live.seasonId)).toEqual(new Set());
    },
  );

  it("requires explicit intent, a current revision and a played score that includes the imported win", async () => {
    const { live, fields } = await setup();
    const missingRevision = fd(fields);
    missingRevision.delete("expectedScore");
    expect((await recordResult(empty, missingRevision))?.error).toMatch(/reload/i);
    const invalid: Record<string, string>[] = [
      { missingBoxScore: "false" }, { forfeit: "on" }, { expectedScore: "stale" },
      { homeScore: "0", awayScore: "2" }, { homeScore: "1" }, { awayScore: "" },
    ];
    for (const change of invalid) {
      expect((await recordResult(empty, fd({ ...fields, ...change })))?.error).toBeTruthy();
    }
    expect(await read(live.id)).toEqual(live);
    expect(await prisma.adminAction.count({ where: { action: "recordResult" } })).toBe(0);
  });

  it("rejects no game, non-live, other formats and unassigned winners even with a current revision", async () => {
    const { live, fields } = await setup();
    const refuse = async () => {
      const match = await read(live.id);
      const result = await recordResult(empty, fd({ ...fields, expectedScore: scoreRevision(match) }));
      expect(result?.error).toBeTruthy();
      expect(await read(live.id)).toEqual(match);
    };
    await prisma.match.update({ where: { id: live.id }, data: { bestOf: 3 } });
    await refuse();
    await prisma.match.update({ where: { id: live.id }, data: { bestOf: 2, status: MATCH_STATUS.SCHEDULED } });
    await refuse();
    await prisma.match.update({ where: { id: live.id }, data: { status: MATCH_STATUS.LIVE } });
    await prisma.game.update({ where: { id: live.games[0].id }, data: { winnerTeamId: null } });
    await refuse();
    await prisma.game.delete({ where: { id: live.games[0].id } });
    await refuse();
  });

  it("lets a second import win the race and refuses to reopen a fully imported final", async () => {
    const { live, fields } = await setup();
    setRaceHook(onceAt("recordResult.beforeSwap", async () => {
      await addGameToMatch(live.id, "889012", live.awayTeamId);
      await recomputeSeries(live.id);
    }));
    expect((await recordResult(empty, fd(fields)))?.error).toMatch(/reload/i);
    const final = await read(live.id);
    expect(final).toMatchObject({ status: MATCH_STATUS.COMPLETED, homeScore: 1, awayScore: 1 });
    expect(final.games).toHaveLength(2);
    const res = await reopenMatch(empty, fd({ matchId: live.id, expectedScore: scoreRevision(final) }));
    expect(res?.error).toMatch(/imported games/i);
    expect(await read(live.id)).toEqual(final);
  });
});

describe("played playoff Bo3 with missing box scores", () => {
  const read = (id: string) => prisma.match.findUniqueOrThrow({
    where: { id }, include: { games: { orderBy: { dotaMatchId: "asc" } } },
  });

  async function setup(state: "ruled" | "split") {
    const { season, matches: [target, sibling] } = await seasonWithSchedule(SEASON_STATUS.PLAYOFFS);
    // Keep another series in this round open so a save cannot advance the bracket yet.
    for (const [index, match] of [target, sibling].entries()) {
      await prisma.match.update({
        where: { id: match.id },
        data: { phase: MATCH_PHASE.PLAYOFF, bestOf: 3, bracketSlot: `R0M${index}` },
      });
    }
    const game = await addGameToMatch(target.id, "889021", target.awayTeamId);
    await prisma.game.update({
      where: { id: game.id },
      data: { durationSecs: 2877, players: JSON.stringify([{ kills: 14, assists: 5 }]) },
    });
    if (state === "split") await addGameToMatch(target.id, "889022", target.homeTeamId);
    await recomputeSeries(target.id);
    const score = { matchId: target.id, expectedActiveSeasonId: season.id, homeScore: "1", awayScore: "2" };
    if (state === "ruled") {
      const ruling = await recordResult(empty, fd({ ...score, forfeit: "on" }));
      expect(ruling?.error).toBeUndefined();
    }
    const before = await read(target.id);
    const fields = { ...score, expectedScore: scoreRevision(before), missingBoxScore: "on" };
    return { before, sibling, fields };
  }

  it("also records an unticketed series with no imports and creates no game rows", async () => {
    const { matches: [target] } = await seasonWithSchedule();
    const match = await read(target.id);
    const fields = {
      matchId: target.id, expectedScore: scoreRevision(match), ticketMissing: "on",
      homeScore: "2", awayScore: "0",
    };
    expect((await recordResult(empty, fd({ ...fields, forfeit: "on" })))?.error).toBeTruthy();
    expect((await recordResult(empty, fd({ ...fields, expectedScore: "" })))?.error).toMatch(/reload/i);
    expect((await recordResult(empty, fd(fields)))?.error).toBeUndefined();
    const final = await read(target.id);
    expect(final).toMatchObject({
      status: MATCH_STATUS.COMPLETED, homeScore: 2, awayScore: 0, games: [],
      winnerTeamId: target.homeTeamId, forfeit: false,
    });
    expect(await getSetting(missingTicketKey(target.id))).toBe("1");
    expect((await reopenMatch(empty, fd({
      matchId: target.id, expectedScore: scoreRevision(final),
    })))?.error).toBeUndefined();
    expect(await getSetting(missingTicketKey(target.id))).toBeNull();
  });

  it("corrects a 1–2 ruling to a played result and reopens to the imported 0–1", async () => {
    const { before, fields } = await setup("ruled");
    expect(before).toMatchObject({ forfeit: true, winnerTeamId: before.awayTeamId });
    vi.mocked(getWebhookUrl).mockResolvedValueOnce("https://discord.test/api/webhooks/1/token");
    vi.mocked(sendDiscordMessage).mockClear();

    const result = await recordResult(empty, fd({ ...fields, ticketMissing: "on" }));
    expect(result?.error).toBeUndefined();
    const final = await read(before.id);
    expect(final).toMatchObject({
      status: MATCH_STATUS.COMPLETED, homeScore: 1, awayScore: 2,
      winnerTeamId: before.awayTeamId, forfeit: false, completedAt: before.completedAt,
    });
    expect(await getSetting(missingTicketKey(final.id))).toBe("1");
    expect(final.games).toEqual(before.games);
    const audit = await prisma.adminAction.findMany({ where: { action: "recordResult" } });
    expect(audit.some(row => /league ticket/i.test(row.summary))).toBe(true);
    const posts = vi.mocked(sendDiscordMessage).mock.calls.map(([body]) => body);
    expect(posts).toHaveLength(1);
    expect(posts[0]).toContain("1–2");
    expect(posts[0]).not.toMatch(/forfeit/i);

    const reopened = await reopenMatch(empty, fd({ matchId: final.id, expectedScore: scoreRevision(final) }));
    expect(reopened?.error).toBeUndefined();
    const restored = await read(before.id);
    expect(restored).toMatchObject({
      status: MATCH_STATUS.LIVE, homeScore: 0, awayScore: 1,
      winnerTeamId: null, forfeit: false, completedAt: null,
    });
    expect(restored.games).toEqual(before.games);
    expect(await getSetting(resultAnnouncedKey(before.id))).toBeNull();
    expect(await getSetting(missingTicketKey(before.id))).toBeNull();
  });

  it("requires the current ruling and preserves its score, winner and downstream round", async () => {
    const { before, sibling, fields } = await setup("ruled");
    const noRevision = fd(fields);
    noRevision.delete("expectedScore");
    expect((await recordResult(empty, noRevision))?.error).toMatch(/reload/i);
    const invalid: Record<string, string>[] = [
      { expectedScore: "stale" }, { missingBoxScore: "false" }, { forfeit: "on" },
      { homeScore: "2", awayScore: "1" }, { homeScore: "0" },
    ];
    for (const change of invalid) {
      expect((await recordResult(empty, fd({ ...fields, ...change })))?.error).toBeTruthy();
    }
    expect(await read(before.id)).toEqual(before);
    await recordMatch(sibling.id, 2, 0);
    expect(await advancePlayoffBracket(before.seasonId)).toBe(true);
    expect((await recordResult(empty, fd(fields)))?.error).toMatch(/already advanced the bracket/i);
    expect(await read(before.id)).toEqual(before);
  });

  it("keeps both wins when finishing a live 1–1 and restores both imports on reopen", async () => {
    const { before, fields } = await setup("split");
    expect(before).toMatchObject({ status: MATCH_STATUS.LIVE, homeScore: 1, awayScore: 1 });
    for (const scores of [{ homeScore: "0", awayScore: "2" }, { homeScore: "2", awayScore: "0" }]) {
      expect((await recordResult(empty, fd({ ...fields, ...scores })))?.error).toBeTruthy();
    }
    expect(await read(before.id)).toEqual(before);
    expect((await recordResult(empty, fd(fields)))?.error).toBeUndefined();
    const final = await read(before.id);
    expect(final).toMatchObject({
      status: MATCH_STATUS.COMPLETED, homeScore: 1, awayScore: 2,
      winnerTeamId: before.awayTeamId, forfeit: false,
    });
    expect(final.games).toEqual(before.games);
    expect((await reopenMatch(empty, fd({
      matchId: final.id, expectedScore: scoreRevision(final),
    })))?.error).toBeUndefined();
    const restored = await read(before.id);
    expect(restored).toMatchObject({ status: MATCH_STATUS.LIVE, homeScore: 1, awayScore: 1, winnerTeamId: null });
    expect(restored.games).toEqual(before.games);
  });
});

describe("recordResult — the forfeit flag rides the ruling end to end", () => {
  it("treats an identical resubmission as a no-op without a second event", async () => {
    const { matches } = await seasonWithSchedule(SEASON_STATUS.REGULAR_SEASON);
    const target = matches[0];
    const form = () =>
      fd({ matchId: target.id, homeScore: "2", awayScore: "0" });

    expect((await recordResult(empty, form()))?.error).toBeUndefined();
    const before = await prisma.match.findUniqueOrThrow({
      where: { id: target.id },
    });
    const markerBefore = await prisma.setting.findUniqueOrThrow({
      where: { key: resultAnnouncedKey(target.id) },
    });
    const second = await recordResult(empty, form());

    expect(second).toMatchObject({
      message: expect.stringMatching(/already saved.*no changes/i),
    });
    const after = await prisma.match.findUniqueOrThrow({
      where: { id: target.id },
    });
    expect(after.completedAt?.getTime()).toBe(before.completedAt?.getTime());
    expect(
      await prisma.setting.findUniqueOrThrow({
        where: { key: resultAnnouncedKey(target.id) },
      }),
    ).toEqual(markerBefore);
    expect(
      await prisma.adminAction.count({ where: { action: "recordResult" } }),
    ).toBe(1);
  });

  it("uses one source-owned v2 event for a manual result", async () => {
    const { matches } = await seasonWithSchedule(SEASON_STATUS.REGULAR_SEASON);
    const target = matches[0];
    vi.mocked(getWebhookUrl).mockResolvedValueOnce(
      "https://discord.test/api/webhooks/1/token",
    );
    vi.mocked(sendDiscordMessage).mockClear();

    expect(
      (
        await recordResult(
          empty,
          fd({ matchId: target.id, homeScore: "2", awayScore: "0" }),
        )
      )?.error,
    ).toBeUndefined();

    const resultSend = vi
      .mocked(sendDiscordMessage)
      .mock.calls.find(([content]) => String(content).startsWith("⚔️"));
    expect(resultSend?.[2]).toMatchObject({
      dedupeKey: expect.stringMatching(/^series:/),
      marker: {
        key: resultAnnouncedKey(target.id),
        eventId: expect.any(String),
      },
    });
    const eventId = resultSend?.[2]?.marker?.eventId;
    expect(
      (
        await prisma.setting.findUniqueOrThrow({
          where: { key: resultAnnouncedKey(target.id) },
        })
      ).value,
    ).toMatch(new RegExp(`^sent:v2:${eventId}:`));
  });

  it("stamps forfeit on the CAS write, logs it, and reopen un-rules it", async () => {
    const { matches } = await seasonWithSchedule(SEASON_STATUS.REGULAR_SEASON);
    const target = matches[0];

    const res = await recordResult(
      empty,
      fd({ matchId: target.id, homeScore: "2", awayScore: "0", forfeit: "on" }),
    );

    expect(res?.error).toBeUndefined();
    expect(res?.message).toMatch(/forfeit/i);
    let row = await prisma.match.findUniqueOrThrow({
      where: { id: target.id },
    });
    expect(row.forfeit).toBe(true);
    expect(row.status).toBe(MATCH_STATUS.COMPLETED);
    expect(row.winnerTeamId).toBe(target.homeTeamId);
    const log = await prisma.adminAction.findFirst({
      where: { action: "recordResult" },
      orderBy: { createdAt: "desc" },
    });
    expect(log?.summary).toMatch(/forfeit/);

    // Reopen un-rules it — the flag must not survive into the next result.
    const reopened = await reopenMatch(empty, fd({ matchId: target.id }));
    expect(reopened?.error).toBeUndefined();
    row = await prisma.match.findUniqueOrThrow({ where: { id: target.id } });
    expect(row.forfeit).toBe(false);
    expect(row.status).toBe(MATCH_STATUS.SCHEDULED);
  });

  it("keeps the cancellation date on a corrected forfeit and advances the calendar revision when reopened", async () => {
    const { matches } = await seasonWithSchedule(SEASON_STATUS.REGULAR_SEASON);
    const matchId = matches[0].id;
    const completedAt = new Date(Date.now() - 3 * 86400_000);
    await prisma.match.update({
      where: { id: matchId },
      data: {
        scheduledAt: new Date(Date.now() - 86400_000), scheduleRevision: 3, status: "COMPLETED",
        completedAt, forfeit: true, homeScore: 2, awayScore: 0, winnerTeamId: matches[0].homeTeamId,
      },
    });
    const corrected = await recordResult(empty, fd({ matchId, homeScore: "0", awayScore: "2", forfeit: "on" }));
    expect(corrected?.error).toBeUndefined();
    expect(await prisma.match.findUniqueOrThrow({ where: { id: matchId } }))
      .toMatchObject({ completedAt, scheduleRevision: 3, forfeit: true });
    const reopened = await reopenMatch(empty, fd({ matchId }));
    expect(reopened?.error).toBeUndefined();
    // Calendar subscribers saw cancellation sequence 4, so the renewed event is 5.
    expect(await prisma.match.findUniqueOrThrow({ where: { id: matchId } }))
      .toMatchObject({ scheduleRevision: 5, status: "SCHEDULED", forfeit: false });
  });

  it("re-saving without the box un-rules a mistaken forfeit", async () => {
    const { matches } = await seasonWithSchedule(SEASON_STATUS.REGULAR_SEASON);
    const target = matches[0];
    await recordResult(
      empty,
      fd({ matchId: target.id, homeScore: "2", awayScore: "0", forfeit: "on" }),
    );

    const res = await recordResult(
      empty,
      fd({ matchId: target.id, homeScore: "2", awayScore: "0" }),
    );

    expect(res?.error).toBeUndefined();
    const row = await prisma.match.findUniqueOrThrow({
      where: { id: target.id },
    });
    expect(row.forfeit).toBe(false);
    expect(row.homeScore).toBe(2);
    expect(row.awayScore).toBe(0);
  });
});

describe("recordResult — queued publications follow their source state", () => {
  it("cancels an undelivered kickoff reminder when the fixture becomes final", async () => {
    const { season, matches } = await seasonWithSchedule(
      SEASON_STATUS.REGULAR_SEASON,
    );
    const kickoff = new Date(Date.now() + 4 * 60 * 60_000);
    const target = await prisma.match.update({
      where: { id: matches[0].id },
      data: { scheduledAt: kickoff },
    });
    const key = weekReminderKey(season.id, target.week, kickoff.getTime());
    const eventId = "11111111-1111-4111-8111-111111111111";
    await prisma.setting.create({
      data: { key, value: `sent:v2:${eventId}:${Date.now()}` },
    });
    const queued = await enqueueLeagueAnnouncement({
      content: "obsolete kickoff reminder",
      dedupeKey: `reminder-source-${target.id}`,
      marker: { key, eventId },
    });

    expect(
      (
        await recordResult(
          empty,
          fd({ matchId: target.id, homeScore: "2", awayScore: "0" }),
        )
      )?.error,
    ).toBeUndefined();
    expect(await prisma.setting.findUnique({ where: { key } })).toBeNull();

    const send = vi.fn(async () => true);
    expect(await deliverLeagueAnnouncements({ send, limit: 1 })).toEqual({
      attempted: 1,
      delivered: 0,
      pending: false,
    });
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

  it("cancels queued weekly honors when an administrator corrects the score", async () => {
    const { season, matches } = await seasonWithSchedule(
      SEASON_STATUS.REGULAR_SEASON,
    );
    const target = await prisma.match.update({
      where: { id: matches[0].id },
      data: {
        status: MATCH_STATUS.COMPLETED,
        homeScore: 2,
        awayScore: 0,
        winnerTeamId: matches[0].homeTeamId,
        completedAt: new Date(),
      },
    });
    const key = honorsAnnouncedKey(season.id, target.week);
    const eventId = "22222222-2222-4222-8222-222222222222";
    await prisma.setting.create({
      data: {
        key,
        value: `sent:honors:v2:${eventId}:old-digest:${new Date().toISOString()}`,
      },
    });
    const queued = await enqueueLeagueAnnouncement({
      content: "obsolete weekly honors",
      dedupeKey: `honors-source-${target.id}`,
      marker: { key, eventId },
    });

    expect(
      (
        await recordResult(
          empty,
          fd({ matchId: target.id, homeScore: "1", awayScore: "1" }),
        )
      )?.error,
    ).toBeUndefined();
    expect((await prisma.setting.findUniqueOrThrow({ where: { key } })).value).toMatch(
      /^stale:/,
    );

    const send = vi.fn(async () => true);
    expect(await deliverLeagueAnnouncements({ send, limit: 1 })).toEqual({
      attempted: 1,
      delivered: 0,
      pending: false,
    });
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
});

/**
 * A "we couldn't find your games" nudge accepted by the outbox but not yet
 * delivered (the queue paused or backing off), exactly as
 * result-nudge-service leaves it: marker finalized, row still PENDING.
 */
async function queueResultNudge(matchId: string, revision = 0) {
  const key = resultNudgeKey(matchId, revision);
  const eventId = randomUUID();
  await prisma.setting.create({
    data: { key, value: `sent:v2:${eventId}:${Date.now()}` },
  });
  const queued = await enqueueLeagueAnnouncement({
    content: "We couldn't find the games — captains: report them",
    dedupeKey: `nudge-source-${matchId}-${revision}`,
    marker: { key, eventId },
  });
  return { key, queued };
}

/** The queued nudge is dropped at delivery instead of posted. */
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

describe("a queued result nudge never posts after it has been answered", () => {
  it("drops the nudge when an administrator records the result", async () => {
    const { matches } = await seasonWithSchedule(SEASON_STATUS.REGULAR_SEASON);
    const target = matches[0];
    const { key, queued } = await queueResultNudge(target.id);

    expect(
      (
        await recordResult(
          empty,
          fd({ matchId: target.id, homeScore: "2", awayScore: "0" }),
        )
      )?.error,
    ).toBeUndefined();
    expect(await prisma.setting.findUnique({ where: { key } })).toBeNull();
    await expectNudgeDropped(queued.id);
  });

  it("keeps a nudge that was already delivered recorded", async () => {
    const { matches } = await seasonWithSchedule(SEASON_STATUS.REGULAR_SEASON);
    const target = matches[0];
    const key = resultNudgeKey(target.id, 0);
    const value = `sent:v2:${randomUUID()}:${Date.now()}`;
    await prisma.setting.create({ data: { key, value } });

    await recordResult(
      empty,
      fd({ matchId: target.id, homeScore: "2", awayScore: "0" }),
    );
    expect((await prisma.setting.findUniqueOrThrow({ where: { key } })).value).toBe(
      value,
    );
  });

  it("drops a nudge about the old kickoff when the fixture is moved", async () => {
    const { season, matches } = await seasonWithSchedule();
    const target = matches[0];
    const { queued } = await queueResultNudge(target.id);
    const when = new Date(Date.now() + 6 * 864e5);

    const res = await setMatchTime(
      empty,
      fd({
        matchId: target.id,
        expectedActiveSeasonId: season.id,
        scheduledAt: when.toISOString(),
        scheduledAtTs: String(when.getTime()),
      }),
    );

    expect(res?.error).toBeUndefined();
    await expectNudgeDropped(queued.id);
  });

  it("drops a nudge about the old kickoff when the whole week is moved", async () => {
    const { season, matches } = await seasonWithSchedule();
    const target = matches[0];
    const { queued } = await queueResultNudge(target.id);
    const when = new Date(Date.now() + 6 * 864e5);

    const res = await setWeekNight(
      empty,
      fd({
        expectedActiveSeasonId: season.id,
        week: String(target.week),
        night: when.toISOString(),
        nightTs: String(when.getTime()),
      }),
    );

    expect(res?.error).toBeUndefined();
    await expectNudgeDropped(queued.id);
  });
});

describe("recordResult — a forfeit ruling on an unplayed series stands its standins down", () => {
  // A forfeit with zero imported games is a fixture that won't be played, but
  // its booked standins hold a live @-mentioned instruction to show up — and
  // completing the match drops the booking from their /me list, so nothing on
  // the site could correct them.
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
      data: {
        matchId,
        teamId,
        standinUserId: standin.id,
        replacingUserId: null,
      },
    });
    return standin;
  }

  it("forfeit + zero games: stands down and permanently deletes every booking", async () => {
    // Pins the stand-down block: standinRemovedMessage per booking, the
    // covered team named correctly per side, mentionsOf carrying the discordId.
    const { matches } = await seasonWithSchedule();
    const target = matches[0];
    await bookCover(
      target.id,
      target.homeTeamId,
      "Home Cover",
      "810000000000000001",
    );
    await bookCover(
      target.id,
      target.awayTeamId,
      "Away Cover",
      "810000000000000002",
    );
    vi.mocked(sendDiscordMessage).mockClear();

    const res = await recordResult(
      empty,
      fd({ matchId: target.id, homeScore: "2", awayScore: "0", forfeit: "on" }),
    );

    expect(res?.error).toBeUndefined();
    const standDowns = vi
      .mocked(sendDiscordMessage)
      .mock.calls.filter(([m]) => String(m).includes("stand down"));
    expect(standDowns).toHaveLength(2);
    const homeSend = standDowns.find(([m]) => String(m).includes("Home Cover"));
    expect(homeSend, "the home side's cover must be stood down").toBeTruthy();
    expect(homeSend![1]).toEqual({ users: ["810000000000000001"] });
    const awaySend = standDowns.find(([m]) => String(m).includes("Away Cover"));
    expect(awaySend, "the away side's cover must be stood down").toBeTruthy();
    expect(awaySend![1]).toEqual({ users: ["810000000000000002"] });

    expect(
      await prisma.standinAssignment.count({ where: { matchId: target.id } }),
    ).toBe(0);
    const reopened = await reopenMatch(empty, fd({ matchId: target.id }));
    expect(reopened?.error).toBeUndefined();
    expect(
      await prisma.standinAssignment.count({ where: { matchId: target.id } }),
    ).toBe(0);
  });

  it("forfeit on a series WITH an imported game keeps quiet — that series was played", async () => {
    // The games === 0 gate: a forfeit ruling over a partially-imported series
    // (say a 1-0 abandoned Bo3) must not tell a standin who actually played
    // to stand down.
    const { matches } = await seasonWithSchedule();
    const target = matches[0];
    await addGameToMatch(target.id, "888001", target.homeTeamId);
    await bookCover(
      target.id,
      target.homeTeamId,
      "Played Cover",
      "810000000000000003",
    );
    vi.mocked(sendDiscordMessage).mockClear();

    const res = await recordResult(
      empty,
      fd({ matchId: target.id, homeScore: "2", awayScore: "0", forfeit: "on" }),
    );

    expect(res?.error).toBeUndefined();
    expect(res?.message).toMatch(/forfeit/i); // the ruling itself still saved
    expect(
      vi
        .mocked(sendDiscordMessage)
        .mock.calls.some(([m]) => String(m).includes("stand down")),
    ).toBe(false);
  });

  it("a normal manual score (no forfeit, no games) never stands anyone down", async () => {
    // The forfeit half of the gate: a manual score for a PLAYED series with
    // private match data has no imports either — its standin may well have
    // been in the game.
    const { matches } = await seasonWithSchedule();
    const target = matches[0];
    await bookCover(
      target.id,
      target.awayTeamId,
      "Quiet Cover",
      "810000000000000004",
    );
    vi.mocked(sendDiscordMessage).mockClear();

    const res = await recordResult(
      empty,
      fd({ matchId: target.id, homeScore: "2", awayScore: "0" }),
    );

    expect(res?.error).toBeUndefined();
    expect(
      vi
        .mocked(sendDiscordMessage)
        .mock.calls.some(([m]) => String(m).includes("stand down")),
    ).toBe(false);
  });
});

describe("retractions bump the freshness cursor", () => {
  // A retraction moves the standings exactly as much as a result does, but
  // only importGameForMatch stamped the cursor — recomputeSeries doesn't. So
  // every OTHER open tab kept rendering the removed score until an unrelated
  // result landed: <ResultSyncPing> refreshes on `updated` (true for the
  // acting client only) or on the cursor advancing.
  const cursor = async () =>
    (await getSetting(SETTING_KEYS.RESULT_CHANGED_AT)) ?? "";

  it("removeGame advances it", async () => {
    const { matches } = await seasonWithSchedule(SEASON_STATUS.REGULAR_SEASON);
    const game = await addGameToMatch(
      matches[0].id,
      "8777000001",
      matches[0].homeTeamId,
    );
    await setSetting(
      SETTING_KEYS.RESULT_CHANGED_AT,
      "1999-01-01T00:00:00.000Z",
    );
    const before = await cursor();

    await removeGame(empty, fd({ gameId: game.id }));

    expect(await cursor()).not.toBe(before);
  });

  it("reopenMatch advances it", async () => {
    const { matches } = await seasonWithSchedule(SEASON_STATUS.REGULAR_SEASON);
    await recordResult(
      empty,
      fd({ matchId: matches[0].id, homeScore: "2", awayScore: "0" }),
    );
    await setSetting(
      SETTING_KEYS.RESULT_CHANGED_AT,
      "1999-01-01T00:00:00.000Z",
    );
    const before = await cursor();

    const res = await reopenMatch(empty, fd({ matchId: matches[0].id }));

    expect(res?.error).toBeUndefined();
    expect(await cursor()).not.toBe(before);
  });
});

describe("startDraft — the one-shot lives at the WRITE, not just the read", () => {
  afterEach(() => setRaceHook(null));

  /** Two captains + a one-player pool: the minimum startable season. */
  async function startableSeason() {
    const season = await makeSeason();
    const capA = await makeCaptain(season.id, "StartCapA", 100, 0);
    const capB = await makeCaptain(season.id, "StartCapB", 100, 1);
    await makePlayer(season.id, "StartPool", 3000);
    return { season, capA, capB };
  }

  it("a result landing between the read-time check and the transaction refuses the start (seam)", async () => {
    // The in-tx playedNow/gamesNow recount is the throw-inside-transaction
    // guard shape the mutation ratchet cannot see; without this seam test,
    // deleting it left every suite green — and the next season walked into
    // DRAFT with auto-sync importing an opening game got a live auction armed
    // over a played league.
    const { season } = await startableSeason();
    const matches = await generateRegularSchedule(season.id);

    let fired = false;
    setRaceHook(
      onceAt("admin.startDraft.beforeTx", async () => {
        fired = true;
        await recordMatch(matches[0].id, 2, 0);
      }),
    );

    const res = await startDraft(
      empty,
      fd({ expectedActiveSeasonId: season.id }),
    );

    expect(fired).toBe(true);
    expect(res?.error).toMatch(/result landed/i);
    // Nothing armed: no draft row, and the season never moved to DRAFT.
    expect(
      await prisma.draft.findUnique({ where: { seasonId: season.id } }),
    ).toBeNull();
    expect(
      (await prisma.season.findUniqueOrThrow({ where: { id: season.id } }))
        .status,
    ).toBe(SEASON_STATUS.SIGNUPS);
  });

  it("two simultaneous Starts arm the auction ONCE and announce once", async () => {
    // The old draft.upsert had no status predicate, so the loser blindly
    // restamped the just-started draft (fresh nomination clock, rotation
    // reset) and the league got a second "draft is live" announcement.
    const { season } = await startableSeason();
    vi.mocked(sendDiscordMessage).mockClear();

    const res = await raceN(2, () =>
      startDraft(empty, fd({ expectedActiveSeasonId: season.id })),
    );

    expect(res.filter((r) => r?.message)).toHaveLength(1);
    expect(res.filter((r) => r?.error)).toHaveLength(1);
    const draft = await prisma.draft.findUniqueOrThrow({
      where: { seasonId: season.id },
    });
    expect(draft.status).toBe(DRAFT_STATUS.IN_PROGRESS);
    expect(
      vi
        .mocked(sendDiscordMessage)
        .mock.calls.filter((c) => /draft/i.test(String(c[0]))),
    ).toHaveLength(1);
  });

  it("a double re-start over an aborted draft row claims NOT_STARTED once", async () => {
    // The post-abort state: the draft row exists at NOT_STARTED, so the
    // rival pair goes through the guarded updateMany branch instead of the
    // create-P2002 one. Same invariant, other door.
    const { season } = await startableSeason();
    await prisma.draft.create({
      data: { seasonId: season.id, status: DRAFT_STATUS.NOT_STARTED },
    });

    const res = await raceN(2, () =>
      startDraft(empty, fd({ expectedActiveSeasonId: season.id })),
    );

    expect(res.filter((r) => r?.message)).toHaveLength(1);
    expect(res.filter((r) => r?.error)).toHaveLength(1);
    expect(
      (
        await prisma.draft.findUniqueOrThrow({
          where: { seasonId: season.id },
        })
      ).status,
    ).toBe(DRAFT_STATUS.IN_PROGRESS);
  });
});

describe("removeCaptain — the in-tx results recount actually refuses (seam)", () => {
  afterEach(() => setRaceHook(null));

  it("a result landing between the read-time check and the delete rolls everything back", async () => {
    const season = await makeSeason();
    const capA = await makeCaptain(season.id, "RmSeamA", 100, 0);
    await makeCaptain(season.id, "RmSeamB", 100, 1);
    const matches = await generateRegularSchedule(season.id);

    let fired = false;
    setRaceHook(
      onceAt("admin.removeCaptain.beforeTx", async () => {
        fired = true;
        await recordMatch(matches[0].id, 2, 0);
      }),
    );

    const res = await removeCaptain(
      empty,
      fd({ teamId: capA.team.id, expectedActiveSeasonId: season.id }),
    );

    expect(fired).toBe(true);
    expect(res?.error).toMatch(/result landed/i);
    // The team survived, the schedule survived, and the result that
    // interrupted the removal survived too.
    expect(
      await prisma.team.findUnique({ where: { id: capA.team.id } }),
    ).not.toBeNull();
    expect(await prisma.match.count({ where: { seasonId: season.id } })).toBe(
      matches.length,
    );
    expect(
      (await prisma.match.findUniqueOrThrow({ where: { id: matches[0].id } }))
        .status,
    ).toBe(MATCH_STATUS.COMPLETED);
  });
});

describe("withdrawSignup — never the player currently ON THE BLOCK", () => {
  it("refuses to withdraw a live lot's nominee, and the signup stays ACTIVE", async () => {
    // This refusal is an inline early-return — invisible to the mutation
    // ratchet — and the only on-the-block test used to cover the separate
    // pure withdrawGateError branch, which this path never invokes. Deleting
    // the inline guard reopened the headless-auction bug with every suite
    // green; this pins it.
    const season = await makeSeason({ teamSize: 3 });
    const capA = await makeCaptain(season.id, "BlockCapA", 100, 0);
    await makeCaptain(season.id, "BlockCapB", 100, 1);
    const star = await makePlayer(season.id, "OnTheBlock", 4000);
    await startDraftState(season.id);
    expect(
      (await nominatePlayer(season.id, sessionFor(capA.user), star.id, 5)).ok,
    ).toBe(true);

    const reg = await prisma.registration.findUniqueOrThrow({
      where: { seasonId_userId: { seasonId: season.id, userId: star.id } },
    });
    const res = await withdrawSignup(empty, fd({ registrationId: reg.id }));

    expect(res?.error).toMatch(/auction block/i);
    expect(
      (await prisma.registration.findUniqueOrThrow({ where: { id: reg.id } }))
        .status,
    ).toBe("ACTIVE");
  });
});
