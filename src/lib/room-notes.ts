import { roomId, type RoomContext } from "./team-room";

export type RoomTask = {
  id: string;
  text: string;
  owner: string | null;
  done: boolean;
};

/** Reassign unfinished tasks whose former owner left the roster. Coaches can
 * organize the checklist, but only roster members are eligible assignees. */
export function roomTaskGroups(tasks: RoomTask[], roster: string[], viewerId: string) {
  const unclaimed = tasks.filter(t => !t.done && (!t.owner || !roster.includes(t.owner)));
  return {
    all: tasks,
    mine: tasks.filter(t => t.owner === viewerId),
    open: tasks.filter(t => !t.done),
    unclaimed,
  };
}

export type RoomReview = {
  /** Null is the overall review, including when there are no imported games. */
  gameId: string | null;
  keep: string;
  change: string;
  next: string;
};

export type RoomNotes = {
  scouting: string;
  bans: string;
  coaching: string;
  scrim: string;
  tasks: RoomTask[];
  reviews: RoomReview[];
};

export const noteLimits = {
  text: 3000, task: 180, tasks: 24, review: 1000, reviews: 16, bytes: 80 * 1024,
} as const;

export function emptyNotes(): RoomNotes {
  return { scouting: "", bans: "", coaching: "", scrim: "", tasks: [], reviews: [] };
}

function fields(raw: unknown, keys: readonly string[]): raw is Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const prototype = Object.getPrototypeOf(raw);
  return (prototype === Object.prototype || prototype === null) &&
    Object.keys(raw).length === keys.length && keys.every(key => Object.hasOwn(raw, key));
}

// Reject broken UTF-16 and control characters. Text areas may use line breaks
// and indentation. Task titles are one line, so they cannot hide a second task.
function validText(raw: unknown, max: number, single = false): raw is string {
  if (typeof raw !== "string" || raw.length > max) return false;
  return !/[\p{Cc}\p{Cs}]/u.test(single ? raw : raw.replace(/[\t\n]/g, "")) &&
    (!single || (!!raw.trim() && !/[\u2028\u2029]/u.test(raw)));
}

function validId(id: unknown): id is string {
  return typeof id === "string" && roomId.test(id);
}

/** Validate the entire document, including each ID. Never infer authority from
 * references. A former teammate or a removed game can still have notes. */
export function parseRoomNotes(raw: unknown): RoomNotes | null {
  if (!fields(raw, ["scouting", "bans", "coaching", "scrim", "tasks", "reviews"])) return null;
  const { scouting, bans, coaching, scrim, tasks, reviews } = raw;
  if (!validText(scouting, noteLimits.text) || !validText(bans, noteLimits.text) ||
    !validText(coaching, noteLimits.text) || !validText(scrim, noteLimits.text) ||
    !Array.isArray(tasks) || tasks.length > noteLimits.tasks ||
    !Array.isArray(reviews) || reviews.length > noteLimits.reviews) return null;

  const notes: RoomNotes = { scouting, bans, coaching, scrim, tasks: [], reviews: [] };
  const ids = new Set<string>();
  for (const task of tasks) {
    if (!fields(task, ["id", "text", "owner", "done"])) return null;
    const { id, text, owner, done } = task;
    if (!validId(id) || ids.has(id) || !validText(text, noteLimits.task, true) ||
        (owner !== null && !validId(owner)) || typeof done !== "boolean") return null;
    ids.add(id);
    notes.tasks.push({ id, text, owner, done });
  }
  const games = new Set<string | null>();
  for (const review of reviews) {
    if (!fields(review, ["gameId", "keep", "change", "next"])) return null;
    const { gameId, keep, change, next } = review;
    if ((gameId !== null && !validId(gameId)) || games.has(gameId) ||
      !validText(keep, noteLimits.review) || !validText(change, noteLimits.review) ||
      !validText(next, noteLimits.review) || !(keep || change || next)) return null;
    games.add(gameId);
    notes.reviews.push({ gameId, keep, change, next });
  }
  return new TextEncoder().encode(JSON.stringify(notes)).byteLength <= noteLimits.bytes ? notes : null;
}

/** Clearing all three fields removes the review. Never bind notes to game
 * numbers, which can move when a previously missing game is imported. */
export function withReview(notes: RoomNotes, edited: RoomReview): RoomNotes {
  const index = notes.reviews.findIndex(r => r.gameId === edited.gameId);
  const reviews = [...notes.reviews];
  if (edited.keep || edited.change || edited.next) {
    if (index === -1) reviews.push(edited);
    else reviews[index] = edited;
  } else if (index !== -1) reviews.splice(index, 1);
  return { ...notes, reviews };
}

export function reviewTargets(context: RoomContext, reviews: readonly RoomReview[]) {
  const targets: { id: string | null; label: string; href: string | null }[] = [
    { id: null, label: context.kind === "match" ? "Series" : context.kind === "scrim" ? "Scrim" : "Overview", href: null },
    ...context.games,
  ];
  let missing = 0;
  for (const { gameId } of reviews) {
    if (gameId && !context.games.some(g => g.id === gameId)) {
      targets.push({ id: gameId, label: "Removed game " + ++missing, href: null });
    }
  }
  return targets;
}
