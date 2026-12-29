import { describe, expect, it } from "vitest";
import { teamMatchSteps, type TeamStepFacts } from "./my-team-steps";

const HOUR = 3600_000;
const facts = (over: Partial<TeamStepFacts> = {}): TeamStepFacts => ({
  checkin: { answered: true, missing: 0 },
  lineupWaiting: 0,
  time: { waiting: false, pending: false },
  lobbyOpen: true,
  live: false,
  kickoffMs: 48 * HOUR,
  nowMs: 0,
  captain: true,
  ...over,
});
const open = (over: Partial<TeamStepFacts>) => teamMatchSteps(facts(over)).open;

describe("teamMatchSteps", () => {
  it("opens nothing days out when everything is sorted", () => {
    expect(teamMatchSteps(facts())).toEqual({
      open: null,
      state: { checkin: "done", lineup: "done", time: "done", lobby: "later" },
    });
  });

  it("opens the first step waiting on the viewer, in the week's order", () => {
    const everything = {
      checkin: { answered: false, missing: 5 },
      lineupWaiting: 1,
      time: { waiting: true, pending: true },
    };
    expect(open(everything)).toBe("checkin");
    expect(open({ ...everything, checkin: { answered: true, missing: 4 } })).toBe("lineup");
    expect(open({ ...everything, checkin: { answered: true, missing: 4 }, lineupWaiting: 0 })).toBe("time");
  });

  it("opens the lobby on match night, after anything still waiting", () => {
    const night = { nowMs: 46 * HOUR };
    expect(open(night)).toBe("lobby");
    expect(open({ ...night, lineupWaiting: 1 })).toBe("lineup");
    expect(open({ ...night, lobbyOpen: false })).toBe(null);
  });

  it("opens the lobby for a player too, without saying it waits on them", () => {
    const player = teamMatchSteps(facts({ nowMs: 46 * HOUR, captain: false }));
    expect(player).toMatchObject({ open: "lobby", state: { lobby: "later" } });
  });

  it("is only about the lobby once the series is live", () => {
    expect(open({ live: true, checkin: { answered: false, missing: 5 }, lineupWaiting: 2 })).toBe("lobby");
  });

  it("shows a captain, and only a captain, who to chase or a time to agree", () => {
    const missing = { checkin: { answered: true, missing: 2 } };
    expect(open(missing)).toBe("checkin");
    expect(open({ ...missing, captain: false })).toBe(null);
    expect(open({ kickoffMs: null })).toBe("time");
    expect(open({ kickoffMs: null, captain: false })).toBe(null);
  });

  it("reads a closed check-in and a change being agreed as later, not done", () => {
    const { state } = teamMatchSteps(facts({ checkin: null, time: { waiting: false, pending: true } }));
    expect(state.checkin).toBe("later");
    expect(state.time).toBe("later");
  });
});
