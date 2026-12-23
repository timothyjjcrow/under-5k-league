import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { CastListing } from "@/lib/cast-planning";
import { ViewerActions } from "./viewer-actions";

vi.mock("@/app/actions/cast-planning", () => ({ setCastInterest: vi.fn() }));

const primary = { name: "Rae", kind: "commentary" as const, backup: false };
const listing: CastListing = {
  matchId: "m1", scheduledAt: "2027-01-01T20:00:00.000Z", casters: [primary],
  interested: 0, ownBackup: false, ownKind: null, overlap: false, openingReminder: false, openingAttempted: false,
  watching: false, reminder: false, attempted: false, liveReminder: false, liveAttempted: false,
  twitchLinked: false, discordLinked: true, remindersEnabled: true, canLinkDiscord: false,
};
const returnTo = "/watch?tab=upcoming&match=m1#tv-plan-m1";
const render = (data: Partial<CastListing> = {}, live = false) => renderToStaticMarkup(
  createElement(ViewerActions, { listing: { ...listing, ...data }, viewerId: "fan", returnTo, live }),
);
const mainAction = (html: string) => html.split("<details")[0];

describe("shared broadcast actions", () => {
  it("keeps the selected series through sign-in and never offers a guest a private form", () => {
    const html = renderToStaticMarkup(createElement(ViewerActions, { listing, returnTo }));
    expect(html).toContain("/login?next=" + encodeURIComponent(returnTo));
    expect(html).toContain('href="/watch/studio?match=m1"');
    expect(html).not.toMatch(/<form|api\/auth\/discord/);
  });

  it("requests coverage for an empty or backup-only cast, leaving reminders opt-in", () => {
    for (const casters of [[], [{ ...primary, backup: true }]]) {
      const html = render({ casters });
      expect(mainAction(html)).toContain("Request coverage");
      expect(mainAction(html)).toContain('name="intent" value="interested"');
      expect(mainAction(html)).not.toContain("Notify me when live");
      expect(html).toContain("Volunteer to cast");
      expect(html).toContain("Remind me at kickoff");
      expect(html).toContain("Notify me when live");
    }
  });

  it("prioritizes the live alert for a planned game and binds it to the correct viewer and kickoff", () => {
    const html = render();
    const main = mainAction(html);
    expect(main).toContain("Notify me when live");
    expect(main).toContain('name="intent" value="live"');
    expect(main).toContain('name="matchId" value="m1"');
    expect(main).toContain('name="viewerId" value="fan"');
    expect(main).toContain('name="scheduledAt" value="' + listing.scheduledAt + '"');
    expect(main).not.toContain('name="intent" value="remind"');
    expect(html).toContain('name="intent" value="remind"');
    expect(html).not.toContain("Request coverage");
  });

  it("keeps saved alerts cancellable when delivery is unavailable or the stream went live early", () => {
    const html = render({ watching: true, liveReminder: true, reminder: true, remindersEnabled: false }, true);
    expect(html).toContain("Cancel live alert");
    expect(html).toContain("Cancel kickoff reminder");
    expect(html).toContain("Remove interest");
    expect(html).not.toMatch(/Notify me when live|Request coverage/);
    expect(render({ liveAttempted: true, attempted: true })).not.toMatch(/Notify me when live|Remind me at kickoff/);
  });

  it("returns from Discord linking to this fixture only when linking is available", () => {
    const html = render({ discordLinked: false, canLinkDiscord: true });
    expect(html).toContain("/api/auth/discord?next=" + encodeURIComponent(returnTo));
    expect(html).not.toMatch(/Notify me when live|Remind me at kickoff/);
    expect(render({ discordLinked: false })).not.toContain("/api/auth/discord");
  });
});
