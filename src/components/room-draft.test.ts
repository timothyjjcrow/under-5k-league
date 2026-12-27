import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { emptyDraft, emptyPool, type RoomPool } from "@/lib/room-draft";
import type { RoomPerson } from "@/lib/team-room";
import { RoomDraftEditor, RoomPoolEditor } from "./room-draft";

const people: RoomPerson[] = [
  { id: "a", name: "A <captain>", captain: true, avatar: null, heroes: [1, 2, 2, -99] },
  { id: "b", name: "B", captain: false, avatar: null, heroes: [] },
];
const pool: RoomPool = { members: [
  { userId: "a", positions: ["2", "3"], lanes: ["off"], heroes: [1] },
  { userId: "old-player", positions: ["1"], lanes: ["safe"], heroes: [2] },
] };
const onChange = () => {};

describe("Hero pools and draft board", () => {
  it("shows league picks as suggestions without adding to comfort picks", () => {
    const html = renderToStaticMarkup(createElement(RoomPoolEditor, { people, value: emptyPool(), onChange }));
    expect(html.match(/data-pool-suggest=/g)).toHaveLength(2);
    expect(html).not.toContain("data-pool-hero=");
    expect(html).toContain("A &lt;captain&gt;");
    expect(html).toContain("Captain");
    expect(html).toContain("Choose heroes");
  });
  it("opens on the viewer's own heroes, or the first player's for a coach", () => {
    const picked = (viewerId?: string) => renderToStaticMarkup(createElement(RoomPoolEditor, {
      people, value: { members: [{ userId: "b", positions: [], lanes: [], heroes: [5] }, ...pool.members] }, onChange, viewerId,
    })).match(/data-pool-hero="(\d+)"/)?.[1];
    expect(picked("b")).toBe("5");
    expect(picked("coach")).toBe("1");
    expect(picked()).toBe("1");
  });
  it("renders preferences and keeps former members anonymous and removable", () => {
    const html = renderToStaticMarkup(createElement(RoomPoolEditor, { people, value: pool, onChange }));
    expect(html).toMatch(/data-pool-position="2" aria-pressed="true"/);
    expect(html).toMatch(/data-pool-lane="off" aria-pressed="true"/);
    expect(html).toContain('data-pool-hero="1"');
    expect(html).toContain("Former player 1");
    expect(html).toContain("Remove from pool");
    expect(html).not.toContain("old-player");
  });
  it("renders both full boards and shows assignment conflicts using only active preferences", () => {
    const value = emptyDraft();
    value.players[0] = "a";
    value.players[1] = "old-player";
    value.us.picks[0] = 2;
    value.us.picks[1] = 3;
    value.us.picks[2] = 1;
    const html = renderToStaticMarkup(createElement(RoomDraftEditor, { people, pool, value, onChange }));
    for (const side of ["us", "them"]) {
      expect(html.match(new RegExp('data-draft-slot="' + side + '-pick-', 'g'))).toHaveLength(5);
      expect(html.match(new RegExp('data-draft-slot="' + side + '-ban-', 'g'))).toHaveLength(7);
    }
    expect(html.match(/data-draft-player=/g)).toHaveLength(5);
    expect(html.match(/data-draft-lane=/g)).toHaveLength(5);
    expect(html.match(/Outside hero pool/g)).toHaveLength(1);
    expect(html).toContain("Outside preferred roles");
    expect(html).toContain("Outside preferred lanes");
    expect(html).toContain("Former player");
    expect(html).toContain("In pool · A &lt;captain&gt;");
    expect(html).not.toMatch(/<button(?! type="button")/);
  });
});
