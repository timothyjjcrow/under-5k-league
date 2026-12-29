import { describe, expect, it } from "vitest";
import { lineupByPosition } from "./lineup-positions";

const names = (players: { name: string; roles: string }[]) =>
  lineupByPosition(players).map((seat) => seat.player?.name ?? null);

describe("lineupByPosition", () => {
  it("seats everyone on a position they picked when that is possible", () => {
    // Taking the first free pick for A would leave B nowhere to go.
    expect(names([
      { name: "A", roles: "1,2" }, { name: "B", roles: "1" }, { name: "C", roles: "3,4,5" },
      { name: "D", roles: "3" }, { name: "E", roles: "4" },
    ])).toEqual(["B", "A", "D", "E", "C"]);
  });

  it("fills what is left with players who picked something else or nothing", () => {
    expect(names([
      { name: "A", roles: "2" }, { name: "B", roles: "2" }, { name: "C", roles: "" },
      { name: "D", roles: "5" }, { name: "E", roles: "4" },
    ])).toEqual(["B", "A", "C", "E", "D"]);
  });

  it("leaves seats open on a short roster, never the ones somebody plays", () => {
    expect(names([{ name: "A", roles: "3" }, { name: "B", roles: "5" }])).toEqual([null, null, "A", null, "B"]);
    expect(names([])).toEqual([null, null, null, null, null]);
  });

  it("lists a sixth player after the five", () => {
    const seats = lineupByPosition("ABCDEF".split("").map((name, i) => ({ name, roles: String((i % 5) + 1) })));
    expect(seats.at(-1)).toEqual({ position: null, player: { name: "F", roles: "1" } });
  });
});
