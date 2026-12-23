import { describe, expect, it } from "vitest";
import {
  holdsStandinRole,
  standinRoleSyncMessage,
  standinRoleTargets,
  type StandinRoleSeason,
  type StandinRoleSignup,
} from "./standin-role";

const season = (status: string, draftStatus: string | null = null): StandinRoleSeason => ({
  status,
  draftStatus,
});
const signup = (
  type: "PLAYER" | "STANDIN",
  over: Partial<StandinRoleSignup> = {},
): StandinRoleSignup => ({ type, status: "ACTIVE", rostered: false, ...over });

const A = "100000000000000001";
const B = "100000000000000002";
const C = "100000000000000003";

describe("holdsStandinRole (Tim's rule, 2026-11-17)", () => {
  it("gives it to an ACTIVE standin signup in every phase before the season ends", () => {
    for (const phase of ["SIGNUPS", "DRAFT", "REGULAR_SEASON", "PLAYOFFS"]) {
      expect(holdsStandinRole(season(phase, "IN_PROGRESS"), signup("STANDIN")), phase).toBe(true);
    }
  });

  it("takes it off everyone once the season is COMPLETE", () => {
    expect(holdsStandinRole(season("COMPLETE", "COMPLETE"), signup("STANDIN"))).toBe(false);
    expect(holdsStandinRole(season("COMPLETE", "COMPLETE"), signup("PLAYER"))).toBe(false);
  });

  it("gives nobody the role with no active season", () => {
    expect(holdsStandinRole(null, signup("STANDIN"))).toBe(false);
    expect(holdsStandinRole(season("SIGNUPS"), null)).toBe(false);
  });

  it("never gives it to a withdrawn or removed signup", () => {
    expect(holdsStandinRole(season("SIGNUPS"), signup("STANDIN", { status: "WITHDRAWN" }))).toBe(false);
    expect(holdsStandinRole(season("REGULAR_SEASON"), signup("PLAYER", { status: "REMOVED" }))).toBe(false);
  });

  it("excludes rostered players before the playoffs", () => {
    expect(holdsStandinRole(season("REGULAR_SEASON"), signup("STANDIN", { rostered: true }))).toBe(false);
    expect(holdsStandinRole(season("REGULAR_SEASON"), signup("PLAYER", { rostered: true }))).toBe(false);
  });

  it("includes rostered playoff volunteers only while eligible and active", () => {
    const volunteer = signup("PLAYER", { rostered: true, playoffVolunteer: true });
    expect(holdsStandinRole(season("PLAYOFFS"), volunteer)).toBe(true);
    expect(holdsStandinRole(season("PLAYOFFS"), { ...volunteer, playoffVolunteer: false })).toBe(false);
    expect(holdsStandinRole(season("PLAYOFFS"), { ...volunteer, status: "REMOVED" })).toBe(false);
    expect(holdsStandinRole(season("REGULAR_SEASON"), volunteer)).toBe(false);
    expect(holdsStandinRole(season("COMPLETE"), volunteer)).toBe(false);
  });

  it("gives an unrostered PLAYER signup the role only once the auction is done (a free agent)", () => {
    // Before the auction an unrostered player is in the draft pool.
    expect(holdsStandinRole(season("SIGNUPS"), signup("PLAYER"))).toBe(false);
    expect(holdsStandinRole(season("DRAFT", null), signup("PLAYER"))).toBe(false);
    expect(holdsStandinRole(season("DRAFT", "NOT_STARTED"), signup("PLAYER"))).toBe(false);
    expect(holdsStandinRole(season("DRAFT", "IN_PROGRESS"), signup("PLAYER"))).toBe(false);
    expect(holdsStandinRole(season("DRAFT", "PAUSED"), signup("PLAYER"))).toBe(false);
    // After it, unsold and released players can cover.
    expect(holdsStandinRole(season("DRAFT", "COMPLETE"), signup("PLAYER"))).toBe(true);
    expect(holdsStandinRole(season("REGULAR_SEASON", "COMPLETE"), signup("PLAYER"))).toBe(true);
    expect(holdsStandinRole(season("PLAYOFFS", "COMPLETE"), signup("PLAYER"))).toBe(true);
    // A legacy season with no Draft row past the draft (postAuctionWorkOpen).
    expect(holdsStandinRole(season("REGULAR_SEASON", null), signup("PLAYER"))).toBe(true);
  });

  it("ignores a type it doesn't know", () => {
    expect(holdsStandinRole(season("REGULAR_SEASON"), { type: "COACH", status: "ACTIVE", rostered: false })).toBe(false);
  });
});

describe("standinRoleTargets", () => {
  it("counts playoff volunteers as standins and keeps the free-agent count distinct", () => {
    const targets = standinRoleTargets(season("PLAYOFFS"), [
      { userId: "cap", discordId: A, ...signup("PLAYER", { rostered: true, playoffVolunteer: true }) },
      { userId: "sub", discordId: B, ...signup("STANDIN") },
      { userId: "free", discordId: C, ...signup("PLAYER") },
    ]);
    expect(targets.holders).toEqual([A, B, C]);
    expect(targets.standins).toBe(2);
  });
  it("splits linked holders, linked others and unlinked holders", () => {
    const t = standinRoleTargets(season("REGULAR_SEASON", "COMPLETE"), [
      { userId: "u1", discordId: B, ...signup("STANDIN") },
      { userId: "u2", discordId: A, ...signup("PLAYER") }, // free agent
      { userId: "u3", discordId: C, ...signup("PLAYER", { rostered: true }) },
      { userId: "u4", discordId: null, ...signup("STANDIN") },
      { userId: "u5", discordId: null, ...signup("PLAYER", { rostered: true }) },
    ]);
    expect(t.holders).toEqual([A, B]);
    expect(t.others).toEqual([C]);
    expect(t.unlinkedUserIds).toEqual(["u4"]);
    // u1 and u4 are standins; u2 is the free agent.
    expect(t.standins).toBe(2);
  });

  it("lists every signup as an other once the season is over", () => {
    const t = standinRoleTargets(season("COMPLETE", "COMPLETE"), [
      { userId: "u1", discordId: B, ...signup("STANDIN") },
      { userId: "u2", discordId: A, ...signup("PLAYER") },
    ]);
    expect(t.holders).toEqual([]);
    expect(t.others).toEqual([A, B]);
  });
});

describe("standinRoleSyncMessage", () => {
  const base = {
    holders: 41,
    standins: 38,
    unlinked: 0,
    given: 0,
    taken: 0,
    unchanged: 60,
    notInServer: 0,
    failed: 0,
    forbidden: false,
  };

  it("says who should have it and that nothing changed", () => {
    expect(standinRoleSyncMessage(base)).toBe(
      "41 players should have the Standin role (38 standins, 3 free agents): nothing needed changing.",
    );
  });

  it("counts what it changed and what needs a hand", () => {
    expect(
      standinRoleSyncMessage({
        ...base,
        given: 2,
        taken: 1,
        notInServer: 1,
        unlinked: 2,
        failed: 3,
      }),
    ).toBe(
      "41 players should have the Standin role (38 standins, 3 free agents): gave it to 2 and took it off 1. " +
        "1 of them isn't in the Discord server, so they get it within a few hours of joining. " +
        "2 signups have no linked Discord, so the site can't give them the role. " +
        "Discord didn't answer for 3; press Sync again in a minute.",
    );
  });

  it("names the hierarchy fix when Discord refuses", () => {
    expect(standinRoleSyncMessage({ ...base, forbidden: true, failed: 4 })).toContain(
      "the bot's role must sit above Standin",
    );
  });

  it("reads right when nobody should have it", () => {
    expect(standinRoleSyncMessage({ ...base, holders: 0, standins: 0, taken: 5 })).toBe(
      "Nobody should have the Standin role right now: took it off 5.",
    );
  });
});
