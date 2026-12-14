import { expect, it } from "vitest";
import { rollCallDrafts, waitingContact } from "./roll-call-reminder";

it("never treats a Steam name or typed handle as a real mention", () => {
  const people = [
    waitingContact("@here", true, { discordName: "everyone", discordId: null }),
    waitingContact("x\n<@&1234>", false, { discordName: " @Here ", discordId: "abc" }),
    waitingContact("Ellie", false, { discordName: "ellie", discordId: "123456789012345678" }),
  ];
  expect(people.map(p => p.plain).join(" ")).not.toMatch(/@/);
  expect(rollCallDrafts(people, "@everyone", "https://example.org", false)[0]).not.toContain("@");
  expect(rollCallDrafts(people, "@everyone", "https://example.org", true)[0].match(/@\d+/g))
    .toEqual(["@123456789012345678"]);
});

it("keeps each part within Discord's message length and repeats the action link", () => {
  const people = Array.from({ length: 200 }, (_, i) => waitingContact("Person " + i + " *".repeat(30), false));
  const messages = rollCallDrafts(people, "Saturdays", "https://example.org", true);
  expect(messages.length).toBeGreaterThan(1);
  expect(messages.every(m => m.length <= 2000 && m.includes("<https://example.org>"))).toBe(true);
  expect(messages.join().match(/Person /g)).toHaveLength(people.length);
});
