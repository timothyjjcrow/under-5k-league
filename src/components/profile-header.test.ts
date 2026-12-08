import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ProfileHeader } from "./profile-header";

const props: ComponentProps<typeof ProfileHeader> = {
  user: {
    id: "player", name: "Aster", avatar: null, role: "PLAYER", profileUrl: null,
    discordName: "private-handle", discordId: "verified", fhUnavailable: true,
  },
  isSelf: false, poolListed: false, canSeeLeagueContact: false, comparable: false,
  signatureHero: null, isCaptain: false, isStandin: false, wantsCaptainNow: false,
  subtitle: null, editSignupLink: false, signup: null, pubScout: null, pubLast: null,
  nowMs: 0, accountId: null, signupAbout: null,
  card: {
    season: null, role: null, team: null, stoodInFor: null, rankTier: null,
    mmr: null, heroes: [], grade: null, titles: [], mvps: 0, records: 0,
  },
};

function render(changes: Partial<typeof props>) {
  return renderToStaticMarkup(createElement(ProfileHeader, { ...props, ...changes }));
}

describe("player profile identity panel", () => {
  it("shows a short bio inline and puts every line of a long bio in a native disclosure", () => {
    expect(render({ signupAbout: "Carry and offlane" })).toContain("Carry and offlane</dd>");
    const bio = Array.from({ length: 6 }, (_, i) => `Bio line ${i + 1}`).join("\n");
    const html = render({ signupAbout: bio });
    expect(html).toMatch(/<details[^>]*><summary/);
    expect(html).toContain("Read full bio");
    expect(html.split(bio)).toHaveLength(2);
  });

  it("keeps member-only contact and match-data status in a links panel even without any public links", () => {
    const visitor = render({});
    expect(visitor).not.toContain("private-handle");
    expect(visitor).not.toContain("Private match data");
    expect(visitor).not.toContain("Read full bio");

    const member = render({ canSeeLeagueContact: true });
    expect(member).toContain("private-handle");
    expect(member).toContain("Private match data");
  });
});
