import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { getSubmissionOptions, highlightWindow, matchAcceptsHighlights } from "./highlight-eligibility";
import { prisma } from "./prisma";
import { isUniqueViolation } from "./prisma-errors";
import { retrySerializable } from "./serializable-retry";
import { fetchVerifiedClip } from "./twitch-api";
import { twitchClipId } from "./twitch-clip";
import { UserFacingError } from "./user-facing-error";

const closed = "Highlights are closed for this series. Submissions, approvals and voting end with the season.";
const duplicate = "That Twitch clip has already been submitted.";
const target = {
  matchId: true, playerId: true,
  match: { select: { seasonId: true, week: true, ...highlightWindow } },
} as const;
export type HighlightTarget = Prisma.HighlightGetPayload<{ select: typeof target }>;

function write<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>) {
  return retrySerializable(() => prisma.$transaction(fn, { isolationLevel: "Serializable" }));
}

export function highlightField(form: FormData, key: string): string {
  const values = form.getAll(key);
  if (!values.length) return "";
  if (values.length !== 1 || typeof values[0] !== "string" || values[0].length > 2048) {
    throw new UserFacingError("Invalid clip details. Reload and try again.");
  }
  return values[0].trim();
}

export function highlightId(form: FormData, key = "id", optional = false) {
  const value = highlightField(form, key);
  if (!value && optional) return "";
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(value)) throw new UserFacingError("Invalid clip, series or player.");
  return value;
}

export function highlightClockSeconds(clock: string): number | null {
  if (!clock) return null;
  const match = /^(\d{1,3}):([0-5]\d)$/.exec(clock);
  if (!match) throw new UserFacingError("Use the game clock in minutes and seconds, like 32:05.");
  return Number(match[1]) * 60 + Number(match[2]);
}

type Moment = { gameNumber: number; clockSeconds: number | null; momentId: string };

async function checkGame(
  db: Prisma.TransactionClient,
  { matchId, playerId, gameNumber, clockSeconds }: {
    matchId: string; playerId: string | null; gameNumber: number; clockSeconds: number | null;
  },
) {
  const options = await getSubmissionOptions(matchId, undefined, db);
  if (!options.length) throw new UserFacingError(closed);
  const game = options.find((option) => option.gameNumber === gameNumber);
  if (!game) throw new UserFacingError("Choose a game in this series.");
  if (playerId && !game.players.some((player) => player.id === playerId)) {
    throw new UserFacingError("Choose a player in this game.");
  }
  if (game.durationSecs && clockSeconds !== null && clockSeconds > game.durationSecs) {
    throw new UserFacingError("That time is after the end of the game.");
  }
}

export async function addHighlight(submittedById: string, form: FormData) {
  const matchId = highlightId(form, "matchId");
  const angleOf = highlightId(form, "angleOf", true);
  const playerId = highlightId(form, "playerId", true) || null;
  const url = highlightField(form, "url");
  const clipId = twitchClipId(url);
  if (!clipId) throw new UserFacingError("Paste a Twitch clip link.");
  const game = highlightField(form, "gameNumber");
  if (!angleOf && !/^[1-9]\d?$/.test(game)) throw new UserFacingError("Choose a game in this series.");
  const clockSeconds = angleOf ? null : highlightClockSeconds(highlightField(form, "clock"));
  const momentId = randomUUID();

  // Don't spend the Twitch API budget on invalid submissions. A provider
  // request can take seconds, so repeat the checks on a fresh snapshot.
  async function validate(db: Prisma.TransactionClient) {
    const moment: Moment | null = angleOf
      ? await db.highlight.findFirst({
        where: { id: angleOf, matchId, status: "APPROVED" },
        select: { momentId: true, gameNumber: true, clockSeconds: true },
      })
      : { momentId, gameNumber: Number(game), clockSeconds };
    if (!moment) throw new UserFacingError("Choose an approved clip from this series.");
    await checkGame(db, { matchId, playerId, ...moment });
    const pending = await db.highlight.count({ where: { matchId, submittedById, status: "PENDING" } });
    if (pending >= 5) throw new UserFacingError("You already have five clips awaiting review for this series.");
    return moment;
  }

  await validate(prisma);
  if (await prisma.highlight.findUnique({ where: { clipId }, select: { id: true } })) {
    throw new UserFacingError(duplicate);
  }
  const clip = await fetchVerifiedClip(url);
  if (!clip || clip.clipId !== clipId) {
    throw new UserFacingError("Twitch couldn’t verify this Dota 2 clip. Check the link and try again.");
  }
  try {
    return await write(async (tx) => {
      const moment = await validate(tx);
      return tx.highlight.create({
        data: { ...clip, ...moment, submittedById, matchId, playerId },
        select: target,
      });
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new UserFacingError(duplicate);
    throw error;
  }
}

export function setHighlightVote(userId: string, highlightId: string, on: boolean) {
  return write(async (tx) => {
    const clip = await tx.highlight.findFirst({
      where: { id: highlightId, status: "APPROVED" }, select: target,
    });
    if (!clip || !matchAcceptsHighlights(clip.match, Date.now())) {
      throw new UserFacingError("Voting is closed for this clip.");
    }
    const vote = { highlightId, userId };
    if (on) {
      await tx.highlightVote.upsert({
        where: { highlightId_userId: vote }, create: vote, update: {},
      });
    } else {
      await tx.highlightVote.deleteMany({ where: vote });
    }
    return clip;
  });
}

// Keep votes and clip ownership intact. The expected status guards against a
// stale moderation form approving a withdrawn clip, or two reviewers racing.
export function changeHighlightStatus(
  id: string,
  change: { status: "APPROVED" | "REJECTED"; expectedStatus: "PENDING" | "APPROVED" }
    | { status: "WITHDRAWN"; ownerId: string },
) {
  return write(async (tx) => {
    const expected = change.status === "WITHDRAWN"
      ? { submittedById: change.ownerId, status: { in: ["PENDING", "APPROVED"] } }
      : { status: change.expectedStatus };
    const clip = await tx.highlight.findUnique({
      where: { id, ...expected },
      select: { ...target, gameNumber: true, clockSeconds: true, status: true, clipId: true },
    });
    if (!clip) throw new UserFacingError("Clip unavailable. Refresh the page to see its current status.");
    if (change.status === "APPROVED") await checkGame(tx, clip);
    // A concurrent change aborts this serializable transaction. A retry
    // re-checks the actor and the status shown on the form before writing.
    await tx.highlight.update({ where: { id }, data: { status: change.status } });
    return clip;
  });
}
