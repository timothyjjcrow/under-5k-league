import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { markFollowRead, muteFollowMessages, setFollow } from "@/app/actions/follows";
import { requireUser } from "@/lib/auth";
import { loadAutomationGateSnapshot } from "@/lib/automation-gate";
import { linkDiscordAccount, unlinkDiscordAccount } from "@/lib/discord-link-service";
import { claimFollowDelivery, sendDueFollowAlerts } from "@/lib/follow-delivery";
import { followInbox, type FollowChange } from "@/lib/follow-service";
import { prisma } from "@/lib/prisma";
import { __resetRateLimits } from "@/lib/rate-limit";
import { runResultSync } from "@/lib/result-sync-service";
import { makeCaptain, makeSeason, makeUser, raceN, sessionFor } from "./factories";

vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), unstable_cache: (read: unknown) => read }));
const session = vi.mocked(requireUser);
const id = "789456123456789011";
const api = "https://discord.example.test";
const network = vi.fn<typeof fetch>();
const sent = () => network.mock.calls.filter(([url]) => url === api + "/channels/345678/messages");

beforeEach(() => {
  session.mockReset();
  __resetRateLimits();
  vi.stubEnv("DISCORD_API_BASE", api);
  vi.stubEnv("DISCORD_BOT_TOKEN", "mock");
  vi.stubEnv("DISCORD_GUILD_ID", "1234567890");
  vi.stubEnv("DISCORD_WEBHOOK_URL", "");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://league.example.test");
  vi.stubEnv("LEAGUE_DEPLOY_ENV", "production");
  vi.stubEnv("VERCEL_ENV", "");
  vi.stubGlobal("fetch", network);
  network.mockReset().mockImplementation(async url => {
    if (url === api + "/users/@me/channels") return Response.json({ id: "345678" });
    if (url === api + "/channels/345678/messages") return Response.json({ id: "123456" });
    return new Response(null, { status: 404 });
  });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

async function setup() {
  const season = await makeSeason({ status: "REGULAR_SEASON" });
  const home = await makeCaptain(season.id, "Red @everyone", 100, 1);
  const away = await makeCaptain(season.id, "Blue", 100, 2);
  const scheduledAt = new Date(Date.now() + 300_000);
  const match = await prisma.match.create({ data: {
    scheduledAt, seasonId: season.id, homeTeamId: home.team.id, awayTeamId: away.team.id, week: 2,
  } });
  const user = await makeUser("Viewer");
  await prisma.user.update({ where: { id: user.id }, data: { discordId: id } });
  session.mockResolvedValue(sessionFor(user));
  const input: FollowChange = { viewerId: user.id, kind: "team", subjectId: home.team.id, revision: "",
    categories: ["start", "result"], hideScores: true, discord: true };
  return { user, home, away, match, scheduledAt, input };
}
async function save(input: FollowChange) {
  const result = await setFollow(input);
  if (!result.ok || !result.rule) throw new Error("Failed to follow " + JSON.stringify(result));
  return result.rule;
}
function at(date: Date) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(date);
}

describe("private follows", () => {
  it("rejects stale-tab creates, reads and mass mute after switching accounts", async () => {
    const { scheduledAt, input, user } = await setup();
    await save(input);
    const other = await makeUser("Another viewer");
    at(scheduledAt);
    const [kickoff] = await followInbox(user.id);
    expect((await markFollowRead(other.id, [kickoff.key])).ok).toBe(false);
    expect((await muteFollowMessages(other.id)).ok).toBe(false);
    expect((await followInbox(user.id))[0].read).toBe(false);
    expect((await prisma.followRule.findFirstOrThrow({ where: { userId: user.id } })).discordId).toBe(id);
    session.mockResolvedValue(sessionFor(other));
    expect((await setFollow({ ...input, discord: false })).ok).toBe(false);
    expect(await prisma.followRule.count({ where: { userId: other.id } })).toBe(0);
  });

  it("uses the signed-in owner and optimistic revisions for changes and cancellation", async () => {
    const { user, input } = await setup();
    session.mockRejectedValueOnce(new Error("expired"));
    expect((await setFollow(input)).ok).toBe(false);
    expect((await setFollow({ ...input, subjectId: "missing" })).ok).toBe(false);
    expect((await setFollow({ ...input, kind: "streamer" })).ok).toBe(false);
    expect((await setFollow({ ...input, categories: [] })).ok).toBe(false);
    const original = await save(input);
    expect(JSON.stringify(original)).not.toContain(id);
    const stranger = await makeUser("Observer", "ADMIN");
    session.mockResolvedValue(sessionFor(stranger));
    expect((await setFollow({ ...input, revision: original.revision, remove: true })).ok).toBe(false);
    expect((await setFollow(input)).ok).toBe(false);
    expect(await followInbox(stranger.id)).toEqual([]);
    session.mockResolvedValue(sessionFor(user));
    const changed = await save({ ...input, revision: original.revision, discord: false });
    expect((await setFollow({ ...input, revision: original.revision })).ok).toBe(false);
    expect(await setFollow({ ...input, revision: changed.revision, remove: true })).toEqual({ ok: true, rule: null });
    expect(await prisma.followRule.count()).toBe(0);
    expect(network).not.toHaveBeenCalled();
  });

  it("gives only one worker the DM slot when both found an existing read receipt", async () => {
    const { user } = await setup();
    const eventKey = "read-before-send";
    const readAt = new Date();
    await prisma.followReceipt.create({ data: { userId: user.id, eventKey, readAt } });
    const when = new Date(readAt.getTime() + 1);
    expect(await claimFollowDelivery(user.id, eventKey, when)).toBe(true);
    expect(await claimFollowDelivery(user.id, eventKey, new Date(when.getTime() + 1))).toBe(false);
    expect(await prisma.followReceipt.findFirst()).toMatchObject({ readAt, attemptedAt: when });
  });

  it("never overwrites a separate alert with the same attempt timestamp", async () => {
    const { user, scheduledAt, input } = await setup();
    await save(input);
    at(scheduledAt);
    const other = { userId: user.id, eventKey: "earlier-send", attemptedAt: scheduledAt, outcome: "closed" };
    await prisma.followReceipt.create({ data: other });
    await sendDueFollowAlerts();
    expect(sent()).toHaveLength(1);
    expect(await prisma.followReceipt.findFirst({ where: { eventKey: other.eventKey } })).toMatchObject(other);
  });

  it.each(["mute", "unlink"])("keeps the on-site feed and read state after a Discord %s", async operation => {
    const { user, input, scheduledAt } = await setup();
    await save(input);
    at(scheduledAt);
    const [before] = await followInbox(user.id);
    await markFollowRead(input.viewerId, [before.key]);
    vi.setSystemTime(scheduledAt.getTime() + 2000);
    if (operation === "unlink") await unlinkDiscordAccount(prisma, user.id);
    else expect((await muteFollowMessages(input.viewerId)).ok).toBe(true);
    expect(await followInbox(user.id)).toEqual([{ ...before, read: true }]);
    await sendDueFollowAlerts();
    expect(sent()).toHaveLength(0);
  });

  it("coalesces overlapping player and team follows, even across concurrent workers and existing read receipts", async () => {
    const { user, match, scheduledAt, input, home } = await setup();
    await save(input);
    await save({ ...input, kind: "player", subjectId: home.user.id, hideScores: false });
    at(scheduledAt);
    const items = await followInbox(user.id);
    expect(items).toHaveLength(1);
    expect(items[0].href).toBe("/matches/" + match.id);
    expect(items[0].followedPlayers).toEqual([home.user.name]);
    await markFollowRead(input.viewerId, [items[0].key, "forged"]);
    expect(await prisma.followReceipt.count()).toBe(1);
    await raceN(3, () => sendDueFollowAlerts());
    expect(sent()).toHaveLength(1);
    const message = JSON.parse(String(sent()[0][1]?.body));
    expect(message.allowed_mentions).toEqual({ parse: [] });
    expect(message.content).toContain("Red \\@everyone");
    expect(message.content).not.toContain(id);
    expect(await followInbox(user.id)).toMatchObject([{ read: true, outcome: "ok" }]);
  });

  it("wakes the quiet worker for a standalone opt-in and mutes follow notifications independently", async () => {
    const { scheduledAt, input } = await setup();
    await save(input);
    const now = Date.now();
    await prisma.automationRunState.create({ data: { key: "league-maintenance", lastStatus: "SUCCEEDED", lastFinishedAt: new Date(now) } });
    expect(await loadAutomationGateSnapshot(now)).toMatchObject({ reason: "REMINDER", nextWakeAtMs: scheduledAt.getTime() });
    at(scheduledAt);
    await runResultSync();
    expect(sent()).toHaveLength(1);
    expect((await muteFollowMessages(input.viewerId)).ok).toBe(true);
    expect(await prisma.followRule.findFirst()).toMatchObject({ discordId: null });
  });

  it("never sends to a new or re-linked account or replays a past event", async () => {
    const { user, input, match } = await setup();
    await prisma.match.update({ where: { id: match.id }, data: { scheduledAt: new Date(Date.now() - 30_000) } });
    await save(input);
    await sendDueFollowAlerts();
    expect(await followInbox(user.id)).toEqual([]);
    await linkDiscordAccount(prisma, user.id, { discordId: "90012345678901", discordName: "Other" });
    const rule = await prisma.followRule.findFirstOrThrow();
    expect(rule.discordId).toBeNull();
    await linkDiscordAccount(prisma, user.id, { discordId: id, discordName: "Original" });
    expect((await prisma.followRule.findFirstOrThrow()).discordId).toBeNull();
    await save({ ...input, revision: rule.revision });
    await unlinkDiscordAccount(prisma, user.id);
    expect((await prisma.followRule.findFirstOrThrow()).discordId).toBeNull();
    expect(sent()).toHaveLength(0);
  });

  it("honors a cancellation while opening Discord and avoids duplicate cast reminders", async () => {
    const { user, match, input, scheduledAt } = await setup();
    await save(input);
    at(scheduledAt);
    await prisma.castInterest.create({ data: { matchId: match.id, userId: user.id, reminderDiscordId: id } });
    await sendDueFollowAlerts();
    expect(network).not.toHaveBeenCalled();
    await prisma.castInterest.deleteMany({ where: { matchId: match.id } });
    network.mockImplementationOnce(async () => {
      await muteFollowMessages(input.viewerId);
      return Response.json({ id: "345678" });
    });
    await sendDueFollowAlerts();
    expect(network).toHaveBeenCalledTimes(1);
    expect(sent()).toHaveLength(0);
  });
});
