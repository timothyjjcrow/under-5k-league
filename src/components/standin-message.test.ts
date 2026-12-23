import { expect, it } from "vitest";
import { standinMessage } from "./standin-message";

const game = {
  teamName: "Acorns",
  opponentName: "Night Owls",
  kickoffMs: 1_800_000_000_999,
  seats: 1,
};

it("uses Discord's local timestamp, the current site and a side-specific game link", () => {
  const result = standinMessage(game, "https://league.example", "1 b", "c&d");
  expect(result).toContain("Acorns needs a standin against Night Owls · <t:1800000000:F>");
  expect(result).toContain("captain confirms");
  expect(result).toContain("<https://league.example/standins?match=1%20b&team=c%26d>");
});

it("keeps names from adding line breaks, mentions, timestamps or extra links", () => {
  const result = standinMessage({
    ...game,
    seats: 2,
    teamName: "@everyone\n<@123> @here <@&4545>",
    opponentName: "<t:1234:F>\r\n[go](https://fake.test)",
  }, "https://league.example", "match", "team");
  expect(result).toContain("needs 2 standins");
  expect(result.split("\n")).toHaveLength(3);
  expect(result).not.toContain("@");
  expect(result).toContain("\\<t:1234:F\\>");
  expect(result).not.toContain("https://fake");
});
