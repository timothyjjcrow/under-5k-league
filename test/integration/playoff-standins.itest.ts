import { afterEach, describe, expect, it } from "vitest";
import { loadSidePlayerIds, listAwayFixtures } from "@/lib/availability-service";
import { doubleEliminationOpeners, doubleEliminationRound } from "@/lib/double-elimination";
import { setPlayoffStandin } from "@/lib/playoff-standin-service";
import { prisma } from "@/lib/prisma";
import { onceAt, setRaceHook } from "@/lib/race-hook";
import { loadStandinBoard, offerToStandIn } from "@/lib/standin-offer-service";
import { loadMatchStandinPool } from "@/lib/standin-pool";
import {
  approveStandinRequest,
  assignStandinGuarded,
  declineStandinRequest,
} from "@/lib/standin-service";
import { makeCaptain, makePlayer, makeSeason, raceAll } from "./factories";

afterEach(() => setRaceHook(null));

async function playoffs() {
  const season = await makeSeason({ status: "PLAYOFFS" });
  const seasonId = season.id;
  const [home, away, through, out, missed] = await Promise.all(
    ["Home", "Away", "Through", "Out", "Missed"].map((name, i) =>
      makeCaptain(seasonId, name, 100, i),
    ),
  );
  const first = await prisma.match.create({
    data: {
      seasonId,
      phase: "PLAYOFF",
      bracketSlot: "R0M0",
      week: 5,
      homeTeamId: through.team.id,
      awayTeamId: out.team.id,
      status: "COMPLETED",
      winnerTeamId: through.team.id,
      homeScore: 2,
    },
  });
  const match = await prisma.match.create({
    data: {
      seasonId,
      phase: "PLAYOFF",
      bracketSlot: "R0M1",
      week: 5,
      homeTeamId: home.team.id,
      awayTeamId: away.team.id,
      scheduledAt: new Date(Date.now() + 86_400_000),
    },
  });
  const seat = (userId: string) =>
    prisma.teamMember.findUniqueOrThrow({
      where: { seasonId_userId: { seasonId, userId } },
    });
  const member = await seat(out.user.id);
  const volunteer = (join: boolean) => setPlayoffStandin(out.user.id, member.id, join);
  const cover = {
    matchId: match.id,
    replacingUserId: home.user.id,
    standinUserId: out.user.id,
    actingCaptainId: home.user.id,
  };
  const pool = async () =>
    (await loadMatchStandinPool({ ...match, season })).pool.map((r) => r.userId);
  const ask = async (asking = home, deciding = away) => {
    await prisma.registration.update({
      where: { seasonId_userId: { seasonId, userId: out.user.id } },
      data: { mmr: 3500 },
    });
    expect(await assignStandinGuarded({
      ...cover, replacingUserId: asking.user.id, actingCaptainId: asking.user.id,
    })).toMatchObject({ ok: true, pending: true });
    const row = await prisma.standinRequest.findFirstOrThrow({ where: { status: "PENDING" } });
    return { requestId: row.id, actingCaptainId: deciding.user.id };
  };
  return {
    seasonId,
    home,
    away,
    out,
    through,
    missed,
    seat,
    first,
    match,
    member,
    volunteer,
    cover,
    pool,
    ask,
  };
}

describe("playoff standin pool", () => {
  it("only opens after an actual knockout in double elimination", async () => {
    const season = await makeSeason({ status: "PLAYOFFS" });
    const teams = await Promise.all(
      Array.from({ length: 8 }, (_, i) => makeCaptain(season.id, `Seed ${i + 1}`, 100, i)),
    );
    const draw = doubleEliminationOpeners(teams.map(({ team }) => team.id), true);
    const firstRound = await Promise.all(draw.map(({ home, away, slot }) =>
      prisma.match.create({
        data: {
          seasonId: season.id, phase: "PLAYOFF", bracketSlot: slot, week: 5,
          homeTeamId: home, awayTeamId: away, status: "COMPLETED",
          winnerTeamId: home, homeScore: 2,
        },
      }),
    ));
    const lower = doubleEliminationRound(firstRound)!.pairings.find(
      ({ home }) => home === draw[0].away,
    )!;
    const member = await prisma.teamMember.findFirstOrThrow({ where: { teamId: lower.home } });
    const join = () => setPlayoffStandin(member.userId, member.id, true);
    // Their next fixture does not exist yet, but they still have a lower run.
    expect(await join()).toHaveProperty("error");
    await prisma.match.create({
      data: {
        seasonId: season.id, phase: "PLAYOFF", bracketSlot: lower.slot, week: 6,
        homeTeamId: lower.home, awayTeamId: lower.away, status: "COMPLETED",
        winnerTeamId: lower.away, awayScore: 2,
      },
    });
    expect(await join()).toHaveProperty("message");
  });

  it("requires consent for a game offer and removes open offers on leaving", async () => {
    const { seasonId, home, through, out, volunteer, match } = await playoffs();
    const season = await prisma.season.findUniqueOrThrow({ where: { id: seasonId } });
    const offer = { matchId: match.id, teamId: home.team.id, userId: out.user.id };
    const offeredIds = async () => (await loadStandinBoard(season, Date.now()))
      .find((row) => row.matchId === match.id && row.teamId === home.team.id)?.offerUserIds;
    expect(await offerToStandIn(offer)).toMatchObject({ ok: false });
    await volunteer(true);
    expect(await offerToStandIn({ ...offer, userId: through.user.id })).toMatchObject({ ok: false });
    expect(await offerToStandIn(offer)).toMatchObject({ ok: true });
    expect(await offeredIds()).toEqual([out.user.id]);
    await volunteer(false);
    expect(await offeredIds()).toEqual([]);
    expect(await prisma.standinOffer.count({ where: offer })).toBe(0);
  });

  it("does not restore a stale game offer after the player leaves the pool", async () => {
    const { home, out, volunteer, match } = await playoffs();
    expect(await volunteer(true)).toHaveProperty("message");
    setRaceHook(onceAt("standin.offer.beforeWrite", async () => {
      expect(await volunteer(false)).toHaveProperty("message");
    }));
    const offer = { matchId: match.id, teamId: home.team.id, userId: out.user.id };
    expect(await offerToStandIn(offer)).toMatchObject({ ok: false });
    expect(await prisma.standinOffer.count({ where: offer })).toBe(0);
  });

  it("requires individual consent and keeps the captain, team and full-player signup intact", async () => {
    const { seasonId, home, out, through, missed, seat, match, member, volunteer, cover, pool } =
      await playoffs();
    const waiting = await seat(through.user.id);
    const outside = await seat(missed.user.id);
    expect(await pool()).toEqual([]);
    expect(await assignStandinGuarded(cover)).toMatchObject({ ok: false });
    expect(await setPlayoffStandin(out.user.id, outside.id, true)).toHaveProperty("error");
    expect(await setPlayoffStandin(through.user.id, waiting.id, true)).toHaveProperty("error");
    expect(await volunteer(true)).toHaveProperty("message");
    expect(await pool()).toEqual([out.user.id]);
    expect(await setPlayoffStandin(missed.user.id, outside.id, true)).toHaveProperty("message");
    expect(await pool()).toContain(missed.user.id);
    expect(await assignStandinGuarded(cover)).toMatchObject({ ok: true });
    expect(await volunteer(false)).toHaveProperty("message");
    expect(await pool()).toEqual([missed.user.id]);
    expect(await seat(out.user.id)).toEqual(member);
    expect(
      await prisma.registration.findUniqueOrThrow({
        where: { seasonId_userId: { seasonId, userId: out.user.id } },
      }),
    ).toMatchObject({ type: "PLAYER", status: "ACTIVE", mmr: 3000 });
    expect(await loadSidePlayerIds(prisma, match, home.team.id)).toEqual(new Set([out.user.id]));
    expect((await listAwayFixtures(out.user.id, Date.now()))?.fixtures).toMatchObject([
      { matchId: match.id, standin: true },
    ]);
  });

  it("keeps active teams, withdrawn teams and inactive signups out even with stale consent", async () => {
    const { seasonId, home, away, out, seat, volunteer, cover, pool } = await playoffs();
    await volunteer(true);
    const opponent = await seat(away.user.id);
    await prisma.teamMember.update({ where: { id: opponent.id }, data: { playoffStandin: true } });
    expect(
      await assignStandinGuarded({ ...cover, actingCaptainId: null, standinUserId: away.user.id }),
    ).toMatchObject({ ok: false });
    await prisma.team.update({ where: { id: out.team.id }, data: { withdrawn: true } });
    expect(await pool()).toEqual([]);
    expect(await volunteer(true)).toHaveProperty("error");
    expect(await assignStandinGuarded(cover)).toMatchObject({ ok: false });
    await prisma.team.update({ where: { id: out.team.id }, data: { withdrawn: false } });
    await prisma.registration.update({
      where: { seasonId_userId: { seasonId, userId: out.user.id } },
      data: { status: "REMOVED" },
    });
    expect(await pool()).toEqual([]);
    expect(await volunteer(true)).toHaveProperty("error");
    expect(await assignStandinGuarded(cover)).toMatchObject({ ok: false });
    // Other eligible, undrafted full players stay available.
    const free = await makePlayer(seasonId, "Free agent", 2800);
    expect(await pool()).toEqual([free.id]);
    expect(
      await assignStandinGuarded({ ...cover, standinUserId: free.id, teamId: home.team.id }),
    ).toMatchObject({ ok: true });
  });

  it("allows an admin to fill a final's open seat, never a regular match, and preserves the same-night guard", async () => {
    const { seasonId, home, through, out, volunteer, cover, match } = await playoffs();
    await volunteer(true);
    const other = await prisma.match.create({
      data: {
        seasonId,
        homeTeamId: home.team.id,
        awayTeamId: through.team.id,
        week: 6,
        phase: "REGULAR",
        scheduledAt: match.scheduledAt,
      },
    });
    const admin = {
      ...cover,
      matchId: other.id,
      replacingUserId: null,
      teamId: home.team.id,
      actingCaptainId: null,
    };
    expect(await assignStandinGuarded(admin)).toMatchObject({ ok: false });
    await prisma.match.update({ where: { id: other.id }, data: { phase: "FINAL" } });
    expect(await assignStandinGuarded(admin)).toMatchObject({ ok: true });
    expect(await assignStandinGuarded(cover)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/that night/),
    });
    expect(await prisma.standinAssignment.count({ where: { standinUserId: out.user.id } })).toBe(1);
  });

  it("rechecks elimination when agreeing to an over-limit request, even inside the approval transaction", async () => {
    const { volunteer, ask, first, pool } = await playoffs();
    await volunteer(true);
    const request = await ask();
    setRaceHook(
      onceAt("standin.approveRequest.beforeTx", async () => {
        await prisma.match.update({
          where: { id: first.id },
          data: { winnerTeamId: null, status: "SCHEDULED" },
        });
      }),
    );
    expect(await approveStandinRequest(request)).toMatchObject({ ok: false });
    expect(await pool()).toEqual([]);
    expect(await prisma.standinAssignment.count()).toBe(0);
    expect(
      (await prisma.standinRequest.findUniqueOrThrow({ where: { id: request.requestId } })).status,
    ).toBe("PENDING");
    await prisma.match.update({
      where: { id: first.id },
      data: { winnerTeamId: first.winnerTeamId, status: "COMPLETED" },
    });
    expect(await approveStandinRequest(request)).toMatchObject({ ok: true });
    expect(await prisma.standinAssignment.count()).toBe(1);
  });

  it("leaving releases pending seats without rewriting an earlier decision", async () => {
    const { volunteer, ask, out, home, away } = await playoffs();
    await volunteer(true);
    const declined = await ask();
    expect(await declineStandinRequest(declined)).toMatchObject({ ok: true });
    // A declined request blocks only the side that asked, so the other
    // captain can still request cover.
    const pending = await ask(away, home);
    expect(await volunteer(false)).toHaveProperty("message");
    expect(
      await prisma.standinRequest.findUniqueOrThrow({ where: { id: declined.requestId } }),
    ).toMatchObject({ status: "DECLINED", decidedById: declined.actingCaptainId });
    expect(
      await prisma.standinRequest.findUniqueOrThrow({ where: { id: pending.requestId } }),
    ).toMatchObject({ status: "CANCELLED", decidedById: out.user.id });
    expect(await approveStandinRequest(pending)).toMatchObject({ ok: false });
    expect(await prisma.standinAssignment.count()).toBe(0);
  });

  it("serializes leaving against a competing approval", async () => {
    const { volunteer, ask } = await playoffs();
    await volunteer(true);
    const pending = await ask();
    await raceAll<unknown>([() => volunteer(false), () => approveStandinRequest(pending)]);
    const request = await prisma.standinRequest.findUniqueOrThrow({
      where: { id: pending.requestId },
    });
    expect(["APPROVED", "CANCELLED"]).toContain(request.status);
    expect(await prisma.standinAssignment.count()).toBe(request.status === "APPROVED" ? 1 : 0);
  });
});
