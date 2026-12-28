import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { FollowKind, FollowView } from "@/lib/follow-types";
import { DeviceFollow, FollowControl } from "./follow-control";
import { setFollow } from "@/app/actions/follows";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/app/actions/follows", () => ({ setFollow: vi.fn() }));

const initial: FollowView = {
  id: "private-rule", kind: "team", subjectId: "private-subject", label: "Rivals",
  categories: ["result", "record"], discord: true, hideScores: false, revision: "my-revision",
};

function render(kind: FollowKind, saved: FollowView | null = null, allowDiscord = true) {
  return renderToStaticMarkup(createElement(FollowControl, {
    viewerId: "subscriber", kind, subjectId: saved?.subjectId ?? "private-subject", label: saved?.label ?? "Rivals <script>",
    initial: saved, allowDiscord,
  }));
}

function input(markup: string, attribute: string) {
  const found = markup.match(/<input\b[^>]*>/g)?.find(el => el.includes(attribute));
  expect(found).toBeDefined();
  return found!;
}

describe("following preferences", () => {
  it("follows in one tap, with hidden scores, site alerts and no Discord consent", () => {
    const html = render("player");
    // Nothing to open until it is followed: the button is the follow itself.
    expect(html).not.toContain("aria-expanded");
    expect(html).toMatch(/<dialog (?![^>]*open)/);
    expect(html).toContain("Rivals &lt;script&gt;");
    expect(html).not.toMatch(/<script>|private-subject|data-follow-remove/);
    expect(html.match(/data-follow-category=/g)).toHaveLength(5);
    expect(input(html, "data-follow-hide")).toContain("checked");
    expect(input(html, "data-follow-discord")).not.toContain("checked");
    expect(html).toContain('href="/me/following"');
    expect(setFollow).not.toHaveBeenCalled();
  });

  it("limits a channel follow to league broadcasts", () => {
    const html = render("streamer");
    expect(html.match(/data-follow-category=/g)).toHaveLength(1);
    const live = input(html, 'data-follow-category="live"');
    expect(live).toContain("checked");
    // Unticked, the channel is followed without alerts.
    expect(live).not.toContain("disabled");
    expect(html).toContain("streams a league series");
  });

  it("renders only the saved choices and allows an existing rule to be removed", () => {
    const html = render("team", initial);
    expect(html).toContain("Following");
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("data-follow-remove");
    expect(input(html, 'data-follow-category="record"')).toContain("checked");
    expect(input(html, 'data-follow-category="result"')).toContain("checked");
    expect(input(html, 'data-follow-category="start"')).not.toContain("checked");
    expect(input(html, "data-follow-hide")).not.toContain("checked");
    expect(input(html, "data-follow-discord")).toContain("checked");
    expect(html).not.toMatch(/private-rule|my-revision|private-subject/);
  });

  it("shows a follow without alerts as just that", () => {
    const html = render("team", { ...initial, categories: [], discord: false });
    expect(html).toContain("Following");
    expect(html).toContain("Alerts are off.");
    expect(html).toMatch(/hidden="">(?:(?!<\/div>).)*data-follow-hide/);
  });

  it("follows on the device when signed out", () => {
    const html = renderToStaticMarkup(createElement(DeviceFollow, { kind: "teams", id: "t1", label: "Rivals" }));
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain("Follow Rivals");
    expect(html).not.toContain("Sign in");
  });

  it("keeps account linking separate from accepting DMs", () => {
    for (const saved of [null, initial]) {
      const html = render("team", saved, false);
      expect(html).not.toContain("data-follow-discord");
      expect(html).toContain('href="/me#profile-discord"');
      expect(html).toContain("on this site only");
    }
    expect(setFollow).not.toHaveBeenCalled();
  });
});
