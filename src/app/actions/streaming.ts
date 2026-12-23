"use server";

// /me's Streaming card (docs/features/discord.md#live-streams): the player's
// TV and #live switches, Disconnect, and the Live Pings opt-in. The
// sign-in itself is the Connect Twitch route (/api/auth/twitch).

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { updatePlayerStream } from "@/lib/match-stream-service";
import { rateLimit } from "@/lib/rate-limit";
import { twitchConfigured } from "@/lib/twitch";
import { str } from "@/lib/form";
import type { ActionResult } from "@/lib/action-result";
import { claimThrottle } from "@/lib/settings";
import { runAfterResponse } from "@/lib/after-response";
import { discordMutationsAllowed } from "@/lib/discord-mutation-policy";
import {
  INHOUSE_PING_TOGGLE_THROTTLE_SECONDS,
  getLivePingRoleConfig,
  livePingToggleKey,
  setLivePingRole,
} from "@/lib/discord-roles";
import {
  disconnectStreamChannel,
  finishDisconnect,
  setStreamAnnounce,
} from "@/lib/live-stream-service";

/** Publish personal Dota broadcasts, withdraw them, or check an already-live
 * channel. A player can always withdraw, including during a Twitch outage. */
export async function setPlayerStreamSharing(
  _prev: ActionResult, data: FormData,
): Promise<ActionResult> {
  let user;
  try {
    user = await requireUser();
  } catch {
    return { error: "Sign in required" };
  }
  const intent = data.get("intent");
  const channelId = data.get("channelId");
  if (typeof channelId !== "string" || !channelId || channelId.length > 64 ||
      data.getAll("intent").length !== 1 || data.getAll("channelId").length !== 1 ||
      (intent !== "show" && intent !== "hide" && intent !== "check")) {
    return { error: "Choose a streaming option." };
  }
  if (intent !== "hide") {
    if (!twitchConfigured()) return { error: "Twitch is unavailable." };
    if (!rateLimit(`player-stream:${user.id}`, { limit: 6, windowMs: 60_000 }, Date.now()).allowed) {
      return { error: "Please wait a minute before checking Twitch again." };
    }
  }
  const result = await updatePlayerStream(user.id, channelId, intent);
  revalidatePath("/");
  revalidatePath("/watch");
  revalidatePath("/me");
  revalidatePath("/watch/studio");
  return result;
}

/** Turn the player's own #live posts on or off. */
export async function setStreamAnnounceOptIn(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  let user;
  try {
    user = await requireUser();
  } catch {
    return { error: "Sign in required" };
  }
  const channelId = str(formData, "channelId");
  const on = str(formData, "on") === "1";
  if (!channelId || !(await setStreamAnnounce(user.id, on, channelId))) {
    return { error: "Check your Twitch connection and try again." };
  }
  revalidatePath("/me");
  revalidatePath("/watch/studio");
  return {
    message: on
      ? "Automatic #live posts on."
      : "Automatic announcements off. Matches you choose to share can still appear in #live.",
  };
}

/** Remove the player's Twitch channel: the site stops watching it. */
export async function disconnectTwitch(
  _prev: ActionResult,
  _formData: FormData,
): Promise<ActionResult> {
  let user;
  try {
    user = await requireUser();
  } catch {
    return { error: "Sign in required" };
  }
  const removed = await disconnectStreamChannel(user.id);
  if (!removed) return { message: "Your Twitch wasn't connected." };
  // Closing a live post and deleting Twitch's subscriptions both call out,
  // so they run after the response; the row is already gone.
  await runAfterResponse(() => finishDisconnect(removed));
  revalidatePath("/me");
  revalidatePath("/watch/studio");
  return { message: "Twitch disconnected. The site no longer watches your channel." };
}

/**
 * The Live Pings role: a Discord notification when a league player goes
 * live. The site gives the role on the OAuth-proven `discordId`, like the
 * inhouse ping; Discord's own onboarding can give it too.
 */
export async function setLivePingOptIn(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  let user;
  try {
    user = await requireUser();
  } catch {
    return { error: "Sign in required" };
  }
  if (!discordMutationsAllowed()) {
    return {
      error:
        "Discord role changes are disabled in this preview so it cannot alter the live server.",
    };
  }
  const on = str(formData, "on") === "1";
  const me = await prisma.user.findUnique({
    where: { id: user.id },
    select: { discordId: true },
  });
  if (!me?.discordId) {
    return { error: "Link your Discord account first — then you can opt in." };
  }
  const cfg = await getLivePingRoleConfig();
  if (!cfg) {
    return { error: "Live pings aren't set up yet — ask an admin." };
  }
  // One bot-token role write per press, so a per-player throttle like the
  // inhouse ping's. A store failure lets the press through.
  let claimed = true;
  try {
    claimed = await claimThrottle(
      livePingToggleKey(user.id),
      INHOUSE_PING_TOGGLE_THROTTLE_SECONDS,
      Date.now(),
    );
  } catch {
    claimed = true;
  }
  if (!claimed) {
    return {
      error: "You just changed that — give it a few seconds, then try again.",
    };
  }
  const res = await setLivePingRole(me.discordId, on, cfg);
  revalidatePath("/me");
  revalidatePath("/watch/studio");
  if (res === "ok") {
    return {
      message: on
        ? "You'll get pinged when a league player goes live."
        : "Live pings off — you won't be notified when players go live.",
    };
  }
  if (res === "not-a-member") {
    return {
      error:
        "You're not in the league's Discord server — join it first, then try again.",
    };
  }
  if (res === "forbidden") {
    return {
      error:
        "Discord wouldn't let us change that role. An admin needs to move the bot's role above the Live Pings role.",
    };
  }
  return { error: "Discord didn't respond — try again in a moment." };
}
