import { describe, expect, it } from "vitest";
import {
  LIVE_GAMES,
  LIVE_POST_WINDOW_MS,
  LIVE_RESTART_MERGE_MS,
  formatStreamDuration,
  livePingVerdict,
  livePostVerdict,
  liveStreamEndedMessage,
  liveStreamMessage,
  liveStreamUnlistedMessage,
  parseLiveGames,
  restartTakesOver,
} from "./live-stream";
import { TWITCH_DOTA_GAME_ID } from "./twitch";

const NOW = Date.parse("2026-12-11T18:00:00Z");
const base = {
  announce: true,
  webhookConfigured: true,
  games: LIVE_GAMES.DOTA,
  gameId: TWITCH_DOTA_GAME_ID,
  startedAtMs: NOW,
  nowMs: NOW,
};

describe("which streams get a #live post", () => {
  it("posts a Dota 2 stream by default", () => {
    expect(livePostVerdict(base)).toBe("post");
  });

  it("skips another game unless the league posts any game", () => {
    expect(livePostVerdict({ ...base, gameId: "509658" })).toBe("skip");
    expect(livePostVerdict({ ...base, gameId: "509658", games: LIVE_GAMES.ANY })).toBe("post");
  });

  it("treats an unread category as unknown, never as not Dota", () => {
    expect(livePostVerdict({ ...base, gameId: "" })).toBe("unknown");
    expect(livePostVerdict({ ...base, gameId: "", games: LIVE_GAMES.ANY })).toBe("post");
  });

  it("skips a player who turned posts off, or a league with no webhook", () => {
    expect(livePostVerdict({ ...base, announce: false })).toBe("skip");
    expect(livePostVerdict({ ...base, webhookConfigured: false })).toBe("skip");
  });

  it("never posts hours-late news", () => {
    expect(livePostVerdict({ ...base, nowMs: NOW + LIVE_POST_WINDOW_MS })).toBe("post");
    expect(livePostVerdict({ ...base, nowMs: NOW + LIVE_POST_WINDOW_MS + 1 })).toBe("skip");
    expect(livePostVerdict({
      ...base, nowMs: NOW + LIVE_POST_WINDOW_MS + 1, existingPost: true,
    })).toBe("post");
  });

  it("reads only an explicit any as any game", () => {
    expect(parseLiveGames("any")).toBe(LIVE_GAMES.ANY);
    expect(parseLiveGames("dota")).toBe(LIVE_GAMES.DOTA);
    expect(parseLiveGames(null)).toBe(LIVE_GAMES.DOTA);
    expect(parseLiveGames("ANY")).toBe(LIVE_GAMES.DOTA);
  });
});

describe("pings and restarts", () => {
  it("pings only a set role, once per cooldown", () => {
    expect(livePingVerdict({ roleId: "123", pingedRecently: false })).toBe(true);
    expect(livePingVerdict({ roleId: "123", pingedRecently: true })).toBe(false);
    expect(livePingVerdict({ roleId: null, pingedRecently: false })).toBe(false);
  });

  it("lets a quick restart take over the earlier post", () => {
    const ended = NOW - LIVE_RESTART_MERGE_MS;
    expect(restartTakesOver({ endedAtMs: ended, messageId: "m" }, NOW)).toBe(true);
    expect(restartTakesOver({ endedAtMs: ended - 1, messageId: "m" }, NOW)).toBe(false);
    // Twitch sent the new start before the old end.
    expect(restartTakesOver({ endedAtMs: null, messageId: "m" }, NOW)).toBe(true);
    // Nothing to take over.
    expect(restartTakesOver({ endedAtMs: NOW, messageId: null }, NOW)).toBe(false);
  });

  it("says how long a stream ran", () => {
    expect(formatStreamDuration(0)).toBe("under a minute");
    expect(formatStreamDuration(-5)).toBe("under a minute");
    expect(formatStreamDuration(45 * 60_000 + 59_000)).toBe("45m");
    expect(formatStreamDuration((2 * 60 + 13) * 60_000)).toBe("2h 13m");
    expect(formatStreamDuration(3 * 60 * 60_000)).toBe("3h 0m");
  });
});

describe("the #live post", () => {
  const post = {
    name: "VGE",
    teamName: "Team Kappa",
    login: "vge_plays",
    title: "ranked grind",
    gameName: "Dota 2",
  };

  it("names the player and team, links the stream bare, and pings last", () => {
    expect(liveStreamMessage({ ...post, pingRoleId: "123456789012345678" })).toBe(
      [
        "🔴 **VGE** (Team Kappa) is live on Twitch: *ranked grind* · Dota 2",
        "https://twitch.tv/vge_plays",
        "<@&123456789012345678>",
      ].join("\n"),
    );
    expect(liveStreamMessage({ ...post, teamName: null, title: "", pingRoleId: null })).toBe(
      ["🔴 **VGE** is live on Twitch · Dota 2", "https://twitch.tv/vge_plays"].join("\n"),
    );
  });

  it("escapes what players typed and keeps a forged title short", () => {
    const text = liveStreamMessage({
      ...post,
      name: "@everyone",
      teamName: "**bold** [x](https://evil.example)",
      title: `${"a".repeat(500)} @here`,
      pingRoleId: null,
    });
    // Every @ and markdown character arrives escaped (allowed_mentions
    // blocks the ping anyway; the escape keeps it from even reading as one).
    expect(text).not.toMatch(/(^|[^\\])@(everyone|here)/);
    expect(text).toContain("\\@everyone");
    expect(text).not.toContain("](https://evil.example)");
    expect(text.length).toBeLessThan(400);
  });

  it("names both teams, the streamer and the score with a direct link to this broadcast", () => {
    const watchUrl = "https://eu.ggd2l.com/matches/m1?stream=vge_plays#streams";
    const tvUrl = "https://eu.ggd2l.com/watch?match=m1&channel=vge_plays";
    const content = liveStreamMessage({
      ...post,
      teamName: null,
      match: {
        id: "m1", home: "A\n@here", away: "*B*",
        homeScore: 2, awayScore: 1, bestOf: 5, watchUrl, tvUrl, kind: "commentary",
      },
      pingRoleId: "123",
    });
    expect(content.split("\n")).toEqual([
      "🔴 **VGE** is streaming **A \\@here** vs **\\*B\\***",
      "Commentary · Series score ||**2–1**|| · Best of 5",
      `[Watch on the match page](<${watchUrl}>) · [Open in TV](<${tvUrl}>)`,
      "https://twitch.tv/vge_plays",
      "<@&123>",
    ]);
    expect(liveStreamUnlistedMessage(post)).toBe(
      "⚫ **VGE** is no longer sharing a stream here.",
    );
  });

  it("ends in place: no ping, a duration, and a link without its preview", () => {
    expect(
      liveStreamEndedMessage({ ...post, durationMs: (2 * 60 + 13) * 60_000 }),
    ).toBe(
      [
        "⚫ **VGE** (Team Kappa) was live on Twitch for 2h 13m: *ranked grind* · Dota 2",
        "<https://twitch.tv/vge_plays>",
      ].join("\n"),
    );
  });
});
