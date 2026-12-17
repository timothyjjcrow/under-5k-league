import { expect, it } from "vitest";
import { formatTimestamp, parseChapters, readChapters, replayHref, twitchDuration } from "./broadcast-tools";

it("accepts optional game starts, with strictly increasing in-range timestamps", () => {
  expect(parseChapters(["00:00", "", "1:01:12"], 3700)).toEqual([0, null, 3672]);
  expect(parseChapters(["90:09"], 6000)).toEqual([5409]);
  for (const invalid of ["1:00:00", "00:61", "-2:00", "10:00", "00:00", "09:59", "1", ""]) {
    const parsed = parseChapters(["10:00", invalid], 3600);
    if (invalid) expect(parsed).toBeNull();
    else expect(parsed).toEqual([600, null]);
  }
  expect(readChapters("[0,null,120]", 121)).toEqual([0, null, 120]);
  expect(readChapters("[0,123]", 120)).toEqual([]);
  expect(readChapters("malformed", 123)).toEqual([]);
});

it("constructs only canonical replay links from numeric provider IDs", () => {
  expect(twitchDuration("17m2s")).toBe(1022);
  expect(twitchDuration("1h")).toBe(3600);
  expect(twitchDuration("63s")).toBeNull();
  expect(formatTimestamp(3760)).toBe("01:02:40");
  expect(replayHref("321", 3760)).toBe("https://www.twitch.tv/videos/321?t=01h02m40s");
  expect(replayHref("321/evil", 0)).toBeNull();
});
