import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { OVERLAY_REVISION, overlayPath } from "@/lib/stream-overlay-page";
import type { OverlayPlayer, StreamOverlayPayload } from "@/lib/stream-overlay";
import { leagueNotes, spotlightPair } from "./stage.js";
import {
  CARD_SECONDS,
  REFRESH_BUCKET_MS,
  SYNC_POLL_MS,
  cardQueue,
  countdownText,
  delayedFrames,
  sourceKey,
  sourceSettings,
  matchStatus,
  overlayOptions,
  overlayRevision,
  playerTags,
  resumeIndex,
  safeImageUrl,
} from "./overlay-client.js";

const SOURCE = ["overlay-client", "stage", "scorebug", "player-strip", "frame", "corner"]
  .map((name) => readFileSync(new URL(`./${name}.js`, import.meta.url), "utf8"))
  .join("\n");
/** The code without its comments, for the source rules below. */
const CODE = SOURCE.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

type Match = StreamOverlayPayload["match"];
const match = (over: Partial<Match> = {}): Match => ({
  id: "m1",
  round: "Week 4",
  bestOf: 3,
  status: "SCHEDULED",
  homeScore: 0,
  awayScore: 0,
  winner: null,
  forfeit: false,
  kickoffMs: null,
  kickoffText: null,
  ...over,
});

const player = (over: Partial<OverlayPlayer>): OverlayPlayer => ({
  id: "p",
  name: "Player",
  avatar: null,
  side: "home",
  captain: false,
  standin: false,
  standinFor: null,
  roles: [],
  medal: null,
  season: null,
  heroes: [],
  heroesFrom: null,
  ...over,
});

describe("overlayOptions", () => {
  it("reads the selected controls from source and preview links, ignoring unrelated layout options", () => {
    const options = { side: "away", seconds: 15, notes: false } as const;
    for (const id of ["channel", "series"]) {
      const source = overlayPath(id, "both", options);
      expect(overlayOptions(new URL(source, "https://league.test").search))
        .toEqual({ ...overlayOptions(""), preview: false, ...options });
      const preview = overlayPath(id, "both", { ...options, preview: true });
      expect(overlayOptions(new URL(preview, "https://league.test").search))
        .toEqual({ ...overlayOptions(""), preview: true, ...options });
      expect(overlayPath(id, "players", options)).toBe(`/overlay/${id}?widget=players&side=away&seconds=15`);
      expect(overlayPath(id, "matchup", options)).toBe(`/overlay/${id}?widget=matchup&notes=0`);
      expect(overlayPath(id, "both", { side: "both", seconds: 9, notes: true })).toBe(`/overlay/${id}`);
    }
  });

  it("defaults to both layouts, both sides and the usual card time", () => {
    expect(overlayOptions("")).toEqual({
      widget: "both",
      side: "both",
      seconds: CARD_SECONDS.fallback,
      preview: false,
      notes: true,
      radiant: "home",
      minutes: 5,
      gap: 220,
      top: 70,
      feed: "auto",
      rest: 0,
    });
  });

  it("reads each option, ignoring case and spaces", () => {
    expect(
      overlayOptions("?widget=Players&side=away&seconds=12&preview=1&notes=0"),
    ).toMatchObject({ widget: "players", side: "away", seconds: 12, preview: true, notes: false });
  });

  it("uses only known widgets, teams and bounded integer HUD positions", () => {
    expect(overlayOptions("?widget=hud&radiant=away&dock=wings")).toMatchObject({
      widget: "hud", radiant: "away", gap: 960, top: 0,
    });
    expect(overlayOptions("?widget=hud&radiant=away&radiant=home&gap=10000&top=110")).toMatchObject({
      radiant: "home", gap: 1700, top: 110,
    });
    expect(overlayOptions("?widget=bad&gap=-1&top=NaN")).toMatchObject({
      widget: "both", gap: 220, top: 70,
    });
    expect(overlayOptions("?widget=break&minutes=0")).toMatchObject({
      widget: "break", minutes: 0, seconds: 12,
    });
    expect(overlayOptions("?widget=break&minutes=999").minutes).toBe(60);
    expect(overlayOptions("?widget=break&minutes=-1").minutes).toBe(5);
  });

  it("treats a repeated or unknown value as unset", () => {
    expect(overlayOptions("?widget=matchup&widget=players").widget).toBe("both");
    expect(overlayOptions("?side=left").side).toBe("both");
    expect(overlayOptions("?seconds=abc").seconds).toBe(CARD_SECONDS.fallback);
  });

  it("bounds corner pauses, validates feeds and keeps the frame in continuous rotation", () => {
    expect(overlayOptions("?widget=corner&rest=180&feed=teams")).toMatchObject({ feed: "teams", rest: 120 });
    expect(overlayOptions("?widget=frame&rest=60&feed=league")).toMatchObject({ feed: "league", rest: 0 });
    expect(overlayOptions("?widget=corner&rest=-1&feed=bad")).toMatchObject({ feed: "auto", rest: 0 });
    expect(overlayOptions("?widget=recap")).toMatchObject({ widget: "recap", seconds: 12 });
  });

  it("keeps the card time within its bounds", () => {
    expect(overlayOptions("?seconds=1").seconds).toBe(CARD_SECONDS.min);
    expect(overlayOptions("?seconds=999").seconds).toBe(CARD_SECONDS.max);
    expect(overlayOptions("?seconds=7.6").seconds).toBe(8);
  });
});

describe("overlayRevision", () => {
  const cursor = "2026-10-11T03:00:00.000Z";
  const now = Date.parse("2026-10-11T03:04:00.000Z");

  it("is always a version the data route accepts", () => {
    for (const value of [
      overlayRevision(cursor, now, false),
      overlayRevision(cursor, now, true),
      overlayRevision(null, now, false),
      overlayRevision("garbage", now, false),
    ]) {
      expect(OVERLAY_REVISION.test(value), value).toBe(true);
    }
  });

  it("moves with the result cursor", () => {
    expect(overlayRevision(cursor, now, false)).not.toBe(
      overlayRevision("2026-10-11T03:01:00.000Z", now, false),
    );
  });

  it("moves every refresh bucket until the series is decided, then only with a result", () => {
    const later = now + REFRESH_BUCKET_MS;
    expect(overlayRevision(cursor, now, false)).not.toBe(overlayRevision(cursor, later, false));
    expect(overlayRevision(cursor, now, true)).toBe(overlayRevision(cursor, later, true));
    expect(overlayRevision(cursor, now, true).endsWith(".f")).toBe(true);
  });

  it("is the same for everyone in one bucket, so the CDN answers all but the first", () => {
    const bucketStart = Math.floor(now / REFRESH_BUCKET_MS) * REFRESH_BUCKET_MS;
    expect(overlayRevision(cursor, bucketStart, false)).toBe(
      overlayRevision(cursor, bucketStart + REFRESH_BUCKET_MS - 1, false),
    );
  });
});

describe("countdownText", () => {
  it("counts minutes and seconds, then hours", () => {
    expect(countdownText(0)).toBe("0:00");
    expect(countdownText(-5_000)).toBe("0:00");
    expect(countdownText(65_000)).toBe("1:05");
    expect(countdownText(59 * 60_000 + 59_500)).toBe("1:00:00");
    expect(countdownText(3_723_000)).toBe("1:02:03");
  });
});

describe("matchStatus", () => {
  const kickoff = Date.parse("2026-10-11T01:00:00Z");

  it("names the kickoff while it is more than an hour away", () => {
    expect(
      matchStatus(match({ kickoffMs: kickoff, kickoffText: "Sat 6:00 PM Pacific" }), kickoff - 2 * 3_600_000),
    ).toEqual({ text: "Sat 6:00 PM Pacific", live: false, started: false });
    expect(matchStatus(match(), kickoff).text).toBe("Best of 3");
  });

  it("counts down over the last hour", () => {
    expect(matchStatus(match({ kickoffMs: kickoff }), kickoff - 754_000)).toEqual({
      text: "Starts in 12:34",
      live: false,
      started: false,
    });
  });

  it("is live from kickoff, on the next game to play", () => {
    expect(matchStatus(match({ kickoffMs: kickoff }), kickoff + 1)).toEqual({
      text: "Game 1 · Bo3",
      live: true,
      started: true,
    });
    expect(
      matchStatus(match({ status: "LIVE", homeScore: 1, awayScore: 1, kickoffMs: kickoff }), kickoff),
    ).toEqual({ text: "Game 3 · Bo3", live: true, started: true });
    // An early start: a game is in before the listed kickoff.
    expect(
      matchStatus(match({ status: "LIVE", homeScore: 1, kickoffMs: kickoff }), kickoff - 600_000).live,
    ).toBe(true);
  });

  it("never names a game past the series length", () => {
    expect(
      matchStatus(match({ status: "LIVE", bestOf: 2, homeScore: 1, awayScore: 1 }), 0).text,
    ).toBe("Game 2 · Bo2");
  });

  it("stops saying live once a fixture is long overdue with nothing recorded", () => {
    expect(matchStatus(match({ kickoffMs: kickoff }), kickoff + 12 * 3_600_000)).toEqual({
      text: "Awaiting result",
      live: false,
      started: true,
    });
  });

  it("says final, and forfeit when it was ruled", () => {
    expect(matchStatus(match({ status: "COMPLETED", homeScore: 2 }), 0).text).toBe("Final");
    expect(matchStatus(match({ status: "COMPLETED", forfeit: true }), 0).text).toBe(
      "Final · forfeit",
    );
  });
});

describe("player cards", () => {
  const players = [
    player({ id: "a", side: "home" }),
    player({ id: "b", side: "away" }),
    player({ id: "c", side: "home" }),
  ];

  it("rotates one side's players, or both", () => {
    expect(cardQueue(players, "both").map((p) => p.id)).toEqual(["a", "b", "c"]);
    expect(cardQueue(players, "home").map((p) => p.id)).toEqual(["a", "c"]);
    expect(cardQueue(players, "away").map((p) => p.id)).toEqual(["b"]);
  });

  it("puts the Radiant lineup first without reversing players or switching a pinned team", () => {
    const roster = [players[0], players[2], players[1], player({ id: "d", side: "away" })];
    expect(cardQueue(roster, "both", "away").map((p) => p.id)).toEqual(["b", "d", "a", "c"]);
    expect(cardQueue(roster, "both", "home").map((p) => p.id)).toEqual(["a", "c", "b", "d"]);
    expect(cardQueue(roster, "home", "away").map((p) => p.id)).toEqual(["a", "c"]);
    expect(cardQueue(roster, "away", "home").map((p) => p.id)).toEqual(["b", "d"]);
  });

  it("pairs players in side order, cycling even with an empty or shorter lineup", () => {
    const data = { players, notes: ["First meeting"] } as StreamOverlayPayload;
    expect(spotlightPair(data, "away", 1).map((p) => p.id)).toEqual(["b", "c"]);
    expect(spotlightPair({ ...data, players: [players[1]] }, "home", 6)).toEqual([players[1]]);
    expect(spotlightPair({ ...data, players: [] }, "home", 1)).toEqual([]);
    expect(leagueNotes(data)).toEqual(data.notes);
    const facts = { games: 0, kills: 0, topHero: null, uniqueHeroes: 0, radiantWins: 0, mostKills: 0, teams: 2, completedSeries: 0 };
    expect(leagueNotes({ ...data, facts })).toEqual(data.notes);
    const notes = leagueNotes({ ...data, facts: { ...facts, games: 4, kills: 200, radiantWins: 1 } });
    expect(notes.join(" ")).toContain("1 of 4");
    expect(notes.join(" ")).toContain("50.0 combined kills");
    expect(notes.join(" ")).not.toContain("different heroes");
  });

  it("resumes on the same player after new data, else the same place", () => {
    expect(resumeIndex(players, "c", 0)).toBe(2);
    expect(resumeIndex(players, "gone", 1)).toBe(1);
    expect(resumeIndex(players, "gone", 9)).toBe(2);
    expect(resumeIndex([], "a", 3)).toBe(0);
  });

  it("tags a captain, a standin and their positions", () => {
    expect(playerTags(player({ captain: true, roles: ["Carry", "Mid"] }))).toEqual([
      "Captain",
      "Carry · Mid",
    ]);
    expect(playerTags(player({ standin: true, standinFor: "Kestrel" }))).toEqual([
      "Standin for Kestrel",
    ]);
    expect(playerTags(player({ standin: true }))).toEqual(["Standin"]);
  });

  it("loads only https images and the site's own artwork", () => {
    expect(safeImageUrl("https://avatars.steamstatic.com/a.jpg")).toBe(true);
    expect(safeImageUrl("/ranks/rank_icon_5.png")).toBe(true);
    expect(safeImageUrl("/brand/ggd2l-nav.png")).toBe(true);
    expect(safeImageUrl(`/team-logos/${"c".repeat(64)}.png`)).toBe(true);
    expect(safeImageUrl("/team-logos/../api/x.png")).toBe(false);
    expect(safeImageUrl("/teams/logos/radiant.png")).toBe(true);
    for (const url of ["/API/any.svg", "//images.invalid/x.png", "/brand/../api/any.jpg", "/%61pi/x.png"]) {
      expect(safeImageUrl(url)).toBe(false);
    }
    expect(safeImageUrl("http://example.com/a.png")).toBe(false);
    expect(safeImageUrl("javascript:alert(1)")).toBe(false);
    expect(safeImageUrl("/api/admin/season-export")).toBe(false);
    expect(safeImageUrl(null)).toBe(false);
  });
});

describe("the overlay's code", () => {
  it("never writes markup from data: names are typed by players", () => {
    for (const sink of ["innerHTML", "outerHTML", "insertAdjacentHTML", "document.write"]) {
      expect(CODE, sink).not.toContain(sink);
    }
  });

  it("only reads its selection, result status and public data, never writes", () => {
    // Every call's address, as written: the helper's own definition aside.
    const fetched = [...CODE.matchAll(/getJson\(\s*(["`][^"`]*["`])/g)].map((m) => m[1]);
    expect(fetched).toEqual([
      '"/api/overlay-source"',
      '"/api/sync"',
      "`/api/overlay/${encodeURIComponent(matchId)}/${revision}`",
    ]);
    expect(CODE.match(/getJson\(/g)).toHaveLength(3);
    expect(CODE).not.toMatch(/method\s*:/);
    expect(CODE.match(/\bfetch\(/g)).toHaveLength(1);
  });

  it("gives its one request a timeout, so a dead connection can't stall the polls", () => {
    expect(CODE).toMatch(/fetch\(url, \{ signal: controller\.signal/);
    expect(CODE).toMatch(/setTimeout\(\(\) => controller\.abort\(\), FETCH_TIMEOUT_MS\)/);
  });

  it("polls no faster than the result status refreshes", () => {
    // /api/sync's CDN copy lasts 30 seconds (src/app/api/sync/route.ts).
    expect(SYNC_POLL_MS).toBeGreaterThanOrEqual(30_000);
    expect(REFRESH_BUCKET_MS).toBeGreaterThanOrEqual(10 * 60_000);
  });
});

describe("the permanent overlay", () => {
  it("sends the private key only to the source lookup and never in a URL", () => {
    const token = "c123." + "a".repeat(43);
    expect(sourceKey("#" + token)).toEqual(token);
    for (const invalid of ["", "#", token, "#../" + token, "#" + token + "&b=1"]) {
      expect(sourceKey(invalid)).toBeNull();
    }
    expect(CODE).toContain('getJson("/api/overlay-source", key)');
    expect(CODE).toContain('credentials: "omit"');
    expect(CODE).toContain('redirect: "error"');
    expect(CODE).not.toMatch(/console\.|location\.search.*token/);
  });

  it("requires a valid selection and whole seconds in the configured range", () => {
    expect(sourceSettings({ matchId: "abc", delaySeconds: 600 })).toEqual({ matchId: "abc", delayMs: 600000 });
    expect(sourceSettings({ matchId: null, delaySeconds: 0 })).toEqual({ matchId: null, delayMs: 0 });
    for (const matchId of ["", "x/../x", "x?test", 1, undefined]) {
      expect(sourceSettings({ matchId, delaySeconds: 1 })).toBeNull();
    }
    for (const delaySeconds of [-1, 601, NaN, null, 1.2, "90"]) {
      expect(sourceSettings({ matchId: "a", delaySeconds })).toBeNull();
    }
  });

  it("delays each update individually and cancels the old queue on a switch", () => {
    vi.useFakeTimers();
    try {
      const draw = vi.fn();
      const frames = delayedFrames(draw);
      frames.queue("opening", 90_000);
      vi.advanceTimersByTime(60_000);
      frames.queue("game two", 90_000);
      expect(draw).not.toHaveBeenCalled();
      vi.advanceTimersByTime(30_000);
      expect(draw.mock.calls).toEqual([["opening"]]);
      frames.clear();
      frames.queue("new match", 0);
      vi.advanceTimersByTime(90_000);
      expect(draw.mock.calls).toEqual([["opening"], ["new match"]]);
    } finally {
      vi.useRealTimers();
    }
  });
});
