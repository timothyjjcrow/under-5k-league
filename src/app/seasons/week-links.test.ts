import { describe, expect, it } from "vitest";
import { seasonWeeks } from "./week-links";

describe("week navigation", () => {
  it("agrees on final series counts for grouped and individual fixtures, including skipped weeks", () => {
    const grouped = seasonWeeks([
      { week: 4, status: "SCHEDULED", count: 1 },
      { week: 1, status: "COMPLETED", count: 2 },
      { week: 4, status: "LIVE", count: 1 },
      { week: 4, status: "COMPLETED", count: 1 },
    ]);
    expect(grouped).toEqual([
      { week: 1, completed: 2, total: 2 },
      { week: 4, completed: 1, total: 3 },
    ]);
    expect(seasonWeeks([
      { week: 1, status: "COMPLETED" },
      { week: 4, status: "SCHEDULED" },
      { week: 1, status: "COMPLETED" },
      { week: 4, status: "LIVE" },
      { week: 4, status: "COMPLETED" },
    ])).toEqual(grouped);
  });
});
