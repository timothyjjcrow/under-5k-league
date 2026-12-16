import { describe, expect, it } from "vitest";
import { emptyDraft, emptyPool } from "./room-draft";
import { emptyNotes, noteLimits } from "./room-notes";
import { combineRoomEdits } from "./team-room-merge";

describe("team room merge previews", () => {
  it("keeps separate task and review additions, refuses delete against edit and enforces limits", () => {
    const task = { id: "1", text: "Watch replay", owner: "captain", done: false };
    const review = { gameId: null, keep: "Timing", change: "", next: "" };
    const base = { ...emptyNotes(), tasks: [task] };
    const mine = { ...base, tasks: [{ ...task, done: true }] };
    const theirs = { ...base, tasks: [task, { ...task, id: "2" }], reviews: [review] };
    expect(combineRoomEdits("notes", base, mine, theirs)).toEqual({
      ...theirs, tasks: [mine.tasks[0], theirs.tasks[1]],
    });
    expect(combineRoomEdits("notes", base, mine, emptyNotes())).toBeNull();
    const full = { ...base, tasks: Array.from({ length: noteLimits.tasks }, (_, i) => ({ ...task, id: "x" + i })) };
    expect(combineRoomEdits("notes", emptyNotes(), full, theirs)).toBeNull();
  });

  it("keeps separately edited player pools but never overwrites a player's competing selection", () => {
    const member = { userId: "me", positions: ["4"], lanes: [], heroes: [2] };
    const mine = { members: [member] };
    const theirs = { ...member, userId: "you" };
    expect(combineRoomEdits("pool", emptyPool(), mine, { members: [theirs] }))
      .toEqual({ members: [theirs, member] });
    expect(combineRoomEdits("pool", emptyPool(), mine, { members: [{ ...member, heroes: [1] }] })).toBeNull();
  });

  it("checks for a pick also banned by another drafter and for conflicting slot choices", () => {
    const mine = emptyDraft(), theirs = emptyDraft();
    mine.us.picks[0] = 2;
    theirs.them.bans[0] = 1;
    expect(combineRoomEdits("draft", emptyDraft(), mine, theirs)).toEqual({ ...mine, them: theirs.them });
    theirs.them.bans[0] = 2;
    expect(combineRoomEdits("draft", emptyDraft(), mine, theirs)).toBeNull();
    const contested = emptyDraft();
    contested.us.picks[0] = 1;
    expect(combineRoomEdits("draft", emptyDraft(), mine, contested)).toBeNull();
  });

  it("only combines append-only drawings, preserving the team's existing call numbers", () => {
    const mark = { kind: "ward" as const, points: [[3, 8] as [number, number]], color: "Gold" as const, note: "" };
    const base = { marks: [mark] };
    const mine = { marks: [mark, { ...mark, note: "mine" }] };
    const theirs = { marks: [mark, { ...mark, note: "theirs" }] };
    expect(combineRoomEdits("map", base, mine, theirs)).toEqual({ marks: [...theirs.marks, mine.marks[1]] });
    expect(combineRoomEdits("map", base, mine, { marks: [] })).toBeNull();
    expect(combineRoomEdits("map", base, mine, mine)).toBeNull();
  });
});
