import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setMatchStream } from "@/app/actions/match-stream";
import { setPlayerStreamSharing } from "@/app/actions/streaming";
import { loadAutomationGateSnapshot } from "@/lib/automation-gate";
import { requireUser } from "@/lib/auth";
import { chooseMatchStream, loadMatchStreams, loadTvCoverage, syncMatchStreams, updatePlayerStream } from "@/lib/match-stream-service";
import { STREAM_EARLY_MS, STREAM_NIGHT_MS, STREAM_RECONNECT_MS } from "@/lib/match-stream";
import { saveBroadcastSettings, thankCaster } from "@/app/actions/broadcasts";
import { refreshArchive } from "@/lib/broadcast-history";
import { readChapters } from "@/lib/broadcast-tools";
import { afterStreamOnline, recordStreamOnline } from "@/lib/live-stream-service";
import { fetchArchiveVideos, fetchChannelInfos, fetchLiveStreams } from "@/lib/twitch-api";
import { TWITCH_DOTA_GAME_ID, type TwitchLiveStream } from "@/lib/twitch";
import { loadResultSyncSnapshot } from "@/lib/result-sync-status";
import { prisma } from "@/lib/prisma";
import { makeSeason, makeTeam, makeUser, sessionFor } from "./factories";

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(), revalidateTag: vi.fn(), updateTag: vi.fn(),
  unstable_cache: (loader: unknown) => loader,
}));
vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
vi.mock("@/lib/twitch-api", () => ({ fetchLiveStreams: vi.fn(), fetchChannelInfos: vi.fn(), fetchArchiveVideos: vi.fn() }));

const read = vi.mocked(fetchLiveStreams);
const now = Date.now();
function live(twitchUserId = "12345", gameId = TWITCH_DOTA_GAME_ID): TwitchLiveStream {
  return {
    twitchUserId, streamId: "900" + twitchUserId, login: "caster" + twitchUserId,
    displayName: "Caster" + twitchUserId, gameId, gameName: "Dota 2",
    startedAtMs: now - 60_000, title: "Tonight's matches",
  };
}

async function player(id = "12345") {
  const user = await makeUser("Player " + id);
  const channel = await prisma.streamChannel.create({
    data: { userId: user.id, twitchUserId: id, login: "caster" + id, displayName: id, announce: false },
  });
  return { user, channel };
}

async function fixture() {
  const season = await makeSeason({ status: "REGULAR_SEASON" });
  const create = async (order: number) => {
    const a = await makeTeam(season.id, "Home" + order, order);
    const b = await makeTeam(season.id, "Away" + order, order + 1);
    return prisma.match.create({
      data: {
        homeTeamId: a.id, awayTeamId: b.id, seasonId: season.id, week: 1,
        scheduledAt: new Date(now), bestOf: 3, homeScore: 1,
      },
    });
  };
  return { first: await create(1), second: await create(3), ...await player() };
}

function form(match: string, previous = "") {
  const data = new FormData();
  data.set("matchId", match);
  data.set("previousMatchId", previous);
  return data;
}

beforeEach(() => {
  vi.stubEnv("TWITCH_CLIENT_ID", "local");
  vi.stubEnv("TWITCH_CLIENT_SECRET", "local-test-secret");
  read.mockReset().mockResolvedValue(new Map([["12345", live()]]));
});
afterEach(() => vi.unstubAllEnvs());

describe("personal Dota broadcasts", () => {
  it("requires the owner and their current channel, including for a check, and preserves Discord settings", async () => {
    const { user, channel } = await player();
    const other = await player("23456");
    const data = new FormData();
    data.set("userId", other.user.id);
    data.set("channelId", other.channel.id);
    data.set("intent", "show");
    const submit = () => setPlayerStreamSharing(null, data);
    vi.mocked(requireUser).mockRejectedValueOnce(new Error()).mockResolvedValue(sessionFor(user));
    expect(await submit()).toHaveProperty("error");
    expect(await submit()).toHaveProperty("error");
    data.set("intent", "check");
    expect(await submit()).toHaveProperty("error");
    data.set("channelId", channel.id);
    data.append("intent", "show");
    expect(await submit()).toHaveProperty("error");
    expect(read).not.toHaveBeenCalled();
    expect(await prisma.streamChannel.count({ where: { shareDota: true } })).toBe(0);
    data.set("intent", "show");
    expect(await submit()).toMatchObject({ ok: true });
    expect(read).toHaveBeenCalledWith(["12345"], expect.any(AbortSignal));
    const expected = { name: user.name, login: "caster12345", userId: user.id, avatarUrl: user.avatar };
    expect(await loadTvCoverage()).toEqual({
      creators: [], coverage: { choices: [], mine: null, streams: [], players: [expected], discord: false },
      verifiedAtMs: { [user.id]: expect.any(Number) },
    });
    expect(await prisma.streamChannel.findUnique({ where: { id: channel.id } }))
      .toMatchObject({ announce: false, shareDota: true, matchId: null });
    vi.stubEnv("TWITCH_CLIENT_SECRET", "");
    data.set("intent", "hide");
    expect(await submit()).toMatchObject({ ok: true });
    expect(await prisma.streamChannel.count({ where: { shareDota: true } })).toBe(0);
    expect(await prisma.liveStream.count({ where: { endedAt: null } })).toBe(1);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("finds an existing stream outside the season and wakes only for the broadcast and its reconnect window", async () => {
    await prisma.automationRunState.create({
      data: { key: "league-maintenance", lastStatus: "SUCCEEDED", lastFinishedAt: new Date(now) },
    });
    const { user, channel } = await player();
    const snapshot = (at: number) => loadResultSyncSnapshot(at);
    const gate = async (at: number) => (await loadAutomationGateSnapshot(at)).reason;
    const off = await snapshot(now);
    read.mockResolvedValueOnce(null).mockResolvedValueOnce(new Map());
    await updatePlayerStream(user.id, channel.id, "show", now);
    expect(await gate(now)).toBeNull();
    expect(await snapshot(now)).toEqual(off);
    expect(await updatePlayerStream(user.id, channel.id, "check", now)).toMatchObject({ message: expect.stringContaining("offline") });
    await updatePlayerStream(user.id, channel.id, "check", now);
    const on = await snapshot(now);
    expect(on.watch).toBe(true);
    expect(on.streamCursor).not.toBe(off.streamCursor);
    expect(await gate(now)).toBe("MATCH_STREAMS");
    read.mockClear();
    await syncMatchStreams(now + 1000);
    expect(read).toHaveBeenCalledTimes(1);
    expect(await snapshot(now + 1000)).toEqual(on);
    read.mockResolvedValueOnce(null);
    const stale = now + 1000 + STREAM_RECONNECT_MS;
    await syncMatchStreams(stale);
    expect(await snapshot(stale)).toEqual(off);
    expect(await gate(stale)).toBe("MATCH_STREAMS");
    await syncMatchStreams(stale + 1000);
    expect(await snapshot(stale + 1000)).toEqual(on);
    read.mockResolvedValueOnce(new Map());
    const end = stale + 2000;
    await syncMatchStreams(end);
    expect(await snapshot(end)).toEqual(off);
    expect(await gate(end + STREAM_RECONNECT_MS)).toBeNull();
    read.mockClear();
    await syncMatchStreams(end + STREAM_RECONNECT_MS);
    expect(read).not.toHaveBeenCalled();
  });

  it("moves one channel from pubs to a match and back, and drops it when the category changes", async () => {
    const { first, user, channel } = await fixture();
    await updatePlayerStream(user.id, channel.id, "show", now);
    expect((await loadMatchStreams(undefined, now))?.players).toHaveLength(1);
    await chooseMatchStream(user.id, first.id, null, now);
    expect(await loadMatchStreams(undefined, now)).toMatchObject({
      streams: [{ match: { id: first.id } }], players: [],
    });
    await prisma.match.update({ where: { id: first.id }, data: { status: "COMPLETED" } });
    await syncMatchStreams(now + 1000);
    expect(await loadMatchStreams(undefined, now + 1000)).toMatchObject({
      streams: [], players: [{ userId: user.id }],
    });
    for (const game of ["743", ""]) {
      read.mockResolvedValueOnce(new Map([["12345", live("12345", game)]]));
      await syncMatchStreams(now + 2000);
      expect(await loadMatchStreams(undefined, now + 2000)).toMatchObject({ streams: [], players: [] });
    }
    await syncMatchStreams(now + 3000);
    expect((await loadMatchStreams(undefined, now + 3000))?.players).toHaveLength(1);
  });
});

describe("match stream listings", () => {
  it("binds the channel to the session, finds an existing broadcast, switches and refuses stale stops", async () => {
    const { first, second, user } = await fixture();
    const other = await player("23456");
    vi.mocked(requireUser).mockRejectedValueOnce(new Error()).mockResolvedValue(sessionFor(user));
    expect(await setMatchStream(null, form(first.id))).toHaveProperty("error");
    expect(await setMatchStream(null, new FormData())).toHaveProperty("error");
    const data = form(first.id);
    data.set("userId", other.user.id);
    expect(await setMatchStream(null, data)).toMatchObject({ ok: true });
    expect(read).toHaveBeenCalledWith(["12345"], expect.any(AbortSignal));
    const list = await loadMatchStreams(other.user.id);
    expect(list?.mine?.state).toBe("idle");
    expect(list?.streams).toEqual([{
      name: user.name, login: "caster12345", userId: user.id, avatarUrl: user.avatar,
      match: { id: first.id, home: "Home1", away: "Away1", homeScore: 1, awayScore: 0, bestOf: 3 },
    }]);
    const cursor = (await loadResultSyncSnapshot()).streamCursor;
    expect(await setMatchStream(null, form(second.id, first.id))).toMatchObject({ ok: true });
    expect((await loadResultSyncSnapshot()).streamCursor).not.toEqual(cursor);
    expect(await setMatchStream(null, form("", first.id))).toHaveProperty("error");
    expect((await loadMatchStreams())?.streams[0].match.id).toBe(second.id);
    expect(await setMatchStream(null, form("", second.id))).toMatchObject({ ok: true });
    expect((await loadMatchStreams())?.streams).toEqual([]);
    expect(await prisma.liveStream.count({ where: { endedAt: null } })).toBe(1);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("publishes a chosen perspective and silently edits it without renewing selection or trusting stale tabs", async () => {
    const { first, second, user, channel } = await fixture();
    vi.mocked(requireUser).mockResolvedValue(sessionFor(user));
    const share = form(first.id);
    share.set("kind", "@everyone");
    expect(await setMatchStream(null, share)).toHaveProperty("error");
    share.set("kind", "pov");
    share.append("kind", "spectator");
    expect(await setMatchStream(null, share)).toHaveProperty("error");
    expect(read).not.toHaveBeenCalled();
    share.set("kind", "pov");
    expect(await setMatchStream(null, share)).toMatchObject({ ok: true });
    const selection = () => prisma.streamChannel.findUniqueOrThrow({ where: { id: channel.id } });
    const before = await selection();
    expect(before.matchKind).toBe("pov");
    expect((await loadMatchStreams())?.streams[0].kind).toBe("pov");
    const cursor = (await loadResultSyncSnapshot()).streamCursor;

    const update = form(first.id, first.id);
    update.set("kind", "commentary");
    update.set("previousKind", "pov");
    expect(await setMatchStream(null, update)).toMatchObject({ ok: true });
    expect(await selection()).toMatchObject({ matchSelectedAt: before.matchSelectedAt, matchKind: "commentary" });
    expect((await loadMatchStreams(user.id))?.mine?.kind).toBe("commentary");
    expect((await loadResultSyncSnapshot()).streamCursor).not.toEqual(cursor);
    update.set("kind", "spectator");
    expect(await setMatchStream(null, update)).toHaveProperty("error");
    expect((await loadMatchStreams())?.streams[0].kind).toBe("commentary");

    const move = form(second.id, first.id);
    move.set("kind", "spectator");
    expect(await setMatchStream(null, move)).toMatchObject({ ok: true });
    expect((await loadMatchStreams())?.streams[0]).toMatchObject({ kind: "spectator", match: { id: second.id } });
    expect(await setMatchStream(null, form("", second.id))).toMatchObject({ ok: true });
    expect(await selection()).toMatchObject({ matchSelectedAt: null, matchKind: null });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("keeps pending and other categories private, then batches multiple perspectives and updates scores", async () => {
    const { first, user } = await fixture();
    const other = await player("23456");
    const original = await loadResultSyncSnapshot(now);
    read.mockResolvedValue(new Map());
    await chooseMatchStream(user.id, first.id, null, now);
    await chooseMatchStream(other.user.id, first.id, null, now);
    expect((await loadMatchStreams(user.id, now))?.mine?.state).toBe("waiting");
    expect(await loadResultSyncSnapshot(now)).toEqual(original);
    read.mockResolvedValue(new Map([["12345", live("12345", "123")]]));
    await syncMatchStreams(now + 1000);
    expect((await loadMatchStreams(user.id, now + 1000))?.mine?.state).toBe("category");
    expect(await loadMatchStreams(undefined, now + 1000)).toMatchObject({ mine: null, streams: [] });
    read.mockClear().mockResolvedValue(new Map([["12345", live()], ["23456", live("23456")]]));
    await syncMatchStreams(now + 2000);
    expect(read).toHaveBeenCalledTimes(1);
    expect(read.mock.calls[0][0].sort()).toEqual(["12345", "23456"]);
    expect((await loadMatchStreams(undefined, now + 2000))?.streams).toHaveLength(2);
    await prisma.match.update({ where: { id: first.id }, data: { awayScore: 1 } });
    expect((await loadMatchStreams(undefined, now + 2000))?.streams[0].match.awayScore).toBe(1);
    await prisma.match.update({ where: { id: first.id }, data: { status: "COMPLETED" } });
    expect((await loadMatchStreams(undefined, now + 2000))?.streams).toHaveLength(0);
    await syncMatchStreams(now + 3000);
    expect(await prisma.streamChannel.count({ where: { matchId: first.id } })).toBe(0);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("ages out a failed check without ending a broadcast, then clears the choice after a confirmed disconnect", async () => {
    const { first, user } = await fixture();
    await chooseMatchStream(user.id, first.id, null, now);
    const later = now + STREAM_RECONNECT_MS;
    read.mockResolvedValueOnce(null);
    await syncMatchStreams(later);
    expect((await loadMatchStreams(undefined, later))?.streams).toHaveLength(0);
    expect(await prisma.liveStream.count({ where: { endedAt: null } })).toBe(1);
    await syncMatchStreams(later + 1000);
    expect((await loadMatchStreams(undefined, later + 1000))?.streams).toHaveLength(1);
    read.mockResolvedValue(new Map());
    await syncMatchStreams(later + 2000);
    expect((await loadMatchStreams(user.id, later + 2000))?.mine?.state).toBe("waiting");
    await syncMatchStreams(later + 2000 + STREAM_RECONNECT_MS);
    expect(await prisma.streamChannel.count({ where: { matchId: first.id } })).toBe(0);
  });

  it("only accepts eligible matches, even from a forged or outdated form", async () => {
    const { first, user } = await fixture();
    const select = () => chooseMatchStream(user.id, first.id, null, now);
    for (const data of [
      { scheduledAt: new Date(now + STREAM_EARLY_MS + 1) },
      { scheduledAt: new Date(now - STREAM_NIGHT_MS) },
      { scheduledAt: null },
      { scheduledAt: new Date(now), forfeit: true },
      { forfeit: false, phase: "FINAL" },
      { phase: "REGULAR", status: "COMPLETED" },
    ]) {
      await prisma.match.update({ where: { id: first.id }, data });
      expect(await select()).toHaveProperty("error");
    }
    await prisma.match.update({ where: { id: first.id }, data: { status: "SCHEDULED" } });
    await prisma.season.update({ where: { id: first.seasonId }, data: { isActive: false } });
    expect(await select()).toHaveProperty("error");
    vi.stubEnv("TWITCH_CLIENT_SECRET", "");
    expect(await loadMatchStreams(user.id, now)).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });
});

it("archives verified series once across switches, respects opt-in and checks the owner before editing", async () => {
  const { first, second, user, channel } = await fixture();
  const other = await makeUser("Viewer");
  const videos = vi.mocked(fetchArchiveVideos);
  videos.mockReset();
  await updatePlayerStream(user.id, channel.id, "show", now);
  expect(await prisma.broadcast.count()).toBe(0);
  await chooseMatchStream(user.id, first.id, null, now, "pov");
  await syncMatchStreams(now + 5000);
  await chooseMatchStream(user.id, second.id, first.id, now + 10_000, "commentary");
  const rows = await prisma.broadcast.findMany({ where: { channelId: channel.id }, orderBy: { airedAt: "asc" } });
  expect(rows.map(r => [r.matchId, r.kind, +r.airedAt])).toEqual([
    [first.id, "pov", now], [second.id, "commentary", now + 10_000],
  ]);
  expect(await refreshArchive(channel.id, now)).toBe(0);
  expect(videos).not.toHaveBeenCalled();
  const data = new FormData();
  data.set("viewerId", user.id);
  data.set("channelId", channel.id);
  const submit = (intent: string) => {
    data.set("intent", intent);
    return saveBroadcastSettings(null, data);
  };
  vi.mocked(requireUser).mockResolvedValue(sessionFor(other));
  expect(await submit("enable")).toHaveProperty("error");
  vi.mocked(requireUser).mockResolvedValue(sessionFor(user));
  expect(await submit("enable")).toHaveProperty("ok");
  videos.mockResolvedValueOnce(new Map([[live().streamId, { videoId: "888", durationSecs: 3600 }]]));
  expect(await submit("refresh")).toHaveProperty("ok");
  expect(await prisma.broadcast.count({ where: { videoId: "888" } })).toBe(2);
  data.set("videoId", "888");
  data.set("broadcastId", rows[0].id);
  data.set("game0", "05:00");
  data.set("game1", "02:00");
  expect(await submit("chapters")).toHaveProperty("error");
  data.set("game1", "15:00");
  vi.mocked(requireUser).mockResolvedValue(sessionFor(other));
  data.set("viewerId", other.id);
  expect(await submit("chapters")).toHaveProperty("error");
  data.set("intent", "give");
  await thankCaster(null, data);
  await thankCaster(null, data);
  expect(await prisma.casterStar.count({ where: { channelId: channel.id } })).toBe(1);
  vi.mocked(requireUser).mockResolvedValue(sessionFor(user));
  data.set("viewerId", user.id);
  expect(await thankCaster(null, data)).toHaveProperty("error");
  expect(await submit("chapters")).toHaveProperty("ok");
  expect(await submit("chapters")).toHaveProperty("error");
  videos.mockResolvedValueOnce(null);
  expect(await refreshArchive(channel.id, now)).toBeNull();
  expect(await prisma.broadcast.findUnique({ where: { id: rows[0].id } })).toMatchObject({
    videoId: "888", chapters: "[300,900,null]",
  });
  videos.mockResolvedValueOnce(new Map());
  expect(await refreshArchive(channel.id, now)).toBe(0);
  expect(await prisma.broadcast.count({ where: { videoId: { not: null } } })).toBe(0);
  expect(await submit("disable")).toHaveProperty("ok");
  expect(await submit("refresh")).toHaveProperty("error");
  await prisma.streamChannel.delete({ where: { id: channel.id } });
  expect(await prisma.broadcast.count({ where: { channelId: channel.id } })).toBe(0);
  expect(await prisma.casterStar.count({ where: { channelId: channel.id } })).toBe(0);
});

it("marks only the owner's selected live Dota feed and keeps markers through VOD discovery", async () => {
  const { user, channel, first, second } = await fixture();
  const other = await makeUser("Viewer");
  await chooseMatchStream(user.id, first.id, null, now, "commentary");
  const { id, twitchStreamId } = await prisma.broadcast.findFirstOrThrow({ where: { channelId: channel.id } });
  const current = () => prisma.broadcast.findUniqueOrThrow({ where: { id } });
  const data = new FormData();
  for (const [key, value] of Object.entries({
    intent: "mark", channelId: channel.id, viewerId: user.id,
    broadcastId: id, matchId: first.id, twitchStreamId, marker: "1",
  })) data.set(key, value);
  const mark = () => saveBroadcastSettings(null, data);
  vi.mocked(requireUser).mockResolvedValue(sessionFor(user));
  expect(await mark()).toHaveProperty("error"); // no consent
  await prisma.streamChannel.update({ where: { id: channel.id }, data: { archiveVods: true } });
  vi.mocked(requireUser).mockResolvedValueOnce(sessionFor(other));
  data.set("viewerId", other.id);
  expect(await mark()).toHaveProperty("error");
  data.set("viewerId", user.id);
  data.set("twitchStreamId", "123");
  expect(await mark()).toHaveProperty("error");
  data.set("twitchStreamId", twitchStreamId);
  expect((await current()).chapters).toBeNull();
  expect(await mark()).toHaveProperty("ok");
  const start = await current();
  expect(start.videoId).toBeNull();
  expect(readChapters(start.chapters).games[0]).toBeGreaterThanOrEqual(60);
  data.set("marker", "moment");
  expect(await mark()).toHaveProperty("error"); // stale form
  data.set("previous", start.chapters!);
  expect(await mark()).toHaveProperty("ok");
  const { chapters } = await current();
  expect(readChapters(chapters).moments).toHaveLength(1);
  data.set("previous", chapters!);
  data.set("marker", "2");
  await chooseMatchStream(user.id, second.id, first.id, now + 10_000, "commentary");
  expect(await mark()).toHaveProperty("error");
  vi.mocked(fetchArchiveVideos).mockResolvedValueOnce(new Map([[twitchStreamId, { videoId: "888", durationSecs: 3600 }]]));
  await refreshArchive(channel.id, now);
  expect(await current()).toMatchObject({ chapters, videoId: "888" });
  data.set("intent", "chapters");
  data.set("videoId", "888");
  data.set("game0", "00:30");
  data.set("moment0", "65:00");
  expect(await mark()).toHaveProperty("error");
  data.set("moment0", "05:00");
  expect(await mark()).toHaveProperty("ok");
  const edited = (await current()).chapters;
  expect(readChapters(edited)).toEqual({ games: [30, null, null], moments: [300] });
  // A shortened replay hides markers past its end but the owner can fix them.
  await prisma.broadcast.update({ where: { id }, data: { durationSecs: 240 } });
  data.set("previous", edited!);
  expect(await mark()).toHaveProperty("error");
  data.set("moment0", "03:00");
  expect(await mark()).toHaveProperty("ok");
  expect(readChapters((await current()).chapters).moments).toEqual([180]);
});

it.each(["outage", "missing", "found"])("honors a caster hiding replays during a Twitch read (%s)", async status => {
  const { first, channel } = await fixture();
  const where = { id: channel.id };
  await prisma.streamChannel.update({ where, data: { archiveVods: true } });
  const broadcast = await prisma.broadcast.create({ data: {
    channelId: channel.id, matchId: first.id, kind: "pov", twitchStreamId: "12", videoId: "456",
    durationSecs: 7200, startedAt: new Date(now), airedAt: new Date(now),
  } });
  vi.mocked(fetchArchiveVideos).mockImplementationOnce(async () => {
    await prisma.streamChannel.update({ where, data: { archiveVods: false } });
    if (status === "outage") return null;
    return status === "missing" ? new Map() : new Map([["12", { videoId: "123", durationSecs: 1200 }]]);
  });
  await refreshArchive(channel.id, now + 1500);
  expect(await prisma.broadcast.findUnique({ where: { id: broadcast.id } }))
    .toMatchObject({ videoId: "456", durationSecs: 7200, checkedAt: null });
});

it("does not overwrite another tab’s chapter edit between validation and saving", async () => {
  const { user, first, channel } = await fixture();
  const data = new FormData();
  data.set("viewerId", user.id);
  data.set("channelId", channel.id);
  vi.mocked(requireUser).mockResolvedValue(sessionFor(user));
  data.set("intent", "enable");
  expect(await saveBroadcastSettings(null, data)).toHaveProperty("ok");
  expect(await saveBroadcastSettings(null, data)).toHaveProperty("error");
  const broadcast = await prisma.broadcast.create({ data: {
    channelId: channel.id, matchId: first.id, kind: "pov", twitchStreamId: "12", videoId: "456",
    durationSecs: 7200, startedAt: new Date(now), airedAt: new Date(now),
  } });
  data.set("intent", "chapters");
  data.set("game0", "1:15");
  data.set("broadcastId", broadcast.id);
  data.set("videoId", "456");
  const read = prisma.broadcast.findFirst.bind(prisma.broadcast);
  const where = { id: broadcast.id };
  const spy = vi.spyOn(prisma.broadcast, "findFirst").mockImplementationOnce(
    (async (args: Parameters<typeof read>[0]) => {
      const row = await read(args);
      await prisma.broadcast.update({ where, data: { chapters: "[120]" } });
      return row;
    }) as never,
  );
  try {
    expect(await saveBroadcastSettings(null, data)).toHaveProperty("error");
    expect(await prisma.broadcast.findUnique({ where })).toMatchObject({ chapters: "[120]" });
  } finally {
    spy.mockRestore();
  }
});

it("records a Twitch start even if a selected game finishes before the next worker sweep", async () => {
  const { user, first, channel } = await fixture();
  read.mockResolvedValueOnce(new Map());
  await chooseMatchStream(user.id, first.id, null, now);
  expect(await prisma.broadcast.count()).toBe(0);
  const event = { ...live(), startedAtMs: now + 5000, kind: "online" as const };
  const emitted = await recordStreamOnline(event, now + 6000);
  expect(emitted).toBeTruthy();
  vi.mocked(fetchChannelInfos).mockResolvedValueOnce(new Map([[channel.twitchUserId, event]]));
  await afterStreamOnline(emitted!, channel.twitchUserId, now + 6000);
  expect(await prisma.broadcast.findFirst({ where: { channelId: channel.id } })).toMatchObject({
    twitchStreamId: event.streamId, matchId: first.id, videoId: null, airedAt: new Date(now + 6000),
  });
});
