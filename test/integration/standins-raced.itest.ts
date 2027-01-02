import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// RACED coverage for the standin system's in-transaction guards. Every test
// in standins.itest.ts is STAGED — the rival row exists before the call — so
// the function's own READ-TIME checks answer and the suite stays green with
// the in-transaction re-reads deleted (the false-green pattern the repo's
// concurrency notes warn about). These races are the net over the tx copies:
// on SQLite raceAll degrades to sequential (writers serialize, nothing to
// race), so `npm run test:pg` is what runs them for real.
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
// The real import, fed a game instead of fetching one (removal vs import).
vi.mock("@/lib/dota", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/dota")>()),
  fetchOpenDotaMatch: vi.fn(),
}));

import {
  approveStandinRequest,
  assignStandinGuarded,
  cancelStandinRequest,
  declineStandinRequest,
  removeStandinGuarded,
} from "@/lib/standin-service";
import { setAvailability } from "@/app/actions/availability";
import { releasePlayer } from "@/app/actions/admin-roster";
import { leaveLeague } from "@/app/actions/registration";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { fetchOpenDotaMatch, steamIdToAccountId } from "@/lib/dota";
import { importGameForMatch } from "@/lib/match-import";
import { onceAt, setRaceHook } from "@/lib/race-hook";
import { anonymousBoxScorePlayers,
  ON_POSTGRES,
  makeSeason,
  makeTeam,
  makeUser,
  raceAll,
  sessionFor,
} from "./factories";

function fd(fields: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

/** A mid-season fixture between two 3-a-side teams, with room to maneuver. */
async function midSeasonMatch(opts: { rosterSize?: number } = {}) {
  const season = await makeSeason({ status: "REGULAR_SEASON", teamSize: 3 });
  const home = await makeTeam(season.id, "Raced Home", 0);
  const away = await makeTeam(season.id, "Raced Away", 1);
  // makeTeam creates no TeamMember rows — seat exactly `rosterSize` players.
  const rosterSize = opts.rosterSize ?? 3;
  const rostered: { id: string; name: string; steamId: string }[] = [];
  for (let i = 0; i < rosterSize; i++) {
    const p = await makeUser(`Rostered ${i}`);
    await prisma.registration.create({
      data: {
        seasonId: season.id,
        userId: p.id,
        type: "PLAYER",
        status: "ACTIVE",
        mmr: 2000 + i,
      },
    });
    await prisma.teamMember.create({
      data: {
        seasonId: season.id,
        teamId: home.id,
        userId: p.id,
        price: 10,
        isCaptain: false,
      },
    });
    rostered.push(p);
  }
  const match = await prisma.match.create({
    data: {
      seasonId: season.id,
      week: 1,
      phase: "REGULAR",
      homeTeamId: home.id,
      awayTeamId: away.id,
      bestOf: 2,
      scheduledAt: new Date("2030-01-10T20:00:00Z"),
    },
  });
  return { season, home, away, match, rostered };
}

async function makeStandin(seasonId: string, name: string, mmr = 2500) {
  const u = await makeUser(name);
  await prisma.registration.create({
    data: { seasonId, userId: u.id, type: "STANDIN", status: "ACTIVE", mmr },
  });
  return u;
}

const okCount = (results: Array<{ ok: boolean }>) =>
  results.filter((r) => r.ok).length;

describe("standin claims under contention (raced — meaningful on Postgres only)", () => {
  beforeEach(() => {
    vi.mocked(requireUser).mockReset();
  });

  // Pins the tx re-read of `seatTaken`: outside the transaction both racers
  // see a clear seat, and StandinAssignment has NO unique constraint — only
  // the re-read stops a double-covered seat (a six-player match night).
  it("two assigns for the same NAMED seat produce exactly one cover", async () => {
    const { season, match, rostered } = await midSeasonMatch();
    const covered = rostered[0];
    const s1 = await makeStandin(season.id, "Seat Racer A");
    const s2 = await makeStandin(season.id, "Seat Racer B");

    const results = await raceAll(
      [s1, s2].map(
        (s) => () =>
          assignStandinGuarded({
            matchId: match.id,
            standinUserId: s.id,
            replacingUserId: covered.id,
            actingCaptainId: null,
          }),
      ),
    );

    expect(okCount(results)).toBe(1);
    expect(
      await prisma.standinAssignment.count({
        where: { matchId: match.id, replacingUserId: covered.id },
      }),
    ).toBe(1);
  });

  // Pins the tx open-seat-budget re-read (the count+seats block inside the
  // transaction): two racers each see the one open seat free and, unguarded,
  // both fill it.
  it("two empty-seat assigns into ONE open seat produce exactly one cover", async () => {
    const { season, home, match } = await midSeasonMatch({ rosterSize: 2 });
    const s1 = await makeStandin(season.id, "Open Seat A");
    const s2 = await makeStandin(season.id, "Open Seat B");

    const results = await raceAll(
      [s1, s2].map(
        (s) => () =>
          assignStandinGuarded({
            matchId: match.id,
            standinUserId: s.id,
            replacingUserId: null,
            teamId: home.id,
            actingCaptainId: null,
          }),
      ),
    );

    expect(okCount(results)).toBe(1);
    expect(
      await prisma.standinAssignment.count({
        where: { matchId: match.id, teamId: home.id, replacingUserId: null },
      }),
    ).toBe(1);
  });

  // Pins the tx re-read of findClashingCover: one human, two fixtures, one
  // night. Outside the tx both assigns see an empty field.
  it("one standin raced onto two same-night fixtures holds exactly one booking", async () => {
    const a = await midSeasonMatch();
    // Second fixture in the SAME season at the same kickoff (between the same
    // two teams is fine — the clash rule cares about the standin, not the
    // pairing).
    const match2 = await prisma.match.create({
      data: {
        seasonId: a.season.id,
        week: 1,
        phase: "REGULAR",
        homeTeamId: a.home.id,
        awayTeamId: a.away.id,
        bestOf: 2,
        scheduledAt: a.match.scheduledAt,
      },
    });
    const s = await makeStandin(a.season.id, "Double Booker");

    const results = await raceAll(
      [a.match.id, match2.id].map(
        (matchId) => () =>
          assignStandinGuarded({
            matchId,
            standinUserId: s.id,
            replacingUserId: a.rostered[0].id,
            actingCaptainId: null,
          }),
      ),
    );

    expect(okCount(results)).toBe(1);
    expect(
      await prisma.standinAssignment.count({
        where: { standinUserId: s.id },
      }),
    ).toBe(1);
  });

  // The assign-vs-RELEASE write-skew pair: assign reads the replaced player's
  // TeamMember and writes an assignment; release reads the assignments and
  // deletes the TeamMember. Both sides are Serializable and each re-reads the
  // other's table in-tx, so one of a conflicting pair must lose — unguarded,
  // both commit and the released player's cover survives as a stale row that
  // matchNightRoster counts as a SIXTH player whose stand-down never fired.
  // Invariant: after the dust settles there is never cover for a seat whose
  // player is gone.
  it("assign racing releasePlayer never strands cover for the released seat", async () => {
    for (let i = 0; i < 3; i++) {
      const { season, match, rostered } = await midSeasonMatch();
      const covered = rostered[0];
      const s = await makeStandin(season.id, `Release Racer ${i}`);
      const member = await prisma.teamMember.findFirstOrThrow({
        where: { userId: covered.id },
      });

      await raceAll<unknown>([
        () =>
          assignStandinGuarded({
            matchId: match.id,
            standinUserId: s.id,
            replacingUserId: covered.id,
            actingCaptainId: null,
          }),
        () => releasePlayer({}, fd({ memberId: member.id })),
      ]);

      const memberGone =
        (await prisma.teamMember.count({ where: { id: member.id } })) === 0;
      const staleCover = await prisma.standinAssignment.count({
        where: { matchId: match.id, replacingUserId: covered.id },
      });
      // The release path can legitimately lose (P2034 → clean error, player
      // still rostered, cover fine). What must NEVER happen is both winning.
      if (memberGone) expect(staleCover).toBe(0);
      // Each loop is an independent season/race repetition. Hand the league
      // into offseason before creating the next fixture so the test obeys the
      // same single-active-season invariant as production.
      if (i < 2) {
        await prisma.season.update({
          where: { id: season.id },
          data: { isActive: false },
        });
      }
    }
  });

  // The assign-vs-WITHDRAW pair from the assign side, raced (the registration
  // suite seams the withdraw side): a standin self-withdrawing while a
  // captain books them must end as exactly one of the two outcomes — never a
  // WITHDRAWN registration holding live cover.
  it("assign racing the standin's own leaveLeague never leaves a withdrawn standin covering", async () => {
    for (let i = 0; i < 3; i++) {
      const { season, match, rostered } = await midSeasonMatch();
      const s = await makeStandin(season.id, `Withdraw Racer ${i}`);
      vi.mocked(requireUser).mockResolvedValue(sessionFor(s));

      await raceAll<unknown>([
        () =>
          assignStandinGuarded({
            matchId: match.id,
            standinUserId: s.id,
            replacingUserId: rostered[0].id,
            actingCaptainId: null,
          }),
        () => leaveLeague({}, new FormData()),
      ]);

      const reg = await prisma.registration.findUniqueOrThrow({
        where: { seasonId_userId: { seasonId: season.id, userId: s.id } },
      });
      const cover = await prisma.standinAssignment.count({
        where: { standinUserId: s.id },
      });
      if (reg.status === "WITHDRAWN") expect(cover).toBe(0);
      // (ACTIVE + cover, or ACTIVE + no cover after a lost assign, are both
      // legal end states — the invariant is only about the withdrawn+covering
      // combination.)
      if (i < 2) {
        await prisma.season.update({
          where: { id: season.id },
          data: { isActive: false },
        });
      }
    }
  });
});

// The standin MMR rule's requests. The answer paths claim the request with
// updateMany(status PENDING) inside a Serializable transaction, so of two
// answers racing each other exactly one lands, and an agree that loses books
// nobody. On SQLite these run one after the other.
describe("standin requests under contention (raced — meaningful on Postgres only)", () => {
  /** A mid-season fixture with the home captain's request waiting. */
  async function pendingRequestFixture() {
    const fx = await midSeasonMatch();
    // 2000-MMR rostered players: a 4000 standin is far over the allowance.
    const standin = await makeStandin(fx.season.id, "Ringer Ryan", 4000);
    return { ...fx, standin };
  }

  async function ask(fx: Awaited<ReturnType<typeof pendingRequestFixture>>) {
    const res = await assignStandinGuarded({
      matchId: fx.match.id,
      standinUserId: fx.standin.id,
      replacingUserId: fx.rostered[0].id,
      actingCaptainId: fx.home.captainId,
    });
    expect(res.ok && res.pending).toBe(true);
    return prisma.standinRequest.findFirstOrThrow({
      where: { matchId: fx.match.id, status: "PENDING" },
    });
  }

  async function reset(matchId: string) {
    await prisma.standinAssignment.deleteMany({ where: { matchId } });
    await prisma.standinRequest.deleteMany({ where: { matchId } });
  }

  it("an agree raced against a withdrawal books the standin only when agreeing won", async () => {
    const fx = await pendingRequestFixture();
    for (let round = 0; round < 4; round++) {
      const request = await ask(fx);
      const [agreed, withdrawn] = await raceAll<{ ok: boolean }>([
        () =>
          approveStandinRequest({
            requestId: request.id,
            actingCaptainId: fx.away.captainId,
          }),
        () =>
          cancelStandinRequest({
            requestId: request.id,
            actingCaptainId: fx.home.captainId,
          }),
      ]);
      expect(okCount([agreed, withdrawn])).toBe(1);
      const after = await prisma.standinRequest.findUniqueOrThrow({
        where: { id: request.id },
      });
      const booked = await prisma.standinAssignment.count({
        where: { matchId: fx.match.id },
      });
      expect(after.status).toBe(agreed.ok ? "APPROVED" : "CANCELLED");
      expect(booked).toBe(agreed.ok ? 1 : 0);
      await reset(fx.match.id);
    }
  });

  it("an agree raced against a decline leaves one answer, and a booking only for yes", async () => {
    const fx = await pendingRequestFixture();
    for (let round = 0; round < 4; round++) {
      const request = await ask(fx);
      const [agreed, declined] = await raceAll<{ ok: boolean }>([
        () =>
          approveStandinRequest({
            requestId: request.id,
            actingCaptainId: fx.away.captainId,
          }),
        () =>
          declineStandinRequest({ requestId: request.id, actingCaptainId: null }),
      ]);
      expect(okCount([agreed, declined])).toBe(1);
      const after = await prisma.standinRequest.findUniqueOrThrow({
        where: { id: request.id },
      });
      expect(after.status).toBe(agreed.ok ? "APPROVED" : "DECLINED");
      expect(
        await prisma.standinAssignment.count({ where: { matchId: fx.match.id } }),
      ).toBe(agreed.ok ? 1 : 0);
      await reset(fx.match.id);
    }
  });

  // Pins the tx re-read of pending requests for the seat: a double-click (or
  // two standins asked for at once) must leave one request holding it.
  it("two requests raced for one seat leave exactly one waiting", async () => {
    const fx = await pendingRequestFixture();
    const second = await makeStandin(fx.season.id, "Ringer Rita", 4000);
    const results = await raceAll(
      [fx.standin, second].map(
        (s) => () =>
          assignStandinGuarded({
            matchId: fx.match.id,
            standinUserId: s.id,
            replacingUserId: fx.rostered[0].id,
            actingCaptainId: fx.home.captainId,
          }),
      ),
    );
    expect(okCount(results)).toBe(1);
    expect(
      await prisma.standinRequest.count({
        where: { matchId: fx.match.id, status: "PENDING" },
      }),
    ).toBe(1);
    expect(await prisma.standinAssignment.count()).toBe(0);
  });
});

describe("a standin giving their seat back, raced (meaningful on Postgres only)", () => {
  beforeEach(() => {
    vi.mocked(requireUser).mockReset();
  });

  // The standin's "Can't make it" (releaseOwnStandinBooking, inside
  // setAvailability's Serializable transaction) and the captain's Remove
  // (removeStandinGuarded) delete the same booking. Whoever wins, the seat is
  // free once, nothing throws, and no answer is left for a standin who holds
  // no seat: a later booking must start from no answer. Looped, since the
  // losing order is the rare one.
  it("frees the seat once against the captain's Remove, leaving no stray answer", async () => {
    const { season, home, match, rostered } = await midSeasonMatch();
    const kickoff = await prisma.match.update({
      where: { id: match.id },
      data: { scheduledAt: new Date(Date.now() + 2 * 86_400_000) },
    });
    for (let round = 0; round < 4; round++) {
      const standin = await makeStandin(season.id, `Racing cover ${round}`);
      const booking = await prisma.standinAssignment.create({
        data: {
          matchId: match.id,
          teamId: home.id,
          standinUserId: standin.id,
          replacingUserId: rostered[1].id,
        },
      });
      vi.mocked(requireUser).mockResolvedValue(sessionFor(standin));
      const out = fd({
        matchId: match.id,
        status: "OUT",
        expectedScheduleRevision: String(kickoff.scheduleRevision),
      });
      const [dropped, removed] = await raceAll<unknown>([
        () => setAvailability({}, out),
        () =>
          removeStandinGuarded({
            assignmentId: booking.id,
            actingCaptainId: home.captainId,
          }),
      ]);
      expect(dropped).toBeTruthy();
      expect(removed).toBeTruthy();
      expect(
        await prisma.standinAssignment.count({ where: { matchId: match.id } }),
      ).toBe(0);
      expect(
        await prisma.matchAvailability.count({
          where: { matchId: match.id, userId: standin.id },
        }),
      ).toBe(0);
    }
  });
});

// Removing a standin mid-series reads the series' box scores and deletes the
// booking only if they played none (removeStandinGuarded). The import is the
// other half of a write-skew pair: it reads the bookings (gatherTeamAccounts)
// and writes the Game. With the removal's read taken BEFORE a game the
// standin played imports, a blind delete would drop a standin who is now on
// the record, so the next import of that game would lose their line. Both
// transactions are Serializable, and SSI is the guard: the seam fires inside
// the removal's transaction, after it read the games and before it deletes,
// and runs the real import to completion. Sabotage: downgrade the removal to
// ReadCommitted and this goes red. In-transaction seam, so Postgres only.
describe.skipIf(!ON_POSTGRES)("removing a standin vs a game import (Postgres: SSI decides)", () => {
  afterEach(() => setRaceHook(null));

  it("a removal that read the games before the standin's game imported does not commit", async () => {
    const { season, home, away, match, rostered } = await midSeasonMatch();
    await prisma.match.update({
      where: { id: match.id },
      data: { status: "LIVE" },
    });
    const awayPlayers = [];
    for (let i = 0; i < 3; i++) {
      const p = await makeUser(`Away ${i}`);
      await prisma.teamMember.create({
        data: { seasonId: season.id, teamId: away.id, userId: p.id, price: 10, isCaptain: false },
      });
      awayPlayers.push(p);
    }
    const standin = await makeStandin(season.id, "Game two cover");
    const booking = await prisma.standinAssignment.create({
      data: {
        matchId: match.id,
        teamId: home.id,
        standinUserId: standin.id,
        replacingUserId: rostered[1].id,
      },
    });
    // The game the standin plays: in for rostered[1], with the other two.
    const line = (user: { steamId: string }, slot: number, isRadiant: boolean) => ({
      account_id: steamIdToAccountId(user.steamId)!,
      player_slot: slot,
      hero_id: slot + 1,
      isRadiant,
      kills: 1,
      deaths: 1,
      assists: 1,
    });
    vi.mocked(fetchOpenDotaMatch).mockResolvedValue({
      match_id: 818181,
      radiant_win: true,
      duration: 2000,
      start_time: 1,
      radiant_score: 30,
      dire_score: 20,
      players: [
        ...anonymousBoxScorePlayers(3, awayPlayers.length),
        line(rostered[0], 0, true),
        line(standin, 1, true),
        line(rostered[2], 2, true),
        ...awayPlayers.map((p, i) => line(p, 128 + i, false)),
      ],
    });

    let fired = false;
    let imported: unknown;
    setRaceHook(
      onceAt("standin.removeStandinGuarded.afterGamesRead", async () => {
        fired = true;
        imported = await importGameForMatch(match.id, "818181");
      }),
    );
    const removed = await removeStandinGuarded({
      assignmentId: booking.id,
      actingCaptainId: home.captainId,
    });

    expect(fired).toBe(true);
    expect(imported).toMatchObject({ ok: true });
    expect(removed.ok).toBe(false);
    expect(
      await prisma.standinAssignment.count({ where: { id: booking.id } }),
    ).toBe(1);
    // …and the game credits them to the side they covered.
    const game = await prisma.game.findUniqueOrThrow({
      where: { dotaMatchId: "818181" },
    });
    const lines: { userId: string | null; teamId: string | null }[] =
      JSON.parse(game.players);
    expect(lines.find((l) => l.userId === standin.id)?.teamId).toBe(home.id);
  });
});
