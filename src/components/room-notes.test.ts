import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { emptyNotes, type RoomNotes } from "@/lib/room-notes";
import type { RoomContext } from "@/lib/team-room";
import { RoomNotesEditor } from "./room-notes";

function render(value: RoomNotes, kind: RoomContext["kind"] = "match") {
  return renderToStaticMarkup(createElement(RoomNotesEditor, {
    value, onChange: () => {},
    context: { key: "m1", kind, label: "Plan", href: null, opponent: "<Opponents>", games: [] },
    people: [{ id: "teammate", name: "Pos 5", captain: false, heroes: [45], avatar: "https://example.org/avatar" }],
  }));
}

describe("room notebook editor", () => {
  it("offers scoped templates and a real empty checklist until a teammate adds items", () => {
    const html = render(emptyNotes());
    expect(html).toContain("Opponent tendencies");
    expect(html).toContain("Target bans and responses");
    expect(html).toContain('data-notes-view="review"');
    expect(html).toContain('data-task-starter=""');
    expect(html).not.toContain('data-task-row=""');
    expect(render(emptyNotes(), "scrim")).toContain("Choose a lane matchup to test");
  });
  it("escapes private text, labels former players and displays progress without loading any external resources", () => {
    const html = render({
      ...emptyNotes(), scouting: "</textarea><script>bad()</script>",
      tasks: [
        { id: "first", text: "<i>Prepare</i>", owner: "absent", done: true },
        { id: "second", text: "Check timings", owner: "teammate", done: false },
      ],
    });
    expect(html).toContain("1 of 2 done");
    expect(html).toContain("Former player");
    expect(html).toContain("Pos 5");
    expect(html).toContain("&lt;Opponents&gt;");
    expect(html).toContain("&lt;/textarea&gt;&lt;script&gt;");
    expect(html).toContain("&lt;i&gt;Prepare&lt;/i&gt;");
    expect(html).not.toMatch(/<script|https:\/\/example.org|data-task-starter/);
    expect(html.match(/data-task-owner=/g)).toHaveLength(2);
    expect(html.match(/data-task-done=/g)).toHaveLength(2);
    expect(html).toContain('spellCheck="false"');
  });
});
