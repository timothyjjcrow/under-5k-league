import { createServer, type Server } from "node:http";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

// The Discord "Captain" role (2026-12-01), over REAL HTTP against a stand-in
// for Discord: who the automatic passes give it to and take it from (the
// rule against the ledger, writing only the difference), that a role id
// with no ledger yet takes it off last season's captains, that a quiet
// league costs no request, and that the admin's "Sync Captain role now"
// reads every captain live. The captain actions run for real; only the
// request scope, auth and league posts are stubbed.
vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
  updateTag: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({
  // Staff actions ask requireStaff; here it is the same mock as requireAdmin.
  get requireStaff(): unknown { return (this as unknown as { requireAdmin: unknown }).requireAdmin; },
  requireAdmin: vi.fn(async () => ({
    id: "captain-role-admin",
    name: "Captain Role Admin",
    role: "ADMIN",
    steamId: "76561198000000002",
    avatar: null,
  })),
  requireUser: vi.fn(),
  getSessionUser: vi.fn(async () => ({
    id: "captain-role-admin",
    name: "Captain Role Admin",
  })),
}));
vi.mock("@/lib/discord", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/discord")>()),
  sendDiscordMessage: vi.fn(async () => true),
}));
// Every after-response task runs inline here (there is no response); keep
// each one's promise so a test can wait for the role pass an action started.
const afterTasks = vi.hoisted(() => ({ pending: [] as Promise<unknown>[] }));
vi.mock("@/lib/after-response", () => ({
  runAfterResponse: (task: () => Promise<unknown>) => {
    const p = task().catch(() => undefined);
    afterTasks.pending.push(p);
    return p.then(() => undefined);
  },
}));

import { prisma } from "@/lib/prisma";
import { SETTING_KEYS, getSetting, setSetting } from "@/lib/settings";
import { _clearMemberRouteGateForTests } from "@/lib/discord-roles";
import { parseLeagueRoleLedger } from "@/lib/league-role";
import { CAPTAIN_ROLE_OFF } from "@/lib/captain-role";
import {
  getCaptainRoleStatus,
  syncCaptainRole,
  syncCaptainRoleFromWorker,
} from "@/lib/captain-role-service";
import { syncLeagueRolesFromWorker } from "@/lib/discord-league-roles";
import {
  saveCaptainRole,
  syncCaptainRoleNow,
} from "@/app/actions/admin-discord";
import {
  addCaptain,
  changeCaptain,
  removeCaptain,
  transferCaptaincy,
} from "@/app/actions/admin-captains-draft";
import { DRAFT_STATUS, SEASON_STATUS } from "@/lib/constants";
import { makeCaptain, makePlayer, makeSeason } from "./factories";

const GUILD = "940000000000000001";
const ROLE = "940000000000000002";
const STANDIN_ROLE = "940000000000000003";

type Recorded = { method: string; url: string };

let server: Server;
let base: string;
let recorded: Recorded[] = [];
/** discordId → the roles the stand-in says they hold; absent = not a member. */
let members: Map<string, string[]>;
/** Answer every role write with this status instead (500, 403…). */
let writeStatus: number | null = null;

beforeAll(async () => {
  server = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      const method = req.method ?? "";
      const url = req.url ?? "";
      recorded.push({ method, url });
      const send = (status: number, body?: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(body === undefined ? "" : JSON.stringify(body));
      };
      const role = url.match(/^\/guilds\/\d+\/members\/(\d+)\/roles\/(\d+)$/);
      if (role) {
        if (writeStatus) return send(writeStatus, { code: 50013 });
        const [, id, roleId] = role;
        const held = members.get(id);
        if (!held) return send(404, { code: 10007, message: "Unknown Member" });
        const next = held.filter((r) => r !== roleId);
        if (method === "PUT") next.push(roleId);
        members.set(id, next);
        return send(204);
      }
      const member = url.match(/^\/guilds\/\d+\/members\/(\d+)$/);
      if (member && method === "GET") {
        const held = members.get(member[1]);
        if (!held) return send(404, { code: 10007, message: "Unknown Member" });
        return send(200, { roles: held, pending: false });
      }
      return send(404, { code: 0 });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no address");
  base = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

beforeEach(async () => {
  recorded = [];
  members = new Map();
  writeStatus = null;
  afterTasks.pending = [];
  _clearMemberRouteGateForTests();
  vi.stubEnv("DISCORD_BOT_TOKEN", "test-token");
  vi.stubEnv("DISCORD_GUILD_ID", GUILD);
  vi.stubEnv("DISCORD_API_BASE", base);
  // Undeclared, like the tests and production: Discord writes on.
  vi.stubEnv("VERCEL_ENV", undefined);
  vi.stubEnv("LEAGUE_DEPLOY_ENV", undefined);
  await setSetting(SETTING_KEYS.CAPTAIN_ROLE_ID, ROLE);
  // Only the Captain role here: the Standin pass that every hook also runs
  // stays off (standin-role.itest.ts covers it).
  await setSetting(SETTING_KEYS.STANDIN_ROLE_ID, "");
});

afterEach(async () => {
  await settle();
  vi.unstubAllEnvs();
});

/** Wait for every after-response task an action started (role passes). */
async function settle() {
  while (afterTasks.pending.length) {
    const batch = afterTasks.pending.splice(0);
    await Promise.all(batch);
  }
}

/** Let the next automatic pass write at once (the 5s spam floor). */
async function releaseFloor() {
  await prisma.setting.deleteMany({ where: { key: SETTING_KEYS.CAPTAIN_ROLE_AT } });
}

const writes = () =>
  recorded
    .filter((r) => r.method === "PUT" || r.method === "DELETE")
    .map((r) => `${r.method} ${r.url.split("/")[4]}`)
    .sort();

const put = (id: string) => `PUT ${id}`;
const del = (id: string) => `DELETE ${id}`;

async function ledger() {
  return parseLeagueRoleLedger(
    await getSetting(SETTING_KEYS.CAPTAIN_ROLE_STATE),
    ROLE,
  );
}

let seq = 0;
/** Give a user a linked Discord account (in the server unless told not). */
async function link(userId: string, opts: { inServer?: boolean; roles?: string[] } = {}) {
  const discordId = `94100000000000${String(++seq).padStart(4, "0")}`;
  await prisma.user.update({ where: { id: userId }, data: { discordId } });
  if (opts.inServer !== false) members.set(discordId, opts.roles ?? []);
  return discordId;
}

/** A captain of a season, linked. */
async function linkedCaptain(
  seasonId: string,
  name: string,
  draftOrder: number,
  opts: { inServer?: boolean; roles?: string[] } = {},
) {
  const { user, team } = await makeCaptain(seasonId, name, 100, draftOrder);
  return { user, team, discordId: await link(user.id, opts) };
}

/**
 * Last season (complete, archived) and this one's regular season, the US
 * shape on 2026-12-01: last season's captains may still carry the role,
 * given by hand. One captain led a team both seasons.
 */
async function twoSeasons() {
  const last = await makeSeason({ status: SEASON_STATUS.COMPLETE, isActive: false });
  const veteran = await linkedCaptain(last.id, "Veteran Vic", 0, { roles: [ROLE] });
  const retired = await linkedCaptain(last.id, "Retired Rex", 1, { roles: [ROLE] });
  const season = await makeSeason({ status: SEASON_STATUS.REGULAR_SEASON });
  await prisma.draft.create({
    data: { seasonId: season.id, status: DRAFT_STATUS.COMPLETE },
  });
  const alpha = await linkedCaptain(season.id, "Alpha Ann", 0);
  // Vic captains again this season, on a new team.
  const again = await prisma.team.create({
    data: { seasonId: season.id, name: "Vic Again", captainId: veteran.user.id, draftOrder: 1 },
  });
  await prisma.registration.create({
    data: { seasonId: season.id, userId: veteran.user.id, type: "PLAYER", status: "ACTIVE", mmr: 3000, roles: "1" },
  });
  const unlinked = await makeCaptain(season.id, "Unlinked Uma", 100, 2);
  return { last, season, veteran, retired, alpha, again, unlinked };
}

function fd(fields: Record<string, string> = {}): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

describe("the automatic pass", () => {
  it("does nothing, and asks Discord nothing, when an admin turned it off", async () => {
    await setSetting(SETTING_KEYS.CAPTAIN_ROLE_ID, CAPTAIN_ROLE_OFF);
    await twoSeasons();
    expect(await syncCaptainRole()).toBe("off");
    expect(recorded).toEqual([]);
  });

  it("does nothing where Discord writes are off (staging)", async () => {
    vi.stubEnv("LEAGUE_DEPLOY_ENV", "staging");
    await twoSeasons();
    expect(await syncCaptainRole()).toBe("off");
    expect(recorded).toEqual([]);
  });

  it("gives it to this season's captains and takes it off last season's on its first pass", async () => {
    const fx = await twoSeasons();
    expect(await syncCaptainRole()).toBe("applied");
    // Rex led last season only: a role id with no ledger presumes he still
    // carries it, so the first pass takes it off. Vic captains again: kept,
    // and given (idempotent). Uma has no linked Discord.
    expect(writes()).toEqual(
      [put(fx.alpha.discordId), put(fx.veteran.discordId), del(fx.retired.discordId)].sort(),
    );
    expect(members.get(fx.retired.discordId)).toEqual([]);
    expect(members.get(fx.veteran.discordId)).toEqual([ROLE]);
    expect(members.get(fx.alpha.discordId)).toEqual([ROLE]);
    expect((await ledger()).held).toEqual(
      [fx.alpha.discordId, fx.veteran.discordId].sort(),
    );

    // Nothing changed: the next pass reads the league and asks Discord nothing.
    recorded = [];
    await releaseFloor();
    expect(await syncCaptainRole()).toBe("unchanged");
    expect(recorded).toEqual([]);
  });

  it("keeps a failed removal in the ledger, so the next pass tries again", async () => {
    const fx = await twoSeasons();
    writeStatus = 500;
    expect(await syncCaptainRole()).toBe("partial");
    expect((await ledger()).held).toEqual([fx.retired.discordId]);

    writeStatus = null;
    recorded = [];
    await releaseFloor();
    expect(await syncCaptainRole()).toBe("applied");
    expect(writes()).toContain(del(fx.retired.discordId));
    expect(members.get(fx.retired.discordId)).toEqual([]);
  });

  it("takes it off a withdrawn team's captain", async () => {
    const fx = await twoSeasons();
    await syncCaptainRole();
    await prisma.team.update({ where: { id: fx.alpha.team.id }, data: { withdrawn: true } });
    recorded = [];
    await releaseFloor();
    await syncCaptainRole();
    expect(writes()).toEqual([del(fx.alpha.discordId)]);
  });

  it("takes it off everyone when the season ends", async () => {
    const fx = await twoSeasons();
    await syncCaptainRole();
    await prisma.season.update({
      where: { id: fx.season.id },
      data: { status: SEASON_STATUS.COMPLETE },
    });
    recorded = [];
    await releaseFloor();
    await syncCaptainRole();
    expect(writes()).toEqual([del(fx.alpha.discordId), del(fx.veteran.discordId)].sort());
    expect((await ledger()).held).toEqual([]);
  });

  it("remembers a captain who isn't in the server and gives it once they link and join", async () => {
    const season = await makeSeason({ status: SEASON_STATUS.SIGNUPS });
    const away = await linkedCaptain(season.id, "Not Joined Yet", 0, { inServer: false });
    await syncCaptainRole();
    expect(writes()).toEqual([put(away.discordId)]);
    expect(Object.keys((await ledger()).away)).toEqual([away.discordId]);

    // Within the retry window a pass spends no request on them…
    recorded = [];
    await releaseFloor();
    expect(await syncCaptainRole()).toBe("unchanged");
    expect(recorded).toEqual([]);

    // …and the Discord link callback's retryNow skips the wait.
    members.set(away.discordId, []);
    await releaseFloor();
    await syncCaptainRole({ retryNow: [away.discordId] });
    expect(writes()).toEqual([put(away.discordId)]);
    expect(members.get(away.discordId)).toEqual([ROLE]);
  });

  it("reapplies a returning captain’s role after Discord discarded it on leave", async () => {
    const fx = await twoSeasons();
    await syncCaptainRole();
    members.set(fx.alpha.discordId, []);
    recorded = [];
    await releaseFloor();
    await syncCaptainRole({ retryNow: [fx.alpha.discordId] });
    expect(writes()).toEqual([put(fx.alpha.discordId)]);
    expect(members.get(fx.alpha.discordId)).toEqual([ROLE]);
  });

  it("the worker restores a returning captain after both callback passes are throttled", async () => {
    const fx = await twoSeasons();
    const now = Date.now();
    await syncCaptainRole({ nowMs: now });
    members.set(fx.alpha.discordId, []);
    recorded = [];
    // An overlapping sync claims the floor again before the delayed retry.
    expect(await syncCaptainRole({ nowMs: now + 1, retryNow: [fx.alpha.discordId] })).toBe("throttled");
    await setSetting(SETTING_KEYS.CAPTAIN_ROLE_AT, new Date(now + 5500).toISOString());
    expect(await syncCaptainRole({ nowMs: now + 5501 })).toBe("throttled");
    expect(writes()).toEqual([]);
    expect(await syncCaptainRoleFromWorker(true, { nowMs: now + 12000 })).toBe("applied");
    expect(writes()).toEqual([put(fx.alpha.discordId)]);
    expect(members.get(fx.alpha.discordId)).toEqual([ROLE]);
    expect(await syncCaptainRole({ nowMs: now + 18000 })).toBe("unchanged");
  });

  it("reports a Discord permission refusal until the role can be updated", async () => {
    await twoSeasons();
    writeStatus = 403;
    expect(await syncLeagueRolesFromWorker(true)).toEqual({ forbidden: true });
    expect((await getCaptainRoleStatus()).forbidden).toBe(true);
    writeStatus = null;
    await releaseFloor();
    expect(await syncLeagueRolesFromWorker(true)).toEqual({ forbidden: false });
    expect((await getCaptainRoleStatus()).forbidden).toBe(false);
  });

  it("the worker looks after a pass that changed the league, otherwise every ten minutes", async () => {
    await twoSeasons();
    const now = Date.now();
    expect(await syncCaptainRoleFromWorker(false, { nowMs: now })).toBe("applied");
    expect(await syncCaptainRoleFromWorker(false, { nowMs: now + 1000 })).toBe("idle");
    expect(await syncCaptainRoleFromWorker(true, { nowMs: now + 2000 })).toBe("unchanged");
  });

  it("the worker's look runs the Captain role beside Standin", async () => {
    const fx = await twoSeasons();
    await syncLeagueRolesFromWorker(true);
    expect(writes()).toContain(put(fx.alpha.discordId));
  });
});

describe("the captain actions move it", () => {
  /** A signups-phase season with two linked captains and a linked signup. */
  async function preDraft() {
    const season = await makeSeason({ status: SEASON_STATUS.SIGNUPS });
    const zai = await linkedCaptain(season.id, "Zai", 0);
    const other = await linkedCaptain(season.id, "Other", 1);
    const mira = await makePlayer(season.id, "Mira", 3200);
    const miraDiscord = await link(mira.id);
    await syncCaptainRole();
    recorded = [];
    await releaseFloor();
    return { season, zai, other, mira, miraDiscord };
  }

  it("addCaptain gives it to the new captain", async () => {
    const fx = await preDraft();
    const res = await addCaptain(
      {},
      fd({ userId: fx.mira.id, expectedActiveSeasonId: fx.season.id }),
    );
    expect(res?.error).toBeUndefined();
    await settle();
    expect(writes()).toEqual([put(fx.miraDiscord)]);
  });

  it("removeCaptain takes it off the removed captain", async () => {
    const fx = await preDraft();
    const res = await removeCaptain(
      {},
      fd({ teamId: fx.zai.team.id, expectedActiveSeasonId: fx.season.id }),
    );
    expect(res?.error).toBeUndefined();
    await settle();
    expect(writes()).toEqual([del(fx.zai.discordId)]);
    expect(members.get(fx.zai.discordId)).toEqual([]);
  });

  it("changeCaptain moves it from the old captain to the new one", async () => {
    const fx = await preDraft();
    const res = await changeCaptain(
      {},
      fd({
        teamId: fx.zai.team.id,
        expectedActiveSeasonId: fx.season.id,
        expectedCaptainUserId: fx.zai.user.id,
        newCaptainUserId: fx.mira.id,
      }),
    );
    expect(res?.error).toBeUndefined();
    await settle();
    expect(writes()).toEqual([del(fx.zai.discordId), put(fx.miraDiscord)].sort());
    expect(members.get(fx.miraDiscord)).toEqual([ROLE]);
    expect(members.get(fx.other.discordId)).toEqual([ROLE]);
  });

  it("transferCaptaincy moves it to the rostered player who takes over", async () => {
    const fx = await twoSeasons();
    await syncCaptainRole();
    const heir = await makePlayer(fx.season.id, "Heir Hal", 3100);
    const heirDiscord = await link(heir.id);
    await prisma.teamMember.create({
      data: { seasonId: fx.season.id, teamId: fx.alpha.team.id, userId: heir.id, price: 5 },
    });
    recorded = [];
    await releaseFloor();

    const res = await transferCaptaincy(
      {},
      fd({
        teamId: fx.alpha.team.id,
        expectedActiveSeasonId: fx.season.id,
        expectedCaptainUserId: fx.alpha.user.id,
        newCaptainUserId: heir.id,
      }),
    );
    expect(res?.error).toBeUndefined();
    await settle();
    expect(writes()).toEqual([del(fx.alpha.discordId), put(heirDiscord)].sort());
  });
});

describe("the admin controls", () => {
  it("saveCaptainRole saves the id (or a pasted mention), refuses the Standin role, and blank turns it off", async () => {
    await prisma.setting.deleteMany({ where: { key: SETTING_KEYS.CAPTAIN_ROLE_ID } });
    const fx = await twoSeasons();

    const bad = await saveCaptainRole({}, fd({ captainRoleId: "Captain" }));
    expect(bad?.error).toMatch(/doesn't look like a role id/);

    await setSetting(SETTING_KEYS.STANDIN_ROLE_ID, STANDIN_ROLE);
    const clash = await saveCaptainRole({}, fd({ captainRoleId: STANDIN_ROLE }));
    expect(clash?.error).toMatch(/separate role for each/);
    await setSetting(SETTING_KEYS.STANDIN_ROLE_ID, "");

    const res = await saveCaptainRole({}, fd({ captainRoleId: `<@&${ROLE}>` }));
    expect(res?.message).toMatch(/Captain role saved/);
    expect(await getSetting(SETTING_KEYS.CAPTAIN_ROLE_ID)).toBe(ROLE);
    await settle();
    expect(writes()).toContain(put(fx.alpha.discordId));
    expect(
      await prisma.adminAction.count({ where: { action: "saveCaptainRole" } }),
    ).toBe(1);

    // Blank is stored as "off" (nothing saved means the league's default).
    const off = await saveCaptainRole({}, fd({ captainRoleId: "" }));
    expect(off?.message).toMatch(/Captain role off/);
    expect(await getSetting(SETTING_KEYS.CAPTAIN_ROLE_ID)).toBe(CAPTAIN_ROLE_OFF);
    await settle();
    expect(await syncCaptainRole()).toBe("off");
  });

  it("Sync Captain role now reads every captain live, fixes what differs and counts it", async () => {
    const fx = await twoSeasons();
    // By hand: Vic has it, Alpha doesn't, Rex (last season) still does.
    const res = await syncCaptainRoleNow({}, fd());
    expect(res?.error).toBeUndefined();
    expect(res?.message).toBe(
      "3 captains should have the Captain role: gave it to 1 and took it off 1. " +
        "1 captain has no linked Discord, so the site can't give them the role.",
    );
    expect(writes()).toEqual([put(fx.alpha.discordId), del(fx.retired.discordId)].sort());
    expect((await ledger()).held).toEqual(
      [fx.alpha.discordId, fx.veteran.discordId].sort(),
    );
    expect(
      await prisma.adminAction.count({ where: { action: "syncCaptainRoleNow" } }),
    ).toBe(1);

    // The automatic pass agrees with what the sync saw: nothing to do.
    await settle();
    recorded = [];
    await releaseFloor();
    expect(await syncCaptainRole()).toBe("unchanged");
    expect(recorded).toEqual([]);
  });

  it("Sync names the hierarchy fix when Discord refuses the write", async () => {
    await twoSeasons();
    writeStatus = 403;
    const res = await syncCaptainRoleNow({}, fd());
    expect(res?.error).toMatch(/the bot's role must sit above Captain/);
  });

  it("the card's counts come from the database alone", async () => {
    const fx = await twoSeasons();
    await syncCaptainRole();
    recorded = [];
    const status = await getCaptainRoleStatus();
    expect(recorded).toEqual([]);
    expect(status).toEqual({
      roleId: ROLE,
      isDefault: false,
      botReady: true,
      forbidden: false,
      holders: 3,
      unlinkedNames: [fx.unlinked.user.name],
      given: 2,
      away: 0,
    });
  });
});
