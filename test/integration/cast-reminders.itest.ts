import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadAutomationGateSnapshot } from "@/lib/automation-gate";
import { nextCastReminderAt, sendDueCastReminders } from "@/lib/cast-reminders";
import { prisma } from "@/lib/prisma";
import { runResultSync } from "@/lib/result-sync-service";
import { makeSeason, makeTeam, makeUser, raceN } from "./factories";

const api = "https://reminder-api.example.test";
const site = "https://league.example.test";
const recipient = "70100000000000001";
const now = Date.parse("2026-12-15T21:00:00.000Z");
const minute = 60_000;
const network = vi.fn<typeof fetch>();
const opened = () => network.mock.calls.filter(([url]) => url === api + "/users/@me/channels");
const messages = () => network.mock.calls.filter(([url]) => url === api + "/channels/4567890/messages");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  vi.stubEnv("DISCORD_API_BASE", api);
  vi.stubEnv("DISCORD_BOT_TOKEN", "mock");
  vi.stubEnv("DISCORD_GUILD_ID", "1234567890");
  vi.stubEnv("DISCORD_WEBHOOK_URL", "");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", site);
  vi.stubEnv("LEAGUE_DEPLOY_ENV", "production");
  vi.stubEnv("VERCEL_ENV", "");
  vi.stubGlobal("fetch", network);
  network.mockReset().mockImplementation(async (url) => {
    if (url === api + "/users/@me/channels") return Response.json({ id: "4567890" });
    if (url === api + "/channels/4567890/messages") return Response.json({ id: "111111" });
    return new Response(null, { status: 404 });
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function fixture(start = now) {
  const season = await makeSeason({ status: "REGULAR_SEASON" });
  const home = await makeTeam(season.id, "Home @everyone", 1);
  const away = await makeTeam(season.id, "Away", 2);
  const match = await prisma.match.create({
    data: { seasonId: season.id, homeTeamId: home.id, awayTeamId: away.id, week: 1, scheduledAt: new Date(start) },
  });
  const user = await makeUser("Fan");
  await prisma.user.update({ where: { id: user.id }, data: { discordId: recipient } });
  const id = { matchId: match.id, userId: user.id };
  await prisma.castInterest.create({ data: { ...id, reminderDiscordId: recipient } });
  const where = { matchId_userId: id };
  return { match, user, where, read: () => prisma.castInterest.findUniqueOrThrow({ where }) };
}

describe("private match reminders", () => {
  it("follows a reschedule on a quiet night and runs from the existing worker with no live coverage", async () => {
    const { match } = await fixture(now + 5 * minute);
    await prisma.automationRunState.create({
      data: { key: "league-maintenance", lastStatus: "SUCCEEDED", lastFinishedAt: new Date(now) },
    });
    expect(await loadAutomationGateSnapshot(now)).toMatchObject({ nextWakeAtMs: now + 5 * minute, reason: "REMINDER" });
    const start = now + 10 * minute;
    await prisma.match.update({ where: { id: match.id }, data: { scheduledAt: new Date(start) } });
    expect(await nextCastReminderAt(now)).toBe(start);
    vi.setSystemTime(start - 1);
    await sendDueCastReminders();
    expect(opened()).toHaveLength(0);
    vi.setSystemTime(start);
    await runResultSync();
    expect(messages()).toHaveLength(1);
    expect(await nextCastReminderAt(start)).toBeNull();
  });

  it("claims only one delivery across workers, never pings and omits private identities", async () => {
    const { match, read } = await fixture();
    await raceN(4, () => sendDueCastReminders());
    expect(opened()).toHaveLength(1);
    expect(JSON.parse(String(opened()[0][1]?.body))).toEqual({ recipient_id: recipient });
    expect(messages()).toHaveLength(1);
    const msg = JSON.parse(String(messages()[0][1]?.body));
    expect(msg.allowed_mentions).toEqual({ parse: [] });
    expect(msg.content).toContain("Home \\@everyone vs Away");
    expect(msg.content).toContain(`<${site}/matches/${match.id}#streams>`);
    expect(msg.content).toContain("verified by Twitch");
    expect(msg.content).not.toContain(recipient);
    expect(await read()).toMatchObject({ attemptedAt: new Date(now), reminderDiscordId: null });
  });

  it.each(["unlinked", "relinked", "mute", "withdraw", "finished", "rescheduled", "expired"] as const)(
    "rechecks a %s reminder after the DM channel opens", async (change) => {
      const { user, match, where } = await fixture();
      network.mockImplementationOnce(async () => {
        if (change === "unlinked" || change === "relinked") {
          await prisma.user.update({ where: { id: user.id },
            data: { discordId: change === "unlinked" ? null : "70100000000000002" } });
        } else if (change === "mute") {
          await prisma.castInterest.update({ where, data: { reminderDiscordId: null } });
        } else if (change === "withdraw") {
          await prisma.castInterest.delete({ where });
        } else if (change === "expired") {
          vi.setSystemTime(now + 20 * minute);
        } else {
          await prisma.match.update({ where: { id: match.id },
            data: change === "finished" ? { status: "COMPLETED" } : { scheduledAt: new Date(now + minute) } });
        }
        return Response.json({ id: "4567890" });
      });
      await sendDueCastReminders();
      expect(opened()).toHaveLength(1);
      expect(messages()).toHaveLength(0);
      if (change === "rescheduled") {
        expect(await nextCastReminderAt(now)).toBe(now + minute);
        vi.setSystemTime(now + minute);
        await sendDueCastReminders();
        expect(messages()).toHaveLength(1);
      }
    },
  );

  it("skips closed windows, changed links and fixtures no longer eligible", async () => {
    const { match, where, user, read } = await fixture(now - 20 * minute);
    const key = { id: match.id };
    expect(await nextCastReminderAt(now)).toBeNull();
    await sendDueCastReminders();
    for (const data of [
      { scheduledAt: new Date(now), status: "COMPLETED" },
      { status: "SCHEDULED", forfeit: true },
      { forfeit: false, phase: "FINAL" },
      { phase: "REGULAR", scheduledAt: null },
    ]) {
      await prisma.match.update({ where: key, data });
      expect(await nextCastReminderAt(now)).toBeNull();
      await sendDueCastReminders();
    }
    await prisma.match.update({ where: key, data: { scheduledAt: new Date(now) } });
    await prisma.season.update({ where: { id: match.seasonId }, data: { isActive: false } });
    await sendDueCastReminders();
    await prisma.season.update({ where: { id: match.seasonId }, data: { isActive: true } });
    await prisma.user.update({ where: { id: user.id }, data: { discordId: "70100000000000002" } });
    await sendDueCastReminders();
    await prisma.castInterest.update({ where, data: { reminderDiscordId: null } });
    await sendDueCastReminders();
    expect(await read()).toMatchObject({ attemptedAt: null });
    expect(network).not.toHaveBeenCalled();
  });

  it("skips disabled transports and short or aborted runs without spending the opt-in", async () => {
    const { read } = await fixture(now - 20 * minute + 1);
    for (const [key, override] of [
      ["DISCORD_BOT_TOKEN", ""], ["DISCORD_GUILD_ID", ""], ["VERCEL_ENV", "preview"],
      ["LEAGUE_DEPLOY_ENV", "staging"], ["NEXT_PUBLIC_SITE_URL", "http://localhost:3000"],
    ]) {
      const value = process.env[key];
      vi.stubEnv(key, override);
      expect(await nextCastReminderAt(now)).toBeNull();
      await sendDueCastReminders();
      vi.stubEnv(key, value);
    }
    await sendDueCastReminders({ signal: AbortSignal.abort() });
    await sendDueCastReminders({ deadlineMs: now + 1 });
    expect(network).not.toHaveBeenCalled();
    expect((await read()).attemptedAt).toBeNull();
    await sendDueCastReminders();
    expect(messages()).toHaveLength(1);
  });

  it("does not repeat an uncertain POST", async () => {
    await fixture();
    network.mockResolvedValueOnce(Response.json({ id: "4567890" })).mockRejectedValueOnce(new Error("timeout"));
    await sendDueCastReminders();
    await sendDueCastReminders();
    expect(messages()).toHaveLength(1);
    expect(await nextCastReminderAt(now)).toBeNull();
  });
});

describe("booked casters and verified coverage alerts", () => {
  async function arranged() {
    vi.stubEnv("TWITCH_CLIENT_ID", "test");
    vi.stubEnv("TWITCH_CLIENT_SECRET", "secret");
    const { match, user, where } = await fixture(now + 60 * minute);
    await prisma.castInterest.update({ where, data: { reminderDiscordId: null, liveDiscordId: recipient } });
    const channel = await prisma.streamChannel.create({
      data: { userId: user.id, login: "confirmed_cast", twitchUserId: "934510", displayName: "Caster", announce: false },
    });
    const plan = await prisma.castPlan.create({
      data: { matchId: match.id, channelId: channel.id, kind: "pov", openingDiscordId: recipient },
    });
    return { match, user, channel, plan, where };
  }

  it("wakes independently for sharing, sends once to the caster and does not promise a stream", async () => {
    const { match } = await arranged();
    expect(await nextCastReminderAt(now)).toEqual(now);
    await raceN(3, () => sendDueCastReminders());
    await sendDueCastReminders();
    expect(messages()).toHaveLength(1);
    const msg = JSON.parse(String(messages()[0][1]?.body));
    expect(msg.content).toContain("Sharing is open");
    expect(msg.content).toContain("/matches/" + match.id + "#streams");
    expect(await nextCastReminderAt(now)).toBeNull();
  });

  it("does not overwrite another worker’s claim on a queued caster reminder", async () => {
    const { plan, match } = await arranged();
    const second = await makeUser("Backup");
    const discordId = "70100000000000002";
    await prisma.user.update({ where: { id: second.id }, data: { discordId } });
    const channel = await prisma.streamChannel.create({
      data: { userId: second.id, login: "backup_cast", twitchUserId: "934511", displayName: "Backup" },
    });
    const key = { matchId: match.id, channelId: channel.id };
    const where = { matchId_channelId: key };
    await prisma.castPlan.create({ data: {
      ...key, kind: "pov", backup: true, openingDiscordId: discordId,
      createdAt: new Date(plan.createdAt.getTime() + 1_000),
    } });

    // Both recipients have been selected by the time the first DM opens.
    // A second pass wins the other claim before this pass reaches it.
    const claimed = new Date(now + 1);
    network.mockImplementationOnce(async () => {
      await prisma.castPlan.update({ where, data: { openingAttemptedAt: claimed } });
      return Response.json({ id: "4567890" });
    });
    await sendDueCastReminders();
    expect(await prisma.castPlan.findUniqueOrThrow({ where })).toMatchObject({
      openingAttemptedAt: claimed, openingDiscordId: discordId,
    });
    expect(opened()).toHaveLength(1);
    expect(messages()).toHaveLength(1);
  });

  it("sends one live DM for a verified series even after a switch and a restart", async () => {
    const { match, channel, where } = await arranged();
    await prisma.castPlan.deleteMany();
    const selection = { matchId: match.id, matchSelectedAt: new Date(now) };
    const select = async (on: boolean) => prisma.streamChannel.update({ where: { id: channel.id },
      data: on ? selection : { matchId: null } });
    await select(true);
    const broadcast = await prisma.liveStream.create({ data: {
      channelId: channel.id, twitchStreamId: "6743510", startedAt: new Date(now - minute),
      verifiedAt: new Date(now - 6 * minute), gameId: "29595",
    } });
    await sendDueCastReminders();
    expect(opened()).toHaveLength(0);
    await prisma.liveStream.update({ where: { id: broadcast.id }, data: { verifiedAt: new Date(now), gameId: "1000" } });
    await sendDueCastReminders();
    expect(opened()).toHaveLength(0);
    await prisma.liveStream.update({ where: { id: broadcast.id }, data: { gameId: "29595" } });
    network.mockImplementationOnce(async () => {
      await select(false);
      return Response.json({ id: "4567890" });
    });
    await sendDueCastReminders();
    expect(messages()).toHaveLength(0);
    expect(await prisma.castInterest.findUnique({ where })).toMatchObject({ liveAttemptedAt: null, liveDiscordId: recipient });
    await select(true);
    await raceN(3, () => sendDueCastReminders());
    await prisma.liveStream.create({ data: {
      channelId: channel.id, twitchStreamId: "6743511", startedAt: new Date(now), verifiedAt: new Date(now), gameId: "29595",
    } });
    await sendDueCastReminders();
    expect(messages()).toHaveLength(1);
    const msg = JSON.parse(String(messages()[0][1]?.body));
    expect(msg.content).toContain("<" + site + "/watch?match=" + match.id + ">");
    expect(msg.content).not.toContain(recipient);
    expect(await prisma.castInterest.findUnique({ where })).toMatchObject({ liveAttemptedAt: new Date(now), liveDiscordId: null });
  });
});
