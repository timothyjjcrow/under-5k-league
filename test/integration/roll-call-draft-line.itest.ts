import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
  updateTag: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({
  // Staff actions ask requireStaff; here it is the same mock as requireAdmin.
  get requireStaff(): unknown { return (this as unknown as { requireAdmin: unknown }).requireAdmin; },
  requireAdmin: vi.fn(),
  requireUser: vi.fn(),
  getSessionUser: vi.fn(async () => null),
}));
vi.mock("@/lib/discord", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/discord")>()),
  getWebhookUrl: vi.fn(async () => ""),
  sendDiscordMessage: vi.fn(async () => true),
}));

import { abortDraftAction, startDraft } from "@/app/actions/admin-captains-draft";
import { requireAdmin } from "@/lib/auth";
import { readDraftablePool } from "@/lib/draft-history";
import {
  getDraftState,
  nominatePlayer,
  resolveExpiredNomination,
  resolveStalledNomination,
} from "@/lib/draft-service";
import { loadStartDraftPreflight } from "@/lib/draft-room-admin";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { slotLabel } from "@/lib/match-night-poll";
import { prisma } from "@/lib/prisma";
import { loadHomeRollCall, readDraftLine } from "@/lib/roll-call-service";
import { LEAGUE_LOCALE } from "@/lib/zoned-time";
import { makeCaptain, makePlayer, makeSeason, makeUser, sessionFor } from "./factories";

const NIGHT = slotLabel({ day: 6, minute: 21 * 60 }, LEAGUE_CONFIG.timeZone, LEAGUE_LOCALE);

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

let admin: Awaited<ReturnType<typeof makeUser>>;

beforeEach(async () => {
  vi.clearAllMocks();
  admin = await makeUser("Line Admin", "ADMIN");
  vi.mocked(requireAdmin).mockResolvedValue(sessionFor(admin));
});

/**
 * Two captains on teams of 3: four draft seats. Six players signed up, so
 * the line leaves two of them out. The roll call is open on the season's
 * night.
 */
async function lineSeason() {
  const season = await makeSeason({ teamSize: 3 });
  await prisma.season.update({
    where: { id: season.id },
    data: { matchSchedule: NIGHT, rollCallOpenedAt: new Date() },
  });
  const capA = await makeCaptain(season.id, "Cap A", 100, 0);
  const capB = await makeCaptain(season.id, "Cap B", 100, 1);
  const players = {
    star: await makePlayer(season.id, "Star", 5000),
    p1: await makePlayer(season.id, "P1", 3000),
    p2: await makePlayer(season.id, "P2", 3100),
    p3: await makePlayer(season.id, "P3", 3200),
    p4: await makePlayer(season.id, "P4", 3300),
    late: await makePlayer(season.id, "Late", 4800),
  };
  return { season, capA, capB, players };
}

/** Lock a player in at a fixed minute, so the order is the test's, not the clock's. */
async function lockIn(seasonId: string, userId: string, minute: number, night = NIGHT) {
  await prisma.rollCallAnswer.create({
    data: {
      seasonId,
      userId,
      matchNight: night,
      answeredAt: new Date(Date.UTC(2026, 11, 1, 10, minute)),
    },
  });
}

async function start(seasonId: string) {
  return startDraft({}, form({ expectedActiveSeasonId: seasonId }));
}

describe("the roll call's draft line", () => {
  it("lines up the players who locked in, first to last, without the captains", async () => {
    const { season, capA, players } = await lineSeason();
    await lockIn(season.id, players.p3.id, 1);
    await lockIn(season.id, capA.user.id, 2);
    await lockIn(season.id, players.p1.id, 3);
    await lockIn(season.id, players.late.id, 4);
    // An answer for an old night doesn't queue.
    await lockIn(season.id, players.star.id, 0, "Sundays at 20:00 Berlin time");

    const line = await readDraftLine(prisma, {
      ...(await prisma.season.findUniqueOrThrow({ where: { id: season.id } })),
    });
    expect(line).toMatchObject({
      seats: 4,
      order: [players.p3.id, players.p1.id, players.late.id],
      inDraft: [players.p3.id, players.p1.id, players.late.id],
      past: [],
      captainsIn: [capA.user.id],
    });

    const home = await loadHomeRollCall(players.p1, Date.now());
    expect(home?.line?.order.map((p) => p.name)).toEqual(["P3", "P1", "Late"]);
    expect(home?.line?.viewerPlace).toBe(2);
    expect(home?.line?.captains.map((c) => [c.player.name, c.in])).toEqual([
      ["Cap A", true],
      ["Cap B", false],
    ]);
  });

  it("is off while the roll call is closed: the draft takes every signup", async () => {
    const { season, players } = await lineSeason();
    await prisma.season.update({ where: { id: season.id }, data: { rollCallOpenedAt: null } });
    await lockIn(season.id, players.p1.id, 1);

    expect(
      await readDraftLine(prisma, await prisma.season.findUniqueOrThrow({ where: { id: season.id } })),
    ).toBeNull();
    expect(await start(season.id)).toMatchObject({ message: expect.stringMatching(/^Draft started/) });
    const draft = await prisma.draft.findUniqueOrThrow({
      where: { seasonId: season.id },
      include: { activeRun: true },
    });
    expect(readDraftablePool(draft.activeRun?.poolSnapshot)).toBeNull();
    const state = await getDraftState(season.id, sessionFor(admin));
    expect(state?.available.map((p) => p.name).sort()).toEqual(
      ["Late", "P1", "P2", "P3", "P4", "Star"].sort(),
    );
  });

  it("won't start until every captain has locked in, and names who hasn't", async () => {
    const { season, capA, players } = await lineSeason();
    await lockIn(season.id, capA.user.id, 0);
    await lockIn(season.id, players.p1.id, 1);

    const preflight = await loadStartDraftPreflight(
      await prisma.season.findUniqueOrThrow({ where: { id: season.id } }),
    );
    expect(preflight).toMatchObject({
      canStart: false,
      blocker: expect.stringMatching(/: Cap B hasn't yet\./),
    });

    const refused = await start(season.id);
    expect(refused).toEqual({ error: expect.stringMatching(/Every captain locks in.*: Cap B hasn't yet\./) });
    expect(await prisma.draft.findUnique({ where: { seasonId: season.id } })).toBeNull();
    expect((await prisma.season.findUniqueOrThrow({ where: { id: season.id } })).status).toBe(
      "SIGNUPS",
    );
  });

  it("freezes the first players to lock in at Start, and sells only them", async () => {
    const { season, capA, capB, players } = await lineSeason();
    await lockIn(season.id, capA.user.id, 0);
    await lockIn(season.id, capB.user.id, 0);
    await lockIn(season.id, players.p4.id, 1);
    await lockIn(season.id, players.p1.id, 2);
    await lockIn(season.id, players.p2.id, 3);
    await lockIn(season.id, players.p3.id, 4);
    // Fifth to lock in: past the four seats. Star never locked in.
    await lockIn(season.id, players.late.id, 5);

    const preflight = await loadStartDraftPreflight(
      await prisma.season.findUniqueOrThrow({ where: { id: season.id } }),
    );
    expect(preflight).toMatchObject({ canStart: true, blocker: null });
    expect(preflight?.confirm).toContain(
      "Pool (the roll call's draft line, the first to lock in): exact fit, 4 players for 4 seats. 2 other signups stay free agents.",
    );

    const started = await start(season.id);
    expect(started).toEqual({
      message: expect.stringContaining(
        "pool: the 4 who locked in first on the roll call; 2 other signups are free agents",
      ),
    });
    const draft = await prisma.draft.findUniqueOrThrow({
      where: { seasonId: season.id },
      include: { activeRun: true },
    });
    const frozen = readDraftablePool(draft.activeRun?.poolSnapshot);
    expect(frozen).toEqual(new Set([players.p4.id, players.p1.id, players.p2.id, players.p3.id]));

    // The room's pool is the frozen line, not every signup.
    const state = await getDraftState(season.id, sessionFor(capA.user));
    expect(state?.available.map((p) => p.name).sort()).toEqual(["P1", "P2", "P3", "P4"]);

    // Answers after Start change nothing: a take-back stays in, a new answer stays out.
    await prisma.rollCallAnswer.deleteMany({ where: { seasonId: season.id, userId: players.p1.id } });
    await lockIn(season.id, players.star.id, 9);

    const free = await nominatePlayer(season.id, sessionFor(capA.user), players.late.id, 1);
    expect(free).toEqual({
      ok: false,
      error: "That player isn't in this draft: the roll call's spots went to the players who locked in first.",
    });
    expect(
      (await nominatePlayer(season.id, sessionFor(capA.user), players.star.id, 1)).ok,
    ).toBe(false);
    expect((await nominatePlayer(season.id, sessionFor(capA.user), players.p1.id, 1)).ok).toBe(true);
  });

  it("auto-nominates the best player in the line, not a better free agent", async () => {
    const { season, capA, capB, players } = await lineSeason();
    for (const [i, id] of [capA.user.id, capB.user.id, players.p1.id, players.p3.id].entries()) {
      await lockIn(season.id, id, i);
    }
    expect((await start(season.id))?.message).toMatch(/^Draft started/);

    // Star (5000) and Late (4800) never locked in: P3 (3200) is the top of the line.
    await prisma.draft.update({
      where: { seasonId: season.id },
      data: { nominationEndsAt: new Date(Date.now() - 1000) },
    });
    expect(await resolveStalledNomination(season.id)).toBe(true);
    const draft = await prisma.draft.findUniqueOrThrow({ where: { seasonId: season.id } });
    expect(draft.nominatedUserId).toBe(players.p3.id);
  });

  it("ends the auction when the line runs dry, with free agents still signed up", async () => {
    const { season, capA, capB, players } = await lineSeason();
    for (const [i, id] of [capA.user.id, capB.user.id, players.p1.id].entries()) {
      await lockIn(season.id, id, i);
    }
    expect((await start(season.id))?.message).toMatch(/2 seat\(s\) will go unfilled|3 seat\(s\) will go unfilled/);

    expect((await nominatePlayer(season.id, sessionFor(capA.user), players.p1.id, 1)).ok).toBe(true);
    await prisma.draft.update({
      where: { seasonId: season.id },
      data: { bidEndsAt: new Date(Date.now() - 1000) },
    });
    expect(await resolveExpiredNomination(season.id)).toBe(true);

    const draft = await prisma.draft.findUniqueOrThrow({ where: { seasonId: season.id } });
    expect(draft.status).toBe("COMPLETE");
    expect(
      await prisma.teamMember.count({ where: { seasonId: season.id, isCaptain: false } }),
    ).toBe(1);
  });

  it("reads the line again after an abort, from the answers as they stand", async () => {
    const { season, capA, capB, players } = await lineSeason();
    for (const [i, id] of [capA.user.id, capB.user.id, players.p1.id].entries()) {
      await lockIn(season.id, id, i);
    }
    expect((await start(season.id))?.message).toMatch(/^Draft started/);
    const aborted = await abortDraftAction(
      {},
      form({ expectedActiveSeasonId: season.id, confirmName: season.name }),
    );
    expect(aborted?.error).toBeUndefined();

    await lockIn(season.id, players.p2.id, 5);
    expect((await start(season.id))?.message).toMatch(/^Draft started/);
    const draft = await prisma.draft.findUniqueOrThrow({
      where: { seasonId: season.id },
      include: { activeRun: true },
    });
    expect(readDraftablePool(draft.activeRun?.poolSnapshot)).toEqual(
      new Set([players.p1.id, players.p2.id]),
    );
  });
});
