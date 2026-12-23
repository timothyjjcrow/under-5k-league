import { describe, expect, it } from "vitest";
import { rankGuideMessage } from "./rank-guide";

describe("public rank guide", () => {
  it("separates review from rejection and keeps the ceiling inclusive", () => {
    expect(rankGuideMessage("4500", 65, 4500)?.tone).toBe("ok");
    expect(rankGuideMessage("4,501", 65, 4500)?.tone).toBe("review");
    expect(rankGuideMessage("5,000", 72, 5000)?.tone).toBe("ok");
    expect(rankGuideMessage("5001", 72, 0)?.tone).toBe("error");
    expect(rankGuideMessage("5001", 80, 0)?.tone).toBe("error");
    expect(rankGuideMessage("5000", 0, 5200)?.tone).toBe("ok");
  });

  it("defers over-limit medals to admins and allows partial information", () => {
    expect(rankGuideMessage("", 0, 0)).toBeNull();
    expect(rankGuideMessage("", 72, 0)?.text).toContain("Add your MMR");
    expect(rankGuideMessage("4200", 73, 0)?.text).toContain("admin approval");
    expect(rankGuideMessage("", 80, 0)?.tone).toBe("review");
    expect(rankGuideMessage("4200", 0, 0)?.text).toContain("medal also matters");
    expect(rankGuideMessage("4200", 21, 0)?.text).toContain("range for Guardian 1");
  });

  it.each(["4k", "4,05", "-3", "4.5", ",", "0x13"])("rejects malformed input %s", raw => {
    expect(rankGuideMessage(raw, 0, 0)?.text).toContain("whole number");
  });
});
