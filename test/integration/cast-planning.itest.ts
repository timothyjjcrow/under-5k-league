import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { revalidatePath, revalidateTag } from "next/cache";
import { setCastInterest, setCastPlan } from "@/app/actions/cast-planning";
import { requireUser } from "@/lib/auth";
import { AUTOMATION_GATE_TAG } from "@/lib/automation-gate-constants";
import { getCastPlans } from "@/lib/cast-planning";
import { linkDiscordAccount, unlinkDiscordAccount } from "@/lib/discord-link-service";
import { prisma } from "@/lib/prisma";
import { __resetRateLimits } from "@/lib/rate-limit";
import { SIGN_IN_REQUIRED } from "@/lib/sign-in";
import { makeSeason, makeTeam, makeUser, raceAll, sessionFor } from "./factories";

vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (read: unknown) => read,
}));

const session = vi.mocked(requireUser);
const discord = { discordId: "900000000000065432", discordName: "linked_viewer" };
const fetchMock = vi.fn<typeof fetch>();
type Series = { matchId: string; scheduledAt: string };

let viewerId: string;
function signIn(user: Parameters<typeof sessionFor>[0]) {
  viewerId = user.id;
  session.mockResolvedValue(sessionFor(user));
}

function form(data: Record<string, string>) {
  const f = new FormData();
  f.set("viewerId", viewerId);
  for (const [key, value] of Object.entries(data)) f.set(key, value);
  return f;
}

const plan = (series: Series, kind = "pov", previousKind = "") =>
  setCastPlan(null, form({ ...series, kind, previousKind }));
const watch = (series: Series, intent: string) =>
  setCastInterest(null, form({ ...series, intent }));

async function fixture() {
  const season = await makeSeason({ status: "REGULAR_SEASON" });
  const home = await makeTeam(season.id, "Home", 1);
  const away = await makeTeam(season.id, "Away", 2);
  const scheduledAt = new Date(Date.now() + 86_400_000);
  const match = await prisma.match.create({
    data: { seasonId: season.id, homeTeamId: home.id, awayTeamId: away.id, week: 1, scheduledAt },
  });
  const series = { matchId: match.id, scheduledAt: scheduledAt.toISOString() };
  const viewer = await makeUser("Private viewer");
  const caster = await makeUser("Public caster");
  const channel = await prisma.streamChannel.create({
    data: { userId: caster.id, twitchUserId: "789341", login: "private_login", displayName: "Private Twitch name" },
  });
  signIn(viewer);
  const readInterest = () => prisma.castInterest.findUnique({
    where: { matchId_userId: { matchId: match.id, userId: viewer.id } },
  });
  const listing = async (id?: string) => (await getCastPlans([match.id], id))[match.id];
  return { season, series, match, viewer, caster, channel, readInterest, listing };
}

beforeEach(() => {
  vi.clearAllMocks();
  __resetRateLimits();
  session.mockReset().mockRejectedValue(new Error("UNAUTHORIZED"));
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://league.example");
  vi.stubEnv("TWITCH_CLIENT_ID", "local");
  vi.stubEnv("TWITCH_CLIENT_SECRET", "local-secret");
  vi.stubEnv("DISCORD_BOT_TOKEN", "local-bot");
  vi.stubEnv("DISCORD_GUILD_ID", "10000000000000123");
  vi.stubEnv("VERCEL_ENV", "");
  vi.stubEnv("LEAGUE_DEPLOY_ENV", undefined);
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  expect(fetchMock).not.toHaveBeenCalled();
});

describe("broadcast planning", () => {
  it("authenticates both actions, rejects stale times and never trusts submitted identities", async () => {
    for (const action of [setCastPlan, setCastInterest]) {
      expect(await action(null, new FormData())).toEqual({ error: SIGN_IN_REQUIRED });
    }
    const { viewer, series, caster, channel, match } = await fixture();
    const forged = form({ ...series, channelId: channel.id, kind: "pov", previousKind: "" });
    expect(await setCastPlan(null, forged)).toHaveProperty("error");
    const f = form({ ...series, userId: caster.id, reminderDiscordId: discord.discordId, intent: "interested" });
    expect(await setCastInterest(null, f)).toHaveProperty("ok", true);
    expect(await prisma.castInterest.findMany()).toMatchObject([{ userId: viewer.id, reminderDiscordId: null }]);
    signIn(caster);
    expect(await setCastInterest(null, f)).toMatchObject({ error: expect.stringMatching(/Account changed/) });
    expect(await setCastPlan(null, forged)).toMatchObject({ error: expect.stringMatching(/Account changed/) });
    expect(await prisma.castInterest.count()).toBe(1);
    expect(await prisma.castPlan.count()).toBe(0);
    await prisma.match.update({ where: { id: match.id }, data: { scheduledAt: new Date(Date.now() + 50_000) } });
    expect(await plan(series)).toMatchObject({ error: expect.stringMatching(/time changed/) });
    expect(await watch(series, "interested")).toHaveProperty("error");
    expect(await prisma.castInterest.count()).toBe(1);
    expect(await prisma.castPlan.count()).toBe(0);
  });

  it("handles competing edits, shows multiple casters, and never creates a live selection", async () => {
    const { viewer, caster, series, match, channel, listing } = await fixture();
    signIn(caster);
    const results = await raceAll([() => plan(series), () => plan(series, "commentary")]);
    expect(results.filter((r) => r?.ok)).toHaveLength(1);
    const current = await prisma.castPlan.findFirstOrThrow();
    expect(await plan(series, "spectator", current.kind)).toHaveProperty("ok", true);
    expect(await plan(series, "cancel", current.kind)).toHaveProperty("error");
    expect(await listing(caster.id)).toMatchObject({ ownKind: "spectator", twitchLinked: true });
    signIn(viewer);
    await prisma.streamChannel.create({
      data: { userId: viewer.id, twitchUserId: "512333", login: "second_login", displayName: "Second" },
    });
    expect(await plan(series, "pov")).toHaveProperty("ok", true);
    const guest = await listing();
    expect(guest.casters).toEqual(expect.arrayContaining([
      { name: caster.name, kind: "spectator", backup: false }, { name: viewer.name, kind: "pov", backup: false },
    ]));
    expect(guest.ownKind).toBeNull();
    expect(await prisma.streamChannel.findUnique({ where: { id: channel.id } })).toMatchObject({
      matchId: null, matchSelectedAt: null, matchKind: null,
    });
    expect(await prisma.liveStream.count()).toBe(0);
    expect(revalidatePath).toHaveBeenCalledWith("/");
    expect(revalidatePath).toHaveBeenCalledWith("/watch");
    expect(revalidatePath).toHaveBeenCalledWith("/schedule");
    expect(revalidatePath).toHaveBeenCalledWith("/matches/" + match.id);
    await prisma.streamChannel.delete({ where: { id: channel.id } });
    expect((await listing()).casters).toEqual([{ name: viewer.name, kind: "pov", backup: false }]);
    expect(await plan(series, "cancel", "pov")).toHaveProperty("ok", true);
    expect(await prisma.castPlan.count()).toBe(0);
  });

  it("separates counts from private reminders, supports opt-outs and redacts provider details", async () => {
    const { viewer, caster, series, readInterest, channel, listing } = await fixture();
    signIn(caster);
    await plan(series);
    signIn(viewer);
    await linkDiscordAccount(prisma, viewer.id, discord);
    expect(await watch(series, "remind")).toHaveProperty("ok", true);
    expect(revalidateTag).toHaveBeenCalledWith(AUTOMATION_GATE_TAG, { expire: 0 });
    await watch(series, "interested");
    expect(await readInterest()).toMatchObject({ reminderDiscordId: discord.discordId, attemptedAt: null });
    expect(await listing(viewer.id)).toMatchObject({
      watching: true, reminder: true, discordLinked: true, interested: 1, twitchLinked: false,
    });
    for (const id of [undefined, caster.id]) {
      const view = await listing(id);
      expect(view).toMatchObject({ watching: false, reminder: false, interested: 1 });
      for (const secret of [viewer.name, viewer.id, discord.discordId, channel.id, channel.login, channel.twitchUserId]) {
        expect(JSON.stringify(view)).not.toContain(secret);
      }
    }
    await watch(series, "mute");
    expect(await readInterest()).toMatchObject({ reminderDiscordId: null });
    await watch(series, "remind");
    await watch(series, "remove");
    expect(await readInterest()).toBeNull();
    expect((await listing()).interested).toBe(0);
  });

  it("requires a verified Discord account and enabled delivery, and forgets consent on relink or unlink", async () => {
    const { series, viewer, readInterest } = await fixture();
    expect(await watch(series, "remind")).toHaveProperty("error");
    await linkDiscordAccount(prisma, viewer.id, discord);
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "http://localhost:3212");
    expect(await watch(series, "remind")).toHaveProperty("error");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://league.example");
    vi.stubEnv("DISCORD_BOT_TOKEN", "");
    expect(await watch(series, "remind")).toHaveProperty("error");
    vi.stubEnv("DISCORD_BOT_TOKEN", "local-bot");
    vi.stubEnv("LEAGUE_DEPLOY_ENV", "staging");
    expect(await watch(series, "remind")).toHaveProperty("error");
    expect(await readInterest()).toBeNull();
    vi.stubEnv("LEAGUE_DEPLOY_ENV", undefined);
    expect(await watch(series, "remind")).toHaveProperty("ok", true);
    await linkDiscordAccount(prisma, viewer.id, { ...discord, discordName: "renamed" });
    expect((await readInterest())?.reminderDiscordId).toBe(discord.discordId);
    await linkDiscordAccount(prisma, viewer.id, { ...discord, discordId: "900000000000065433" });
    await linkDiscordAccount(prisma, viewer.id, discord);
    expect((await readInterest())?.reminderDiscordId).toBeNull();
    await watch(series, "remind");
    await unlinkDiscordAccount(prisma, viewer.id);
    await linkDiscordAccount(prisma, viewer.id, discord);
    expect((await readInterest())?.reminderDiscordId).toBeNull();
  });

  it("rejects old, forfeited, inactive or already started fixtures but always allows cancellation", async () => {
    const { series, caster, season, match, listing, readInterest, viewer } = await fixture();
    await linkDiscordAccount(prisma, viewer.id, discord);
    await watch(series, "remind");
    signIn(caster);
    await plan(series);
    for (const data of [
      { status: "LIVE" }, { status: "COMPLETED" }, { status: "SCHEDULED", forfeit: true },
      { forfeit: false, scheduledAt: null }, { scheduledAt: new Date(Date.now() - 10_000) },
    ]) {
      await prisma.match.update({ where: { id: match.id }, data });
      expect(await listing()).toBeUndefined();
      expect(await plan(series, "spectator", "pov")).toHaveProperty("error");
      expect(await watch(series, "interested")).toHaveProperty("error");
    }
    await prisma.match.update({ where: { id: match.id }, data: { scheduledAt: match.scheduledAt } });
    await prisma.season.update({ where: { id: season.id }, data: { isActive: false } });
    expect(await plan(series, "spectator", "pov")).toHaveProperty("error");
    expect(await watch(series, "interested")).toHaveProperty("error");
    vi.stubEnv("TWITCH_CLIENT_SECRET", "");
    vi.stubEnv("DISCORD_BOT_TOKEN", "");
    expect(await plan(series, "cancel", "pov")).toHaveProperty("ok", true);
    signIn(viewer);
    expect(await watch(series, "mute")).toHaveProperty("ok", true);
    expect((await readInterest())?.reminderDiscordId).toBeNull();
    expect(await watch(series, "remove")).toHaveProperty("ok", true);
    expect(await readInterest()).toBeNull();
  });

  it("prevents re-arming a claimed reminder and exempts revocations from the per-user limit", async () => {
    const { viewer, series, readInterest } = await fixture();
    await linkDiscordAccount(prisma, viewer.id, discord);
    await watch(series, "remind");
    await prisma.castInterest.updateMany({ data: { attemptedAt: new Date() } });
    expect(await watch(series, "mute")).toHaveProperty("ok", true);
    expect(await watch(series, "remind")).toHaveProperty("error");
    expect((await readInterest())?.reminderDiscordId).toBeNull();
    for (let i = 0; i < 18; i++) expect(await watch(series, "interested")).toHaveProperty("ok", true);
    expect(await watch(series, "interested")).toMatchObject({ error: expect.stringMatching(/wait a minute/) });
    expect(await watch(series, "remove")).toHaveProperty("ok", true);
  });
});

describe("backup and live preferences", () => {
  it("checks prior role, flags conflicting dates and keeps personal opt-ins private", async () => {
    const { channel, series, match, caster, listing } = await fixture();
    signIn(caster);
    await linkDiscordAccount(prisma, caster.id, discord);
    const request = { ...series, kind: "commentary", previousKind: "", backup: "1" };
    expect(await setCastPlan(null, form(request))).toHaveProperty("ok", true);
    expect(await plan(series, "cancel", "commentary")).toHaveProperty("error");
    expect(await watch(series, "opening")).toHaveProperty("ok", true);
    expect(await watch(series, "live")).toHaveProperty("ok", true);
    const other = await prisma.match.create({ data: {
      homeTeamId: match.awayTeamId, awayTeamId: match.homeTeamId, seasonId: match.seasonId,
      scheduledAt: new Date(match.scheduledAt!.getTime() + 30 * 60_000), week: 2,
    } });
    await prisma.castPlan.create({ data: { channelId: channel.id, matchId: other.id, kind: "pov" } });
    expect(await listing(caster.id)).toMatchObject({ overlap: true, ownBackup: true, openingReminder: true, liveReminder: true });
    expect(await listing()).toMatchObject({
      overlap: false, ownBackup: false, openingReminder: false, liveReminder: false, casters: [{ backup: true }],
    });
    expect(JSON.stringify(await listing())).not.toContain(discord.discordId);
    await unlinkDiscordAccount(prisma, caster.id);
    await linkDiscordAccount(prisma, caster.id, discord);
    expect(await listing(caster.id)).toMatchObject({ openingReminder: false, liveReminder: false });
    expect(await watch(series, "opening")).toHaveProperty("ok", true);
    expect(await watch(series, "live")).toHaveProperty("ok", true);
    await linkDiscordAccount(prisma, caster.id, { ...discord, discordId: "900000000000065435" });
    await linkDiscordAccount(prisma, caster.id, discord);
    expect(await listing(caster.id)).toMatchObject({ openingReminder: false, liveReminder: false });
  });
});
