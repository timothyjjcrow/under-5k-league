import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AccountStreamingCard } from "./account-streaming-card";
import { OverlaySourceControls } from "./overlay-source-controls";
import { OVERLAY_WIDGETS } from "@/lib/stream-overlay-page";
import { StreamOverlayLinks } from "@/app/matches/[id]/stream-overlay-links";

vi.mock("@/app/actions/match-stream", () => ({ setMatchStream: vi.fn() }));
vi.mock("@/lib/twitch-link-service", () => ({ twitchLinkNote: () => null }));

const action = async () => null;
const token = "test_channel.test_capability";
const controls = createElement(OverlaySourceControls, {
  source: { token, delaySeconds: 120 }, save: action, rotate: action,
});
const card = (linked: boolean) => renderToStaticMarkup(
  createElement(AccountStreamingCard, {
    channel: linked
      ? { id: "channel", userId: "caster-owner", shareDota: false, login: "caster", displayName: "Caster", announce: false, watched: true, liveNow: false }
      : null,
    livePing: { available: false, needsLink: false, on: null },
    disconnectAction: action, pingAction: action,
  }),
);

describe("permanent overlay UI", () => {
  it("gives the owner a private preview, three layouts and separate delay and replacement controls", () => {
    const html = renderToStaticMarkup(controls);
    expect(html).toContain('<details id="studio-obs"');
    expect(html).toContain(`href="/overlay/channel?preview=1#${token}"`);
    // The token belongs only in the preview fragment, never a label or a form.
    expect(html.split(token)).toHaveLength(2);
    expect(html).toContain('rel="noreferrer"');
    for (const { widget } of OVERLAY_WIDGETS) {
      expect(html.includes(`<option value="${widget}"`)).toBe(["matchup", "players", "both"].includes(widget));
    }
    expect(html).toContain('value="both" selected=""');
    expect(html).toContain("Width 1620 × Height 650");
    expect(html).toMatch(/<input(?=[^>]*name="delaySeconds")(?=[^>]*min="0")(?=[^>]*max="600")[^>]*value="120"/);
    expect(html).toContain("Save delay");
    expect(html).toContain("Replace link");
  });

  it("links unconnected users to Twitch without exposing a source", () => {
    const html = card(false);
    expect(html).toContain('id="profile-obs"');
    expect(html).toContain('href="/api/auth/twitch?studio=1"');
    expect(html).not.toContain(token);
    expect(html).not.toContain("Copy OBS link");
    const linked = card(true);
    expect(linked).toContain('href="/watch/studio#studio-obs"');
    expect(linked).toContain("Disconnect Twitch");
    expect(linked).not.toContain("/overlay/channel");
  });

  it("keeps match layouts public and sends the caster to their own settings", () => {
    const home = { id: "home", name: "Home team", logoUrl: null };
    const away = { id: "away", name: "Away team", logoUrl: null };
    for (const setupHref of [null, "/watch/studio#studio-obs"]) {
      const html = renderToStaticMarkup(createElement(StreamOverlayLinks, { matchId: "series", home, away, setupHref }));
      expect(html).toContain('/overlay/series?widget=hud&amp;dock=wings&amp;preview=1');
      expect(html).toContain('Swap sides');
      expect(html).toContain('Radiant · Left');
      expect(html).toContain('Dire · Right');
      expect(html).toContain('Game frame');
      expect(html.match(/Copy OBS link/g)).toHaveLength(1);
      expect(html).not.toContain('Show matchup ticker');
      expect(html).not.toContain('<iframe');
      expect(html).toContain('/overlay?general=1');
      expect(html.includes('href="/watch/studio#studio-obs"')).toBe(!!setupHref);
      expect(html).not.toContain("/overlay/channel");
    }
  });
});
