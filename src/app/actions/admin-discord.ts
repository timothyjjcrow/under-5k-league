"use server";

// Admin actions for the Discord integration: the league, inhouse board,
// inhouse alert and status card webhooks, the inhouse ping role, the Standin
// and Captain roles and their syncs, test posts,
// the pinned inhouse queue board, the league status card, discarding
// waiting league posts, and live stream alerts (the #live webhook, the Live
// Pings role, which games post, and removing a connected channel).

import { str } from "@/lib/form";
import { createHash } from "node:crypto";
import { claimThrottle, releaseUnsentThrottle } from "@/lib/settings";
import { discordMutationsAllowed } from "@/lib/discord-mutation-policy";
import {
  getWebhookUrl,
  sendDiscordMessage,
  testMessage,
  webhookIdOf,
  getInhouseWebhookUrl,
  getInhouseAlertWebhookUrl,
  getLeagueStatusWebhookUrl,
  sendInhouseDiscordMessage,
  getCaptainRoleId,
  getStandinRoleId,
  getLiveWebhookUrl,
  postWebhookMessage,
} from "@/lib/discord";
import {
  disconnectStreamChannel,
  finishDisconnect,
} from "@/lib/live-stream-service";
import { LIVE_GAMES } from "@/lib/live-stream";
import { LIVE_BOARD_MODE, LIVE_BOARD_MODES } from "@/lib/live-stream-board-layout";
import { runAfterResponse } from "@/lib/after-response";
import { prisma } from "@/lib/prisma";
import {
  discardWaitingLeagueAnnouncements,
  resumeLeagueAnnouncements,
} from "@/lib/league-announcement-outbox";
import { logAdminAction } from "@/lib/admin-log";
import {
  createInhouseBoard,
  removeInhouseBoard,
} from "@/lib/inhouse-board-service";
import {
  createLeagueStatusCard,
  removeLeagueStatusCard,
  syncLeagueStatus,
} from "@/lib/league-status-service";
import { getSetting, setSetting, SETTING_KEYS } from "@/lib/settings";
import type { ActionResult } from "@/lib/action-result";
import { normalizeDiscordWebhookUrl } from "@/lib/discord-webhook.mjs";
import { reconcileStandinRole } from "@/lib/standin-role-service";
import { standinRoleSyncMessage } from "@/lib/standin-role";
import { reconcileCaptainRole } from "@/lib/captain-role-service";
import { CAPTAIN_ROLE_OFF, captainRoleSyncMessage } from "@/lib/captain-role";
import { adminOrError, refresh } from "./admin-shared";

/** Save the Discord webhook used for league announcements. */
export async function setDiscordWebhook(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const value = str(formData, "discordWebhookUrl").trim();
  // The field renders EMPTY on purpose — the saved URL is a secret we never
  // send back to the browser. So a blank submit must be a no-op, not a wipe;
  // turning announcements off is the explicit clearDiscordWebhook action.
  if (!value) {
    return {
      message:
        "No change — paste a new URL to replace it, or press \u201cRemove webhook\u201d to turn announcements off.",
    };
  }
  const webhookUrl = normalizeDiscordWebhookUrl(value);
  if (!webhookUrl) {
    return {
      error:
        "That doesn't look like a Discord webhook URL (https://discord.com/api/webhooks/…)",
    };
  }
  // Moving to a webhook for a DIFFERENT channel strands the queue board: we
  // could no longer edit it, and it would sit in the old channel forever
  // showing a frozen count. Tear it down while the old credential is still the
  // configured one, i.e. before the save below. A regenerated token for the
  // SAME webhook keeps its id, so that case correctly leaves the board alone.
  const prevId = webhookIdOf(await getInhouseWebhookUrl());
  const nextId = webhookIdOf(
    (await getSetting(SETTING_KEYS.INHOUSE_WEBHOOK_URL)) ||
      process.env.DISCORD_INHOUSE_WEBHOOK_URL ||
      webhookUrl,
  );
  // Only tears the board down when the league webhook IS the effective inhouse
  // one (i.e. no separate inhouse webhook is set) — otherwise the board lives
  // in its own channel and this change doesn't touch it.
  const movedChannel = !!prevId && !!nextId && prevId !== nextId;
  // force: the old credential is about to stop being the configured one, so
  // "keep the row and retry later" isn't an option — after the save we could
  // never edit or delete that message again.
  const torndown = movedChannel
    ? await removeInhouseBoard({ force: true })
    : null;

  await setSetting(SETTING_KEYS.DISCORD_WEBHOOK_URL, webhookUrl);
  // Posts held back by the old webhook (deleted, token changed) try the new
  // one on the next run instead of waiting out their slowest retry.
  const waiting = await resumeLeagueAnnouncements().catch(() => 0);
  await logAdminAction({
    action: "setDiscordWebhook",
    summary: `Replaced the league announcement webhook${movedChannel ? (torndown?.orphaned ? "; the old queue board may be orphaned" : "; the old queue board was removed") : ""}`,
  });
  refresh();
  const backlog =
    waiting > 0
      ? ` ${waiting} waiting post${waiting === 1 ? "" : "s"} will go out over the next few minutes, oldest first — discard them on this card if they're out of date.`
      : "";
  return {
    message: !movedChannel
      ? `Webhook saved — announcements are on.${backlog}`
      : torndown?.orphaned
        ? `Webhook saved — announcements are on.${backlog} The old queue board is still in the old channel and can no longer be updated; delete that message by hand, then post a new board below.`
        : `Webhook saved — announcements are on.${backlog} The queue board was removed from the old channel; post a new one below.`,
  };
}

/**
 * Discard the league posts still waiting for Discord — the stale backlog a
 * webhook outage leaves behind. Only posts queued up to the newest one the
 * admin was shown (`upTo`) are discarded, so nothing queued after the page
 * loaded is dropped unseen.
 */
export async function discardWaitingDiscordPosts(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const upToMs = Number(str(formData, "upTo"));
  if (!Number.isSafeInteger(upToMs) || upToMs <= 0) {
    return { error: "Reload the page and try again." };
  }
  const postId = formData.has("postId")
    ? str(formData, "postId").trim()
    : undefined;
  if (postId === "" || Number.isNaN(new Date(upToMs).getTime())) {
    return { error: "Reload the queue and select the post again." };
  }
  const discarded = await discardWaitingLeagueAnnouncements(
    new Date(upToMs),
    postId,
  );
  if (discarded > 0) {
    await logAdminAction({
      action: "discardWaitingDiscordPosts",
      summary: `Discarded ${discarded} league Discord post(s) that were waiting to be sent`,
    });
  }
  refresh();
  return {
    message:
      discarded > 0
        ? `Discarded ${discarded} waiting post${discarded === 1 ? "" : "s"} — ${discarded === 1 ? "it" : "they"} won't be posted.`
        : "No post was removed. It may already be sending or have left the queue.",
  };
}

/** Turn off Discord announcements by removing the stored webhook. */
export async function clearDiscordWebhook(
  _prev: ActionResult,
  _fd: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  // Delete the board FIRST — it needs the credential we're about to remove,
  // and a pinned message frozen at a stale count is the worst thing this
  // feature can leave behind.
  // Same rule: only our problem if the league webhook is what the board rides.
  const separate =
    !!(await getSetting(SETTING_KEYS.INHOUSE_WEBHOOK_URL)) ||
    !!process.env.DISCORD_INHOUSE_WEBHOOK_URL;
  const torndown = separate
    ? { orphaned: false }
    : await removeInhouseBoard({ force: true });
  await setSetting(SETTING_KEYS.DISCORD_WEBHOOK_URL, "");
  await logAdminAction({
    action: "clearDiscordWebhook",
    summary: `Removed the league announcement webhook${torndown.orphaned ? "; the old queue board may be orphaned" : ""}`,
  });
  refresh();
  return {
    message: torndown.orphaned
      ? "Webhook removed — announcements are off. Discord didn't confirm deleting the queue board, so delete that message by hand."
      : "Webhook removed — announcements are off",
  };
}

/**
 * Save a SEPARATE webhook for the inhouse channel. A Discord webhook is bound
 * to the channel it was created in, so this is the only way to keep the queue
 * board, lobby pings and inhouse results out of the league-announcement
 * channel. Unset = inhouse keeps riding the league webhook.
 */
export async function setInhouseWebhook(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const value = str(formData, "inhouseWebhookUrl").trim();
  // Same rule as the league field: it renders empty because the saved URL is a
  // secret we never send back, so a blank submit is a no-op, never a wipe.
  if (!value) {
    return {
      message:
        "No change — paste a new URL to replace it, or press \u201cUse the league channel instead\u201d to stop posting inhouse to its own channel.",
    };
  }
  const webhookUrl = normalizeDiscordWebhookUrl(value);
  if (!webhookUrl) {
    return {
      error:
        "That doesn't look like a Discord webhook URL (https://discord.com/api/webhooks/…)",
    };
  }

  // The board lives in whatever channel the inhouse webhook points at, so a
  // change of channel strands it. Tear it down while the OLD credential is
  // still the configured one.
  const prevId = webhookIdOf(await getInhouseWebhookUrl());
  const moved = !!prevId && prevId !== webhookIdOf(webhookUrl);
  const torndown = moved ? await removeInhouseBoard({ force: true }) : null;

  await setSetting(SETTING_KEYS.INHOUSE_WEBHOOK_URL, webhookUrl);
  await logAdminAction({
    action: "setInhouseWebhook",
    summary: `Replaced the inhouse board webhook${moved ? (torndown?.orphaned ? "; the old board may be orphaned" : "; the old board was removed") : ""}`,
  });
  refresh();
  return {
    message: !moved
      ? "Inhouse webhook saved — queue board, lobby pings and inhouse results now post there."
      : torndown?.orphaned
        ? "Inhouse webhook saved. The old queue board couldn't be deleted — remove that message by hand, then post a new board below."
        : "Inhouse webhook saved — the old queue board was removed; post a new one below.",
  };
}

/** Send inhouse traffic back to the league webhook. */
export async function clearInhouseWebhook(
  _prev: ActionResult,
  _fd: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  // Clearing this MOVES the inhouse channel back to the league webhook, so the
  // board would be stranded in the old channel. Take it down first.
  const torndown = await removeInhouseBoard({ force: true });
  await setSetting(SETTING_KEYS.INHOUSE_WEBHOOK_URL, "");
  await logAdminAction({
    action: "clearInhouseWebhook",
    summary: `Removed the separate inhouse webhook${torndown.orphaned ? "; the old board may be orphaned" : ""}`,
  });
  refresh();
  return {
    message: torndown.orphaned
      ? "Inhouse webhook removed — inhouse posts to the league channel again. Delete the old queue board message by hand."
      : "Inhouse webhook removed — inhouse posts to the league channel again.",
  };
}

/**
 * Save a SEPARATE webhook for inhouse ALERTS — the queue ping, "match found"
 * and results — so the queue board can have a channel to itself.
 *
 * The board is read at a glance from the bottom of its channel; one alert
 * posted under it pushes it out of view, which defeats the whole design.
 */
export async function setInhouseAlertWebhook(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const value = str(formData, "inhouseAlertWebhookUrl").trim();
  if (!value) {
    return {
      message:
        "No change — paste a new URL to replace it, or press \u201cSend alerts to the board channel instead\u201d to stop using a separate alerts channel.",
    };
  }
  const webhookUrl = normalizeDiscordWebhookUrl(value);
  if (!webhookUrl) {
    return {
      error:
        "That doesn't look like a Discord webhook URL (https://discord.com/api/webhooks/…)",
    };
  }
  await setSetting(SETTING_KEYS.INHOUSE_ALERT_WEBHOOK_URL, webhookUrl);
  await logAdminAction({
    action: "setInhouseAlertWebhook",
    summary: "Replaced the separate inhouse alert webhook",
  });
  refresh();
  return {
    message:
      "Saved — queue pings, match-found and results now post there. The board channel keeps only the board.",
  };
}

/** Send inhouse alerts back to the board's channel. */
export async function clearInhouseAlertWebhook(
  _prev: ActionResult,
  _fd: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  await setSetting(SETTING_KEYS.INHOUSE_ALERT_WEBHOOK_URL, "");
  await logAdminAction({
    action: "clearInhouseAlertWebhook",
    summary:
      "Removed the separate inhouse alert webhook; alerts use the board channel",
  });
  refresh();
  return { message: "Alerts will post in the board's channel again" };
}

/**
 * Save the Discord ROLE the two interrupting inhouse messages may ping.
 *
 * This is the only thing in the whole integration that can reach a phone —
 * board edits notify nobody by design, and every other send suppresses
 * mentions. The role must be SELF-ASSIGNABLE in Discord (Server Settings →
 * Onboarding, or a Channels & Roles picker): a ping people can't opt out of
 * gets the channel muted, which is permanently worse than silence.
 */
export async function setInhousePingRole(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  // Accept a raw snowflake or a pasted <@&id> mention — both are what an admin
  // actually has to hand (right-click → Copy Role ID, or typing \@role).
  const raw = str(formData, "inhousePingRoleId").trim();
  const id = raw.replace(/^<@&(\d+)>$/, "$1");
  if (!id) {
    await setSetting(SETTING_KEYS.INHOUSE_PING_ROLE_ID, "");
    await logAdminAction({
      action: "setInhousePingRole",
      summary: "Disabled the inhouse Discord role ping",
    });
    refresh();
    return { message: "Role ping off — inhouse messages won't notify anyone" };
  }
  if (!/^\d{15,25}$/.test(id)) {
    return {
      error:
        "That doesn't look like a role id. In Discord: Server Settings → Roles → right-click the role → Copy Role ID (needs Developer Mode).",
    };
  }
  await setSetting(SETTING_KEYS.INHOUSE_PING_ROLE_ID, id);
  await logAdminAction({
    action: "setInhousePingRole",
    summary: `Set the inhouse Discord ping role to ${id}`,
  });
  refresh();
  return {
    message:
      "Role saved — the queue-filling and match-found messages will ping it. Make sure members can self-assign it.",
  };
}

/**
 * Save the Discord role the bot keeps on the season's standins and free
 * agents ("Standin", Tim's call 2026-11-17; who holds it is
 * holdsStandinRole in standin-role.ts). Blank turns it off: the site then
 * leaves the role alone. Saving gives it to everyone who should hold it,
 * after the response, through the refresh below.
 */
export async function saveStandinRole(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  // A raw snowflake or a pasted <@&id> mention, as for the other roles.
  const id = str(formData, "standinRoleId")
    .trim()
    .replace(/^<@&(\d+)>$/, "$1");
  if (id && !/^\d{15,25}$/.test(id)) {
    return {
      error:
        "That doesn't look like a role id. In Discord: Server Settings → Roles → right-click the role → Copy Role ID (needs Developer Mode).",
    };
  }
  if (id && id === (await getCaptainRoleId())) {
    return { error: SAME_ROLE_ERROR };
  }
  await setSetting(SETTING_KEYS.STANDIN_ROLE_ID, id);
  await logAdminAction({
    action: "saveStandinRole",
    summary: id
      ? `Set the Standin Discord role to ${id}`
      : "Turned off the Standin Discord role",
  });
  refresh();
  return {
    message: id
      ? "Standin role saved: the site gives it to the season's standins and free agents in the next few seconds, and keeps it right as they sign up, withdraw or get signed. Press \u201cSync Standin role now\u201d to check everyone in the server against the list."
      : "Standin role off: the site leaves that role alone now.",
  };
}

/**
 * Read every member the Standin role rule is about, live, and fix whoever
 * differs (standin-role-service.ts reconcileStandinRole). The toast gives
 * the counts.
 */
export async function syncStandinRoleNow(
  _prev: ActionResult,
  _formData: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const result = await reconcileStandinRole();
  if (!result.ok) return { error: result.error };
  const { counts } = result;
  await logAdminAction({
    action: "syncStandinRoleNow",
    summary: `Synced the Standin Discord role: ${counts.holders} should hold it, gave ${counts.given}, took off ${counts.taken}, ${counts.notInServer} not in the server, ${counts.failed} unanswered`,
  });
  refresh();
  const message = standinRoleSyncMessage(counts);
  return counts.forbidden ? { error: message } : { message };
}

/** Standin and Captain on one role would fight: each pass takes the other's
 *  holders off it. */
const SAME_ROLE_ERROR =
  "That's the role the site keeps for the other list (Standin or Captain). Pick a separate role for each.";

/**
 * Save the Discord role the bot keeps on the active season's captains
 * ("Captain", 2026-12-01; who holds it is holdsCaptainRole in
 * captain-role.ts). Blank turns it off (stored as "off", since nothing saved
 * means the league's default role): the site then leaves the role alone.
 * Saving gives it to the captains after the response, through the refresh.
 */
export async function saveCaptainRole(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  // A raw snowflake or a pasted <@&id> mention, as for the other roles.
  const id = str(formData, "captainRoleId")
    .trim()
    .replace(/^<@&(\d+)>$/, "$1");
  if (id && !/^\d{15,25}$/.test(id)) {
    return {
      error:
        "That doesn't look like a role id. In Discord: Server Settings → Roles → right-click the role → Copy Role ID (needs Developer Mode).",
    };
  }
  if (id && id === (await getStandinRoleId())) {
    return { error: SAME_ROLE_ERROR };
  }
  await setSetting(SETTING_KEYS.CAPTAIN_ROLE_ID, id || CAPTAIN_ROLE_OFF);
  await logAdminAction({
    action: "saveCaptainRole",
    summary: id
      ? `Set the Captain Discord role to ${id}`
      : "Turned off the Captain Discord role",
  });
  refresh();
  return {
    message: id
      ? "Captain role saved: in the next few seconds the site gives it to this season's captains and, the first time it keeps this role, takes it off earlier seasons' captains; then it keeps it right as captains are added, removed or changed. Press \u201cSync Captain role now\u201d to check everyone in the server against the list."
      : "Captain role off: the site leaves that role alone now.",
  };
}

/**
 * Read every member the Captain role rule is about (every captain the league
 * has had, and the ledger), live, and fix whoever differs
 * (captain-role-service.ts reconcileCaptainRole). The toast gives the counts.
 */
export async function syncCaptainRoleNow(
  _prev: ActionResult,
  _formData: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const result = await reconcileCaptainRole();
  if (!result.ok) return { error: result.error };
  const { counts } = result;
  await logAdminAction({
    action: "syncCaptainRoleNow",
    summary: `Synced the Captain Discord role: ${counts.holders} should hold it, gave ${counts.given}, took off ${counts.taken}, ${counts.notInServer} not in the server, ${counts.failed} unanswered`,
  });
  refresh();
  const message = captainRoleSyncMessage(counts);
  return counts.forbidden ? { error: message } : { message };
}

/** Post a test message to whichever channel inhouse currently uses. */
async function runWebhookTest(url: string, send: () => Promise<boolean>) {
  if (!discordMutationsAllowed())
    return { error: "Discord writes are off in this environment." };
  // Alerts may use the league fallback. Share the limit by webhook, including
  // across admin sessions, without keeping the token in the throttle key.
  const key =
    "discordTest:" +
    createHash("sha256")
      .update(webhookIdOf(url) || url)
      .digest("hex");
  const now = Date.now();
  if (!(await claimThrottle(key, 60, now))) {
    return {
      error:
        "A test was already requested for this webhook. Check the channel or try again in a minute.",
    };
  }
  if (!(await send().catch(() => false))) {
    await releaseUnsentThrottle(key, now);
    return {
      error:
        "Test failed. Check the saved webhook and its permissions before retrying.",
    };
  }
  return null;
}

export async function testInhouseWebhook(
  _prev: ActionResult,
  _fd: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  // Gate on the ALERT resolver — the one the send below actually rides
  // (alerts fall back alert → board → league). Gating on the board resolver
  // refused alert-webhook-only leagues a test their send would deliver.
  const url = await getInhouseAlertWebhookUrl();
  if (!url) {
    return { error: "Set a webhook first" };
  }
  const problem = await runWebhookTest(url, () =>
    sendInhouseDiscordMessage(testMessage()),
  );
  return (
    problem ?? {
      message:
        "Test message sent — check the channel your inhouse alerts post to",
    }
  );
}

/**
 * Post the live inhouse queue board — ONE message the site rewrites in place
 * as players join and leave, so the channel gets a live count without a new
 * message per join.
 */
export async function postInhouseBoard(
  _prev: ActionResult,
  _fd: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const res = await createInhouseBoard();
  refresh();
  return res.ok
    ? {
        message:
          "Board posted — right-click it in Discord and Pin it so it never scrolls away.",
      }
    : { error: res.error ?? "Could not post the board" };
}

/** Delete the queue board message and stop updating it. */
export async function deleteInhouseBoard(
  _prev: ActionResult,
  _fd: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const res = await removeInhouseBoard();
  refresh();
  if (!res.ok) return { error: res.error ?? "Could not remove the board" };
  // Never claim a message was deleted when it wasn't — an orphaned board is
  // pinned forever at a frozen count and nothing here can touch it again.
  return {
    message: res.orphaned
      ? "Cleared the board record — Discord may still have an untracked message. Check the channel and delete it by hand before posting again."
      : "Queue board removed",
  };
}

/**
 * Save the webhook for the league status card. A webhook posts only in the
 * channel it was made in, so this is what puts the card in #schedule (or
 * wherever the admin made it). A move to a different channel strands the card
 * it would no longer be able to edit: take it down first, while the old
 * credential is still the configured one.
 */
export async function setLeagueStatusWebhook(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const value = str(formData, "leagueStatusWebhookUrl").trim();
  // Renders empty on purpose (the saved URL is a secret), so a blank submit
  // is a no-op; turning the card off is the explicit Remove action.
  if (!value) {
    return {
      message:
        "No change — paste a new URL to replace it, or press “Remove status card webhook” to turn the card off.",
    };
  }
  const webhookUrl = normalizeDiscordWebhookUrl(value);
  if (!webhookUrl) {
    return {
      error:
        "That doesn't look like a Discord webhook URL (https://discord.com/api/webhooks/…)",
    };
  }
  const prevId = webhookIdOf(await getLeagueStatusWebhookUrl());
  const moved = !!prevId && prevId !== webhookIdOf(webhookUrl);
  const torndown = moved ? await removeLeagueStatusCard({ force: true }) : null;
  await setSetting(SETTING_KEYS.LEAGUE_STATUS_WEBHOOK_URL, webhookUrl);
  await logAdminAction({
    action: "setLeagueStatusWebhook",
    summary: `Replaced the status card webhook${moved ? (torndown?.orphaned ? "; the old card may be orphaned" : "; the old card was removed") : ""}`,
  });
  refresh();
  return {
    message: !moved
      ? "Status card webhook saved — post the card below."
      : torndown?.orphaned
        ? "Status card webhook saved. The old card couldn't be deleted — remove that message by hand, then post a new card below."
        : "Status card webhook saved — the old card was removed; post a new one below.",
  };
}

/** Turn the status card off: delete it, then forget the webhook. */
export async function clearLeagueStatusWebhook(
  _prev: ActionResult,
  _fd: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  // Delete the card FIRST: it needs the credential we're about to remove.
  const torndown = await removeLeagueStatusCard({ force: true });
  await setSetting(SETTING_KEYS.LEAGUE_STATUS_WEBHOOK_URL, "");
  await logAdminAction({
    action: "clearLeagueStatusWebhook",
    summary: `Removed the status card webhook${torndown.orphaned ? "; the old card may be orphaned" : ""}`,
  });
  refresh();
  return {
    message: torndown.orphaned
      ? "Status card webhook removed. Discord didn't confirm deleting the card, so delete that message by hand."
      : "Status card webhook removed — the card is off.",
  };
}

/** Post the league status card: one message the site keeps up to date. */
export async function postLeagueStatusCard(
  _prev: ActionResult,
  _fd: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const res = await createLeagueStatusCard();
  refresh();
  return res.ok
    ? {
        message:
          "Status card posted — it updates itself from now on. Keep it the newest message in its channel (a read-only channel works best).",
      }
    : { error: res.error ?? "Could not post the status card" };
}

/** Delete the status card message and stop updating it. */
export async function deleteLeagueStatusCard(
  _prev: ActionResult,
  _fd: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const res = await removeLeagueStatusCard();
  refresh();
  if (!res.ok)
    return { error: res.error ?? "Could not remove the status card" };
  return {
    message: res.orphaned
      ? "Cleared the card record — Discord may still have an untracked message. Check the channel and delete it by hand before posting again."
      : "Status card removed",
  };
}

/** Bring the status card up to date now instead of after the next change. */
export async function updateLeagueStatusCardNow(
  _prev: ActionResult,
  _fd: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const outcome = await syncLeagueStatus();
  refresh();
  switch (outcome) {
    case "edited":
      return { message: "Status card updated" };
    case "unchanged":
      return { message: "The status card is already up to date" };
    case "throttled":
      return {
        message:
          "The card was just updated — it catches up within a few seconds",
      };
    case "gone":
      return {
        error:
          "The card message is gone from Discord (deleted, or its webhook was). Post a new card below.",
      };
    case "stranded":
      return {
        error:
          "The card was posted with a different webhook, so it can't be edited from here. Post a new card below and delete the old message by hand.",
      };
    case "failed":
      return {
        error: "Discord didn't accept the edit — try again in a moment",
      };
    default:
      return { error: "The status card isn't posted" };
  }
}

/** Post a test message so the admin can confirm the webhook works. */
export async function testDiscordWebhook(
  _prev: ActionResult,
  _fd: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const configured = await getWebhookUrl();
  if (!configured) return { error: "Set a webhook URL first" };
  // A webhook check must report this exact network attempt. Ordinary league
  // announcements are durably queued, where `true` means accepted by the
  // outbox rather than necessarily accepted by Discord already.
  const problem = await runWebhookTest(configured, () =>
    sendDiscordMessage(testMessage(), undefined, {
      durable: false,
    }),
  );
  if (problem) return problem;
  // The webhook works, so posts paused behind an earlier refusal try again
  // on the next run.
  if ((await resumeLeagueAnnouncements().catch(() => 0)) > 0) refresh();
  return { message: "Test message sent — check your Discord" };
}

/**
 * Save the webhook for live stream posts, made in the league's #live channel.
 * A post a different webhook sent can't be edited, so a stream live while
 * the webhook moves keeps its "is live" post; its end isn't edited in.
 */
export async function setLiveWebhook(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const value = str(formData, "liveWebhookUrl").trim();
  // Renders empty on purpose (the saved URL is a secret), so a blank submit
  // is a no-op; turning posts off is the explicit Remove action.
  if (!value) {
    return {
      message:
        "No change — paste a new URL to replace it, or press “Remove #live webhook” to stop live posts.",
    };
  }
  const webhookUrl = normalizeDiscordWebhookUrl(value);
  if (!webhookUrl) {
    return {
      error:
        "That doesn't look like a Discord webhook URL (https://discord.com/api/webhooks/…)",
    };
  }
  const oldId = webhookIdOf(await getLiveWebhookUrl());
  if (oldId !== webhookIdOf(webhookUrl)) await setSetting(LIVE_BOARD_MODE, "");
  await setSetting(SETTING_KEYS.LIVE_WEBHOOK_URL, webhookUrl);
  await logAdminAction({
    action: "setLiveWebhook",
    summary: "Replaced the #live webhook for live stream posts",
  });
  refresh();
  return {
    message:
      "#live webhook saved — connected players' streams post there when they go live.",
  };
}

/** Stop live stream posts: forget the #live webhook. */
export async function clearLiveWebhook(
  _prev: ActionResult,
  _fd: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  await setSetting(LIVE_BOARD_MODE, "");
  await setSetting(SETTING_KEYS.LIVE_WEBHOOK_URL, "");
  await logAdminAction({
    action: "clearLiveWebhook",
    summary: "Removed the #live webhook; live stream posts are off",
  });
  refresh();
  return {
    message:
      "#live webhook removed — streams are still recorded, but nothing posts.",
  };
}

/** Post a test message through the #live webhook. */
export async function testLiveWebhook(
  _prev: ActionResult,
  _fd: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const url = await getLiveWebhookUrl();
  if (!url) return { error: "Set the #live webhook first" };
  const sent = await postWebhookMessage(url, {
    content:
      "✅ Test from GGD2L: when a player who connected Twitch goes live, the post appears here.",
  });
  if (!sent) {
    return { error: "Discord rejected the message — double-check the URL" };
  }
  return { message: "Test message sent — check #live" };
}

/**
 * Save the role #live posts ping ("Live Pings"). It must be self-assignable
 * (Discord onboarding, or /me's toggle): a ping people can't opt out of gets
 * the channel muted. Blank turns pings off.
 */
export async function setLivePingRoleId(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const raw = str(formData, "livePingRoleId").trim();
  const id = raw.replace(/^<@&(\d+)>$/, "$1");
  if (!id) {
    await setSetting(SETTING_KEYS.LIVE_PING_ROLE_ID, "");
    await logAdminAction({
      action: "setLivePingRoleId",
      summary: "Turned off the Live Pings role ping",
    });
    refresh();
    return { message: "Live pings off — #live posts won't notify anyone" };
  }
  if (!/^\d{15,25}$/.test(id)) {
    return {
      error:
        "That doesn't look like a role id. In Discord: Server Settings → Roles → right-click the role → Copy Role ID (needs Developer Mode).",
    };
  }
  const others = await Promise.all([
    getSetting(SETTING_KEYS.INHOUSE_PING_ROLE_ID),
    getStandinRoleId(),
    getCaptainRoleId(),
  ]);
  if (others.includes(id)) {
    return {
      error:
        "That's the id of another role the site uses. Live Pings needs its own role.",
    };
  }
  await setSetting(SETTING_KEYS.LIVE_PING_ROLE_ID, id);
  await logAdminAction({
    action: "setLivePingRoleId",
    summary: `Set the Live Pings role to ${id}`,
  });
  refresh();
  return {
    message:
      "Role saved — a #live post pings it, at most once per streamer every 6 hours. Make sure members can give it to themselves.",
  };
}

/** A new board, especially a weekly volunteer post, always needs explicit
 * consent in this league. A webhook change resets the mode. */
export async function setLiveBoardMode(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const value = str(formData, "boardMode");
  if (formData.getAll("boardMode").length !== 1 || !LIVE_BOARD_MODES.some(mode => mode === value)) {
    return { error: "Choose a Discord posting mode." };
  }
  if (value !== "individual" && (!discordMutationsAllowed() || !await getLiveWebhookUrl())) {
    return { error: "Configure an active #live webhook first." };
  }
  await setSetting(LIVE_BOARD_MODE, value === "individual" ? "" : value);
  await logAdminAction({ action: "setLiveBoardMode", summary: "Changed #live posting mode to " + value });
  refresh();
  return { message: "Discord posting preferences saved. Boards update on the next scheduled check." };
}

/** Which streams get a #live post: Dota 2 only, or any game. */
export async function setLiveGames(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const value = str(formData, "liveGames");
  if (value !== LIVE_GAMES.DOTA && value !== LIVE_GAMES.ANY) {
    return { error: "Pick Dota 2 only or any game." };
  }
  await setSetting(SETTING_KEYS.LIVE_GAMES, value);
  await logAdminAction({
    action: "setLiveGames",
    summary:
      value === LIVE_GAMES.ANY
        ? "Live stream posts: any game"
        : "Live stream posts: Dota 2 only",
  });
  refresh();
  return {
    message:
      value === LIVE_GAMES.ANY
        ? "Saved — every stream gets a #live post, whatever the game."
        : "Saved — only Dota 2 streams get a #live post.",
  };
}

/**
 * Remove a player's connected Twitch channel (a channel that isn't theirs,
 * or one that posts what the league doesn't want). They can connect again.
 */
export async function removeStreamChannel(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const userId = str(formData, "userId");
  const user = userId
    ? await prisma.user.findUnique({
        where: { id: userId },
        select: { name: true },
      })
    : null;
  const removed = user ? await disconnectStreamChannel(userId) : null;
  if (!removed) return { message: "That channel was already removed." };
  await runAfterResponse(() => finishDisconnect(removed));
  await logAdminAction({
    action: "removeStreamChannel",
    summary: `Removed ${user?.name ?? "a player"}'s connected Twitch channel`,
  });
  refresh();
  return { message: `Removed ${user?.name ?? "the player"}'s Twitch channel.` };
}
