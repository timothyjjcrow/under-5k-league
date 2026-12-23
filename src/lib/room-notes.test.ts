import { describe, expect, it } from "vitest";
import {
  emptyNotes, noteLimits, parseRoomNotes, reviewTargets, withReview,
  type RoomReview, type RoomTask,
} from "./room-notes";
import type { RoomContext } from "./team-room";

const task: RoomTask = { id: "t-1", owner: "support_5", text: "Call the smoke timing", done: false };
const review: RoomReview = { gameId: "g-1", keep: "Call at 13:15", change: "", next: "Check vision" };
const match: RoomContext = {
  key: "match-m1", kind: "match", label: "Week 3", opponent: "Radiant", href: "/matches/m1",
  games: [{ id: "g-1", label: "Game 1", href: "/matches/m1#game-g-1" }],
};

describe("team notebook", () => {
  it("round-trips partial edits, Unicode and formatting without making references into links", () => {
    const notes = {
      ...emptyNotes(), scouting: "  тайминг 🐦\n\t<Coach>  ", bans: "✓", scrim: "Practice", coaching: "Take notes",
      tasks: [task, { id: "t-2", owner: null, text: "Check for a reply", done: true }],
      reviews: [review, { ...review, gameId: null, next: "" }],
    };
    const copy = parseRoomNotes(JSON.parse(JSON.stringify(notes)));
    expect(copy).toEqual(notes);
    expect(copy?.tasks[0]).not.toBe(task);
    expect(parseRoomNotes(emptyNotes())).toEqual(emptyNotes());
  });

  it("rejects changed shapes, inherited values, bad text, and missing fields", () => {
    const notes = emptyNotes();
    for (const raw of [
      null, false, 1, [], {}, JSON.stringify(notes), Object.create(notes),
      { ...notes, tasks: {} }, { ...notes, reviews: null }, { ...notes, coaching: undefined },
      { ...notes, readBy: [] }, { ...notes, scrim: ["private"] },
      { ...notes, bans: "x".repeat(noteLimits.text + 1) }, { ...notes, scouting: "a\0b" },
      { ...notes, coaching: "\ud800" }, { ...notes, scrim: "\udc00" },
      JSON.parse(JSON.stringify(notes).replace("{", '{"__proto__":{},')),
    ]) expect(parseRoomNotes(raw)).toBeNull();
  });

  it("requires unique bounded tasks, valid assignee IDs and single-line non-blank titles", () => {
    for (const item of [
      null, false, { ...task, id: "" }, { ...task, owner: "" }, { ...task, owner: "../../users" },
      { ...task, id: "a".repeat(129) }, { ...task, owner: 34 }, { ...task, done: 1 },
      { ...task, text: "  " }, { ...task, text: "x\ny" }, { ...task, text: "\u2028" },
      { ...task, text: "x".repeat(noteLimits.task + 1) }, { ...task, link: "/" },
    ]) expect(parseRoomNotes({ ...emptyNotes(), tasks: [item] })).toBeNull();
    const tasks = Array.from({ length: noteLimits.tasks }, (_, i) => ({ ...task, id: "t" + i }));
    expect(parseRoomNotes({ ...emptyNotes(), tasks })?.tasks).toEqual(tasks);
    expect(parseRoomNotes({ ...emptyNotes(), tasks: [...tasks, task] })).toBeNull();
    expect(parseRoomNotes({ ...emptyNotes(), tasks: [task, { ...task, done: true }] })).toBeNull();
  });

  it("accepts one summary and one review per game, with no supplied href or label", () => {
    const summary = { ...review, gameId: null };
    for (const item of [
      { ...review, gameId: "/matches/m1" }, { ...review, gameId: "" }, { ...review, next: 3 },
      { ...review, keep: "", next: "" }, { ...review, change: "a".repeat(noteLimits.review + 1) },
      { ...summary, href: "https://example.com" }, { ...summary, label: "Private" },
    ]) expect(parseRoomNotes({ ...emptyNotes(), reviews: [item] })).toBeNull();
    for (const item of [review, summary]) {
      expect(parseRoomNotes({ ...emptyNotes(), reviews: [item, item] })).toBeNull();
    }
    const reviews = Array.from({ length: noteLimits.reviews }, (_, i) => ({ ...review, gameId: "g" + i }));
    expect(parseRoomNotes({ ...emptyNotes(), reviews })?.reviews).toEqual(reviews);
    expect(parseRoomNotes({ ...emptyNotes(), reviews: [...reviews, summary] })).toBeNull();
  });

  it("checks aggregate serialized UTF-8 size, including JSON escapes", () => {
    const filled = (letter: string) => ({
      ...emptyNotes(), reviews: Array.from({ length: noteLimits.reviews }, (_, i) => ({
        gameId: "g" + i, keep: letter.repeat(noteLimits.review), change: letter.repeat(noteLimits.review),
        next: letter.repeat(noteLimits.review),
      })),
    });
    expect(parseRoomNotes(filled("a"))).not.toBeNull();
    expect(parseRoomNotes(filled("霧"))).toBeNull();
    expect(parseRoomNotes(filled('"'))).toBeNull();
  });

  it("updates and clears only the selected game, retaining the original overview", () => {
    const summary = { ...review, gameId: null };
    const original = withReview(emptyNotes(), summary);
    const first = withReview(original, review);
    const edited = withReview(first, { ...review, keep: "Call later" });
    expect(edited.reviews.map(r => r.keep)).toEqual([summary.keep, "Call later"]);
    expect(first.reviews).toEqual([summary, review]);
    const cleared = withReview(edited, { ...review, keep: "", next: "" });
    expect(cleared).toEqual(original);
  });

  it("anchors notes by stable ID and leaves a removed game accessible without an outgoing link", () => {
    const old = { ...review, gameId: "old-2" };
    const targets = reviewTargets(match, [old, review, { ...review, gameId: null }]);
    expect(targets).toEqual([
      { id: null, label: "Series", href: null },
      ...match.games,
      { id: "old-2", label: "Removed game 1", href: null },
    ]);
    const numbered = reviewTargets({ ...match, games: [{ ...match.games[0], label: "Game 2" }] }, [review]);
    expect(numbered[1]).toMatchObject({ id: "g-1", label: "Game 2" });
    expect(reviewTargets({ ...match, kind: "scrim", games: [] }, [])).toEqual([{ id: null, label: "Scrim", href: null }]);
    expect(reviewTargets({ ...match, kind: "general", games: [] }, [])).toEqual([{ id: null, label: "Overview", href: null }]);
  });
});
