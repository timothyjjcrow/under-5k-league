import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/players/[id]/career/card/route";
import { careerView, loadCareer, type CareerData, type CareerView } from "@/lib/career-data";
import { careerStats } from "@/lib/career-stats";
import { escapeDiscordText } from "@/lib/discord-escape";
import { heroById, heroPortrait } from "@/lib/heroes";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { CareerCard, careerCardPath } from "./career-card";
import { CareerCardArt } from "./career-card-art";

vi.mock("@/lib/player-activity", async (original) => ({
  ...await original<typeof import("@/lib/player-activity")>(),
  loadSignupActivity: async () => ({ pubs: null, favoriteHeroId: null }),
}));

vi.mock("@/lib/career-data", async (original) => ({
  ...await original<typeof import("@/lib/career-data")>(),
  loadCareer: vi.fn(), careerView: vi.fn(),
}));

const player = { id: "p1", name: "**Axe** @everyone", avatarUrl: "https://invalid.example/avatar.png" };
const data: CareerData = { player, seasonRows: [], teamLogos: new Map(), games: [], draftSales: [] };
const view: CareerView = {
  player, label: "Weeknight #2", seasonId: "s2", teams: [], games: [], titles: 1,
  stats: { ...careerStats([]), games: 2, wins: 1, losses: 1, winRate: 50, kda: 2.5, mvps: 1,
    heroes: 1, signature: { heroId: 13, wins: 1, games: 2 } },
  badges: [], bests: [],
};

function get(query = "", id = "p1") {
  return GET(new Request("https://example.org/players/p1/career/card" + query),
    { params: Promise.resolve({ id }) });
}

const active: CareerView = {
  ...view,
  stats: { ...view.stats, durationSecs: 7500, killParticipation: 71 },
  badges: [{ key: "playmaker", label: "Playmaker", count: 2, desc: "20+ assists", emoji: "" }],
  activity: {
    favoriteHeroId: 2,
    pubs: { games: 100, wins: 57, losses: 43, winRate: 57, checkedAt: Date.UTC(2026, 11, 16),
      signature: { heroId: 97, games: 213, wins: 119 }, scoutGames: null, ranked: null, turbo: null },
    inhouse: { games: 12, wins: 9, losses: 3, winRate: 75, durationSecs: 24712,
      signature: { heroId: 74, games: 3, wins: 2 }, mvps: 2 },
  },
};

afterEach(() => { vi.unstubAllGlobals(); });
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(loadCareer).mockResolvedValue(data);
  vi.mocked(careerView).mockReturnValue(view);
});

describe("career card sharing", () => {
  it("keeps the preview, download and escaped Discord message on the same season", () => {
    const { props } = CareerCard({ view });
    expect(props.src).toBe("/players/p1/career/card?season=s2");
    expect(props.path).toBe("/players/p1/career?season=s2");
    expect(props.caption).toContain(escapeDiscordText(player.name));
    expect(props.caption).toContain(escapeDiscordText(view.label));
    expect(props.caption).toContain("1W 1L · 2.5 KDA · 1 MVP · 1 title");
    expect(props.alt).toContain("Most played hero Puck");
    expect(props.filename).toMatch(/^[a-z0-9-]+\.png$/);
    const html = renderToStaticMarkup(createElement(CareerCard, { view }));
    expect(html).toContain('href="' + props.src + '"');
    expect(html).toContain('src="' + props.src + '"');
    expect(html).toContain("Open full-size card in a new tab");
    expect(html).toContain("data-career-copy");
    expect(html).toContain("data-career-download");
    expect(JSON.stringify(props)).not.toContain("invalid.example");
    expect(careerCardPath("a/b", "c&d")).toBe("/players/a%2Fb/career/card?season=c%26d");
    expect(careerCardPath("p1")).toBe("/players/p1/career/card");
  });

  it("renders the regional branding, hero and record, with honest empty states", () => {
    function render(card: CareerView) {
      return renderToStaticMarkup(createElement(CareerCardArt, { view: card, avatar: null, logo: null }));
    }
    const html = render(view);
    expect(html).toContain(LEAGUE_CONFIG.name);
    expect(html).toContain("Puck");
    expect(html).toContain("50%");
    expect(html).toContain("TITLE");
    const empty = render({ ...view, titles: 0, stats: careerStats([]) });
    expect(empty).toContain("No league games recorded");
    expect(empty).not.toContain("0%");
    expect(empty).not.toContain("MVP");
  });

  it("separates the league record, dated pub window, favorite and all-time inhouse stats", () => {
    const { props } = CareerCard({ view: active });
    const art = renderToStaticMarkup(createElement(CareerCardArt, { view: active, avatar: null, logo: null }));
    for (const text of [
      "Signup favorite · Axe", "Puck", "2x Playmaker", "2h 05m", "71%",
      "Pubs · Dec 16, 2026", "57% win rate · last 100", "Magnus (213 games)",
      "Inhouse 5v5 · All time", "9W 3L · 75% win rate", "Invoker", "2 MVPs",
    ]) {
      expect(art.toLowerCase()).toContain(text.toLowerCase());
      expect(props.alt).toContain(text);
    }
    expect(props.caption).toContain("Pubs · Dec 16, 2026 · 57% win rate · last 100");
    expect(props.caption).toContain("Inhouse 5v5 · All time · 9W 3L");
    expect(JSON.stringify(props)).not.toMatch(/avatarUrl|checkedAt|heroId|invalid\.example/);
  });

  it("keeps duels separate from 5v5 and doesn't invent a Turbo win rate", () => {
    const duels = { wins: 2, losses: 0, games: 2, winRate: 100, durationSecs: 805, signature: null };
    const pubs = { ...active.activity!.pubs!, games: 0, wins: 0, losses: 0, winRate: null,
      scoutGames: 13, ranked: 0, turbo: 13 };
    const { props } = CareerCard({ view: { ...view, activity: { favoriteHeroId: null, inhouse: null, pubs, duels } } });
    expect(props.caption).toContain("Pubs · Dec 16, 2026 · 13 Turbo in last 13");
    expect(props.caption).toContain("Inhouse 1v1 mid · All time · 2W 0L");
    expect(props.alt).not.toMatch(/5v5|last 0|null%/);
    expect(props.alt).toContain("13m played");
  });

  it("rejects ambiguous or overlong links before reading any data", async () => {
    for (const query of ["?season=s&season=t", "?season=" + "s".repeat(129)]) {
      expect((await get(query)).status).toBe(404);
    }
    expect((await get("", "x".repeat(129))).status).toBe(404);
    expect(loadCareer).not.toHaveBeenCalled();
  });

  it("serves no image for missing players and unknown seasons, and hides transient failures", async () => {
    vi.mocked(loadCareer).mockResolvedValueOnce(null);
    expect((await get()).status).toBe(404);
    vi.mocked(careerView).mockReturnValueOnce(null);
    expect((await get("?season=unknown")).status).toBe(404);
    expect(careerView).toHaveBeenCalledWith(data, "unknown");
    vi.mocked(loadCareer).mockRejectedValueOnce(new Error("private database detail"));
    const failure = await get();
    expect(failure.status).toBe(503);
    expect(failure.headers.get("cache-control")).toBe("no-store");
    expect(await failure.text()).toBe("");
  });

  it("returns a real 1200 by 630 PNG, coalescing a simultaneous unfurl and download", async () => {
    // next/og reads its bundled renderer through a data URI.
    const local = globalThis.fetch;
    const network = vi.fn<typeof fetch>(async () => new Response(null, { status: 404 }));
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
      url.startsWith("data:") ? local(url, init) : network(url, init));
    const [png, duplicate] = await Promise.all([get("?season=s2"), get("?season=s2&ignored=1")]);
    expect(network).toHaveBeenCalledTimes(1);
    expect(network).toHaveBeenCalledWith(heroPortrait(heroById(13)!), expect.objectContaining({ redirect: "error" }));
    expect(loadCareer).toHaveBeenCalledWith("p1", { pubs: null, favoriteHeroId: null });
    expect(loadCareer).toHaveBeenCalledTimes(1);
    expect(careerView).toHaveBeenCalledWith(data, "s2");
    expect(png.status).toBe(200);
    expect(png.headers.get("cache-control")).toBe("no-store");
    expect(png.headers.get("content-type")).toBe("image/png");
    expect(png.headers.get("x-content-type-options")).toBe("nosniff");
    const bytes = Buffer.from(await png.arrayBuffer());
    expect(bytes.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect(bytes.readUInt32BE(16)).toBe(1200);
    expect(bytes.readUInt32BE(20)).toBe(630);
    expect(Buffer.from(await duplicate.arrayBuffer()).equals(bytes)).toBe(true);
  }, 15_000);
});
