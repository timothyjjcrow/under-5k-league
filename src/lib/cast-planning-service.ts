import type { Prisma } from "@prisma/client";
import { canPlanCast, canRequestLiveAlert } from "./cast-planning";
import { castRemindersEnabled } from "./cast-reminders";
import { readStreamKind, STREAM_EARLY_MS, streamWindowSelect, type StreamKind } from "./match-stream";
import { prisma } from "./prisma";
import { isRecordNotFound, isUniqueViolation } from "./prisma-errors";
import { retrySerializable } from "./serializable-retry";
import { OVERLAY_MATCH_ID } from "./stream-overlay-page";
import { twitchConfigured } from "./twitch";
import { UserFacingError } from "./user-facing-error";

type Series = { matchId: string; scheduledAt: string };
type PlanChange = Series & { kind: StreamKind | "cancel"; previousKind: StreamKind | ""; backup: boolean; previousBackup: boolean };
type InterestChange = Series & { intent: "interested" | "remove" | "remind" | "mute" | "live" | "mute-live" | "opening" | "mute-opening" };

function field(data: FormData, name: string): string {
  const values = data.getAll(name);
  if (values.length !== 1 || typeof values[0] !== "string" || values[0].length > 64) {
    throw new UserFacingError("Invalid broadcast details. Please refresh the page.");
  }
  return values[0];
}

function series(data: FormData): Series {
  const matchId = field(data, "matchId");
  if (!OVERLAY_MATCH_ID.test(matchId)) throw new UserFacingError("Choose a series.");
  return { matchId, scheduledAt: field(data, "scheduledAt") };
}

export function readPlanChange(data: FormData): PlanChange {
  const kind = field(data, "kind");
  const previousKind = field(data, "previousKind");
  const next = kind === "cancel" ? kind : readStreamKind(kind);
  const prior = previousKind === "" ? "" : readStreamKind(previousKind);
  if (!next || prior === undefined || (next === "cancel" && !prior)) {
    throw new UserFacingError("Choose a broadcast type.");
  }
  const backup = data.has("backup") ? field(data, "backup") : "0";
  const previousBackup = data.has("previousBackup") ? field(data, "previousBackup") : "0";
  if (!["0", "1"].includes(backup) || !["0", "1"].includes(previousBackup)) {
    throw new UserFacingError("Choose a primary or backup broadcast.");
  }
  return { ...series(data), kind: next, previousKind: prior, backup: backup === "1", previousBackup: previousBackup === "1" };
}

export function readInterestChange(data: FormData): InterestChange {
  const intent = field(data, "intent");
  if (intent !== "interested" && intent !== "remove" && intent !== "remind" && intent !== "mute" &&
      intent !== "live" && intent !== "mute-live" && intent !== "opening" && intent !== "mute-opening") {
    throw new UserFacingError("Choose a viewing preference.");
  }
  return { ...series(data), intent };
}

const stale = "Your broadcast preferences changed. Refresh the page and try again.";

async function write(run: (tx: Prisma.TransactionClient) => Promise<string>) {
  try {
    return await retrySerializable(() => prisma.$transaction(run, { isolationLevel: "Serializable" }));
  } catch (error) {
    if (isUniqueViolation(error) || isRecordNotFound(error)) throw new UserFacingError(stale);
    throw error;
  }
}

// Re-read the fixture on every retry. A response to the old kickoff time
// must not silently commit the caster or viewer to a rescheduled game.
async function checkSeries(tx: Prisma.TransactionClient, { matchId, scheduledAt }: Series, allowLive = false) {
  if (!twitchConfigured()) throw new UserFacingError("Twitch is unavailable.");
  const match = await tx.match.findUnique({ where: { id: matchId }, select: streamWindowSelect });
  if (!match || (!canPlanCast(match, Date.now()) && !(allowLive && canRequestLiveAlert(match, Date.now())))) {
    throw new UserFacingError("Broadcast planning has closed for this series.");
  }
  if (match.scheduledAt?.toISOString() !== scheduledAt) {
    throw new UserFacingError("The match time changed. Refresh the page to see the new time.");
  }
}

export function changeCastPlan(userId: string, change: PlanChange) {
  const { matchId, kind, previousKind, backup, previousBackup } = change;
  return write(async (tx) => {
    if (kind !== "cancel") await checkSeries(tx, change);
    const channel = await tx.streamChannel.findUnique({ where: { userId }, select: { id: true } });
    if (!channel) throw new UserFacingError("Connect Twitch first.");
    const key = { matchId, channelId: channel.id };
    const where = { matchId_channelId: key };
    const current = await tx.castPlan.findUnique({ where, select: { kind: true, backup: true } });
    if ((current?.kind ?? "") !== previousKind || !!current?.backup !== previousBackup) throw new UserFacingError(stale);
    if (kind === "cancel") {
      await tx.castPlan.delete({ where });
      return "Broadcast plan cancelled.";
    }
    if (current) {
      await tx.castPlan.update({ where, data: { kind, backup } });
      return "Broadcast type updated.";
    }
    // The match-night channel selection, OBS and live listing stay separate.
    await tx.castPlan.create({ data: { ...key, kind, backup } });
    return "Broadcast planned. Share this match in Studio from one hour before kickoff.";
  });
}

async function reminderAccount(userId: string) {
  if (!castRemindersEnabled()) {
    throw new UserFacingError("Discord reminders are unavailable.");
  }
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { discordId: true } });
  if (!user?.discordId || !/^\d{5,25}$/.test(user.discordId)) {
    throw new UserFacingError("Link Discord to receive a reminder.");
  }
  return user.discordId;
}

export async function changeCastInterest(userId: string, change: InterestChange) {
  const { matchId, intent } = change;
  // Keep consent pinned to one account through transaction retries.
  const discordId = intent === "remind" || intent === "live" || intent === "opening"
    ? await reminderAccount(userId) : null;
  return write(async (tx) => {
    if (intent === "opening" || intent === "mute-opening") {
      const channel = await tx.streamChannel.findUnique({ where: { userId }, select: { id: true } });
      if (!channel) throw new UserFacingError("Connect Twitch first.");
      const key = { matchId, channelId: channel.id };
      if (!discordId) {
        await tx.castPlan.updateMany({ where: key, data: { openingDiscordId: null } });
        return "Caster reminder cancelled.";
      }
      await checkSeries(tx, change);
      if (Date.parse(change.scheduledAt) <= Date.now() + STREAM_EARLY_MS) {
        throw new UserFacingError("Sharing is already open. Select this match now.");
      }
      await tx.user.update({ where: { id: userId, discordId }, data: { discordId }, select: { id: true } });
      await tx.castPlan.update({
        where: { matchId_channelId: key, openingAttemptedAt: null },
        data: { openingDiscordId: discordId },
      });
      return "You’ll get a Discord reminder when sharing opens.";
    }
    const key = { matchId, userId };
    const where = { matchId_userId: key };
    if (intent === "remove") {
      await tx.castInterest.deleteMany({ where: key });
      return "Interest and reminder removed.";
    }
    const current = await tx.castInterest.findUnique({
      where, select: { reminderDiscordId: true, attemptedAt: true, liveAttemptedAt: true },
    });
    if (intent === "mute-live") {
      await tx.castInterest.updateMany({ where: key, data: { liveDiscordId: null } });
      return "Live alert cancelled.";
    }
    if (intent === "mute") {
      if (current?.reminderDiscordId) {
        await tx.castInterest.update({ where, data: { reminderDiscordId: null } });
      }
      return "Discord reminder cancelled.";
    }
    await checkSeries(tx, change, intent === "live");
    if (!discordId) {
      // Repeating an interest click never opts into or cancels a DM.
      if (!current) await tx.castInterest.create({ data: key });
      return "Interest saved.";
    }
    if (intent === "live" ? current?.liveAttemptedAt : current?.attemptedAt) throw new UserFacingError("This reminder has already been processed.");
    // Serialize with Discord unlink/replacement, which clears old reminders
    // on this same parent row. A retry after a link change fails closed.
    await tx.user.update({
      where: { id: userId, discordId }, data: { discordId }, select: { id: true },
    });
    const data = intent === "live" ? { liveDiscordId: discordId } : { reminderDiscordId: discordId };
    if (current) await tx.castInterest.update({ where, data });
    else await tx.castInterest.create({ data: { ...key, ...data } });
    return intent === "live" ? "You’ll get one alert for verified live coverage." : "Discord reminder set for the scheduled start.";
  });
}
