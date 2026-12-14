import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ProfileHeader, UnjoinedProfile } from "./profile-header";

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
  it.each([true, false])("shows the player pool link on both profiles only when listed (poolListed=%s)", (poolListed) => {
    const unjoined = renderToStaticMarkup(createElement(UnjoinedProfile, {
      user: props.user, isSelf: false, poolListed,
    }));
    for (const html of [render({ poolListed }), unjoined]) {
      expect(html.match(/href="\/players"/g) ?? []).toHaveLength(poolListed ? 1 : 0);
      expect(html.includes("All players")).toBe(poolListed);
    }
  });

  it("links the signature hero to league stats and labels the source", () => {
    const hero = { id: 1, key: "antimage", name: "Anti-Mage" };
    for (const label of ["Most played", "Favorite"] as const) {
      const html = render({ signatureHero: { hero, label } });
      expect(html).toContain('href="/meta/anti-mage"');
      expect(html).toContain(`${label} hero, Anti-Mage. View league stats`);
    }
    expect(render({})).not.toContain('href="/meta/');
  });

  it("spans the profile with one decorative grove and keeps unjoined accounts private", () => {
    const unjoined = renderToStaticMarkup(createElement(UnjoinedProfile, {
      user: props.user, isSelf: false, poolListed: false,
    }));
    const withCard = render({ card: { ...props.card, mmr: 2500 } });
    expect(withCard).toContain("player-season-card");
    for (const html of [render({}), withCard, unjoined]) {
      expect(html).toContain("landscape-band");
      expect(html.match(/data-landscape="grove"/g)).toHaveLength(1);
      expect(html).not.toMatch(/Play scenery|Pause scenery|View full artwork/);
    }
    expect(unjoined).not.toContain("private-handle");
    expect(unjoined).not.toContain("player-season-card");
    expect(unjoined).not.toContain('href="/meta/');
  });

  it("only offers a shortlist for players in the current pool and hydrates unsaved", () => {
    expect(render({ poolListed: true })).not.toContain("shortlist");
    const active = render({ poolListed: true, poolSeasonId: "season-9" });
    expect(active).toContain("Save Aster to this season’s shortlist");
    expect(active).toContain('aria-pressed="false"');
    expect(active).not.toContain("player-pins");
  });

  it("names signup positions and links played games to the individual box score", () => {
    const html = render({
      signup: { roles: "1,4" },
      recentGames: [
        { gameId: "g", matchId: "m", heroId: 1, won: true, opponent: "Dire", kda: "4/1/3" },
      ],
    });
    expect(html).toContain("Carry");
    expect(html).toContain("Soft Support");
    expect(html).toContain('href="/matches/m#game-g"');
    expect(html).toContain("vs Dire · 4/1/3");
    expect(html).toContain('href="#player-matches"');
    expect(render({})).not.toContain('href="#player-matches"');
  });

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
