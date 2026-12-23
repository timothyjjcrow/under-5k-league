import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkinNudgeAnnouncementGroup } from "./availability";
import {
  captainNotice,
  checkinAudienceKey,
  matchTimeNoticeKey,
  readyCheckNoticeKey,
  remainingCheckins,
  rsvpNoticeKey,
  standinBookingNoticeKey,
  standinOfferNoticeKey,
  standinRemovalNoticeKey,
  standinRequestNoticeKey,
} from "./captain-notices";
import { currentCaptainPost } from "./captain-notice-delivery";
import { deliverLeagueAnnouncements, recentCaptainMentions } from "./league-announcement-outbox";
import { sendStandinOfferPost } from "./standin-offer-post";
import { checkinNudgeToast } from "./checkin-nudge-service";

const db = vi.hoisted(() => ({
  leagueAnnouncement: { findMany: vi.fn(), updateMany: vi.fn(), count: vi.fn() },
  match: { findUnique: vi.fn(), findFirst: vi.fn() },
  matchAvailability: { findMany: vi.fn() },
  rescheduleRequest: { findUnique: vi.fn() },
  standinRequest: { findUnique: vi.fn() },
  standinAssignment: { findUnique: vi.fn() },
  scrim: { findUnique: vi.fn() },
  team: { findMany: vi.fn() },
  user: { findMany: vi.fn(), findUnique: vi.fn() },
  season: { findMany: vi.fn() },
  setting: { findUnique: vi.fn(), deleteMany: vi.fn() },
  $executeRaw: vi.fn(),
}));
const stubs = vi.hoisted(() => ({ side: vi.fn(), need: vi.fn(), send: vi.fn() }));
vi.mock("./prisma", () => ({ prisma: db }));
vi.mock("./availability-service", () => ({ loadSidePlayerIds: stubs.side }));
vi.mock("./standin-offer-service", () => ({ loadStandinNeed: stubs.need }));
vi.mock("./playoff-rounds", () => ({ roundLabelsForPost: async () => new Map() }));
vi.mock("./discord", async (original) => ({
  ...await original<typeof import("./discord")>(),
  sendDiscordMessage: stubs.send,
}));

const now = new Date("2026-12-07T20:10:00Z");
const one = "111111111111111111";
const two = "222222222222222222";
const three = "333333333333333333";
const season = { id: "s", isActive: true, status: "REGULAR_SEASON" };
const match = {
  id: "m", seasonId: "s", week: 2, phase: "REGULAR", status: "SCHEDULED",
  scheduledAt: new Date("2026-12-08T20:10:00Z"), scheduleRevision: 3,
  homeTeamId: "h", awayTeamId: "a",
  homeTeam: { name: "Home", captainId: "c", withdrawn: false },
  awayTeam: { name: "Away", captainId: "other", withdrawn: false },
  season,
};
const checkinKey = (ids: string[]) => checkinNudgeAnnouncementGroup("m") +
  checkinAudienceKey("h", "c", 3, ids, now.getTime());
const nudge = checkinKey(["answered", "waiting", "covered", "relinked"]);
const offer = standinOfferNoticeKey("m", "h", 3, "c", "sam", now.getTime());
const post = { content: "original", mentions: { users: [one, two] } };
const refresh = (key: string) => currentCaptainPost(captainNotice(key)!, post, now.getTime());

beforeEach(() => {
  vi.resetAllMocks();
  db.season.findMany.mockResolvedValue([season]);
  db.match.findUnique.mockResolvedValue(match);
  db.matchAvailability.findMany.mockResolvedValue([]);
  db.user.findUnique.mockResolvedValue({ name: "Captain" });
  db.user.findMany.mockResolvedValue([{ id: "waiting", name: "Wait", discordId: two }]);
  stubs.side.mockResolvedValue(new Set(["c", "waiting"]));
});

describe("captain notification audience", () => {
  it("keeps keys compact and deterministic without contacts and preserves old one-off keys", () => {
    for (const n of [5, 8, 10, 32]) {
      const ids = Array.from({ length: n }, (_, i) => "user-" + i);
      const key = checkinKey(ids);
      expect(key).toEqual(checkinKey([...ids].reverse()));
      expect(key.length + 24).toBeLessThanOrEqual(190); // 25-char match cuid
      expect(key).not.toContain("user-");
      const notice = captainNotice(key);
      if (notice?.kind !== "checkin-nudge") throw new Error("missing audience");
      expect(remainingCheckins(ids, notice.list)).toEqual(ids);
      if (n === 32) expect(remainingCheckins(ids.slice(1), notice.list)).toEqual([]);
    }
    expect(captainNotice("checkin-nudge:m:legacy-uuid")).toBeNull();
    expect(checkinNudgeToast(10, 8)).not.toContain("haven't linked");
  });

  it("rebuilds both names and mentions from the original unanswered players still on this side", async () => {
    stubs.side.mockResolvedValue(new Set(["c", "waiting", "answered", "new", "relinked"]));
    db.matchAvailability.findMany.mockResolvedValue([{ userId: "answered", status: "OUT" }]);
    db.user.findMany.mockResolvedValue([
      { id: "waiting", name: "Wait", discordId: two },
      { id: "relinked", name: "Relink", discordId: three },
    ]);
    const updated = await refresh(nudge);
    expect(db.user.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: { in: ["waiting", "relinked"] } },
    }));
    expect(updated?.mentions).toEqual({ users: [two] });
    expect(updated?.content).toContain(two);
    expect(updated?.content).toContain("Relink");
    expect(updated?.content).not.toContain(three);
    expect(updated?.content).not.toContain("original");
  });

  it("drops a nudge when everyone answered, a newer nudge won or the captain changed", async () => {
    db.matchAvailability.findMany.mockResolvedValueOnce([{ userId: "waiting", status: "IN" }]);
    expect(await refresh(nudge)).toBeNull();
    db.setting.findUnique.mockResolvedValueOnce({ value: new Date(now.getTime() + 1).toISOString() });
    expect(await refresh(nudge)).toBeNull();
    db.match.findUnique.mockResolvedValueOnce({ ...match, homeTeam: { captainId: "replacement" } });
    expect(await refresh(nudge)).toBeNull();
  });

  it("drops reversed, covered, retimed and superseded OUT alerts, but keeps the latest answer", async () => {
    const claim = {
      matchId: "m", teamId: "h", revision: 3, userId: "waiting", nowMs: now.getTime(), released: null,
    };
    const out = rsvpNoticeKey({ ...claim, status: "OUT" });
    const back = rsvpNoticeKey({ ...claim, status: "IN" });
    const current = { ...match, availability: [{ status: "OUT" }], standinRequests: [] };
    db.match.findUnique.mockResolvedValue(current);
    db.setting.findUnique.mockResolvedValue({ value: now.toISOString() });
    expect((await refresh(out))?.mentions).toEqual({ users: [two] });
    expect(await refresh(back)).toBeNull();
    db.match.findUnique.mockResolvedValueOnce({ ...current, scheduleRevision: 4 });
    expect(await refresh(out)).toBeNull();
    db.setting.findUnique.mockResolvedValueOnce({ value: new Date(now.getTime() + 5).toISOString() });
    expect(await refresh(out)).toBeNull();
    stubs.side.mockResolvedValueOnce(new Set(["c", "new-cover"]));
    expect(await refresh(out)).toBeNull();
    db.match.findUnique.mockResolvedValue({ ...current, availability: [{ status: "IN" }] });
    expect(await refresh(out)).toBeNull();
    expect((await refresh(back))?.mentions).toEqual({ users: [two] });
  });

  it("checks the exact returned standin seat before announcing it as open", async () => {
    const release = rsvpNoticeKey({
      matchId: "m", teamId: "h", revision: 3, userId: "sub", status: "OUT",
      nowMs: now.getTime(), released: { replacingUserId: "player" },
    });
    db.setting.findUnique.mockResolvedValue({ value: now.toISOString() });
    db.match.findUnique.mockResolvedValue({ ...match, standins: [] });
    stubs.need.mockResolvedValueOnce({ openSeats: [{ player: { userId: "player" } }] });
    expect((await refresh(release))?.mentions).toEqual({ users: [two] });
    stubs.need.mockResolvedValueOnce({ openSeats: [{ player: { userId: "other" } }, { player: null }] });
    expect(await refresh(release)).toBeNull();
  });

  it("keeps active proposals, bookings and needs, drops obsolete notifications", async () => {
    db.rescheduleRequest.findUnique.mockResolvedValueOnce({ status: "PENDING", match });
    expect((await refresh(readyCheckNoticeKey("r")))?.mentions).toEqual({ users: [two] });
    expect(await refresh(matchTimeNoticeKey("m", 2))).toBeNull();
    db.standinRequest.findUnique.mockResolvedValueOnce({ status: "APPROVED", teamId: "h", match });
    expect(await refresh(standinRequestNoticeKey("r", "other", 3))).toBeNull();
    const booking = standinBookingNoticeKey("assign", 3);
    db.standinAssignment.findUnique.mockResolvedValueOnce({ match, teamId: "h", standinUserId: "sam" });
    expect(await refresh(booking)).toBeTruthy();
    expect(await refresh(booking)).toBeNull();
    db.match.findFirst.mockResolvedValueOnce(null);
    expect(await refresh(standinRemovalNoticeKey({
      matchId: "m", teamId: "h", standinUserId: "sam", id: "assign",
    }))).toBeNull();
    stubs.need.mockResolvedValueOnce({ captainId: "c", scheduleRevision: 3, offerUserIds: ["sam"] });
    expect(await refresh(offer)).toBeTruthy();
    stubs.need.mockResolvedValueOnce({ captainId: "c", scheduleRevision: 3, offerUserIds: ["other"] });
    expect(await refresh(offer)).toBeNull();
  });

  it("limits the weekly quiet list to mentions on this kickoff, without expanding invalid allowlists", async () => {
    db.leagueAnnouncement.findMany.mockResolvedValue([
      { dedupeKey: nudge, mentions: JSON.stringify({ users: [two, "oops"] }) },
      { dedupeKey: nudge, mentions: "broken" },
      { dedupeKey: matchTimeNoticeKey("m", 3), mentions: JSON.stringify({ users: [one] }) },
    ]);
    expect((await recentCaptainMentions([match], now.getTime())).get("m")).toEqual(new Set([two, one]));
    expect(db.leagueAnnouncement.findMany.mock.calls[0][0].where).toMatchObject({
      OR: [
        { dedupeKey: matchTimeNoticeKey("m", 3) },
        { dedupeKey: { startsWith: "checkin-nudge:m:v1:3:" } },
      ],
      AND: { OR: [
        { status: "SENT", sentAt: { gte: new Date("2026-12-07T17:10:00Z") } },
        { status: { in: ["PENDING", "SENDING"] } },
      ] },
    });
  });

  it("keeps open offers only for active captains without a booking and claimed slots only for the host", async () => {
    const slot = {
      season, seasonId: season.id, scheduledAt: match.scheduledAt,
      hostTeam: match.homeTeam, hostTeamId: "h", opponentTeam: null, status: "OPEN",
    };
    const claimed = { ...slot, opponentTeam: match.awayTeam, status: "SCHEDULED" };
    db.scrim.findUnique.mockResolvedValueOnce(slot).mockResolvedValue(claimed);
    db.team.findMany.mockResolvedValue([{ captainId: "available" }]);
    expect((await refresh("scrim-posted:s1"))?.mentions).toEqual({ users: [two] });
    const where = db.team.findMany.mock.calls[0][0].where;
    const scheduledAt = {
      gte: new Date("2026-12-08T16:10:00Z"), lte: new Date("2026-12-09T00:10:00Z"),
    };
    expect(where).toMatchObject({ seasonId: "s", id: { not: "h" }, withdrawn: false });
    for (const relation of ["homeMatches", "awayMatches"]) {
      expect(where[relation]).toEqual({ none: { scheduledAt, status: { not: "COMPLETED" } } });
    }
    for (const relation of ["hostedScrims", "opponentScrims"]) {
      expect(where[relation]).toEqual({ none: { scheduledAt, status: { in: ["SCHEDULED", "LIVE"] } } });
    }
    expect(db.user.findMany.mock.calls[0][0].where.id.in).toEqual(["available"]);
    expect(await refresh("scrim-posted:s1")).toBeNull();
    db.user.findMany.mockResolvedValue([{ discordId: one }]);
    expect((await refresh("scrim-claimed:s1"))?.mentions).toEqual({ users: [one] });
    expect(db.user.findMany.mock.calls.at(-1)?.[0].where.id.in).toEqual(["c"]);
    db.scrim.findUnique.mockResolvedValueOnce({ ...claimed, status: "CANCELLED" });
    expect(await refresh("scrim-claimed:s1")).toBeNull();
  });
});

describe("queue delivery", () => {
  async function deliver(dedupeKey: string) {
    db.leagueAnnouncement.findMany.mockResolvedValueOnce([{
      id: "event", dedupeKey, markerKey: null, markerEventId: null, content: post.content,
      mentions: JSON.stringify(post.mentions), attempts: 0, createdAt: now,
    }]).mockResolvedValue([]);
    db.leagueAnnouncement.count.mockResolvedValue(0);
    db.leagueAnnouncement.updateMany.mockResolvedValue({ count: 1 });
    const send = vi.fn(async () => true);
    await deliverLeagueAnnouncements({ now, send });
    return { send, saved: db.leagueAnnouncement.updateMany.mock.calls.at(-1)?.[0].data };
  }

  it("records the reduced audience actually sent", async () => {
    const { send, saved } = await deliver(nudge);
    expect(send).toHaveBeenCalledWith(expect.stringContaining(two), { users: [two] });
    expect(saved).toMatchObject({ status: "SENT", mentions: JSON.stringify({ users: [two] }) });
  });

  it("cancels a withdrawn proposal, but retries when a read fails", async () => {
    db.rescheduleRequest.findUnique.mockResolvedValueOnce({ status: "CANCELLED", match });
    const stale = await deliver(readyCheckNoticeKey("r"));
    expect(stale.send).not.toHaveBeenCalled();
    expect(stale.saved).toMatchObject({ status: "CANCELLED", lastErrorCode: "STALE_SOURCE" });
    stubs.need.mockRejectedValueOnce(new Error("offline"));
    const failed = await deliver(offer);
    expect(failed.send).not.toHaveBeenCalled();
    expect(failed.saved).toMatchObject({ status: "PENDING", lastErrorCode: "SOURCE_CHECK_FAILED" });
  });

  it("gives back only the claim for an offer that never reached the queue", async () => {
    db.$executeRaw.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    stubs.send.mockResolvedValue(false);
    const result = {
      ok: true as const, message: "Saved", post: {
        matchId: "m", teamId: "h", scheduleRevision: 3, captainId: "c", volunteerId: "sam",
        announcement: "Offer", mentions: { users: [one] }, throttleKey: "key",
      },
    };
    await sendStandinOfferPost(result);
    await sendStandinOfferPost(result);
    expect(stubs.send).toHaveBeenCalledTimes(1);
    expect(db.setting.deleteMany).toHaveBeenCalledTimes(1);
    expect(db.setting.deleteMany).toHaveBeenCalledWith({
      where: { key: "key", value: db.$executeRaw.mock.calls[0][2] },
    });
  });
});
