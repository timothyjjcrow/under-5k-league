import { describe, expect, it, vi } from "vitest";
import { castOverlap } from "./cast-planning";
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
      expect(readPlanChange(fields({ ...request, channelId: "forged" }))).toEqual({ ...request, backup: false, previousBackup: false });
    }
    for (const [kind, previousKind] of [
      ["pov", "off"], ["", ""], ["cancel", ""], ["cancel", "cancel"], ["fake", "pov"],
    ]) {
      expect(() => readPlanChange(fields({ kind, previousKind }))).toThrow(UserFacingError);
    }
  });

  it("rejects ambiguous backup values and carries the prior role on a change", () => {
    const values = { kind: "pov", previousKind: "spectator", backup: "1", previousBackup: "0" };
    expect(readPlanChange(fields(values))).toMatchObject({ backup: true, previousBackup: false });
    for (const field of ["backup", "previousBackup"]) {
      const form = fields(values);
      form.append(field, "1");
      expect(() => readPlanChange(form)).toThrow(UserFacingError);
      form.set(field, "true");
      expect(() => readPlanChange(form)).toThrow(UserFacingError);
    }
  });

  it("warns about overlapping plans in either order, but ignores the same series and adjacent slots", () => {
    const a = { id: "a", scheduledAt: new Date(0), bestOf: 3 };
    const b = { id: "b", scheduledAt: new Date(209 * 60_000), bestOf: 1 };
    expect(castOverlap(a, b)).toBe(true);
    expect(castOverlap(b, a)).toBe(true);
    expect(castOverlap(a, { ...b, scheduledAt: new Date(210 * 60_000) })).toBe(false);
    expect(castOverlap(a, a)).toBe(false);
    expect(castOverlap(a, { ...b, scheduledAt: null })).toBe(false);
  });

  it("permits explicit interest/reminder intents and drops requested recipients", () => {
    for (const intent of ["mute", "remove", "remind", "interested", "opening", "mute-opening", "live", "mute-live"]) {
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
