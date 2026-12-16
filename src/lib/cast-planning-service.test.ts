import { describe, expect, it, vi } from "vitest";
import { readInterestChange, readPlanChange } from "./cast-planning-service";
import { UserFacingError } from "./user-facing-error";

vi.mock("./prisma", () => ({ prisma: {} }));

const series = { matchId: "match_1", scheduledAt: "2026-12-15T00:00:00.000Z" };
function fields(data: Record<string, string>) {
  const form = new FormData();
  for (const [key, value] of Object.entries({ ...series, ...data })) form.set(key, value);
  return form;
}

describe("cast planning form validation", () => {
  it("allows only explicit plans and valid prior types", () => {
    for (const kind of ["pov", "spectator", "commentary", "cancel"]) {
      const request = { ...series, kind, previousKind: "pov" };
      expect(readPlanChange(fields({ ...request, channelId: "forged" }))).toEqual(request);
    }
    for (const [kind, previousKind] of [
      ["pov", "off"], ["", ""], ["cancel", ""], ["cancel", "cancel"], ["fake", "pov"],
    ]) {
      expect(() => readPlanChange(fields({ kind, previousKind }))).toThrow(UserFacingError);
    }
  });

  it("permits explicit interest/reminder intents and drops requested recipients", () => {
    for (const intent of ["mute", "remove", "remind", "interested"]) {
      expect(readInterestChange(fields({ intent, userId: "forged", reminderDiscordId: "123456" })))
        .toEqual({ ...series, intent });
    }
    expect(() => readInterestChange(fields({ intent: "on" }))).toThrow(UserFacingError);
  });

  it("rejects duplicate, missing, non-string and invalid identifiers", () => {
    for (const field of ["matchId", "scheduledAt", "intent"]) {
      const form = fields({ intent: "remind" });
      form.append(field, "second");
      expect(() => readInterestChange(form)).toThrow(UserFacingError);
      form.delete(field);
      expect(() => readInterestChange(form)).toThrow(UserFacingError);
      form.set(field, new Blob(["test"]));
      expect(() => readInterestChange(form)).toThrow(UserFacingError);
    }
    for (const matchId of ["", "x".repeat(65), "../other", "x?redirect=evil"]) {
      expect(() => readInterestChange(fields({ intent: "mute", matchId }))).toThrow(UserFacingError);
    }
    const plan = fields({ kind: "pov", previousKind: "" });
    plan.append("kind", "cancel");
    expect(() => readPlanChange(plan)).toThrow(UserFacingError);
  });
});
