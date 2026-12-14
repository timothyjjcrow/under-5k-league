import { sendDiscordMessage } from "./discord";
import { standinOfferNoticeKey } from "./captain-notices";
import { claimThrottle, releaseUnsentThrottle } from "./settings";
import { STANDIN_OFFER_PING_THROTTLE_SECONDS } from "./standin-offer";
import type { StandinOfferResult } from "./standin-offer-service";

/**
 * The one Discord post a new offer can send: that side's captain, told that
 * someone can play. Called by an action after `offerToStandIn` has stored
 * the offer, never inside a transaction. The claim lets the first offer
 * through and holds the rest of the window, so a list filling up is one
 * ping; it is claimed last, after the write it follows. Best-effort: the
 * offer stands, and the captain's card lists it either way.
 */
export async function sendStandinOfferPost(
  result: StandinOfferResult,
): Promise<void> {
  if (!result.ok || !result.post) return;
  const { post } = result;
  const nowMs = Date.now();
  try {
    if (!(await claimThrottle(post.throttleKey, STANDIN_OFFER_PING_THROTTLE_SECONDS, nowMs))) return;
    const queued = await sendDiscordMessage(post.announcement, post.mentions, {
      dedupeKey: standinOfferNoticeKey(
        post.matchId, post.teamId, post.scheduleRevision,
        post.captainId, post.volunteerId, nowMs,
      ),
      // Beyond the window another offer can already have asked this captain.
      expiresAt: new Date(nowMs + STANDIN_OFFER_PING_THROTTLE_SECONDS * 1000),
    }).catch(() => false);
    if (!queued) await releaseUnsentThrottle(post.throttleKey, nowMs);
  } catch {
    // Never let a post undo or fail the offer.
  }
}
