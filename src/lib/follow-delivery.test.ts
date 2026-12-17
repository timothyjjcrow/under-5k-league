import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextFollowAlertAt, sendDueFollowAlerts } from "./follow-delivery";
import type { DirectMessageResult } from "./discord-roles";
import type { FollowCategory, FollowEvent } from "./follow-types";

const mock = vi.hoisted(() => ({
  enabled: vi.fn(), follows: vi.fn(), user: vi.fn(), users: vi.fn(), match: vi.fn(), clip: vi.fn(),
  discover: vi.fn(), valid: vi.fn(), send: vi.fn(), create: vi.fn(), update: vi.fn(), get: vi.fn(), set: vi.fn(),
}));
vi.mock("./cast-reminders", () => ({ castRemindersEnabled: mock.enabled }));
vi.mock("./discord-roles", () => ({ sendDirectMessage: mock.send }));
vi.mock("./site-url", () => ({ resolveSiteUrl: () => "https://league.test" }));
vi.mock("./settings", () => ({ getSetting: mock.get, setSetting: mock.set }));
vi.mock("./follow-events", () => ({ loadFollowEvents: mock.discover, stillValidFollowEvent: mock.valid }));
vi.mock("./prisma", () => ({
  prisma: {
    followRule: { findMany: mock.follows },
    user: { findMany: mock.users, findFirst: mock.user },
    match: { findFirst: mock.match }, highlight: { findFirst: mock.clip },
    followReceipt: { create: mock.create, updateMany: mock.update },
  },
}));

const now = Date.parse("2026-12-19T01:00:00Z");
const discordId = "27654321987654321";
const minute = 60_000;
type Receipt = { readAt?: Date; attemptedAt?: Date; outcome?: DirectMessageResult };
const ledger = new Map<string, Receipt>();
const message = (category: FollowCategory): FollowEvent => ({
  at: now - minute, key: category + "-1", category, matchId: "m", href: "/matches/m",
  title: "Home 2–0 Away", safeTitle: "@everyone\n[Home](https://bogus.test) vs Away",
  targets: [{ kind: "team", subjectId: "team1" }, { kind: "player", subjectId: "p1" }],
});
const rule = {
  id: "r1", userId: "user1", discordId, updatedAt: new Date(now - 120 * minute),
  categories: "start,result,live,record,highlight", label: "Home", kind: "team", subjectId: "team1",
  revision: "v1", hideScores: false,
};
const team = { id: "user1", discordId, followRules: [rule] };
const second = { ...rule, id: "r2", kind: "player", subjectId: "p1", revision: "v2", hideScores: true };
const user = { ...team, followRules: [rule, second] };
const discovery = (events: FollowEvent[]) => mock.discover.mockImplementation(
  async (_now, _since, requested: FollowCategory[]) => events.filter(e => requested.includes(e.category)),
);
const confirm = async (_id: string, _text: string, options: { stillWanted: () => Promise<boolean> }) =>
  await options.stillWanted() ? "ok" : "canceled";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  vi.resetAllMocks();
  ledger.clear();
  mock.enabled.mockReturnValue(true);
  mock.follows.mockResolvedValue([{ ...rule, user: { discordId } }]);
  mock.users.mockResolvedValue([user]);
  mock.user.mockResolvedValue(user);
  mock.match.mockResolvedValue({ id: "m", scheduledAt: new Date(now - minute) });
  mock.clip.mockResolvedValue({ id: "clip" });
  mock.valid.mockResolvedValue(true);
  mock.send.mockImplementation(confirm);
  mock.get.mockResolvedValue(null);
  mock.create.mockImplementation(async ({ data }) => {
    const key = data.userId + data.eventKey;
    if (ledger.has(key)) throw { code: "P2002" };
    ledger.set(key, { attemptedAt: data.attemptedAt });
  });
  mock.update.mockImplementation(async ({ where, data }) => {
    const row = ledger.get(where.userId + where.eventKey);
    if (!row || (row.attemptedAt?.getTime() ?? null) !== (where.attemptedAt?.getTime() ?? null)) return { count: 0 };
    Object.assign(row, data);
    return { count: 1 };
  });
  discovery([message("result")]);
});

afterEach(() => { vi.useRealTimers(); });

describe("follow notification preflight", () => {
  it("does no work if disabled or too late and ignores disconnected subscribers", async () => {
    await sendDueFollowAlerts({ deadlineMs: now + 900 });
    await sendDueFollowAlerts({ signal: AbortSignal.abort() });
    mock.enabled.mockReturnValue(false);
    await sendDueFollowAlerts();
    expect(await nextFollowAlertAt(now)).toBeNull();
    expect(mock.follows).not.toHaveBeenCalled();
    mock.enabled.mockReturnValue(true);
    mock.follows.mockResolvedValue([{ ...rule, user: { discordId: "changed" } }]);
    await sendDueFollowAlerts();
    expect(await nextFollowAlertAt(now)).toBeNull();
    expect(mock.match).not.toHaveBeenCalled();
    expect(mock.discover).not.toHaveBeenCalled();
  });

  it("wakes for an upcoming watched kickoff or recent completed and approved events without scanning games", async () => {
    mock.match.mockImplementation(async ({ where }) => where.scheduledAt ? { scheduledAt: new Date(now + minute) } : null);
    mock.clip.mockResolvedValue(null);
    expect(await nextFollowAlertAt(now)).toBe(now + minute);
    expect(mock.match.mock.calls[0][0].where.OR).toContainEqual({ homeTeamId: { in: ["team1"] } });
    mock.clip.mockResolvedValue({ id: "clip" });
    expect(await nextFollowAlertAt(now)).toBe(now);
    mock.clip.mockResolvedValue(null);
    mock.match.mockImplementation(async ({ where }) => where.completedAt ? { id: "m" } : null);
    expect(await nextFollowAlertAt(now)).toBe(now);
    expect(mock.discover).not.toHaveBeenCalled();
  });

  it("checkpoints only completed scans, keeps a short overlap and never shortens Twitch verification", async () => {
    mock.get.mockResolvedValue(new Date(now - minute).toISOString());
    await sendDueFollowAlerts();
    expect(mock.discover).toHaveBeenCalledWith(now, now - minute - 10_000, ["start", "result", "record", "highlight"]);
    expect(mock.discover).toHaveBeenCalledWith(now, now - 20 * minute, ["live"]);
    expect(mock.set).toHaveBeenCalledWith("followAlertsScanAt", new Date(now).toISOString());
  });
});

describe("follow alert delivery", () => {
  it("sends once for overlapping follows and concurrent workers, preserving an existing read receipt", async () => {
    const readAt = new Date(now - 1);
    ledger.set("user1result-1", { readAt });
    await Promise.all(Array.from({ length: 4 }, () => sendDueFollowAlerts()));
    expect(mock.send).toHaveBeenCalledTimes(1);
    const [recipient, content] = mock.send.mock.calls[0];
    expect(recipient).toBe(discordId);
    expect(content).toContain("\\@everyone");
    expect(content).not.toContain("2–0");
    expect(content).not.toContain("https://bogus");
    expect(content).toContain("<https://league.test/matches/m>");
    expect(content).toContain("<https://league.test/me/following>");
    expect(content).not.toContain(discordId);
    expect(ledger.get("user1result-1")).toEqual({ readAt, attemptedAt: new Date(now), outcome: "ok" });
  });

  it("leaves kickoff to an existing cast reminder and rechecks that condition before posting", async () => {
    discovery([message("start")]);
    await sendDueFollowAlerts();
    for (const find of [mock.users, mock.user]) {
      expect(find.mock.calls[0][0].where.castInterests).toEqual({
        none: { matchId: "m", OR: [{ attemptedAt: { not: null } }, { reminderDiscordId: { not: null } }] },
      });
    }
  });

  it("leaves live delivery to a pending or claimed series alert", async () => {
    discovery([message("live")]);
    await sendDueFollowAlerts();
    for (const find of [mock.users, mock.user]) {
      expect(find.mock.calls[0][0].where.castInterests).toEqual({
        none: { matchId: "m", OR: [{ liveAttemptedAt: { not: null } }, { liveDiscordId: { not: null } }] },
      });
    }
  });

  it("declines missing identity, new follows, stale events and external targets", async () => {
    mock.users.mockResolvedValue([
      { ...team, discordId: "someone-else" },
      { ...team, followRules: [{ ...rule, updatedAt: new Date(now) }] },
      { ...team, followRules: [{ ...rule, discordId: null }] },
    ]);
    discovery([message("result")]);
    await sendDueFollowAlerts();
    mock.users.mockResolvedValue([team]);
    discovery([
      { ...message("live"), at: now - 20 * minute },
      { ...message("start"), at: now + 1 },
      { ...message("result"), at: now - 60 * minute },
      { ...message("highlight"), href: "//external.test" },
    ]);
    await sendDueFollowAlerts();
    expect(mock.send).not.toHaveBeenCalled();
    expect(ledger.size).toBe(0);
  });

  it.each(["relinked", "muted", "replaced", "hidden", "expired", "removed", "timeout", "stopped"])(
    "cancels a %s delivery between opening the channel and posting", async change => {
      mock.users.mockResolvedValue([team]);
      mock.user.mockResolvedValue(team);
      const controller = new AbortController();
      mock.send.mockImplementation(async (...args: Parameters<typeof confirm>) => {
        if (change === "relinked") mock.user.mockResolvedValue(null);
        if (change === "muted") mock.user.mockResolvedValue({ followRules: [] });
        if (change === "replaced") mock.user.mockResolvedValue({ followRules: [{ ...rule, revision: "changed" }] });
        if (change === "hidden") mock.user.mockResolvedValue(user);
        if (change === "expired") vi.setSystemTime(now + 60 * minute);
        if (change === "removed") mock.valid.mockResolvedValue(false);
        if (change === "timeout") vi.setSystemTime(now + 6000);
        if (change === "stopped") controller.abort();
        return confirm(...args);
      });
      await sendDueFollowAlerts({ signal: controller.signal });
      expect(ledger.get("user1result-1")?.outcome).toBe("canceled");
      if (change === "relinked") expect(mock.user.mock.calls[0][0].where.discordId).toBe(discordId);
    },
  );

  it("limits the whole batch, lets other subscribers continue after closed DMs and never advances over pending work", async () => {
    discovery(Array.from({ length: 20 }, (_, i) => ({ ...message("highlight"), key: "clip" + i })));
    mock.send.mockResolvedValueOnce("closed");
    await sendDueFollowAlerts();
    expect(mock.send).toHaveBeenCalledTimes(16);
    expect(ledger.get("user1clip0")?.outcome).toBe("closed");
    expect(mock.set).not.toHaveBeenCalled();
    await sendDueFollowAlerts();
    expect(mock.send).toHaveBeenCalledTimes(20);
    expect(mock.set).toHaveBeenCalledTimes(1);
  });

  it("pages past old identities, includes site-only spoiler preferences and resumes with the next subscriber", async () => {
    const outdated = Array.from({ length: 32 }, (_, i) => ({ ...team, id: "old" + i, discordId: "different" }));
    mock.users.mockResolvedValueOnce(outdated).mockResolvedValueOnce([
      { ...team, followRules: [rule, { ...second, discordId: null }] },
    ]);
    await sendDueFollowAlerts();
    expect(mock.users.mock.calls[1][0].where.id.gt).toBe("old31");
    expect(mock.send).toHaveBeenCalledTimes(1);
    expect(mock.send.mock.calls[0][1]).not.toContain("2–0");
    expect(ledger.get("user1result-1")?.outcome).toBe("ok");
  });

  it("sends the actual score only when every matched rule permits it", async () => {
    mock.users.mockResolvedValue([team]);
    mock.user.mockResolvedValue(team);
    await sendDueFollowAlerts();
    expect(mock.send.mock.calls[0][1]).toContain("Home 2–0 Away");
    expect(ledger.get("user1result-1")?.outcome).toBe("ok");
  });

  it("records ambiguous transport failures as final without saving an error message", async () => {
    mock.send.mockRejectedValueOnce(new Error("provider secret"));
    await sendDueFollowAlerts();
    expect(mock.set).not.toHaveBeenCalled();
    await sendDueFollowAlerts();
    expect(mock.send).toHaveBeenCalledTimes(1);
    expect(ledger.get("user1result-1")).toEqual({ attemptedAt: new Date(now), outcome: "failed" });
  });
});
