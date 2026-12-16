import { selectedStreamFixture, streamWindowSelect } from "./match-stream";
import { matchesOverlaySource, overlaySourceChannelId, overlaySourceToken } from "./overlay-source-token";
import { prisma } from "./prisma";
import { twitchConfigured } from "./twitch";

const sourceSelect = {
  id: true, twitchUserId: true, overlayRevision: true, overlayDelaySeconds: true,
} as const;

export type OverlaySource = { token: string; delaySeconds: number };

/** Only the signed-in owner's account page may render the URL fragment. */
export async function getOverlaySource(userId: string): Promise<OverlaySource | null> {
  if (!twitchConfigured()) return null;
  const channel = await prisma.streamChannel.findUnique({ where: { userId }, select: sourceSelect });
  if (!channel) return null;
  const token = overlaySourceToken(channel);
  return token ? { token, delaySeconds: channel.overlayDelaySeconds } : null;
}

// OBS can prepare a selected series before Twitch confirms the broadcast.
// Only a verified token can read that choice. Never supply an alternative
// fixture when the selection lapses. Score and roster data stay on the
// existing public, versioned overlay data route.
export async function resolveOverlaySource(token: string, nowMs: number) {
  const id = overlaySourceChannelId(token);
  if (!id || !twitchConfigured()) return null;
  const channel = await prisma.streamChannel.findUnique({
    where: { id },
    select: {
      ...sourceSelect,
      matchSelectedAt: true,
      match: { select: streamWindowSelect },
      streams: {
        orderBy: [{ startedAt: "desc" }, { id: "desc" }],
        take: 1,
        select: { endedAt: true },
      },
    },
  });
  if (!channel || !matchesOverlaySource(token, channel)) return null;
  return {
    matchId: selectedStreamFixture(channel, nowMs)?.id ?? null,
    delaySeconds: channel.overlayDelaySeconds,
  };
}
