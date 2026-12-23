import { expect, it } from "vitest";
import { clipEmbed, clipLink, formatGameClock, twitchClipId } from "./twitch-clip";

it.each(["https://clips.twitch.tv/X-b_2", "https://www.twitch.tv/user_2/clip/X-b_2?ref=test",
  "https://m.twitch.tv/user/clip/X-b_2/", "https://twitch.tv/user/clip/X-b_2#time"])(
  "keeps only the Twitch slug from %s", (s) => expect(twitchClipId(s)).toBe("X-b_2"),
);

it.each(["http://clips.twitch.tv/Clip", "https://clips.twitch.tv.evil.example/A",
  "https://clips.twitch.tv/@bad", "https://clips.twitch.tv/embed?clip=Bad",
  "https://bad@clips.twitch.tv/Clip", "https://twitch.tv/someone",
  "https://clips.twitch.tv/path%2Fslug", "https://clips.twitch.tv:8888/hey",
  "https://www.twitch.tv/videos/3131", "javascript:alert(1)", ""])(
  "rejects links that are not direct HTTPS Twitch clips (%s)", (s) => expect(twitchClipId(s)).toBeNull(),
);

it("never accepts a caller-controlled iframe host or parent", () => {
  const url = new URL(clipEmbed("ABC&parent=other", "eu.ggd2l.com"));
  expect(url.origin + url.pathname).toBe("https://clips.twitch.tv/embed");
  expect(url.searchParams.getAll("parent")).toEqual(["eu.ggd2l.com"]);
  expect(clipLink("X-b_2")).toBe("https://clips.twitch.tv/X-b_2");
});

it("keeps the in-game clock in minutes even after an hour", () => {
  expect(formatGameClock(0)).toBe("0:00");
  expect(formatGameClock(3783)).toBe("63:03");
});
