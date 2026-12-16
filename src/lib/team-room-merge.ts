import { parseRoomDraft, parseRoomPool, type RoomDraft } from "./room-draft";
import { parseRoomMap } from "./room-map";
import { parseRoomNotes } from "./room-notes";
import type { RoomContent, RoomSection } from "./team-room";

export const sameContent = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

// Only combine independently identifiable edits. Shared text fields and tasks
// are atomic. A deletion against a changed row must go to manual review.
const overlap = Symbol("overlap");
function pick<T>(original: T, mine: T, theirs: T): T | typeof overlap {
  if (sameContent(mine, original)) return theirs;
  if (sameContent(theirs, original) || sameContent(theirs, mine)) return mine;
  return overlap;
}

function byKey<T>(base: T[], mine: T[], theirs: T[], key: (row: T) => string | null) {
  const index = (rows: T[]) => new Map(rows.map(row => [key(row), row]));
  const a = index(base), b = index(mine), c = index(theirs);
  const output: T[] = [];
  for (const id of new Set([...c.keys(), ...b.keys()])) {
    const row = pick(a.get(id), b.get(id), c.get(id));
    if (row === overlap) return null;
    if (row !== undefined) output.push(row);
  }
  return output;
}

function slots<T>(base: T[], mine: T[], theirs: T[]) {
  return base.map((value, i) => pick(value, mine[i], theirs[i]));
}

function combineDraft(base: RoomDraft, mine: RoomDraft, theirs: RoomDraft) {
  const side = (key: "us" | "them") => ({
    picks: slots(base[key].picks, mine[key].picks, theirs[key].picks),
    bans: slots(base[key].bans, mine[key].bans, theirs[key].bans),
  });
  // The parser rejects any overlapping slot and checks for cross-slot
  // collisions such as a hero picked on one side and banned on the other.
  return parseRoomDraft({
    side: pick(base.side, mine.side, theirs.side), first: pick(base.first, mine.first, theirs.first),
    us: side("us"), them: side("them"),
    players: slots(base.players, mine.players, theirs.players),
    lanes: slots(base.lanes, mine.lanes, theirs.lanes),
  });
}

type Versions = { [K in RoomSection]: [section: K, base: RoomContent[K], mine: RoomContent[K], theirs: RoomContent[K]] }[RoomSection];

export function combineRoomEdits(...[section, base, mine, theirs]: Versions): RoomContent[RoomSection] | null {
  switch (section) {
    case "notes":
      return parseRoomNotes({
        scouting: pick(base.scouting, mine.scouting, theirs.scouting),
        bans: pick(base.bans, mine.bans, theirs.bans),
        coaching: pick(base.coaching, mine.coaching, theirs.coaching),
        scrim: pick(base.scrim, mine.scrim, theirs.scrim),
        tasks: byKey(base.tasks, mine.tasks, theirs.tasks, t => t.id),
        reviews: byKey(base.reviews, mine.reviews, theirs.reviews, r => r.gameId),
      });
    case "pool":
      return parseRoomPool({ members: byKey(base.members, mine.members, theirs.members, m => m.userId) });
    case "draft":
      return combineDraft(base, mine, theirs);
    case "map": {
      // Marks have no stable ID. Only append to an unchanged prefix, and
      // keep existing team call numbers intact.
      const count = base.marks.length;
      if (!sameContent(base.marks, mine.marks.slice(0, count)) ||
          !sameContent(base.marks, theirs.marks.slice(0, count))) return null;
      const added = mine.marks.slice(count);
      if (added.some(m => theirs.marks.slice(count).some(t => sameContent(m, t)))) return null;
      return parseRoomMap({ marks: [...theirs.marks, ...added] });
    }
  }
}
