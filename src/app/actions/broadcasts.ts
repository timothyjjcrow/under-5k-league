"use server";

import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/lib/action-result";
import { requireUser } from "@/lib/auth";
import { refreshArchive } from "@/lib/broadcast-history";
import { formatTimestamp, markChapter, MAX_GAMES, MAX_MOMENTS, parseChapters, writeChapters } from "@/lib/broadcast-tools";
import { str } from "@/lib/form";
import { selectedStreamFixture, STREAM_RECONNECT_MS, streamWindowSelect } from "@/lib/match-stream";
import { prisma } from "@/lib/prisma";
import { rateLimit } from "@/lib/rate-limit";
import { isTwitchId, TWITCH_DOTA_GAME_ID } from "@/lib/twitch";

function refreshPages(userId: string) {
  revalidatePath("/watch/studio");
  revalidatePath("/watch/archive");
  revalidatePath("/watch/casters");
  revalidatePath("/watch/casters/" + userId);
}

export async function saveBroadcastSettings(_prev: ActionResult, data: FormData): Promise<ActionResult> {
  const user = await requireUser().catch(() => null);
  if (!user) return { error: "Sign in required" };
  const channelId = str(data, "channelId");
  const intent = str(data, "intent");
  const where = { id: channelId, userId: user.id };
  const stale = { error: "Your channel or settings changed. Refresh to continue." };
  if (!channelId || channelId.length > 64 || str(data, "viewerId") !== user.id) return stale;
  const now = Date.now();
  if (intent === "refresh") {
    const channel = await prisma.streamChannel.findFirst({ where: { ...where, archiveVods: true }, select: { id: true } });
    if (!channel) return stale;
    if (!rateLimit("vod:" + user.id, { limit: 2, windowMs: 60_000 }, now).allowed) {
      return { error: "Wait a minute before checking again." };
    }
    const count = await refreshArchive(channelId, now);
    if (count == null) return { error: "Couldn’t reach Twitch. Try again later." };
    refreshPages(user.id);
    return { ok: true, message: count ? "Updated replay links." : "No matching public replays yet. Check that Twitch saves past broadcasts." };
  }
  if (intent === "enable" || intent === "disable") {
    const enable = intent === "enable";
    const updated = await prisma.streamChannel.updateMany({
      where: { ...where, archiveVods: !enable }, data: { archiveVods: enable },
    });
    if (!updated.count) return stale;
    refreshPages(user.id);
    return { ok: true, message: enable ? "Replay sharing is on. Check Twitch for saved broadcasts below." : "Replay links hidden." };
  }
  if (!rateLimit("studio:" + user.id, { limit: 20, windowMs: 60_000 }, now).allowed) {
    return { error: "Please wait a minute before making more changes." };
  }
  if (intent === "profile") {
    const days = str(data, "days");
    const casterNote = str(data, "note").trim();
    const favoriteTeamId = str(data, "team");
    if (!["keep", "0", "1", "7", "30"].includes(days) ||
        casterNote.length > 140 || /https?:|www\.|discord\.gg/i.test(casterNote)) {
      return { error: "Choose a duration and use up to 140 characters without links." };
    }
    if (favoriteTeamId && (favoriteTeamId.length > 64 || !await prisma.team.findFirst({
      where: { id: favoriteTeamId, withdrawn: false, season: { isActive: true } }, select: { id: true },
    }))) return { error: "Choose a team in the current season." };
    const updated = await prisma.streamChannel.updateMany({
      where, data: {
        availableUntil: days === "keep" ? undefined : days === "0" ? null : new Date(now + +days * 86_400_000),
        casterNote: casterNote || null, favoriteTeamId: favoriteTeamId || null,
      },
    });
    if (!updated.count) return stale;
    refreshPages(user.id);
    return { ok: true, message: "Caster preferences saved." };
  }
  if (intent !== "chapters" && intent !== "mark") return stale;
  const marking = intent === "mark";
  const matchId = str(data, "matchId");
  const twitchStreamId = str(data, "twitchStreamId");
  const id = str(data, "broadcastId");
  const videoId = str(data, "videoId");
  if (marking ? !matchId || matchId.length > 64 || !isTwitchId(twitchStreamId)
    : !id || id.length > 64 || !isTwitchId(videoId)) return stale;
  // A live row can be created just after Studio renders. Bind the form to
  // the same composite key the worker uses, even on that first render.
  const owner = {
    channelId,
    ...(marking ? { matchId, twitchStreamId } : { id, videoId }),
    channel: {
      userId: user.id, archiveVods: true,
      ...(marking && {
        matchId,
        streams: { some: {
          twitchStreamId, endedAt: null, gameId: TWITCH_DOTA_GAME_ID,
          verifiedAt: { gt: new Date(now - STREAM_RECONNECT_MS) },
        } },
      }),
    },
  };
  const row = await prisma.broadcast.findFirst({
    where: owner, select: {
      durationSecs: true, chapters: true, startedAt: true,
      channel: { select: { matchSelectedAt: true } },
      match: { select: { ...streamWindowSelect, bestOf: true } },
    },
  });
  if (!row || (row.chapters ?? "") !== str(data, "previous")) return stale;
  let chapters: string | null;
  let message: string;
  if (marking) {
    if (!selectedStreamFixture({ match: row.match, matchSelectedAt: row.channel.matchSelectedAt }, now)) {
      return { error: "The stream changed. Refresh your studio and check Twitch." };
    }
    const seconds = Math.floor((now - +row.startedAt) / 1000);
    chapters = markChapter(row.chapters, str(data, "marker"), row.match.bestOf, seconds);
    if (!chapters) return { error: "Mark each game once in order and leave at least 10 seconds between moments." };
    message = "Marked at " + formatTimestamp(seconds) + ".";
  } else {
    const duration = row.durationSecs;
    if (!duration) return stale;
    const fields = (key: string, length: number) => Array.from({ length }, (_, i) => str(data, key + i));
    const games = parseChapters(fields("game", Math.min(MAX_GAMES, row.match.bestOf)), duration);
    const moments = parseChapters(fields("moment", MAX_MOMENTS), duration);
    if (!games || !moments) return { error: "Use increasing timestamps within the replay, like 09:30 or 1:15:00. Leave missing games blank." };
    chapters = writeChapters({ games, moments: moments.filter(t => t !== null) });
    if (chapters === row.chapters) return { ok: true, message: "Timestamps are up to date." };
    message = "Replay timestamps updated.";
  }
  // Live markers and archive edits share the same compare-and-set. A
  // concurrent edit, VOD refresh or changed consent must not be overwritten.
  const updated = await prisma.broadcast.updateMany({
    where: { ...owner, chapters: row.chapters, durationSecs: row.durationSecs },
    data: { chapters },
  });
  if (!updated.count) return stale;
  revalidatePath("/watch/studio");
  revalidatePath("/watch/archive");
  return { ok: true, message };
}

export async function thankCaster(_prev: ActionResult, data: FormData): Promise<ActionResult> {
  const user = await requireUser().catch(() => null);
  if (!user) return { error: "Sign in required" };
  const channelId = str(data, "channelId");
  const intent = str(data, "intent");
  if (str(data, "viewerId") !== user.id || !channelId || channelId.length > 64 ||
    (intent !== "give" && intent !== "remove")) return { error: "Refresh and try again." };
  if (!rateLimit("thank:" + user.id, { limit: 20, windowMs: 60_000 }, Date.now()).allowed) {
    return { error: "Please wait a minute." };
  }
  const channel = await prisma.streamChannel.findFirst({
    where: { id: channelId, userId: { not: user.id }, broadcasts: { some: {} } }, select: { userId: true },
  });
  if (!channel) return { error: "Choose another member who has streamed a series." };
  const key = { userId: user.id, channelId };
  if (intent === "give") await prisma.casterStar.upsert({ where: { channelId_userId: key }, update: {}, create: key });
  else await prisma.casterStar.deleteMany({ where: key });
  revalidatePath("/watch/casters/" + channel.userId);
  revalidatePath("/watch/casters");
  return { ok: true, message: intent === "give" ? "Thanks sent!" : "Thanks removed." };
}
