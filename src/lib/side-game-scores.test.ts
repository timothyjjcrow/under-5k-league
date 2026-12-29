import { describe, expect, it } from "vitest";
import { fantasyScoreLine, pickemScoreLine } from "./side-game-scores";

describe("side games bar", () => {
  const mine = { place: 3, correct: 12, graded: 15 };
  it("shows a pick'em record with what is left to pick", () => {
    expect(pickemScoreLine({ signedIn: true, open: 4, unpicked: 2, mine })).toBe("#3 · 12 of 15 right · 2 to pick");
    expect(pickemScoreLine({ signedIn: true, open: 4, unpicked: 0, mine })).toBe("#3 · 12 of 15 right");
    expect(pickemScoreLine({ signedIn: true, open: 4, unpicked: 0, mine: null })).toBe("All picks in");
  });
  it("never tells a visitor they have picks to make", () => {
    expect(pickemScoreLine({ signedIn: false, open: 4, unpicked: 4, mine: null })).toBe("Call the winners");
    expect(pickemScoreLine({ signedIn: false, open: 0, unpicked: 0, mine: null })).toBe("No matches open");
  });
  it("shows a fantasy score only once rosters lock", () => {
    const rank = { rank: 2, points: 143.5 };
    expect(fantasyScoreLine({ locked: true, entered: true, mine: rank })).toBe("#2 · 143.5 pts");
    expect(fantasyScoreLine({ locked: false, entered: true, mine: rank })).toBe("Your five is saved");
    expect(fantasyScoreLine({ locked: false, entered: false, mine: null })).toBe("Pick your five");
    expect(fantasyScoreLine({ locked: true, entered: false, mine: null })).toBe("Standings and scores");
  });
});
