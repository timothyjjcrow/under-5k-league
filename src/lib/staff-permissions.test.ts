import { describe, expect, it } from "vitest";
import { ROLE } from "./constants";
import {
  STAFF_CAPABILITIES,
  STAFF_LIMIT,
  canStaff,
  isStaff,
  pageLimit,
  staffLimit,
  type StaffScope,
} from "./staff-permissions";
import { sessionRole } from "./users";

const mod: StaffScope = {
  admin: false,
  userId: "me",
  ownTeamIds: new Set(["mine"]),
  staffIds: new Set(["me", "boss"]),
};
const admin: StaffScope = { ...mod, admin: true };

describe("who may do staff work", () => {
  it("is an admin or a moderator, never a player", () => {
    for (const capability of STAFF_CAPABILITIES) {
      expect(canStaff(ROLE.ADMIN, capability)).toBe(true);
      expect(canStaff(ROLE.MODERATOR, capability)).toBe(true);
      expect(canStaff(ROLE.USER, capability)).toBe(false);
      expect(canStaff(null, capability)).toBe(false);
    }
    expect([ROLE.ADMIN, ROLE.MODERATOR, ROLE.USER, undefined].map(isStaff)).toEqual([
      true, true, false, false,
    ]);
  });
});

describe("staffLimit", () => {
  it("stops a moderator acting on themselves, their team, their match and staff", () => {
    expect(staffLimit(mod, { userIds: ["me"] })).toBe(STAFF_LIMIT.SELF);
    expect(staffLimit(mod, { notSelfIds: ["me"] })).toBe(STAFF_LIMIT.SELF);
    expect(staffLimit(mod, { userIds: ["boss"] })).toBe(STAFF_LIMIT.STAFF);
    expect(staffLimit(mod, { teamIds: ["other", "mine"] })).toBe(STAFF_LIMIT.OWN_TEAM);
    expect(staffLimit(mod, { teamIds: ["mine", "other"], match: true })).toBe(
      STAFF_LIMIT.OWN_MATCH,
    );
  });

  it("allows everyone else, and staff named only as a new captain or standin", () => {
    expect(staffLimit(mod, { userIds: ["p1", null], teamIds: ["other", undefined] })).toBeNull();
    expect(staffLimit(mod, { notSelfIds: ["boss"] })).toBeNull();
  });

  it("never limits an admin, on a page with or without a scope", () => {
    expect(staffLimit(admin, { userIds: ["me", "boss"], teamIds: ["mine"] })).toBeNull();
    expect(pageLimit(undefined, { userIds: ["me"] })).toBeNull();
    expect(pageLimit(mod, { userIds: ["me"] })).toBe(STAFF_LIMIT.SELF);
  });
});

describe("sessionRole", () => {
  it("is a moderator's only while the flag is set", () => {
    const user = { steamId: "76561198000000001", role: ROLE.USER };
    expect(sessionRole({ ...user, moderatorAt: null })).toBe(ROLE.USER);
    expect(sessionRole({ ...user, moderatorAt: new Date() })).toBe(ROLE.MODERATOR);
  });
});
