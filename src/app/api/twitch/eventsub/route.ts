import { NextRequest, NextResponse } from "next/server";
import { invalidateAutomationGateBestEffort } from "@/lib/automation-gate-invalidation";
import { runAfterResponse } from "@/lib/after-response";
import {
  EVENTSUB_MAX_BODY_BYTES,
  eventsubChallenge,
  eventsubTimestampFresh,
  parseEventsubNotification,
  revokedTwitchUserId,
  twitchWatchConfigured,
  verifyEventsubSignature,
} from "@/lib/twitch";
import {
  afterChannelUpdate,
  afterStreamOnline,
  markChannelUnwatched,
  recordChannelUpdate,
  recordStreamOffline,
  recordStreamOnline,
  refreshLivePost,
} from "@/lib/live-stream-service";

// Twitch EventSub deliveries for live stream alerts
// (docs/features/discord.md#live-streams): a watched channel went live, went
// offline or changed its title or category. Every delivery is HMAC-signed
// with TWITCH_EVENTSUB_SECRET and checked before anything is read; a stale
// one (Twitch's 10-minute replay window) is refused. The route records the
// change and answers at once (Twitch retries anything slow); the Twitch read
// and the Discord post run after the response. This is an authenticated
// event, not scheduled work: the worker stays the only clock.
const empty = (status: number) => new NextResponse(null, { status });

export async function POST(req: NextRequest) {
  const secret = process.env.TWITCH_EVENTSUB_SECRET;
  if (!twitchWatchConfigured() || !secret) return empty(404);
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > EVENTSUB_MAX_BODY_BYTES) return empty(413);
  const body = await req.text();
  if (Buffer.byteLength(body) > EVENTSUB_MAX_BODY_BYTES) return empty(413);

  const timestamp = req.headers.get("twitch-eventsub-message-timestamp");
  if (
    !verifyEventsubSignature({
      secret,
      messageId: req.headers.get("twitch-eventsub-message-id"),
      timestamp,
      body,
      signature: req.headers.get("twitch-eventsub-message-signature"),
    }) ||
    !eventsubTimestampFresh(timestamp, Date.now())
  ) {
    return empty(403);
  }
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return empty(400);
  }

  switch (req.headers.get("twitch-eventsub-message-type")) {
    case "webhook_callback_verification": {
      const challenge = eventsubChallenge(json);
      if (!challenge) return empty(400);
      return new NextResponse(challenge, {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }
    case "revocation": {
      const twitchUserId = revokedTwitchUserId(json);
      if (twitchUserId) await markChannelUnwatched(twitchUserId);
      return empty(204);
    }
    case "notification":
      break;
    default:
      return empty(204);
  }

  const ev = parseEventsubNotification(json);
  if (!ev) return empty(204);
  if (ev.kind === "online") {
    const record = await recordStreamOnline(ev);
    if (record) {
      await runAfterResponse(async () => {
        try {
          await afterStreamOnline(record, ev.twitchUserId);
        } finally {
          invalidateAutomationGateBestEffort();
        }
      });
    }
  } else if (ev.kind === "offline") {
    const ended = await recordStreamOffline(ev.twitchUserId);
    if (ended.length > 0) {
      invalidateAutomationGateBestEffort();
      await runAfterResponse(async () => {
        for (const id of ended) await refreshLivePost(id);
      });
    }
  } else {
    const liveStreamId = await recordChannelUpdate(ev);
    if (liveStreamId) {
      invalidateAutomationGateBestEffort();
      await runAfterResponse(() => afterChannelUpdate(liveStreamId));
    }
  }
  return empty(204);
}
