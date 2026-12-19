import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inboxEvents, loadFollowEvents, stillValidFollowEvent } from "./follow-events";
import { matchingFollowRules, type FollowEvent, type FollowRow } from "./follow-types";

const db = vi.hoisted(() => ({
  match: { findMany: vi.fn() }, streamChannel: { findMany: vi.fn() },
  game: { findMany: vi.fn() }, user: { findMany: vi.fn() },
  setting: { findUnique: vi.fn() }, highlight: { findMany: vi.fn() }, loadSidePlayerIds: vi.fn(),
}));
vi.mock("./prisma", () => ({ prisma: db }));
vi.mock("./availability-service", () => ({ loadSidePlayerIds: db.loadSidePlayerIds }));

const now = Date.parse("2026-10-19T03:30:00Z");
const since = now - 15 * 60_000;
const kickoff = {
  id: "series", seasonId: "this-year", season: { isActive: true, status: "REGULAR_SEASON" },
  phase: "REGULAR", status: "SCHEDULED", scheduledAt: new Date(since), forfeit: false,
  homeTeamId: "left", homeTeam: { name: "East" }, awayTeamId: "right", awayTeam: { name: "West" },
};
const stream = { startedAt: new Date(since - 5_000), verifiedAt: new Date(now), endedAt: null, gameId: "29595" };
const channel = {
  twitchUserId: "654321", login: "newchannel", matchSelectedAt: new Date(since + 1_000),
  match: kickoff, streams: [stream],
};
function scorecard(topKills = 3) {
  return JSON.stringify(Array.from({ length: 10 }, (_, i) => ({
    userId: "player-" + i, teamId: i < 5 ? "left" : "right", isRadiant: i < 5, accountId: 300 + i,
    heroId: 1 + i, kills: i === 0 ? topKills : 2, deaths: i, assists: i,
  })));
}
const final = {
  ...kickoff, status: "COMPLETED", completedAt: new Date(now), homeScore: 2, awayScore: 1,
  games: [{ players: scorecard(18) }, { players: scorecard() }],
};
const clip = {
  id: "slug #one", title: "Win against East", updatedAt: new Date(now),
  playerId: "player-6", match: final,
};
const discover = (category: FollowEvent["category"]) => loadFollowEvents(now, since, [category]);
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("TWITCH_CLIENT_ID", "fixture-id");
  vi.stubEnv("TWITCH_CLIENT_SECRET", "fixture-secret");
  db.match.findMany.mockResolvedValue([]);
  db.streamChannel.findMany.mockResolvedValue([]);
  db.highlight.findMany.mockResolvedValue([]);
  db.setting.findUnique.mockResolvedValue(null);
  db.game.findMany.mockResolvedValue([]);
  db.user.findMany.mockResolvedValue([]);
  db.loadSidePlayerIds.mockImplementation(async (_db, _m, id: string) =>
    new Set(id === "left" ? ["member", "standin"] : ["rival"]));
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("league follow discovery", () => {
  it("links to a broadcast already underway without replaying its alert or trusting a recycled login", async () => {
    db.streamChannel.findMany.mockResolvedValue([channel]);
    const at = now - 2_000;
    const rules = [{ kind: "streamer", subjectId: channel.twitchUserId, categories: "live" }];
    const discover = () => inboxEvents(now, at, ["live"], rules);
    const current = await discover();
    expect(current.events).toEqual([]);
    expect(current.liveChannels.get(channel.twitchUserId)).toEqual({ login: channel.login, matchId: kickoff.id });
    expect(db.streamChannel.findMany).toHaveBeenCalledTimes(1);
    expect(db.loadSidePlayerIds).not.toHaveBeenCalled();
    db.streamChannel.findMany.mockResolvedValue([{ ...channel, login: "renamed" }]);
    expect((await discover()).liveChannels.get(channel.twitchUserId)).toEqual({ login: "renamed", matchId: kickoff.id });
    for (const next of [
      { ...channel, twitchUserId: "765432" },
      { ...channel, streams: [{ ...stream, endedAt: new Date(now) }] },
      { ...channel, streams: [{ ...stream, gameId: "other" }] },
      { ...channel, streams: [{ ...stream, verifiedAt: new Date(since) }] },
    ]) {
      db.streamChannel.findMany.mockResolvedValue([next]);
      expect((await discover()).liveChannels.size).toBe(0);
    }
  });

  it("skips unrelated readers and invalid windows", async () => {
    expect(await loadFollowEvents(now, since, [])).toEqual([]);
    expect(await loadFollowEvents(now, now + 1, ["result"])).toEqual([]);
    vi.stubEnv("TWITCH_CLIENT_SECRET", "");
    expect(await discover("live")).toEqual([]);
    for (const reader of [db.match, db.game, db.highlight, db.streamChannel]) {
      expect(reader.findMany).not.toHaveBeenCalled();
    }
  });

  it("skips player and game reads in a team and streamer inbox", async () => {
    db.match.findMany.mockResolvedValueOnce([kickoff]).mockResolvedValueOnce([{ ...final, games: undefined }]);
    db.streamChannel.findMany.mockResolvedValue([channel]);
    const events = await loadFollowEvents(now, since, ["live", "start", "result"], [
      { kind: "team", subjectId: "left", categories: "start,result" },
      { kind: "streamer", subjectId: channel.twitchUserId, categories: "live" },
      { kind: "player", subjectId: "player-6", categories: "highlight" },
    ]);
    expect(events.map(e => e.category)).toEqual(["result", "live", "start"]);
    expect(events[0].targets.map(t => t.subjectId)).toEqual(["left", "right"]);
    expect(events[1].targets[0].subjectId).toBe(channel.twitchUserId);
    expect(db.match.findMany.mock.calls[1][0]).toMatchObject({
      where: { OR: [{ homeTeamId: { in: ["left"] } }, { awayTeamId: { in: ["left"] } }] },
      select: { games: false },
    });
    expect(db.loadSidePlayerIds).not.toHaveBeenCalled();
    expect(db.game.findMany).not.toHaveBeenCalled();
  });

  it("includes only eligible kickoffs, dedupes roster reads, and changes identity on a new time", async () => {
    db.match.findMany.mockResolvedValue([
      kickoff, final, { ...kickoff, scheduledAt: null }, { ...kickoff, scheduledAt: new Date(since - 1) },
      { ...kickoff, scheduledAt: new Date(now + 1) }, { ...kickoff, forfeit: true },
      { ...kickoff, phase: "PLAYOFF" }, { ...kickoff, season: { ...kickoff.season, isActive: false } },
    ]);
    db.streamChannel.findMany.mockResolvedValue([channel]);
    const events = await loadFollowEvents(now, since, ["start", "live"]);
    expect(events.map(e => e.category)).toEqual(["live", "start"]);
    const [live, start] = events;
    expect(start.at).toBe(since);
    expect(start.targets.map(t => t.subjectId)).toEqual(["left", "right", "member", "standin", "rival"]);
    expect(live.targets).toContainEqual({ kind: "player", subjectId: "standin" });
    expect(db.loadSidePlayerIds).toHaveBeenCalledTimes(2);
    db.match.findMany.mockResolvedValue([{ ...kickoff, scheduledAt: new Date(now) }]);
    expect((await discover("start"))[0].key).not.toBe(start.key);
    expect(await stillValidFollowEvent(start, now)).toBe(false);
  });

  it("requires a public fresh Dota selection and ignores verification heartbeats for timing", async () => {
    db.streamChannel.findMany.mockResolvedValue([
      channel, { ...channel, matchSelectedAt: null }, { ...channel, match: final },
      { ...channel, matchSelectedAt: new Date(since - 1) }, { ...channel, login: "bad/link" },
      ...[{ gameId: "1" }, { endedAt: new Date(now) }, { verifiedAt: null },
        { verifiedAt: new Date(now - 5 * 60_000) }].map(patch => ({ ...channel, streams: [{ ...stream, ...patch }] })),
    ]);
    const [live, other] = await discover("live");
    expect(other).toBeUndefined();
    expect(live).toMatchObject({ at: since + 1000, href: "/watch?match=series&channel=newchannel" });
    expect(live.targets).toContainEqual({ kind: "streamer", subjectId: channel.twitchUserId });
    db.streamChannel.findMany.mockResolvedValue([{ ...channel, streams: [{ ...stream, startedAt: new Date(now) }] }]);
    expect((await discover("live"))[0].key).toBe(live.key);
    db.streamChannel.findMany.mockResolvedValue([]);
    expect(await stillValidFollowEvent(live, now)).toBe(false);
  });

  it("binds the final to real scorecard participants and guards changed results", async () => {
    db.match.findMany.mockResolvedValue([final, { ...final, completedAt: null }, kickoff]);
    const events = await discover("result");
    expect(events).toHaveLength(1);
    const [result] = events;
    expect(result.title).toContain("2–1");
    expect(result.safeTitle).not.toMatch(/2|1/);
    expect(result.targets).toHaveLength(12);
    expect(result.targets).toContainEqual({ kind: "player", subjectId: "player-1" });
    expect(db.loadSidePlayerIds).not.toHaveBeenCalled();
    expect(db.game.findMany).not.toHaveBeenCalled();
    db.match.findMany.mockResolvedValue([{ ...final, homeScore: 1, awayScore: 2, games: [{ players: "[]" }] }]);
    expect(await stillValidFollowEvent(result, now)).toBe(false);
    expect((await discover("result"))[0].targets.map(t => t.kind)).toEqual(["team", "team"]);
  });

  it("uses approved clip time and tagged player, never the submitter or clip title in spoiler-free text", async () => {
    db.highlight.findMany.mockResolvedValue([clip, { ...clip, updatedAt: new Date(since - 10) }]);
    const [item, other] = await discover("highlight");
    expect(other).toBeUndefined();
    expect(db.highlight.findMany.mock.calls[0][0].where).toMatchObject({
      status: "APPROVED", match: { season: { isActive: true } }, updatedAt: { gte: new Date(since), lte: new Date(now) },
    });
    expect(item.href).toBe("/highlights?clip=slug%20%23one");
    expect(item.safeTitle).not.toContain(clip.title);
    expect(item.targets.map(t => t.subjectId)).toEqual(["left", "right", "player-6"]);
    db.highlight.findMany.mockResolvedValue([]);
    expect(await stillValidFollowEvent(item, now)).toBe(false);
  });

  it("does not scan the record book for another team's result in a mixed inbox", async () => {
    db.match.findMany.mockResolvedValue([final]);
    const events = await loadFollowEvents(now, since, ["result", "record"], [
      { kind: "player", subjectId: "player-0", categories: "result" },
      { kind: "team", subjectId: "other", categories: "record" },
    ]);
    expect(events.map(e => e.category)).toEqual(["result"]);
    expect(events[0].targets).toContainEqual({ kind: "player", subjectId: "player-0" });
    expect(db.setting.findUnique).not.toHaveBeenCalled();
    expect(db.game.findMany).not.toHaveBeenCalled();
  });

  it("does not scan history when a pass has no new completions", async () => {
    expect(await discover("record")).toEqual([]);
    expect(db.game.findMany).not.toHaveBeenCalled();
    expect(db.setting.findUnique).not.toHaveBeenCalled();
  });

  it("marks only true all-time improvements, reuses a book and honors a revision change", async () => {
    const rows = Array.from({ length: 21 }, (_, i) => ({
      id: "g" + i, matchId: i === 20 ? final.id : "prior" + i,
      match: { seasonId: i === 20 ? final.seasonId : "other" }, startTime: 123400 + i,
      durationSecs: 2200, radiantWin: true, radiantScore: 32, direScore: 25,
      players: scorecard(i === 20 ? 18 : 12),
    }));
    db.setting.findUnique.mockResolvedValue({ value: "A" });
    db.game.findMany.mockResolvedValue(rows);
    db.user.findMany.mockResolvedValue([{ id: "player-0", name: "Ace" }]);
    db.match.findMany.mockResolvedValue([final]);
    const [record] = await discover("record");
    expect(record.href).toBe("/matches/series#game-g20");
    expect(record.title).toContain("18 kills");
    expect(record.title).toContain("Ace");
    expect(record.safeTitle).not.toContain("Ace");
    expect(record.targets).toEqual([{ kind: "player", subjectId: "player-0" }, { kind: "team", subjectId: "left" }]);
    expect(await stillValidFollowEvent(record, now)).toBe(true);
    expect(db.game.findMany).toHaveBeenCalledTimes(1);
    db.setting.findUnique.mockResolvedValue({ value: "B" });
    db.game.findMany.mockResolvedValue(rows.slice(1));
    expect(await stillValidFollowEvent(record, now)).toBe(false);
  });

  it("sends each holder's fans one event per series when multiple records fall", async () => {
    const rows = Array.from({ length: 22 }, (_, i) => {
      const lines = JSON.parse(scorecard(i === 20 ? 18 : 12));
      lines[0].gpm = i === 21 ? 815 : 420;
      if (i === 20) lines[8].assists = 39;
      return {
        id: "g" + i, matchId: i >= 20 ? final.id : "prior" + i,
        match: { seasonId: i >= 20 ? final.seasonId : "other" }, startTime: 123400 + i,
        durationSecs: 2200, radiantWin: true, radiantScore: 32, direScore: 25,
        players: JSON.stringify(lines),
      };
    });
    db.match.findMany.mockResolvedValue([final]);
    db.game.findMany.mockResolvedValue(rows);
    db.user.findMany.mockResolvedValue([{ id: "player-0", name: "Ace" }, { id: "player-8", name: "Bee" }]);
    const events = await discover("record");
    expect(events).toHaveLength(2);
    expect(new Set(events.map(e => e.key)).size).toBe(2);
    const ace = events.find(e => e.title.startsWith("Ace"))!;
    const bee = events.find(e => e.title.startsWith("Bee"))!;
    expect(ace.title).toContain("18 kills, 815 GPM");
    expect(ace.href).toBe("/matches/series");
    expect(ace.targets.map(t => t.subjectId)).toEqual(["player-0", "left"]);
    expect(bee.title).toContain("39 assists");
    expect(bee.href).toBe("/matches/series#game-g20");
    expect(bee.targets.map(t => t.subjectId)).toEqual(["player-8", "right"]);
    for (const event of events) expect(event.safeTitle).not.toMatch(/Ace|Bee|18|815|39/);
    db.game.findMany.mockResolvedValue(rows.slice(0, -1));
    expect(await stillValidFollowEvent(bee, now)).toBe(true);
    expect(await stillValidFollowEvent(ace, now)).toBe(false);
    expect((await discover("record")).find(e => e.title.startsWith("Ace"))?.key).toBe(ace.key);
  });

  it("lets overlapping targets match one event and respects the individual subscription time", async () => {
    db.streamChannel.findMany.mockResolvedValue([channel]);
    const [live] = await discover("live");
    const team: FollowRow = {
      id: "r", userId: "viewer", kind: "team", subjectId: "left", label: "East", categories: "start,live",
      discordId: null, hideScores: true, updatedAt: new Date(since),
    };
    const streamer = { ...team, id: "s", kind: "streamer", subjectId: channel.twitchUserId, discordId: "123456" };
    expect(matchingFollowRules([team, streamer], live)).toHaveLength(2);
    expect(matchingFollowRules([team, streamer], live, true)).toEqual([streamer]);
    expect(matchingFollowRules([{ ...team, updatedAt: new Date(now) }], live)).toEqual([]);
  });
});
