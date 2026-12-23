import type { Prisma } from "@prisma/client";
import { castRemindersEnabled } from "./cast-reminders";
import { discordLinkingConfigured } from "./discord-oauth";
import { matchResultsOpen } from "./league-lifecycle";
import { seriesEstimateMinutes } from "./series-lengths";
import { readStreamKind, STREAM_EARLY_MS, STREAM_NIGHT_MS, streamWindowSelect, type StreamKind } from "./match-stream";
import { prisma } from "./prisma";
import { twitchConfigured } from "./twitch";

export type CastListing = {
  matchId: string;
  scheduledAt: string;
  casters: { name: string; kind: StreamKind; backup: boolean }[];
  ownBackup: boolean;
  overlap: boolean;
  liveReminder: boolean;
  liveAttempted: boolean;
  openingReminder: boolean;
  openingAttempted: boolean;
  interested: number;
  ownKind: StreamKind | null;
  watching: boolean;
  reminder: boolean;
  attempted: boolean;
  twitchLinked: boolean;
  discordLinked: boolean;
  canLinkDiscord: boolean;
  remindersEnabled: boolean;
};

type Slot = { id: string; scheduledAt: Date | null; bestOf: number };

export function castOverlap(a: Slot, b: Slot) {
  if (a.id === b.id || !a.scheduledAt || !b.scheduledAt) return false;
  const delta = b.scheduledAt.getTime() - a.scheduledAt.getTime();
  return delta < seriesEstimateMinutes(a.bestOf) * 60_000 &&
    -delta < seriesEstimateMinutes(b.bestOf) * 60_000;
}

type Window = Prisma.MatchGetPayload<{ select: typeof streamWindowSelect }>;

export function canPlanCast(match: Window, nowMs: number): boolean {
  return match.season.isActive && matchResultsOpen(match.season.status, match.phase) &&
    match.status === "SCHEDULED" && !match.forfeit &&
    !!match.scheduledAt && match.scheduledAt.getTime() > nowMs;
}

export function canRequestLiveAlert(match: Window, now: number) {
  return !!match.scheduledAt && match.season.isActive && matchResultsOpen(match.season.status, match.phase) &&
    !match.forfeit && (match.status === "LIVE" || match.status === "SCHEDULED") &&
    match.scheduledAt.getTime() > now - STREAM_NIGHT_MS && match.scheduledAt.getTime() <= now + STREAM_EARLY_MS;
}

export type LiveAlertState = { matchId: string; scheduledAt: string; enabled: boolean };

/** Once planning has closed the viewer can still request or mute a live alert. */
export async function getMatchLiveAlert(match: Window, userId?: string, now = Date.now()): Promise<LiveAlertState | null> {
  if (!userId || !match.scheduledAt || canPlanCast(match, now) || !canRequestLiveAlert(match, now) ||
      !twitchConfigured()) return null;
  const viewer = await prisma.user.findUnique({
    where: { id: userId },
    select: { discordId: true, castInterests: { where: { matchId: match.id },
      select: { liveDiscordId: true, liveAttemptedAt: true } } },
  });
  const current = viewer?.castInterests[0];
  if (!viewer?.discordId || current?.liveAttemptedAt) return null;
  const enabled = current?.liveDiscordId === viewer.discordId;
  if (!enabled && !castRemindersEnabled()) return null;
  return { matchId: match.id, scheduledAt: match.scheduledAt.toISOString(), enabled };
}

/** The viewer projection is request-specific. Never send channel logins,
 * Discord identifiers or the audience list to the page. Casting plans are
 * independent of the match-night selection and live verification. */
export async function getCastPlans(
  matchIds: string[], userId?: string, nowMs = Date.now(),
): Promise<Record<string, CastListing>> {
  if (!matchIds.length || !twitchConfigured()) return {};
  const [viewer, rows] = await Promise.all([
    userId ? prisma.user.findUnique({
      where: { id: userId },
      select: {
        discordId: true,
        streamChannel: { select: {
          castPlans: {
            where: { match: {
              scheduledAt: { gt: new Date(nowMs - STREAM_NIGHT_MS) },
              season: { isActive: true }, status: { in: ["SCHEDULED", "LIVE"] }, forfeit: false,
            } },
            select: {
              kind: true, backup: true, openingDiscordId: true, openingAttemptedAt: true,
              match: { select: { id: true, scheduledAt: true, bestOf: true } },
            },
          },
        } },
      },
    }) : null,
    prisma.match.findMany({
      where: { id: { in: [...new Set(matchIds)] }, scheduledAt: { gt: new Date(nowMs) },
        status: "SCHEDULED", forfeit: false, season: { isActive: true } },
      select: {
        ...streamWindowSelect, bestOf: true,
        castPlans: {
          orderBy: [{ backup: "asc" }, { createdAt: "asc" }, { channelId: "asc" }],
          select: { kind: true, backup: true, channel: { select: { user: { select: { name: true } } } } },
        },
        _count: { select: { castInterests: true } },
        castInterests: userId ? { where: { userId }, select: { reminderDiscordId: true, attemptedAt: true, liveDiscordId: true, liveAttemptedAt: true } } : false,
      },
    }),
  ]);
  const remindersEnabled = castRemindersEnabled();
  const canLinkDiscord = !!viewer && !viewer.discordId && remindersEnabled && discordLinkingConfigured();
  const listings: [string, CastListing][] = [];
  for (const row of rows) {
    if (!row.scheduledAt || !canPlanCast(row, nowMs)) continue;
    const own = viewer?.streamChannel?.castPlans.find((p) => p.match.id === row.id);
    const interest = row.castInterests?.[0];
    listings.push([row.id, {
      matchId: row.id,
      scheduledAt: row.scheduledAt.toISOString(),
      casters: row.castPlans.map(({ kind, channel, backup }) => ({
        backup,
        name: channel.user.name, kind: readStreamKind(kind) ?? "spectator",
      })),
      interested: row._count.castInterests,
      ownKind: own ? readStreamKind(own.kind) ?? "spectator" : null,
      ownBackup: !!own?.backup,
      overlap: !!viewer?.streamChannel?.castPlans.some(p => castOverlap(row, p.match)),
      openingReminder: !!viewer?.discordId && viewer.discordId === own?.openingDiscordId && !own.openingAttemptedAt,
      openingAttempted: !!own?.openingAttemptedAt,
      liveReminder: !!viewer?.discordId && viewer.discordId === interest?.liveDiscordId && !interest.liveAttemptedAt,
      liveAttempted: !!interest?.liveAttemptedAt,
      watching: !!interest,
      attempted: !!interest?.attemptedAt,
      reminder: !!viewer?.discordId && viewer.discordId === interest?.reminderDiscordId && !interest.attemptedAt,
      twitchLinked: !!viewer?.streamChannel,
      discordLinked: !!viewer?.discordId,
      canLinkDiscord,
      remindersEnabled,
    }]);
  }
  return Object.fromEntries(listings);
}
