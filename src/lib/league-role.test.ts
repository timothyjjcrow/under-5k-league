import { describe, expect, it } from "vitest";
import {
  emptyLeagueRoleLedger,
  LEAGUE_ROLE_AWAY_RETRY_MS,
  leagueRoleLedgerStored,
  leagueRoleLiveStep,
  leagueRolePlan,
  leagueRolePlanEmpty,
  leagueRoleSyncMessage,
  ledgerAfterWrites,
  parseLeagueRoleLedger,
  presumeLeagueRoleHeld,
  serializeLeagueRoleLedger,
} from "./league-role";

// The bookkeeping every Discord role the site keeps shares (Standin and
// Captain): the ledger, the automatic pass's plan, the admin sync's live
// step and its toast. Each role's own rule is tested beside it
// (standin-role.test.ts, captain-role.test.ts).

const ROLE = "152429373869890363";
const A = "100000000000000001";
const B = "100000000000000002";
const C = "100000000000000003";

describe("the ledger", () => {
  it("knows whether a pass for this role has stored one yet", () => {
    const raw = serializeLeagueRoleLedger(emptyLeagueRoleLedger(ROLE));
    expect(leagueRoleLedgerStored(raw, ROLE)).toBe(true);
    expect(leagueRoleLedgerStored(raw, "999999999999999999")).toBe(false);
    expect(leagueRoleLedgerStored(null, ROLE)).toBe(false);
    expect(leagueRoleLedgerStored("{nope", ROLE)).toBe(false);
  });

  it("presumes a hand-given role is held, so the plan takes it off", () => {
    const presumed = presumeLeagueRoleHeld(emptyLeagueRoleLedger(ROLE), [C, B]);
    expect(presumed).toEqual({ roleId: ROLE, held: [B, C], away: {} });
    // B still captains: kept. C doesn't: taken off. A is new: given.
    expect(leagueRolePlan([A, B], presumed, 0)).toEqual({
      give: [A],
      take: [C],
      forget: [],
    });
  });

  it("round-trips, and starts empty for another role or a damaged row", () => {
    const ledger = { roleId: ROLE, held: [B, A], away: { [C]: 5 } };
    const raw = serializeLeagueRoleLedger(ledger);
    expect(parseLeagueRoleLedger(raw, ROLE)).toEqual({
      roleId: ROLE,
      held: [A, B],
      away: { [C]: 5 },
    });
    expect(parseLeagueRoleLedger(raw, "999999999999999999")).toEqual(
      emptyLeagueRoleLedger("999999999999999999"),
    );
    expect(parseLeagueRoleLedger("{nope", ROLE)).toEqual(emptyLeagueRoleLedger(ROLE));
    expect(parseLeagueRoleLedger(null, ROLE)).toEqual(emptyLeagueRoleLedger(ROLE));
    expect(
      parseLeagueRoleLedger(
        JSON.stringify({ roleId: ROLE, held: [A, "nope", 3], away: { bad: 1, [B]: "x" } }),
        ROLE,
      ),
    ).toEqual({ roleId: ROLE, held: [A], away: {} });
  });
});

it("preserves a role permission warning for the same Discord role", () => {
  const raw = serializeLeagueRoleLedger({ roleId: ROLE, held: [A], away: {}, forbidden: true });
  expect(parseLeagueRoleLedger(raw, ROLE).forbidden).toBe(true);
  expect(parseLeagueRoleLedger(raw, B).forbidden).toBeUndefined();
});

describe("leagueRolePlan", () => {
  const now = 10 * LEAGUE_ROLE_AWAY_RETRY_MS;

  it("writes nothing when the ledger already matches", () => {
    const plan = leagueRolePlan([A, B], { roleId: ROLE, held: [B, A], away: {} }, now);
    expect(leagueRolePlanEmpty(plan)).toBe(true);
  });

  it("gives the new holders and takes it off the ones the rule dropped", () => {
    const plan = leagueRolePlan([A, C], { roleId: ROLE, held: [A, B], away: {} }, now);
    expect(plan).toEqual({ give: [C], take: [B], forget: [] });
  });

  it("waits out an absentee's retry, then tries again", () => {
    const ledger = { roleId: ROLE, held: [], away: { [A]: now - 1000 } };
    expect(leagueRolePlan([A], ledger, now).give).toEqual([]);
    expect(leagueRolePlanEmpty(leagueRolePlan([A], ledger, now))).toBe(true);
    const due = { roleId: ROLE, held: [], away: { [A]: now - LEAGUE_ROLE_AWAY_RETRY_MS } };
    expect(leagueRolePlan([A], due, now).give).toEqual([A]);
  });

  it("forgets an absentee who no longer needs the role, with no request", () => {
    const plan = leagueRolePlan([], { roleId: ROLE, held: [], away: { [A]: now } }, now);
    expect(plan).toEqual({ give: [], take: [], forget: [A] });
  });
});

describe("ledgerAfterWrites", () => {
  const now = 1_000;

  it("records what worked and leaves failures for the next pass", () => {
    const next = ledgerAfterWrites(
      { roleId: ROLE, held: [B], away: {} },
      [
        { discordId: A, on: true, outcome: "ok" },
        { discordId: C, on: true, outcome: "failed" },
        { discordId: B, on: false, outcome: "ok" },
      ],
      [],
      now,
    );
    expect(next).toEqual({ roleId: ROLE, held: [A], away: {} });
  });

  it("marks a holder who isn't in the server as away, and a removal from one as done", () => {
    const next = ledgerAfterWrites(
      { roleId: ROLE, held: [B], away: {} },
      [
        { discordId: A, on: true, outcome: "not-a-member" },
        { discordId: B, on: false, outcome: "not-a-member" },
      ],
      [],
      now,
    );
    expect(next).toEqual({ roleId: ROLE, held: [], away: { [A]: now } });
  });

  it("keeps a forbidden write's entry so the fix is retried", () => {
    const next = ledgerAfterWrites(
      { roleId: ROLE, held: [B], away: { [C]: 5 } },
      [{ discordId: B, on: false, outcome: "forbidden" }],
      [C],
      now,
    );
    expect(next).toEqual({ roleId: ROLE, held: [B], away: {} });
  });
});

describe("leagueRoleLiveStep (the admin sync)", () => {
  it("gives the role to a holder who lacks it, and writes anyway when Discord didn't say", () => {
    expect(leagueRoleLiveStep(true, "lacks")).toBe("give");
    expect(leagueRoleLiveStep(true, null)).toBe("give");
    expect(leagueRoleLiveStep(true, "has")).toBe("keep");
    expect(leagueRoleLiveStep(true, "not-member")).toBe("absent");
  });

  it("takes it off someone the rule doesn't cover", () => {
    expect(leagueRoleLiveStep(false, "has")).toBe("take");
    expect(leagueRoleLiveStep(false, null)).toBe("take");
    expect(leagueRoleLiveStep(false, "lacks")).toBe("keep");
    expect(leagueRoleLiveStep(false, "not-member")).toBe("keep");
  });
});

describe("leagueRoleSyncMessage", () => {
  const counts = {
    holders: 2,
    unlinked: 1,
    given: 1,
    taken: 0,
    unchanged: 3,
    notInServer: 0,
    failed: 0,
    forbidden: false,
  };
  const role = {
    name: "Captain",
    who: "2 captains should have the Captain role",
    unlinked: { one: "captain has", many: "captains have" },
  };

  it("puts the role's own words around the shared counts", () => {
    expect(leagueRoleSyncMessage(role, counts)).toBe(
      "2 captains should have the Captain role: gave it to 1. " +
        "1 captain has no linked Discord, so the site can't give them the role.",
    );
  });

  it("names the role in the hierarchy fix", () => {
    expect(leagueRoleSyncMessage(role, { ...counts, forbidden: true })).toContain(
      "the bot's role must sit above Captain in Server Settings",
    );
  });
});
