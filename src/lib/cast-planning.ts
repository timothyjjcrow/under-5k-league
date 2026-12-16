import type { Prisma } from "@prisma/client";
import { castRemindersEnabled } from "./cast-reminders";
import { matchResultsOpen } from "./league-lifecycle";
import { readStreamKind, streamWindowSelect, type StreamKind } from "./match-stream";
import { prisma } from "./prisma";
import { twitchConfigured } from "./twitch";

export type CastListing = {
  matchId: string;
  scheduledAt: string;
  casters: { name: string; kind: StreamKind }[];
  interested: number;
  ownKind: StreamKind | null;
  watching: boolean;
  reminder: boolean;
  attempted: boolean;
  twitchLinked: boolean;
  discordLinked: boolean;
  remindersEnabled: boolean;
};

type Window = Prisma.MatchGetPayload<{ select: typeof streamWindowSelect }>;

export function canPlanCast(match: Window, nowMs: number): boolean {
  return match.season.isActive && matchResultsOpen(match.season.status, match.phase) &&
    match.status === "SCHEDULED" && !match.forfeit &&
    !!match.scheduledAt && match.scheduledAt.getTime() > nowMs;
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
      select: { discordId: true, streamChannel: { select: { id: true } } },
    }) : null,
    prisma.match.findMany({
      where: { id: { in: [...new Set(matchIds)] }, scheduledAt: { gt: new Date(nowMs) },
        status: "SCHEDULED", forfeit: false, season: { isActive: true } },
      select: {
        ...streamWindowSelect,
        castPlans: {
          orderBy: [{ createdAt: "asc" }, { channelId: "asc" }],
          select: { kind: true, channelId: true, channel: { select: { user: { select: { name: true } } } } },
        },
        _count: { select: { castInterests: true } },
        castInterests: userId ? { where: { userId }, select: { reminderDiscordId: true, attemptedAt: true } } : false,
      },
    }),
  ]);
  const remindersEnabled = castRemindersEnabled();
  const listings: [string, CastListing][] = [];
  for (const row of rows) {
    if (!row.scheduledAt || !canPlanCast(row, nowMs)) continue;
    const own = row.castPlans.find((p) => p.channelId === viewer?.streamChannel?.id);
    const interest = row.castInterests?.[0];
    listings.push([row.id, {
      matchId: row.id,
      scheduledAt: row.scheduledAt.toISOString(),
      casters: row.castPlans.map(({ kind, channel }) => ({
        name: channel.user.name, kind: readStreamKind(kind) ?? "spectator",
      })),
      interested: row._count.castInterests,
      ownKind: own ? readStreamKind(own.kind) ?? "spectator" : null,
      watching: !!interest,
      attempted: !!interest?.attemptedAt,
      reminder: !!viewer?.discordId && viewer.discordId === interest?.reminderDiscordId && !interest.attemptedAt,
      twitchLinked: !!viewer?.streamChannel,
      discordLinked: !!viewer?.discordId,
      remindersEnabled,
    }]);
  }
  return Object.fromEntries(listings);
}
