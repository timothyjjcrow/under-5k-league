import { describe, expect, it } from "vitest";
import {
  CAPTAIN_ROLE_DEFAULT_IDS,
  CAPTAIN_ROLE_OFF,
  captainRoleSyncMessage,
  captainRoleTargets,
  holdsCaptainRole,
  resolveCaptainRoleId,
  type CaptainRoleSeason,
  type CaptainRoleTeam,
} from "./captain-role";

const ACTIVE = "season-active";
const LAST = "season-last";
const season = (status: string): CaptainRoleSeason => ({ id: ACTIVE, status });
const team = (over: Partial<CaptainRoleTeam> = {}): CaptainRoleTeam => ({
  seasonId: ACTIVE,
  withdrawn: false,
  userId: "u1",
  discordId: "100000000000000001",
  ...over,
});

const A = "100000000000000001";
const B = "100000000000000002";
const C = "100000000000000003";
const D = "100000000000000004";

describe("holdsCaptainRole", () => {
  it("gives it to the captain of an active-season team in every phase before the season ends", () => {
    for (const phase of ["SIGNUPS", "DRAFT", "REGULAR_SEASON", "PLAYOFFS"]) {
      expect(holdsCaptainRole(season(phase), team()), phase).toBe(true);
    }
  });

  it("takes it off everyone once the season is complete", () => {
    expect(holdsCaptainRole(season("COMPLETE"), team())).toBe(false);
  });

  it("never gives it for a team of another season, or with no active season", () => {
    expect(holdsCaptainRole(season("REGULAR_SEASON"), team({ seasonId: LAST }))).toBe(false);
    expect(holdsCaptainRole(null, team())).toBe(false);
    expect(holdsCaptainRole(season("REGULAR_SEASON"), null)).toBe(false);
  });

  it("takes it off a withdrawn team's captain", () => {
    expect(holdsCaptainRole(season("REGULAR_SEASON"), team({ withdrawn: true }))).toBe(false);
  });
});

describe("captainRoleTargets", () => {
  it("splits linked captains into holders and everyone else, last season's included", () => {
    const t = captainRoleTargets(season("REGULAR_SEASON"), [
      team({ userId: "u1", discordId: A }),
      team({ userId: "u2", discordId: B, withdrawn: true }),
      team({ userId: "u3", discordId: C, seasonId: LAST }),
      team({ userId: "u4", discordId: null }),
      team({ userId: "u5", discordId: null, seasonId: LAST }),
    ]);
    expect(t).toEqual({
      holders: [A],
      others: [B, C],
      unlinkedUserIds: ["u4"],
    });
  });

  it("keeps a captain of last season and this one as a holder", () => {
    const t = captainRoleTargets(season("DRAFT"), [
      team({ userId: "u1", discordId: D, seasonId: LAST }),
      team({ userId: "u1", discordId: D }),
    ]);
    expect(t.holders).toEqual([D]);
    expect(t.others).toEqual([]);
  });

  it("holds nobody when the season ended, and checks every captain", () => {
    const t = captainRoleTargets(season("COMPLETE"), [
      team({ userId: "u1", discordId: B }),
      team({ userId: "u2", discordId: A, seasonId: LAST }),
    ]);
    expect(t).toEqual({ holders: [], others: [A, B], unlinkedUserIds: [] });
  });
});

describe("resolveCaptainRoleId", () => {
  it("uses a saved id over the league's default", () => {
    expect(resolveCaptainRoleId(B, "eu")).toBe(B);
    expect(resolveCaptainRoleId(B, "us")).toBe(B);
  });

  it("falls back to the league's own role when nothing is saved", () => {
    expect(resolveCaptainRoleId(null, "eu")).toBe("1545717985342267444");
    expect(resolveCaptainRoleId(null, "us")).toBe("1524293427523616828");
    expect(resolveCaptainRoleId("", "us")).toBe(CAPTAIN_ROLE_DEFAULT_IDS.us);
  });

  it("is off when an admin saved it blank, default or not", () => {
    expect(resolveCaptainRoleId(CAPTAIN_ROLE_OFF, "eu")).toBeNull();
    expect(resolveCaptainRoleId(CAPTAIN_ROLE_OFF, "us")).toBeNull();
  });
});

describe("captainRoleSyncMessage", () => {
  const base = {
    holders: 12,
    unlinked: 0,
    given: 0,
    taken: 0,
    unchanged: 17,
    notInServer: 0,
    failed: 0,
    forbidden: false,
  };

  it("says who should have it and what it changed", () => {
    expect(captainRoleSyncMessage(base)).toBe(
      "12 captains should have the Captain role: nothing needed changing.",
    );
    expect(captainRoleSyncMessage({ ...base, given: 12, taken: 4, unlinked: 1 })).toBe(
      "12 captains should have the Captain role: gave it to 12 and took it off 4. " +
        "1 captain has no linked Discord, so the site can't give them the role.",
    );
  });

  it("reads right when nobody should have it, and names the hierarchy fix", () => {
    expect(captainRoleSyncMessage({ ...base, holders: 0, taken: 8 })).toBe(
      "Nobody should have the Captain role right now: took it off 8.",
    );
    expect(captainRoleSyncMessage({ ...base, forbidden: true })).toContain(
      "the bot's role must sit above Captain",
    );
  });
});
