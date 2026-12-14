import { describe, expect, it } from "vitest";
import { preseasonAction } from "./preseason";

describe("preseason shortcuts", () => {
  it("shows the relevant live destination instead of ranking an unplayed field", () => {
    expect(preseasonAction({ status: "SIGNUPS", isActive: true }, 0)?.href).toBe("/players");
    expect(preseasonAction({ status: "DRAFT", isActive: true }, 0)?.href).toBe("/draft");
  });

  it("keeps historical, regular and scheduled seasons on their own pages", () => {
    expect(preseasonAction({ status: "SIGNUPS", isActive: false }, 0)).toBeNull();
    expect(preseasonAction({ status: "DRAFT", isActive: true }, 1)).toBeNull();
    expect(preseasonAction({ status: "REGULAR_SEASON", isActive: true }, 0)).toBeNull();
  });
});
