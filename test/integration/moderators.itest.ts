import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
  updateTag: vi.fn(),
}));
// The real auth path, as in admin-auth.itest.ts: only the cookie store is faked.
const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));
vi.mock("@/lib/discord", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/discord")>()),
  sendDiscordMessage: vi.fn(async () => true),
}));

import {
  approveMedalApproval,
  declineMedalApproval,
  removeMedalApprovalAction,
} from "@/app/actions/admin-medal-approvals";
import { changeCaptain, transferCaptaincy } from "@/app/actions/admin-captains-draft";
import { addModeratorAction, removeModeratorAction } from "@/app/actions/admin-moderators";
import {
  approveStandinRequestAsAdmin,
  declineStandinRequestAsAdmin,
  promoteStandinToPlayer,
  reinstateSignup,
  releasePlayer,
  renameTeam,
  setPlayerRank,
  setRegistrationMmr,
  signFreeAgent,
  withdrawSignup,
  withdrawStandinRequestAsAdmin,
} from "@/app/actions/admin-roster";
import { banFromInhouse, liftBanFromInhouse, setInhouseRating } from "@/app/actions/inhouse-admin";
import { banFromLeague, liftBanFromLeague } from "@/app/actions/league-bans";
import { uploadTeamLogo } from "@/app/actions/teams";
import type { ActionResult } from "@/lib/action-result";
import { createSession, getSessionUser } from "@/lib/auth";
import { staffDiscordContacts } from "@/lib/medal-approval-service";
import { findModeratorCandidates } from "@/lib/moderator-service";
import { prisma } from "@/lib/prisma";
import { getSessionEpoch } from "@/lib/session-epoch";
import { TEAM_LOGO_NOT_IMAGE_ERROR } from "@/lib/team-logo-upload";
import { STAFF_LIMIT } from "@/lib/staff-permissions";
import { makeSeason, makeTeam, makeUser } from "./factories";

const fd = (fields: Record<string, string>) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return form;
};

async function signIn(userId: string) {
  jar.clear();
  await createSession(userId);
}

beforeEach(async () => {
  jar.clear();
  vi.stubEnv("ADMIN_STEAM_IDS", "");
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("no network here"); }));
  await getSessionEpoch(Date.now() + 120_000);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** A regular season: the moderator plays for Mine; Other and Third are not theirs. */
async function league() {
  const season = await makeSeason({ status: "REGULAR_SEASON", teamSize: 3 });
  await prisma.draft.create({ data: { seasonId: season.id, status: "COMPLETE" } });
  const [mine, other, third] = [
    await makeTeam(season.id, "Mine", 0),
    await makeTeam(season.id, "Other", 1),
    await makeTeam(season.id, "Third", 2),
  ];
  const person = async (
    name: string,
    opts: { teamId?: string; type?: string; role?: string; mmr?: number; captain?: boolean; status?: string } = {},
  ) => {
    const user = await makeUser(name, opts.role);
    const reg = await prisma.registration.create({
      data: {
        seasonId: season.id, userId: user.id, type: opts.type ?? "PLAYER",
        status: opts.status ?? "ACTIVE", mmr: opts.mmr ?? 3000, roles: "1",
      },
    });
    const member = opts.teamId
      ? await prisma.teamMember.create({
          data: { seasonId: season.id, teamId: opts.teamId, userId: user.id, price: 5 },
        })
      : null;
    return { ...user, reg, member };
  };
  for (const team of [mine, other, third]) {
    await prisma.registration.create({
      data: { seasonId: season.id, userId: team.captainId, type: "PLAYER", status: "ACTIVE", mmr: 3000 },
    });
    await prisma.teamMember.create({
      data: { seasonId: season.id, teamId: team.id, userId: team.captainId, isCaptain: true },
    });
  }
  const mod = await person("Mod", { teamId: mine.id });
  await prisma.user.update({ where: { id: mod.id }, data: { moderatorAt: new Date() } });
  const mate = await person("Mate", { teamId: mine.id });
  const rival = await person("Rival", { teamId: other.id });
  const boss = await person("Boss", { role: "ADMIN" });
  const otherMod = await person("Other Mod");
  await prisma.user.update({ where: { id: otherMod.id }, data: { moderatorAt: new Date() } });
  await signIn(mod.id);
  return { season, mine, other, third, mod, mate, rival, boss, otherMod, person };
}

const error = async (run: Promise<ActionResult>) => (await run)?.error;

describe("a moderator", () => {
  it("is one from the next click after being added, until the next after being removed", async () => {
    const admin = await makeUser("Boss", "ADMIN");
    const player = await makeUser("Helper");
    await signIn(admin.id);
    expect((await findModeratorCandidates("help")).map((u) => u.name)).toEqual(["Helper"]);
    expect(await findModeratorCandidates("boss")).toEqual([]);
    expect((await addModeratorAction(null, fd({ userId: player.id })))?.message).toContain("Helper");
    expect(await error(addModeratorAction(null, fd({ userId: player.id })))).toContain("already");
    expect(await error(addModeratorAction(null, fd({ userId: admin.id })))).toContain("is an admin");
    await signIn(player.id);
    expect((await getSessionUser())?.role).toBe("MODERATOR");
    // A moderator makes no others.
    expect(await error(addModeratorAction(null, fd({ userId: player.id })))).toBe("Not authorized");
    await prisma.user.update({ where: { id: player.id }, data: { discordId: "111" } });
    expect(await staffDiscordContacts()).toEqual([{ discordId: "111", role: "MODERATOR" }]);
    const cookie = new Map(jar);
    await signIn(admin.id);
    expect((await removeModeratorAction(null, fd({ userId: player.id })))?.message).toContain("no longer");
    expect(await error(removeModeratorAction(null, fd({ userId: player.id })))).toContain("isn't");
    jar.clear();
    for (const [k, v] of cookie) jar.set(k, v);
    expect((await getSessionUser())?.role).toBe("USER");
  });

  it("can't act on themselves, an admin or another moderator", async () => {
    const { mod, boss, otherMod } = await league();
    for (const [who, limit] of [
      [mod, STAFF_LIMIT.SELF],
      [boss, STAFF_LIMIT.STAFF],
      [otherMod, STAFF_LIMIT.STAFF],
    ] as const) {
      const reg = {
        registrationId: who.reg.id, mmr: "4000", rankTier: "55", medalMode: "manual",
        expectedMmr: "3000", expectedRankTier: "0", expectedRankTierManual: "0",
      };
      const ban = { userId: who.id, length: "permanent", reason: "No" };
      const approval = await prisma.medalApproval.create({
        data: { userId: who.id, rankTier: 74, status: "PENDING" },
      });
      for (const [name, got] of Object.entries({
        withdraw: await error(withdrawSignup(null, fd(reg))),
        reinstate: await error(reinstateSignup(null, fd(reg))),
        mmr: await error(setRegistrationMmr(null, fd(reg))),
        rank: await error(setPlayerRank(null, fd(reg))),
        live: await error(setInhouseRating(null, fd({ userId: who.id, mmr: "4000", medalMode: "automatic", expectedMmr: "", expectedRankTier: "0", expectedRankTierManual: "0" }))),
        inhouse: await error(banFromInhouse(null, fd({ ...ban, length: "permanent" }))),
        league: await error(banFromLeague(null, fd(ban))),
        promote: await error(promoteStandinToPlayer(null, fd({ userId: who.id }))),
        approve: await error(
          approveMedalApproval(null, fd({ approvalId: approval.id, status: "PENDING", mmr: "4000" })),
        ),
        decline: await error(declineMedalApproval(null, fd({ approvalId: approval.id, status: "PENDING" }))),
        remove: await error(removeMedalApprovalAction(null, fd({ approvalId: approval.id, status: "PENDING" }))),
      })) {
        expect(got, `${name} ${who.name}`).toBe(limit);
      }
    }
    expect(await prisma.adminAction.count()).toBe(0);
    expect(await prisma.leagueBan.count()).toBe(0);
    expect(await prisma.medalApproval.count({ where: { status: "PENDING" } })).toBe(3);
  });

  it("can't change their own team, but can change another", async () => {
    const { season, mine, other, mod, mate, rival, person } = await league();
    const agent = await person("Agent");
    const own = STAFF_LIMIT.OWN_TEAM;
    const base = { expectedActiveSeasonId: season.id };
    expect(await error(renameTeam(null, fd({ ...base, teamId: mine.id, name: "Cheats" })))).toBe(own);
    expect(await error(releasePlayer(null, fd({ memberId: mate.member!.id })))).toBe(own);
    expect(await error(signFreeAgent(null, fd({ teamId: mine.id, userId: agent.id })))).toBe(own);
    expect(await error(signFreeAgent(null, fd({ teamId: other.id, userId: mod.id })))).toBe(STAFF_LIMIT.SELF);
    expect(
      await error(setRegistrationMmr(null, fd({ registrationId: mate.reg.id, mmr: "100" }))),
    ).toBe(own);
    expect(await error(banFromLeague(null, fd({ userId: mate.id, length: "6m", reason: "x" })))).toBe(own);
    const hand = (teamId: string, from: string, to: string) =>
      fd({ ...base, teamId, expectedCaptainUserId: from, newCaptainUserId: to });
    expect(await error(transferCaptaincy(null, hand(mine.id, mine.captainId, mate.id)))).toBe(own);
    expect(await error(changeCaptain(null, hand(mine.id, mine.captainId, agent.id)))).toBe(own);
    expect(await error(changeCaptain(null, hand(other.id, other.captainId, mod.id)))).toBe(STAFF_LIMIT.SELF);
    expect(await prisma.adminAction.count()).toBe(0);

    expect(await error(renameTeam(null, fd({ ...base, teamId: other.id, name: "Foxes" })))).toBeUndefined();
    expect(await error(transferCaptaincy(null, hand(other.id, other.captainId, rival.id)))).toBeUndefined();
    expect(await error(signFreeAgent(null, fd({ teamId: other.id, userId: agent.id })))).toBeUndefined();
    const seat = await prisma.teamMember.findFirstOrThrow({ where: { userId: agent.id } });
    expect(await error(releasePlayer(null, fd({ memberId: seat.id })))).toBeUndefined();
    expect(
      await error(setRegistrationMmr(null, fd({ registrationId: rival.reg.id, mmr: "3100" }))),
    ).toBeUndefined();
    const log = await prisma.adminAction.findMany();
    expect(log.length).toBeGreaterThanOrEqual(5);
    expect(new Set(log.map((r) => `${r.actorName} ${r.actorRole}`))).toEqual(new Set(["Mod MODERATOR"]));
  });

  it("can't sign over the MMR rule, however the form is ticked", async () => {
    const { third, person } = await league();
    const star = await person("Star", { mmr: 4900 });
    const form = fd({ teamId: third.id, userId: star.id, overMmrRule: "on" });
    expect(await error(signFreeAgent(null, form))).toMatch(/Only an admin can sign them anyway/);
    expect(await prisma.teamMember.count({ where: { userId: star.id } })).toBe(0);
    const boss = await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } });
    await signIn(boss.id);
    expect(await error(signFreeAgent(null, form))).toBeUndefined();
  });

  it("answers a standin request only in a match their team isn't in, and never their own", async () => {
    const { season, mine, other, third, mod, person } = await league();
    const standin = await person("Cover", { type: "STANDIN" });
    const request = async (home: string, away: string, standinUserId: string) => {
      const match = await prisma.match.create({
        data: {
          seasonId: season.id, week: 1, homeTeamId: home, awayTeamId: away,
          scheduledAt: new Date(Date.now() + 86_400_000),
        },
      });
      const captain = await prisma.team.findUniqueOrThrow({ where: { id: home } });
      return prisma.standinRequest.create({
        data: {
          matchId: match.id, teamId: home, standinUserId,
          requestedById: captain.captainId, standinMmr: 3500, baselineMmr: 3000,
        },
      });
    };
    const ours = await request(other.id, mine.id, standin.id);
    const self = await request(other.id, third.id, mod.id);
    for (const act of [
      approveStandinRequestAsAdmin, declineStandinRequestAsAdmin, withdrawStandinRequestAsAdmin,
    ]) {
      expect(await error(act(null, fd({ requestId: ours.id })))).toBe(STAFF_LIMIT.OWN_MATCH);
      expect(await error(act(null, fd({ requestId: self.id })))).toBe(STAFF_LIMIT.SELF);
    }
    const open = await request(third.id, other.id, standin.id);
    expect(await error(approveStandinRequestAsAdmin(null, fd({ requestId: open.id })))).toBeUndefined();
    expect(await prisma.standinAssignment.count({ where: { standinUserId: standin.id } })).toBe(1);
  });

  it("uploads a logo for another team, but not for their own", async () => {
    const { mine, other } = await league();
    const upload = (teamId: string) => {
      const form = fd({ teamId });
      form.set("logo", new File([new Uint8Array([1, 2, 3])], "a.png", { type: "image/png" }));
      return uploadTeamLogo(form);
    };
    const [own, theirs] = [await upload(mine.id), await upload(other.id)];
    // The other team's gets as far as the picture itself.
    expect(own).toHaveProperty("error");
    expect(theirs).toEqual({ error: TEAM_LOGO_NOT_IMAGE_ERROR });
    expect(own).not.toEqual(theirs);
  });

  it("can't lift their own ban", async () => {
    const { mod } = await league();
    const inhouse = await prisma.inhouseBan.create({
      data: { userId: mod.id, reason: "x", bannedById: "a", bannedByName: "Boss" },
    });
    expect(await error(liftBanFromInhouse(null, fd({ banId: inhouse.id })))).toBe(STAFF_LIMIT.SELF);
    const ban = await prisma.leagueBan.create({
      data: { userId: mod.id, reason: "x", bannedById: "a", bannedByName: "Boss" },
    });
    expect(await error(liftBanFromLeague(null, fd({ banId: ban.id })))).toBe(STAFF_LIMIT.SELF);
    expect((await prisma.leagueBan.findUniqueOrThrow({ where: { id: ban.id } })).liftedAt).toBeNull();
  });
});
