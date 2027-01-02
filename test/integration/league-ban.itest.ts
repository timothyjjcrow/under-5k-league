import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
  updateTag: vi.fn(),
}));
const admin = {
  id: "ban-admin", name: "Boss", role: "ADMIN", steamId: "76561198000000000", avatar: null,
};
vi.mock("@/lib/auth", () => ({
  requireAdmin: vi.fn(async () => admin),
  requireStaff: vi.fn(async () => admin),
  requireUser: vi.fn(),
  getSessionUser: vi.fn(async () => admin),
}));
vi.mock("@/lib/dota", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/dota")>()),
  fetchPlayerRankTier: vi.fn(async () => null),
}));
vi.mock("@/lib/discord", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/discord")>()),
  sendDiscordMessage: vi.fn(async () => true),
}));

import { reinstateSignup, signFreeAgent } from "@/app/actions/admin-roster";
import { addCaptain, transferCaptaincy } from "@/app/actions/admin-captains-draft";
import { banFromLeague, liftBanFromLeague } from "@/app/actions/league-bans";
import { saveRegistration } from "@/app/actions/registration";
import { requireUser } from "@/lib/auth";
import { sendDiscordMessage } from "@/lib/discord";
import { banLeaguePlayer, leagueBanFor, loadLeagueBanRows } from "@/lib/league-ban-service";
import type { LeagueBanLengthKey } from "@/lib/league-ban";
import { prisma } from "@/lib/prisma";
import { onceAt, setRaceHook } from "@/lib/race-hook";
import { assignStandinGuarded } from "@/lib/standin-service";
import { makePlayer, makeSeason, makeTeam, makeUser, ON_POSTGRES, raceAll, sessionFor } from "./factories";

const fd = (fields: Record<string, string>) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return form;
};
const ban = (userId: string, length: LeagueBanLengthKey = "permanent") =>
  banLeaguePlayer(admin, { userId, length, reason: "Abuse", inhouse: null });
const signup = () => saveRegistration(null, fd({ type: "PLAYER", mmr: "3000", roles: "1" }));
const activeSignup = (userId: string) =>
  prisma.registration.count({ where: { userId, status: "ACTIVE" } });

beforeEach(() => vi.mocked(sendDiscordMessage).mockClear());
afterEach(() => setRaceHook(null));

async function midSeason() {
  const season = await makeSeason({ status: "REGULAR_SEASON", teamSize: 3 });
  await prisma.draft.create({ data: { seasonId: season.id, status: "COMPLETE" } });
  const home = await makeTeam(season.id, "Foxes", 0, 20);
  const away = await makeTeam(season.id, "Owls", 1);
  const player = await makePlayer(season.id, "Zed", 3000);
  const member = await prisma.teamMember.create({
    data: { seasonId: season.id, teamId: home.id, userId: player.id, price: 7 },
  });
  const match = (week: number) =>
    prisma.match.create({
      data: {
        seasonId: season.id, week, homeTeamId: home.id, awayTeamId: away.id,
        scheduledAt: new Date(Date.now() + week * 7 * 86_400_000),
      },
    });
  return { season, home, away, player, member, match };
}

describe("a league ban", () => {
  it("takes a player off their team, refunds the seat, drops their cover and their signup", async () => {
    const { season, home, player, match } = await midSeason();
    const cover = await makeUser("Cover");
    const m = await match(1);
    await prisma.standinAssignment.create({
      data: { matchId: m.id, teamId: home.id, standinUserId: cover.id, replacingUserId: player.id },
    });
    const result = await banFromLeague(null, fd({ userId: player.id, length: "season", reason: "Abuse" }));
    expect(result?.message).toContain("Zed is banned from the league for this season");
    expect(result?.message).toContain("off Foxes");
    expect(await prisma.teamMember.count({ where: { userId: player.id } })).toBe(0);
    expect((await prisma.team.findUniqueOrThrow({ where: { id: home.id } })).budget).toBe(27);
    expect(await prisma.standinAssignment.count()).toBe(0);
    expect(await prisma.rosterTenure.count({ where: { userId: player.id, endedAt: null } })).toBe(0);
    expect(await activeSignup(player.id)).toBe(0);
    expect(await leagueBanFor(prisma, player.id, season.id)).toMatchObject({ reason: "Abuse" });
    // The covered player's standin is stood down; the ban itself is not posted.
    const posts = vi.mocked(sendDiscordMessage).mock.calls.map(([text]) => text);
    expect(posts).toHaveLength(1);
    expect(posts[0]).toContain("Cover");
    expect(posts.join()).not.toMatch(/ban/i);
    expect(await prisma.adminAction.findFirstOrThrow()).toMatchObject({
      action: "banFromLeague", seasonId: season.id,
    });
  });

  it("cancels a standin's own unplayed bookings, offers and requests, and tells the captain", async () => {
    const { season, home, away, match } = await midSeason();
    await prisma.user.update({
      where: { id: home.captainId },
      data: { discordId: "900000000000000001" },
    });
    const standin = await makeUser("Sub");
    await prisma.registration.create({
      data: { seasonId: season.id, userId: standin.id, type: "STANDIN", status: "ACTIVE", mmr: 3000 },
    });
    const [m1, m2, m3] = [await match(1), await match(2), await match(3)];
    await prisma.standinAssignment.create({
      data: { matchId: m1.id, teamId: home.id, standinUserId: standin.id },
    });
    await prisma.standinOffer.create({ data: { matchId: m2.id, teamId: home.id, userId: standin.id } });
    await prisma.standinRequest.create({
      data: {
        matchId: m3.id, teamId: away.id, standinUserId: standin.id,
        requestedById: away.captainId, standinMmr: 3000,
      },
    });
    const result = await banFromLeague(null, fd({ userId: standin.id, length: "6m", reason: "Abuse" }));
    expect(result?.message).toContain("1 standin booking cancelled");
    expect(await prisma.standinAssignment.count()).toBe(0);
    expect(await prisma.standinOffer.count()).toBe(0);
    expect((await prisma.standinRequest.findFirstOrThrow()).status).toBe("CANCELLED");
    const calls = vi.mocked(sendDiscordMessage).mock.calls;
    expect(calls).toHaveLength(2);
    expect(JSON.stringify(calls[0][1])).toContain("900000000000000001");
  });

  it("refuses a captain, a player in a running auction and a standin who has played the series", async () => {
    const { season, home, player, match } = await midSeason();
    expect(await ban(home.captainId)).toMatchObject({ error: expect.stringContaining("Hand the team") });
    await prisma.draft.updateMany({ data: { status: "PAUSED" } });
    expect(await ban(player.id)).toMatchObject({ error: expect.stringContaining("draft") });
    await prisma.draft.updateMany({ data: { status: "COMPLETE" } });

    const standin = await makeUser("Played");
    const m = await match(1);
    await prisma.standinAssignment.create({
      data: { matchId: m.id, teamId: home.id, standinUserId: standin.id },
    });
    await prisma.game.create({
      data: {
        matchId: m.id, dotaMatchId: BigInt("8000000001").toString(), winnerTeamId: home.id, radiantWin: true,
        players: JSON.stringify([{ userId: standin.id, teamId: home.id }]),
      },
    });
    expect(await ban(standin.id)).toMatchObject({ error: expect.stringContaining("has started") });
    expect(await prisma.leagueBan.count()).toBe(0);
    expect(await prisma.teamMember.count({ where: { seasonId: season.id } })).toBe(1);
  });

  it("keeps them out until it is lifted, and replaces a running ban", async () => {
    const season = await makeSeason();
    const player = await makePlayer(season.id, "Zed", 3000);
    vi.mocked(requireUser).mockResolvedValue(sessionFor(player));
    expect(await ban(player.id, "season")).toMatchObject({ ok: true, signupRemoved: true });
    expect(await ban(player.id, "permanent")).toMatchObject({ ok: true, signupRemoved: false });
    const rows = await loadLeagueBanRows();
    expect(rows.map((r) => r.active).sort()).toEqual([false, true]);
    expect((await signup())?.error).toContain("banned from the league permanently. Reason: Abuse");
    await prisma.registration.updateMany({ data: { status: "REMOVED" } });
    const reg = await prisma.registration.findFirstOrThrow();
    expect((await reinstateSignup(null, fd({ registrationId: reg.id })))?.error).toContain("Lift the ban first");
    expect(await activeSignup(player.id)).toBe(0);

    const banId = rows.find((r) => r.active)!.id;
    expect((await liftBanFromLeague(null, fd({ banId })))?.error).toBeUndefined();
    expect((await liftBanFromLeague(null, fd({ banId })))?.error).toContain("already lifted");
    expect((await reinstateSignup(null, fd({ registrationId: reg.id })))?.error).toBeUndefined();
    expect(await activeSignup(player.id)).toBe(1);
  });

  it("leaves a signup an admin removed as removed", async () => {
    const season = await makeSeason();
    const player = await makePlayer(season.id, "Zed", 3000);
    await prisma.registration.updateMany({ data: { status: "REMOVED" } });
    expect(await ban(player.id)).toMatchObject({ ok: true, signupRemoved: false });
    expect((await prisma.registration.findFirstOrThrow()).status).toBe("REMOVED");
  });

  it("a season's ban ends with the season, and there is none between seasons", async () => {
    const season = await makeSeason();
    const player = await makeUser("Zed");
    vi.mocked(requireUser).mockResolvedValue(sessionFor(player));
    await ban(player.id, "season");
    await prisma.season.update({ where: { id: season.id }, data: { isActive: false } });
    expect(await ban(player.id, "season")).toMatchObject({ ok: false });
    await makeSeason({ name: "Next" });
    expect((await signup())?.error).toBeUndefined();
  });

  it("can ban from inhouses in the same step", async () => {
    await makeSeason();
    const player = await makeUser("Zed");
    const result = await banFromLeague(
      null,
      fd({ userId: player.id, length: "permanent", reason: "Abuse", inhouse: "permanent" }),
    );
    expect(result?.message).toContain("banned from inhouse permanently");
    expect(await prisma.inhouseBan.count({ where: { userId: player.id } })).toBe(1);
  });

  it("stops a signup that was already on its way when the ban landed", async () => {
    await makeSeason();
    const player = await makeUser("Zed");
    vi.mocked(requireUser).mockResolvedValue(sessionFor(player));
    let fired = false;
    setRaceHook(
      onceAt("registration.saveRegistration.beforeWrite", async () => {
        fired = true;
        expect(await ban(player.id)).toMatchObject({ ok: true });
      }),
    );
    expect((await signup())?.error).toContain("banned from the league");
    expect(fired).toBe(true);
    expect(await activeSignup(player.id)).toBe(0);
  });
});

describe.skipIf(!ON_POSTGRES)("a league ban racing the league", () => {
  const ROUNDS = 6;

  it("never leaves a banned player signed up, reinstated, signed, booked or a captain", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      await prisma.season.updateMany({ data: { isActive: false } });
      const { season, home, match } = await midSeason();
      const newcomer = await makeUser(`New ${round}`);
      vi.mocked(requireUser).mockResolvedValue(sessionFor(newcomer));
      await raceAll<unknown>([
        () => saveRegistration(null, fd({ type: "STANDIN", mmr: "3000", roles: "1" })),
        () => ban(newcomer.id),
      ]);

      const removed = await makePlayer(season.id, `Removed ${round}`, 3000);
      const reg = await prisma.registration.update({
        where: { seasonId_userId: { seasonId: season.id, userId: removed.id } },
        data: { status: "REMOVED" },
      });
      await raceAll<unknown>([
        () => reinstateSignup(null, fd({ registrationId: reg.id })),
        () => ban(removed.id),
      ]);

      const agent = await makePlayer(season.id, `Agent ${round}`, 3000);
      await raceAll<unknown>([
        () => signFreeAgent(null, fd({ teamId: home.id, userId: agent.id, overMmrRule: "on" })),
        () => ban(agent.id),
      ]);

      const sub = await makePlayer(season.id, `Sub ${round}`, 3000);
      await prisma.registration.updateMany({ where: { userId: sub.id }, data: { type: "STANDIN" } });
      const m = await match(1);
      await raceAll<unknown>([
        () =>
          assignStandinGuarded({
            matchId: m.id, teamId: home.id, standinUserId: sub.id,
            replacingUserId: null, actingCaptainId: null, actingUserId: admin.id,
          } as Parameters<typeof assignStandinGuarded>[0]),
        () => ban(sub.id),
      ]);

      for (const person of [newcomer, removed, agent, sub]) {
        const banned = (await leagueBanFor(prisma, person.id, season.id)) !== null;
        if (!banned) continue; // The ban itself may lose, and says so.
        expect(await activeSignup(person.id), person.name).toBe(0);
        expect(await prisma.teamMember.count({ where: { userId: person.id } }), person.name).toBe(0);
        expect(
          await prisma.standinAssignment.count({ where: { standinUserId: person.id } }),
          person.name,
        ).toBe(0);
      }
    }
  });

  it("sees a captaincy handed over while it was being written", async () => {
    const { season, home, player } = await midSeason();
    await prisma.teamMember.create({
      data: { seasonId: season.id, teamId: home.id, userId: home.captainId, isCaptain: true },
    });
    let fired = false;
    setRaceHook(
      onceAt("leagueBan.ban.beforeWrite", async () => {
        fired = true;
        const result = await transferCaptaincy(
          null,
          fd({
            expectedActiveSeasonId: season.id, teamId: home.id,
            expectedCaptainUserId: home.captainId, newCaptainUserId: player.id,
          }),
        );
        expect(result?.error).toBeUndefined();
      }),
    );
    expect(await ban(player.id)).toMatchObject({ error: expect.stringContaining("captains Foxes") });
    expect(fired).toBe(true);
    expect(await prisma.leagueBan.count()).toBe(0);
    expect(await activeSignup(player.id)).toBe(1);
  });

  it("never leaves a banned captain", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      await prisma.season.updateMany({ data: { isActive: false } });
      const season = await makeSeason();
      const player = await makePlayer(season.id, `Lead ${round}`, 3000);
      await raceAll<unknown>([
        () => addCaptain(null, fd({ userId: player.id, expectedActiveSeasonId: season.id })),
        () => ban(player.id),
      ]);
      const captains = await prisma.team.count({ where: { captainId: player.id } });
      const bans = await prisma.leagueBan.count({ where: { userId: player.id } });
      expect(captains + bans, `round ${round}`).toBeLessThanOrEqual(1);
    }
  });

  it("keeps one running ban when two admins ban at once", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const player = await makeUser(`Twice ${round}`);
      await raceAll([() => ban(player.id), () => ban(player.id, "6m")]);
      expect(
        await prisma.leagueBan.count({ where: { userId: player.id, liftedAt: null } }),
      ).toBe(1);
    }
  });
});
