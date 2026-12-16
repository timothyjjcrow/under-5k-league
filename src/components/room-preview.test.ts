import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { emptyDraft } from "@/lib/room-draft";
import type { RoomSection, RoomSnapshot } from "@/lib/team-room";
import { RoomPreview } from "./room-preview";

const edit = { revision: "private-revision", editor: null, at: null };
const people = [{ id: "private-player", name: "LinaFan", avatar: "https://example.org", captain: false, heroes: [] }];
const draft = emptyDraft();
draft.side = "dire";
draft.first = "them";
draft.us.picks[4] = 3;
draft.us.bans[6] = 1;
draft.them.picks[0] = 2;
draft.them.bans[1] = 73;
draft.players[4] = people[0].id;
draft.lanes[4] = "roam";
const remote: RoomSnapshot = {
  context: { key: "private-match", kind: "match", label: "Round 3", opponent: null, href: null,
    games: [{ id: "private-game", label: "Game 2", href: "/games/private-game" }] },
  edits: { pool: edit, notes: edit, draft: edit, map: edit },
  content: {
    draft,
    pool: { members: [
      { userId: people[0].id, lanes: ["mid"], positions: ["2"], heroes: [102, 113] },
      { userId: "private-former", lanes: ["off"], positions: ["3", "4"], heroes: [68] },
    ] },
    map: { marks: [{ kind: "ward", color: "Gold", points: [[30, 30]], note: "Cover top" }] },
    notes: {
      scouting: "Rotate\nearly", bans: "Last pick", coaching: "Call together", scrim: "Practice twice",
      tasks: [
        { id: "private-task", owner: people[0].id, text: "Announce roles", done: false },
        { id: "private-old", owner: "private-former", text: "Check replay", done: true },
      ],
      reviews: [
        { gameId: "private-game", keep: "Good timing", change: "Earlier smoke", next: "Practice 15:00" },
        { gameId: null, keep: "Overall", change: "", next: "" },
        { gameId: "private-removed", keep: "<script>notes</script>", change: "", next: "" },
      ],
    },
  },
};

function preview(tab: RoomSection) {
  const html = renderToStaticMarkup(createElement(RoomPreview, { tab, remote, people }));
  expect(html).not.toMatch(/private-|https:|<script|<(button|input|textarea|select)\b/);
  return html;
}

describe("team version preview", () => {
  it("shows all fields, tasks, summary and reviews for current and removed games", () => {
    const html = preview("notes");
    for (const text of ["Rotate\nearly", "Last pick", "Call together", "Practice twice",
      "Announce roles", "To do · LinaFan", "Check replay", "Done · Former player",
      "Game 2 review", "Good timing", "Earlier smoke", "Practice 15:00", "Series review",
      "Overall", "Removed game 1 review", "&lt;script&gt;notes&lt;/script&gt;"]) expect(html).toContain(text);
    expect(html).not.toMatch(/Abaddon|Anti-Mage|Cover top|<svg/);
  });
  it("resolves hero and role labels for every saved member", () => {
    const html = preview("pool");
    for (const text of ["LinaFan", "Mid lane", "Abaddon, Arc Warden", "Former player 1",
      "Offlane, Soft Support", "Ancient Apparition"]) expect(html).toContain(text);
    expect(html).not.toMatch(/Earlier smoke|Anti-Mage|Cover top|<svg/);
  });
  it("keeps assignments and ban numbers intact on both sides of a partial draft", () => {
    const html = preview("draft");
    for (const text of ["Our team · Dire", "Opponent · Radiant", "First pick", "LinaFan · Roam",
      "Pos 5 Hard Support · </span>Bane", "Axe", "7. Anti-Mage", "2. Alchemist"]) expect(html).toContain(text);
    expect(html).not.toMatch(/Earlier smoke|Abaddon|Cover top|<svg/);
  });
  it("renders numbered map calls without editor controls or duplicate SVG ids", () => {
    const html = preview("map");
    expect(html).toContain("Cover top");
    expect(html).toContain("Observer · A1 · Gold");
    expect(html).toContain('data-map-mark="1"');
    expect(html).not.toMatch(/Earlier smoke|Abaddon|Anti-Mage/);
    const map = createElement(RoomPreview, { tab: "map", remote, people });
    const both = renderToStaticMarkup(createElement(Fragment, null, map, map));
    const ids = [...both.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
