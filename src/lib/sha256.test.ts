import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { sha256Hex } from "./sha256";

describe("the browser's SHA-256", () => {
  it("matches Node at every block boundary and for names in any alphabet", () => {
    const texts = Array.from({ length: 200 }, (_, n) => "x".repeat(n));
    texts.push("Команда 🐉 é", JSON.stringify(["season", [["m1", "a", "b", 2, "REGULAR"]]]).repeat(90));
    for (const text of texts) {
      expect(sha256Hex(text)).toBe(createHash("sha256").update(text).digest("hex"));
    }
  });
});
