import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { limitPublicGet, PUBLIC_GET_LIMITS } from "@/lib/public-get-limit";
import { __resetRateLimits } from "@/lib/rate-limit";
import { __clearShortLivedMemosForTests } from "@/lib/short-lived-memo";

const mocks = vi.hoisted(() => ({
  getActiveSeason: vi.fn(),
  findMatches: vi.fn(),
  findTeams: vi.fn(),
  findTeam: vi.fn(),
}));

vi.mock("@/lib/season", () => ({
  getActiveSeason: mocks.getActiveSeason,
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    match: { findMany: mocks.findMatches },
    team: { findMany: mocks.findTeams, findUnique: mocks.findTeam },
  },
}));
vi.mock("@/lib/site-url", () => ({
  resolveSiteUrl: () => "https://league.example",
}));

import { GET } from "./route";

const season = {
  id: "season-active",
  name: 'Summer Finals "2026"',
};
const oldSeason = { id: "season-old", name: "Spring Cup" };
const teams = [
  { id: "team-radiant", seasonId: season.id, name: "Radiant Raiders" },
  { id: "team-dire", seasonId: season.id, name: "Dire Wolves" },
  { id: "team-other", seasonId: season.id, name: "Other Team" },
];
const oldTeams = [
  { id: "team-old-season", seasonId: oldSeason.id, name: "Ancient Order" },
  { id: "team-old-rival", seasonId: oldSeason.id, name: "Roshan Pit" },
];
const matchRows = [
  {
    id: "match-upcoming",
    seasonId: season.id,
    week: 2,
    phase: "REGULAR",
    homeTeamId: "team-radiant",
    awayTeamId: "team-dire",
    scheduledAt: new Date("2026-08-10T02:00:00Z"),
    status: "SCHEDULED",
    bestOf: 2,
    createdAt: new Date("2026-07-01T12:00:00Z"),
  },
  {
    id: "match-completed",
    seasonId: season.id,
    week: 1,
    phase: "REGULAR",
    homeTeamId: "team-dire",
    awayTeamId: "team-radiant",
    scheduledAt: new Date("2026-08-03T02:00:00Z"),
    status: "COMPLETED",
    bestOf: 2,
    createdAt: new Date("2026-07-01T11:00:00Z"),
  },
  {
    id: "match-other-team",
    seasonId: season.id,
    week: 2,
    phase: "REGULAR",
    homeTeamId: "team-other",
    awayTeamId: "team-dire",
    scheduledAt: new Date("2026-08-11T02:00:00Z"),
    status: "SCHEDULED",
    bestOf: 2,
    createdAt: new Date("2026-07-01T13:00:00Z"),
  },
  {
    id: "match-untimed",
    seasonId: season.id,
    week: 3,
    phase: "REGULAR",
    homeTeamId: "team-radiant",
    awayTeamId: "team-dire",
    scheduledAt: null,
    status: "SCHEDULED",
    bestOf: 2,
    createdAt: new Date("2026-07-01T14:00:00Z"),
  },
  {
    id: "match-old-season",
    seasonId: "season-old",
    week: 1,
    phase: "REGULAR",
    homeTeamId: "team-old-season",
    awayTeamId: "team-old-rival",
    scheduledAt: new Date("2025-08-03T02:00:00Z"),
    status: "COMPLETED",
    bestOf: 2,
    createdAt: new Date("2025-07-01T11:00:00Z"),
  },
];

function request(search = "", ip = "203.0.113.7") {
  return new NextRequest(`https://league.example/api/calendar${search}`, {
    headers: { "x-forwarded-for": ip },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  __clearShortLivedMemosForTests();
  __resetRateLimits();
  mocks.getActiveSeason.mockResolvedValue(season);
  mocks.findTeams.mockImplementation(
    async ({ where }: { where: { seasonId: string } }) =>
      [...teams, ...oldTeams].filter((team) => team.seasonId === where.seasonId),
  );
  mocks.findTeam.mockImplementation(
    async ({ where }: { where: { id: string } }) => {
      const team = [...teams, ...oldTeams].find((row) => row.id === where.id);
      if (!team) return null;
      return {
        id: team.id,
        name: team.name,
        season: team.seasonId === season.id ? season : oldSeason,
      };
    },
  );
  mocks.findMatches.mockImplementation(
    async ({ where }: { where: Record<string, unknown> }) => {
      const teamFilter = where.OR as
        Array<{ homeTeamId?: string; awayTeamId?: string }> | undefined;
      return matchRows.filter((match) => {
        const isRequestedTeam =
          !teamFilter ||
          teamFilter.some(
            (part) =>
              part.homeTeamId === match.homeTeamId ||
              part.awayTeamId === match.awayTeamId,
          );
        return (
          match.seasonId === where.seasonId &&
          match.scheduledAt !== null &&
          isRequestedTeam
        );
      });
    },
  );
});

describe("GET /api/calendar", () => {
  it.each([1, 3])("exports tiebreaker fixtures with their own week label and best-of-%i format", async (bestOf) => {
    mocks.findMatches.mockResolvedValueOnce([{
      ...matchRows[0],
      id: "match-tiebreaker",
      phase: "TIEBREAKER",
      week: 6,
      bestOf,
    }]);
    const response = await GET(request());
    const body = await response.text();
    expect(body).toContain("UID:match-tiebreaker@ggd2l.vercel.app");
    expect(body).toContain("SUMMARY:Tiebreaker: Radiant Raiders vs Dire Wolves");
    expect(body).toContain(`best of ${bestOf}`);
    expect(body).not.toContain("Playoffs");
  });

  it("names playoff events by their round, reading the depth from the whole bracket", async () => {
    // A team feed holds only that team's semifinal; the bracket's first round
    // (four quarterfinals) is what says this is a semifinal, not "Playoffs".
    const semi = {
      ...matchRows[0],
      id: "match-semi",
      phase: "PLAYOFF",
      week: 9,
      bracketSlot: "R1M0",
      bestOf: 3,
    };
    const final = {
      ...matchRows[0],
      id: "match-final",
      phase: "FINAL",
      week: 10,
      bracketSlot: "R2M0",
      bestOf: 3,
    };
    mocks.findMatches.mockImplementation(
      async ({ select }: { select?: unknown }) =>
        select
          ? [0, 1, 2, 3].map((i) => ({ phase: "PLAYOFF", bracketSlot: `R0M${i}` }))
          : [semi, final],
    );
    const body = await (await GET(request("?team=team-radiant"))).text();
    expect(body).toContain("SUMMARY:Semifinal: Radiant Raiders vs Dire Wolves");
    expect(body).toContain("SUMMARY:Grand final: Radiant Raiders vs Dire Wolves");
    expect(body).not.toContain("Playoffs");
    // Subscribers key events on the UID: its format must never change.
    expect(body).toContain("UID:match-semi@ggd2l.vercel.app");
    expect(mocks.findMatches).toHaveBeenCalledWith({
      where: { seasonId: season.id, phase: { in: ["PLAYOFF", "FINAL"] } },
      select: { phase: true, bracketSlot: true },
    });
  });

  it("serves a valid empty league calendar when no season is active", async () => {
    // A subscription taken last season must keep syncing through the break,
    // then fill with the next season's fixtures by itself.
    mocks.getActiveSeason.mockResolvedValue(null);

    const response = await GET(request());
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(
      "text/calendar; charset=utf-8",
    );
    expect(body.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(body.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(body).toContain("X-WR-CALNAME:GGD2L schedule");
    expect(body).not.toContain("BEGIN:VEVENT");
    expect(mocks.findTeams).not.toHaveBeenCalled();
    expect(mocks.findMatches).not.toHaveBeenCalled();
  });

  it("keeps a past season's team feed serving that team's own fixtures", async () => {
    // Teams are re-drafted each season: an old team link must keep syncing its
    // finished matches instead of failing once a new season is active.
    const response = await GET(request("?team=team-old-season"));
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(body).toContain("X-WR-CALNAME:Ancient Order — Spring Cup");
    expect(body).toContain("UID:match-old-season@ggd2l.vercel.app");
    expect(body).toContain("SUMMARY:Week 1: Ancient Order vs Roshan Pit");
    expect(body).not.toContain("match-upcoming@ggd2l.vercel.app");
    expect(mocks.getActiveSeason).not.toHaveBeenCalled();
    expect(mocks.findMatches).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ seasonId: oldSeason.id }),
      }),
    );
  });

  it("keeps a team feed working in the offseason", async () => {
    mocks.getActiveSeason.mockResolvedValue(null);
    const response = await GET(request("?team=team-radiant"));

    expect(response.status).toBe(200);
    expect(await response.text()).toContain(
      "UID:match-upcoming@ggd2l.vercel.app",
    );
  });

  it("publishes all timed active-season matches, including completed history", async () => {
    const response = await GET(request());
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(body).toContain("UID:match-upcoming@ggd2l.vercel.app");
    expect(body).toContain("UID:match-completed@ggd2l.vercel.app");
    expect(body).toContain("UID:match-other-team@ggd2l.vercel.app");
    // The UID host is pinned; the event's link is the site's.
    expect(body).toContain("URL:https://league.example/matches/match-upcoming");
    expect(body).not.toContain("match-untimed");
    expect(body).not.toContain("match-old-season");
    expect(body).toContain("DTSTAMP:20260701T120000Z");
    expect(mocks.findMatches).toHaveBeenCalledWith({
      where: {
        seasonId: season.id,
        scheduledAt: { not: null },
      },
      include: { _count: { select: { games: true } } },
      orderBy: { scheduledAt: "asc" },
    });
  });

  it("cancels a future forfeit under the existing UID and leaves a played forfeit in history", async () => {
    const fixture = {
      ...matchRows[0], scheduleRevision: 2, status: "COMPLETED", forfeit: true,
      completedAt: new Date("2026-08-09T00:00:00Z"),
    };
    mocks.findMatches.mockResolvedValueOnce([
      { ...fixture, _count: { games: 0 } },
      { ...fixture, id: "played", _count: { games: 1 } },
    ]);
    const body = await (await GET(request())).text();
    const events = body.split("BEGIN:VEVENT").slice(1);
    expect(events[0]).toContain("UID:match-upcoming@ggd2l.vercel.app");
    expect(events[0]).toContain("STATUS:CANCELLED");
    expect(events[0]).toContain("SEQUENCE:3");
    expect(events[1]).not.toContain("STATUS:CANCELLED");
    expect(events[1]).toContain("SEQUENCE:2");
  });

  it("narrows a valid team feed without losing its completed fixtures", async () => {
    const response = await GET(request("?team=team-radiant"));
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(body).toContain("X-WR-CALNAME:Radiant Raiders — Summer Finals");
    expect(body).toContain("match-upcoming@ggd2l.vercel.app");
    expect(body).toContain("match-completed@ggd2l.vercel.app");
    expect(body).not.toContain("match-other-team@ggd2l.vercel.app");
    expect(mocks.findMatches).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [{ homeTeamId: "team-radiant" }, { awayTeamId: "team-radiant" }],
        }),
      }),
    );
  });

  it("keeps a valid team with no timed matches as a valid empty feed", async () => {
    mocks.findMatches.mockResolvedValueOnce([]);

    const response = await GET(request("?team=team-other"));
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(body).toContain("X-WR-CALNAME:Other Team — Summer Finals");
    expect(body).not.toContain("BEGIN:VEVENT");
  });

  it.each(["?team=team-deleted", "?team=", "?team=%20%20"])(
    "returns 404 for a team filter that names no team (%s)",
    async (search) => {
      const response = await GET(request(search));

      expect(response.status).toBe(404);
      expect(await response.text()).toMatch(/team not found/i);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(mocks.findMatches).not.toHaveBeenCalled();
    },
  );

  it("rejects an oversized team filter before database work", async () => {
    const response = await GET(request(`?team=${"x".repeat(129)}`));

    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(mocks.getActiveSeason).not.toHaveBeenCalled();
    expect(mocks.findTeams).not.toHaveBeenCalled();
    expect(mocks.findMatches).not.toHaveBeenCalled();
  });

  it("serves a safe, revalidated iCalendar download", async () => {
    const response = await GET(request());
    const body = await response.text();

    expect(response.headers.get("content-type")).toBe(
      "text/calendar; charset=utf-8",
    );
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="ggd2l-summer-finals-2026-schedule.ics"',
    );
    expect(response.headers.get("cache-control")).toBe(
      "public, max-age=0, must-revalidate",
    );
    expect(response.headers.get("vercel-cdn-cache-control")).toBe(
      "public, max-age=30, stale-while-revalidate=30",
    );
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(body.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(body.endsWith("END:VCALENDAR\r\n")).toBe(true);
    for (const line of body.split("\r\n")) {
      expect(Buffer.byteLength(line, "utf8")).toBeLessThanOrEqual(75);
    }
  });
});

// On the box no edge cache sits in front of the feed, and calendar providers
// fetch it from a few shared addresses for every subscriber: each feed is
// built at most once per 30 seconds, and one address is refused only far
// above what a provider sends.
describe("GET /api/calendar under load", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const builds = () => mocks.findTeams.mock.calls.length;

  it("builds each feed once per 30 seconds, however many callers ask", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse("2026-10-19T18:00:00Z"));
    const first = await (await GET(request())).text();
    for (const ip of ["66.249.64.1", "17.58.0.1", "40.76.0.1"]) {
      expect(await (await GET(request("", ip))).text()).toBe(first);
    }
    expect(builds()).toBe(1);
    expect(mocks.getActiveSeason).toHaveBeenCalledTimes(1);

    // A retime lands: the feed shows it once its 30 seconds are up.
    mocks.findMatches.mockImplementation(async () => [
      { ...matchRows[0], scheduledAt: new Date("2026-08-12T02:00:00Z"), scheduleRevision: 1 },
    ]);
    vi.setSystemTime(Date.parse("2026-10-19T18:00:29.999Z"));
    expect(await (await GET(request())).text()).toBe(first);
    vi.setSystemTime(Date.parse("2026-10-19T18:00:30Z"));
    const moved = await (await GET(request())).text();
    expect(moved).toContain("DTSTART:20260812T020000Z");
    expect(moved).toContain("SEQUENCE:1");
    expect(builds()).toBe(2);
  });

  it("keeps the league's feed and each team's feed apart", async () => {
    const league = await (await GET(request())).text();
    const radiant = await (await GET(request("?team=team-radiant"))).text();
    const old = await (await GET(request("?team=team-old-season"))).text();
    // The trimmed id is the same feed, not a new one.
    const padded = await (await GET(request("?team=%20team-radiant%20"))).text();

    expect(league).toContain("X-WR-CALNAME:Summer Finals");
    expect(league).toContain("match-other-team@ggd2l.vercel.app");
    expect(radiant).toContain("X-WR-CALNAME:Radiant Raiders — Summer Finals");
    expect(radiant).not.toContain("match-other-team@ggd2l.vercel.app");
    expect(old).toContain("X-WR-CALNAME:Ancient Order — Spring Cup");
    expect(padded).toBe(radiant);
    expect(builds()).toBe(3);
    // Each kept feed answers again from memory.
    expect(await (await GET(request("?team=team-radiant"))).text()).toBe(radiant);
    expect(await (await GET(request())).text()).toBe(league);
    expect(builds()).toBe(3);
  });

  it("never keeps a team that doesn't exist", async () => {
    expect((await GET(request("?team=team-new"))).status).toBe(404);
    // The team is created a moment later: its link must work at once.
    teams.push({ id: "team-new", seasonId: season.id, name: "New Blood" });
    try {
      const response = await GET(request("?team=team-new"));
      expect(response.status).toBe(200);
      expect(await response.text()).toContain("X-WR-CALNAME:New Blood — Summer Finals");
    } finally {
      teams.pop();
    }
  });

  it("gives concurrent callers of a cold feed one build", async () => {
    const bodies = await Promise.all(
      Array.from({ length: 5 }, (_, i) => GET(request("", `192.0.2.${i + 1}`)).then((r) => r.text())),
    );
    expect(new Set(bodies).size).toBe(1);
    expect(builds()).toBe(1);
  });

  it("serves a provider's whole window from one address, then refuses with Retry-After before any database work", async () => {
    const { limit } = PUBLIC_GET_LIMITS.calendar;
    for (let i = 0; i < limit; i += 1) {
      const response = await GET(request(i % 2 ? "?team=team-radiant" : ""));
      expect(response.status).toBe(200);
    }
    expect(builds()).toBe(2);
    vi.clearAllMocks();
    __clearShortLivedMemosForTests();

    const refused = await GET(request("?team=team-radiant"));
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(refused.headers.get("cache-control")).toBe("no-store");
    expect(mocks.findTeam).not.toHaveBeenCalled();
    expect(mocks.getActiveSeason).not.toHaveBeenCalled();
    expect(mocks.findMatches).not.toHaveBeenCalled();
    // Another address is unaffected.
    expect((await GET(request("", "198.51.100.2"))).status).toBe(200);
  });

  it("shares one bucket with the inhouse calendar downloads", async () => {
    for (let i = 0; i < PUBLIC_GET_LIMITS.calendar.limit; i += 1) {
      limitPublicGet(request(), "calendar", Date.now());
    }
    expect((await GET(request())).status).toBe(429);
  });

  it("reads nothing about the caller, so one kept feed is right for everyone", () => {
    // The memo hands one copy to every caller. A feed tailored by cookie,
    // session or header would leak through it: drop the memo first.
    const source = readFileSync(new URL("./route.ts", import.meta.url), "utf8");
    for (const name of [
      "getSessionUser",
      "@/lib/auth",
      "next/headers",
      "cookies",
      "req.headers",
      "authorization",
    ]) {
      expect(source).not.toContain(name);
    }
  });
});

// Calendar apps key every event on its UID. A subscription taken while the
// site lived on vercel.app must update its events after the move to the
// league's own domain, not gain a duplicate of each, so the UID host is
// pinned per league while the event links follow the site.
describe("GET /api/calendar when the site URL changes", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  async function feedLines(region: "us" | "eu", siteUrl: string) {
    vi.stubEnv("NEXT_PUBLIC_LEAGUE_REGION", region);
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", siteUrl);
    vi.resetModules();
    // The real resolveSiteUrl, reading NEXT_PUBLIC_SITE_URL as production does.
    vi.doUnmock("@/lib/site-url");
    const route = await import("./route");
    const lines = (await (await route.GET(request())).text()).split("\r\n");
    return {
      uids: lines.filter((line) => line.startsWith("UID:")),
      urls: lines.filter((line) => line.startsWith("URL:")),
    };
  }

  it.each([
    ["us", "https://ggd2l.vercel.app", "https://us.ggd2l.com", "ggd2l.vercel.app"],
    ["eu", "https://ggd2l-europe.vercel.app", "https://eu.ggd2l.com", "ggd2l-europe.vercel.app"],
  ] as const)(
    "keeps the %s league's UIDs from %s at %s",
    async (region, before, after, uidHost) => {
      const old = await feedLines(region, before);
      const moved = await feedLines(region, after);
      const ids = ["match-upcoming", "match-completed", "match-other-team"];

      expect(old.uids).toEqual(ids.map((id) => `UID:${id}@${uidHost}`));
      expect(moved.uids).toEqual(old.uids);
      expect(old.urls).toEqual(ids.map((id) => `URL:${before}/matches/${id}`));
      expect(moved.urls).toEqual(ids.map((id) => `URL:${after}/matches/${id}`));
    },
  );
});
