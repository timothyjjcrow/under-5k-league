import { expect, it } from "vitest";
import { tvTotals } from "@/lib/tv-counters";
import { POST } from "./route";

it("stores only fixed counts, ignores cross-site requests and never reads a viewer payload", () => {
  const record = (event: string, site = "same-origin") =>
    POST(new Request("https://league.test/api/tv/events", {
      method: "POST", headers: { "sec-fetch-site": site, "x-tv-event": event },
    })).status;
  const { counts } = tvTotals();
  const before = { ...counts };
  expect(record("visit", "cross-site")).toBe(403);
  for (const key of ["", "__proto__", "constructor", "https://twitch.tv/channel", "watch-10s"]) {
    expect(record(key)).toBe(400);
  }
  expect(counts).toEqual(before);
  expect(record("visit")).toBe(204);
  expect(record("visit")).toBe(204);
  expect(record("easy")).toBe(204);
  expect(counts).toEqual({ ...before, visit: (before.visit ?? 0) + 2, easy: (before.easy ?? 0) + 1 });
});
