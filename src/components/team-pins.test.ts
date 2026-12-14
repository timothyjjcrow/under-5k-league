import { expect, it } from "vitest";
import { parseTeamPins } from "./team-pins";

it("discards unreadable team preferences and only accepts unique ids", () => {
  expect(parseTeamPins(null)).toEqual([]);
  expect(parseTeamPins("{")).toEqual([]);
  expect(parseTeamPins('"not an array"')).toEqual([]);
  expect(parseTeamPins(JSON.stringify(["a", null, 3, {}, "b", "a", "", " "])))
    .toEqual(["a", "b"]);
});
