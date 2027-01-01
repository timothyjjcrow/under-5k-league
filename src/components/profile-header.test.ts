import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ProfileHeader } from "./profile-header";
import { UnjoinedProfile } from "./unjoined-profile";
import { ProfileMatchHistory } from "./profile-match-history";
import { profileCareerScope } from "@/lib/career-links";
import { seasonHistoryView } from "@/lib/profile-history";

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

const newcomer: ComponentProps<typeof UnjoinedProfile> = {
  user: { ...props.user, profileUrl: "https://steamcommunity.com/id/aster", rankTier: 54, fhUnavailable: null },
  isSelf: false, poolListed: false, accountId: 4242, nowMs: 3 * 86_400_000,
  pubScout: {
    recentWins: 54, recentLosses: 46, lastPlayedAt: null, checkedAt: 86_400_000, topHeroes: [], scout: null,
  },
};

function render(changes: Partial<typeof props>) {
  return renderToStaticMarkup(createElement(ProfileHeader, { ...props, ...changes }));
}

describe("player profile identity panel", () => {
  it("gives guests the selected historic season's card, rivals and story without revealing private fields", () => {
    const season = { seasonId: "archived & old", seasonName: "Winter 2022" };
    const group = { ...season, series: [{ players: "private-box" }] };
    const careerScope = profileCareerScope(season.seasonId, true, group, []);
    expect(careerScope).toEqual({ selected: season, played: true });
    const html = render({ comparable: true, careerScope });
    expect(html).toContain("Winter 2022");
    // Career and Rivals are tabs (playerTabs); the story is the one button.
    expect(html).toContain('href="/players/player/wrapped?season=archived+%26+old"');
    expect(html).not.toMatch(/\/players\/player\/(career|rivals)/);
    expect(html).not.toContain("private-handle");
    expect(html).not.toContain("Private match data");
  });

  it("uses only valid game destinations and never offers a blank history on a fresh signup", () => {
    const roster = { seasonId: "new", seasonName: "Summer" };
    const html = render({ comparable: true, careerScope: profileCareerScope("new", true, undefined, [roster]) });
    expect(html).toContain("Summer · No imported games");
    expect(html).toContain('href="/players/player/career?season=new"');
    expect(html).toContain("All seasons");
    expect(html).not.toMatch(/\/rivals|\/wrapped/);
    const stale = render({ comparable: true, careerScope: profileCareerScope("unknown", true, undefined, [roster]) });
    expect(stale).toContain('href="/players/player/wrapped"');
    expect(stale).not.toContain("unknown");
    expect(render({ careerScope: profileCareerScope(undefined, false, undefined, []) })).not.toContain("data-profile-stats");
  });

  it("offers a return to all games when the selected roster has no imported games", () => {
    const html = renderToStaticMarkup(createElement(ProfileMatchHistory, {
      playerId: "a", history: seasonHistoryView([], undefined), form: { recent: [], wins: 0, losses: 0 }, emptySeason: "Winter",
    }));
    expect(html).toContain("Winter · No imported games");
    expect(html).toContain('href="/players/a/games#player-matches"');
    expect(html).not.toContain("0W 0L");
  });

  it.each([true, false])("shows the player pool link on both profiles only when listed (poolListed=%s)", (poolListed) => {
    const unjoined = renderToStaticMarkup(createElement(UnjoinedProfile, {
      ...newcomer, poolListed,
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

  it("spans the profile with one decorative carving and keeps a new account's Discord private", () => {
    const unjoined = renderToStaticMarkup(createElement(UnjoinedProfile, {
      ...newcomer,
    }));
    const withCard = render({ card: { ...props.card, mmr: 2500 } });
    expect(withCard).toContain("player-season-card");
    for (const html of [render({}), withCard, unjoined]) {
      expect(html).toContain("landscape-band");
      expect(html.match(/data-carving="profile"/g)).toHaveLength(1);
      expect(html).not.toMatch(/Play scenery|Pause scenery|View full artwork/);
    }
    expect(unjoined).not.toContain("private-handle");
    expect(unjoined).not.toContain("player-season-card");
    expect(unjoined).not.toContain('href="/meta/');
  });

  it("shows someone new everything to look them up by, from their first sign-in", () => {
    const html = renderToStaticMarkup(createElement(UnjoinedProfile, newcomer));
    expect(html).toContain("Hasn&#x27;t joined a season yet");
    expect(html).toContain('href="https://steamcommunity.com/id/aster"');
    expect(html).toContain('href="https://www.dotabuff.com/players/4242"');
    expect(html).toContain('href="https://www.opendota.com/players/4242"');
    expect(html).toContain("Legend 4");
    // Said once: the record already carries its date.
    expect(html).toContain(">Pubs 54% in last 100 · checked 2d ago<");
    // Unknown match-data privacy says nothing; private data says so.
    expect(html).not.toContain("match data is private");
    const hidden = renderToStaticMarkup(createElement(UnjoinedProfile, {
      ...newcomer, user: { ...newcomer.user, fhUnavailable: true },
    }));
    expect(hidden).toContain("Their Dota match data is private");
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
    expect(html).toContain('href="/players/player/games"');
    expect(render({})).not.toContain('href="/players/player/games"');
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
