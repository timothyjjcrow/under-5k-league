import { describe, expect, it } from "vitest";
import { chaseDrafts, returningDrafts } from "./signup-reminders";
import type { DiscordReachFunnel } from "./discord-reach";

describe("admin Discord clipboard drafts", () => {
  const site = "https://example.org/me";
  const opts = { seasonName: "@here", signedUp: 15, signupUrl: site };
  const players = {
    previousSeasonName: "Season One", previous: 2, back: 0,
    notBack: [
      { name: "Quinn", discordId: "123456789012345678" },
      { name: "@everyone", discordId: null },
    ],
  };

  it("only includes a valid mention when deliberately enabled", () => {
    const quiet = returningDrafts(players, opts, false).join("");
    expect(quiet).toContain("Quinn");
    expect(quiet).not.toMatch(/@here|@everyone|<@/);
    const named = returningDrafts(players, opts, true).join("");
    expect(named).toContain("<@123456789012345678>");
    expect(named).not.toMatch(/@here|@everyone/);
  });

  it("does not drop returning players at the first message limit", () => {
    const notBack = Array.from({ length: 205 }, (_, i) => ({
      name: "Long player name " + i, discordId: null,
    }));
    const drafts = returningDrafts({ ...players, notBack }, opts, false);
    expect(drafts.length).toBeGreaterThan(1);
    expect(drafts.every(d => d.includes(site) && d.length <= 2000)).toBe(true);
    expect(drafts.join().match(/Long player name/g)).toHaveLength(notBack.length);
  });

  const links = { inviteUrl: "https://example.org/join", profileUrl: site };
  const reach: DiscordReachFunnel = {
    linked: 4, registered: 5, unlinkedNames: ["Ringo"],
    guild: {
      inServer: 1, unknown: 1, missing: 1, pending: 1,
      missingNames: [{ name: "Casey", handle: "everyone" }],
      pendingNames: [{ name: "Sam", handle: "here" }],
    },
  };
  it("keeps instructions and names scoped to the selected group", () => {
    expect(chaseDrafts(reach, links, "missing").join()).toContain(links.inviteUrl);
    expect(chaseDrafts(reach, links, "missing").join()).not.toMatch(/Ringo|Sam/);
    expect(chaseDrafts(reach, links, "pending").join()).toContain("Sam");
    expect(chaseDrafts(reach, links, "pending").join()).not.toMatch(/Ringo|Casey/);
    expect(chaseDrafts(reach, links, "unlinked").join()).toContain("Ringo");
    expect(chaseDrafts(reach, links, "unlinked").join()).not.toMatch(/Casey|Sam/);
    expect(chaseDrafts(reach, links, "all").join()).not.toMatch(/@here|@everyone/);
  });

  it("never puts an unverified server member on an outreach list", () => {
    expect(chaseDrafts({ ...reach, guild: null, unlinkedNames: [] }, links, "all")).toEqual([]);
    const names = Array.from({ length: 300 }, (_, i) => "Account " + i);
    const parts = chaseDrafts({ ...reach, unlinkedNames: names }, links, "all");
    expect(parts.every(part => part.length <= 2000)).toBe(true);
    expect(parts.join().match(/Account /g)).toHaveLength(names.length);
  });
});
