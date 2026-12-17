"use server";

import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/lib/action-result";
import { requireUser } from "@/lib/auth";
import { refreshArchive } from "@/lib/broadcast-history";
import { parseChapters } from "@/lib/broadcast-tools";
import { str } from "@/lib/form";
import { prisma } from "@/lib/prisma";
import { rateLimit } from "@/lib/rate-limit";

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
  if (intent !== "chapters") return stale;
  const id = str(data, "broadcastId");
  const videoId = str(data, "videoId");
  const owner = { id, videoId, channelId, channel: { userId: user.id, archiveVods: true } };
  const row = await prisma.broadcast.findFirst({
    where: owner, select: { durationSecs: true, chapters: true, match: { select: { bestOf: true } } },
  });
  if (!row?.durationSecs || (row.chapters ?? "") !== str(data, "previous")) return stale;
  const values = Array.from({ length: Math.min(7, row.match.bestOf) }, (_, index) => str(data, "game" + index));
  const times = parseChapters(values, row.durationSecs);
  if (!times) return { error: "Use increasing timestamps within the replay, like 09:30 or 1:15:00. Leave missing games blank." };
  const updated = await prisma.broadcast.updateMany({
    where: { ...owner, chapters: row.chapters, durationSecs: row.durationSecs },
    data: { chapters: times.some(t => t !== null) ? JSON.stringify(times) : null },
  });
  if (!updated.count) return stale;
  refreshPages(user.id);
  return { ok: true, message: "Game timestamps updated." };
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
