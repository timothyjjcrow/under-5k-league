import { expect, it } from "vitest";
import { captainBrief } from "./captain-brief";
import { LEAGUE_CONFIG } from "./league-config";

it("uses a local Discord timestamp and regional lobby settings without enabling mentions", () => {
  const message = captainBrief({
    home: "@everyone", away: "\n<@123456789012345678>", host: "@here [url](https://test.example)",
    bestOf: 2, kickoffMs: 1800000000123,
  });
  expect(message).toContain("<t:1800000000:F>");
  expect(message).toContain(LEAGUE_CONFIG.gameServerRegion);
  expect(message).toContain("two separate lobbies");
  expect(message).not.toMatch(/@|https:\/\//);
  expect(message.split("\n")).toHaveLength(4);
});
