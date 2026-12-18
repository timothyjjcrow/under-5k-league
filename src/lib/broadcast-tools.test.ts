import { expect, it } from "vitest";
import {
  chapterLinks, formatTimestamp, markChapter, MAX_MOMENTS, parseChapters,
  readChapters, replayHref, twitchDuration, writeChapters,
} from "./broadcast-tools";

it("accepts optional game starts, with strictly increasing in-range timestamps", () => {
  expect(parseChapters(["00:00", "", "1:01:12"], 3700)).toEqual([0, null, 3672]);
  expect(parseChapters(["90:09"], 6000)).toEqual([5409]);
  for (const invalid of ["1:00:00", "00:61", "-2:00", "10:00", "00:00", "09:59", "1", ""]) {
    const parsed = parseChapters(["10:00", invalid], 3600);
    if (invalid) expect(parsed).toBeNull();
    else expect(parsed).toEqual([600, null]);
  }
  expect(readChapters("[0,null,120]")).toEqual({ games: [0, null, 120], moments: [] });
  expect(writeChapters(readChapters("[0,null,120]"))).toBe("[0,null,120]");
  for (const raw of ["malformed", "null", "[5,4]", "[-2]", "[0,0]", '{"games":[0],"moments":[null]}']) {
    expect(readChapters(raw)).toEqual({ games: [], moments: [] });
  }
});

it("bounds live markers and allows a restart to begin at game two", () => {
  const start = markChapter(null, "2", 3, 0);
  expect(start).toBe("[null,0]");
  for (const marker of ["1", "2", "4", "01", "game", "winner"]) {
    expect(markChapter(start, marker, 3, 5)).toBeNull();
  }
  expect(markChapter(start, "3", 3, 0)).toBeNull();
  expect(markChapter(start, "moment", 3, -1)).toBeNull();
  let raw = markChapter(start, "moment", 3, 1);
  expect(markChapter(raw, "moment", 3, 10)).toBeNull();
  for (let i = 1; i < MAX_MOMENTS; i++) raw = markChapter(raw, "moment", 3, 1 + 10 * i);
  expect(readChapters(raw).moments).toHaveLength(MAX_MOMENTS);
  expect(markChapter(raw, "moment", 3, 999)).toBeNull();
  expect(readChapters(markChapter(raw, "3", 3, 120)).games).toEqual([null, 0, 120]);
});

it("orders neutral titles and excludes markers beyond the currently available replay", () => {
  const chapters = readChapters('{"games":[5,null,120],"moments":[15,130],"title":"Spoiler"}');
  expect(chapterLinks(chapters, "321", 120)).toEqual([
    { time: 5, title: "Game 1", href: "https://www.twitch.tv/videos/321?t=00h00m05s" },
    { time: 15, title: "Moment 1", href: "https://www.twitch.tv/videos/321?t=00h00m15s" },
  ]);
  expect(chapterLinks(chapters, "321", 131).map(c => c.title)).toEqual(["Game 1", "Moment 1", "Game 3", "Moment 2"]);
  expect(chapterLinks(chapters, "bad-id", 131)).toEqual([]);
});

it("constructs only canonical replay links from numeric provider IDs", () => {
  expect(twitchDuration("17m2s")).toBe(1022);
  expect(twitchDuration("1h")).toBe(3600);
  expect(twitchDuration("63s")).toBeNull();
  expect(formatTimestamp(3760)).toBe("01:02:40");
  expect(replayHref("321", 3760)).toBe("https://www.twitch.tv/videos/321?t=01h02m40s");
  expect(replayHref("321/evil", 0)).toBeNull();
});
