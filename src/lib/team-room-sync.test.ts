import { describe, expect, it } from "vitest";
import { emptyNotes } from "./room-notes";
import { emptyMap } from "./room-map";
import { emptyDraft, emptyPool } from "./room-draft";
import type { RoomSnapshot } from "./team-room";
import { combinedEdit, conflicts, roomValue, workspace, type RoomState } from "./team-room-sync";

const notes = (scouting: string) => ({ ...emptyNotes(), scouting });
const edit = (revision: string) => ({ revision, editor: null, at: null });
function snapshot(revision = "r0", text = ""): RoomSnapshot {
  return {
    content: { pool: emptyPool(), draft: emptyDraft(), map: emptyMap(), notes: notes(text) },
    context: { key: "general", label: "Test", kind: "general", opponent: null, games: [], href: null },
    edits: { pool: edit(""), draft: edit(""), map: edit(""), notes: edit(revision) },
  };
}
const start: RoomState = { remote: snapshot(), local: {} };
const section = "notes";
const change = (state: RoomState, text: string) => workspace(state, { type: "change", section, body: notes(text) });
const update = (state: RoomState, revision: string, text: string) =>
  workspace(state, { type: "sync", remote: snapshot(revision, text) });

describe("team room editing", () => {
  it("keeps typing during a save on the new base revision", () => {
    const state = change(change(start, "a"), "ab");
    const next = workspace(state, { type: "saved", section, body: notes("a"), edit: edit("r1") });
    expect(next.remote.content.notes.scouting).toBe("a");
    expect(roomValue(next, section).scouting).toBe("ab");
    expect(next.local.notes?.base).toBe("r1");
    expect(conflicts(next, section)).toBe(false);
    expect(workspace(next, { type: "saved", section, body: notes("ab"), edit: edit("r2") }).local).toEqual({});
  });

  it("keeps both versions until the author accepts a teammate's changes", () => {
    const mine = change(start, "mine");
    const state = change(update(mine, "r1", "theirs"), "still mine");
    expect(conflicts(state, section)).toBe(true);
    expect(roomValue(state, section).scouting).toBe("still mine");
    const next = workspace(state, { type: "discard", section, revision: "r1" });
    expect(conflicts(next, section)).toBe(false);
    expect(roomValue(next, section).scouting).toBe("theirs");
  });

  it("only authorizes replacement of the revision that has been reviewed", () => {
    const state = update(change(start, "mine"), "r1", "theirs");
    const next = workspace(state, { type: "retry", section, revision: "r1" });
    expect(next.local.notes?.base).toBe("r1");
    expect(conflicts(next, section)).toBe(false);
    expect(conflicts(update(next, "r2", "third edit"), section)).toBe(true);
  });

  it("resolves a lost save receipt on refresh and keeps independent edits", () => {
    const pending = workspace(change(start, "mine"), { type: "change", section: "draft", body: { ...emptyDraft(), side: "dire" } });
    const failed = workspace(pending, { type: "error", section, message: "network" });
    expect(failed.local.notes?.error).toBe("network");
    const next = update(failed, "r1", "mine");
    expect(next.local.notes).toBeUndefined();
    expect(roomValue(next, "draft").side).toBe("dire");
    expect(conflicts(next, "draft")).toBe(false);
  });
});

describe("combining private room changes", () => {
  it("preserves typing during a save and combines from the last acknowledged version", () => {
    const typed = workspace(change(start, "sent"), {
      type: "change", section, body: { ...notes("sent"), bans: "mine" },
    });
    const sent = workspace(typed, { type: "saved", section, edit: edit("r1"), body: notes("sent") });
    const conflict = update(sent, "r2", "captain");
    expect(combinedEdit(conflict, section)).toEqual({ ...notes("captain"), bans: "mine" });
    expect(roomValue(conflict, section).scouting).toBe("sent");
    const next = workspace(conflict, { type: "combine", section, revision: "r2" });
    expect(roomValue(next, section)).toEqual({ ...notes("captain"), bans: "mine" });
    expect(next.local.notes?.base).toBe("r2");
    expect(conflicts(next, section)).toBe(false);
    expect(combinedEdit(update(next, "r3", "newer"), section)).toEqual({ ...notes("newer"), bans: "mine" });
  });

  it("blocks stale review actions and refuses to combine two edits to the same note", () => {
    const conflict = update(change(start, "mine"), "r2", "theirs");
    for (const type of ["combine", "retry", "discard"] as const) {
      expect(workspace(conflict, { type, section, revision: "r1" })).toBe(conflict);
    }
    expect(combinedEdit(conflict, section)).toBeNull();
    expect(workspace(conflict, { type: "combine", section, revision: "r2" })).toBe(conflict);
  });
});
