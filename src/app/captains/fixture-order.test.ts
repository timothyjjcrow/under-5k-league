import { expect, it } from "vitest";
import { openFixtures } from "./fixture-order";

it("opens the live game, then the next kickoff even after a move, while retaining stalled fixtures", () => {
  const now = Date.parse("2026-12-11T19:00:00Z");
  const base = {
    phase: "REGULAR", week: 1, homeTeamId: "a", awayTeamId: "b",
    status: "SCHEDULED", scheduledAt: new Date(now + 86400_000),
  };
  const fixtures = [
    { ...base, id: "done", status: "COMPLETED" },
    { ...base, id: "not ours", homeTeamId: "c" },
    { ...base, id: "stalled", status: "LIVE", scheduledAt: new Date(0) },
    { ...base, id: "moved" },
    { ...base, id: "tbd", scheduledAt: null },
    { ...base, id: "next", week: 2, homeTeamId: "b", awayTeamId: "a", scheduledAt: new Date(now + 3600_000) },
    { ...base, id: "now", status: "LIVE", scheduledAt: new Date(now) },
  ];
  expect(openFixtures(fixtures, "a", now).map((match) => match.id))
    .toEqual(["now", "next", "moved", "tbd", "stalled"]);
  expect(fixtures[0].id).toBe("done");
});
