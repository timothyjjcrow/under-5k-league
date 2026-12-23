import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { mapTools, type RoomMap } from "@/lib/room-map";
import { RoomMapEditor } from "./room-map";

function render(value: RoomMap) {
  const onChange = vi.fn();
  const html = renderToStaticMarkup(createElement(RoomMapEditor, { value, onChange }));
  expect(onChange).not.toHaveBeenCalled();
  return html;
}

describe("tactical map", () => {
  it("draws a local schematic and offers keyboard, pointer and erasing controls", () => {
    const html = render({ marks: [] });
    expect(html).toContain('aria-label="Tactical drawing board"');
    expect(html).toContain("RADIANT");
    expect(html).toContain("DIRE");
    expect(html).toContain("Keyboard controls");
    for (const name of [...Object.keys(mapTools), "erase", "zoom"]) expect(html).toContain('data-map-tool="' + name + '"');
    expect(html).not.toMatch(/(?:href|src)="https?:/);
    expect(html).not.toContain("data-map-confirm");
    expect(html).not.toContain("data-map-mark=");
  });
  it("keeps notes as escaped text alongside the numbered markers", () => {
    const html = render({ marks: [
      { kind: "ward", points: [[212, 305]], color: "Gold", note: '"><script>hi</script>' },
      { kind: "arrow", points: [[0, 1000], [1000, 0]], color: "Mint", note: "Take top" },
    ] });
    expect(html).toContain('data-map-mark="1"');
    expect(html).toContain('data-map-note="2"');
    expect(html).toContain("A8 → H1");
    expect(html).toContain("Observer · B3");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
  });
});
