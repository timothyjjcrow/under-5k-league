import { describe, expect, it } from "vitest";
import { accountIdToSteamId64 } from "./dota";
import {
  lockedStandinBookings,
  standinLockLabel,
  standinRemoveRefusal,
  standinSeriesPlay,
  standinSwapHint,
} from "./standin-series";

/** One valid box-score line; `who` picks its identity. */
function line(
  slot: number,
  who: { userId?: string | null; accountId?: number | null },
) {
  return {
    heroId: slot + 1,
    isRadiant: slot < 5,
    kills: 1,
    deaths: 1,
    assists: 1,
    accountId: who.accountId === undefined ? 1000 + slot : who.accountId,
    userId: who.userId === undefined ? `u${slot}` : who.userId,
  };
}

/** A ten-line game; `overrides` replace lines by slot. */
function game(overrides: Record<number, ReturnType<typeof line>> = {}) {
  const lines = Array.from({ length: 10 }, (_, i) => overrides[i] ?? line(i, {}));
  return { players: JSON.stringify(lines) };
}

const STANDIN = { userId: "standin", accountId: 777 };

describe("standinSeriesPlay", () => {
  it("is not_played with no recorded game", () => {
    expect(standinSeriesPlay([], STANDIN)).toBe("not_played");
  });

  it("is not_played when every game decodes and no line is theirs", () => {
    expect(standinSeriesPlay([game(), game()], STANDIN)).toBe("not_played");
  });

  it("is played when a line carries their user id", () => {
    const g = game({ 3: line(3, { userId: "standin", accountId: 5 }) });
    expect(standinSeriesPlay([game(), g], STANDIN)).toBe("played");
  });

  it("is played when a line carries their Dota account but no user", () => {
    // Imported before they were booked or signed up: the line has no user.
    const g = game({ 7: line(7, { userId: null, accountId: 777 }) });
    expect(standinSeriesPlay([g], STANDIN)).toBe("played");
  });

  it("ignores the account match when they have no account", () => {
    const g = game({ 7: line(7, { userId: null, accountId: 777 }) });
    expect(
      standinSeriesPlay([g], { userId: "standin", accountId: null }),
    ).toBe("unknown");
  });

  it("is unknown when a line has neither account nor user (a private profile)", () => {
    const g = game({ 2: line(2, { userId: null, accountId: null }) });
    expect(standinSeriesPlay([g], STANDIN)).toBe("unknown");
  });

  it("is unknown when a box score has no lines, doesn't decode, or drops a line", () => {
    expect(standinSeriesPlay([{ players: "[]" }], STANDIN)).toBe("unknown");
    expect(standinSeriesPlay([{ players: "{not json" }], STANDIN)).toBe("unknown");
    const rejected = JSON.parse(game().players);
    rejected[4] = { heroId: "x" };
    expect(
      standinSeriesPlay([{ players: JSON.stringify(rejected) }], STANDIN),
    ).toBe("unknown");
  });

  it("keeps a booking when a valid box-score line is missing", () => {
    const nine = JSON.parse(game().players).slice(0, 9);
    expect(standinSeriesPlay([{ players: JSON.stringify(nine) }], STANDIN)).toBe("unknown");
  });

  it("lets proof of play win over an unknown game", () => {
    const played = game({ 0: line(0, { userId: "standin" }) });
    expect(standinSeriesPlay([{ players: "[]" }, played], STANDIN)).toBe(
      "played",
    );
  });
});

describe("lockedStandinBookings", () => {
  const steamId = accountIdToSteamId64(777);
  const booking = (id: string, standinUserId: string, sid = steamId) => ({
    id,
    standinUserId,
    standin: { steamId: sid, dotaAccountIdV2: null, legacyDotaAccountId: null },
  });

  it("locks nothing before the first game", () => {
    expect(lockedStandinBookings([], [booking("a", "standin")]).size).toBe(0);
  });

  it("locks only the bookings whose standin played (or may have)", () => {
    const g = game({ 6: line(6, { userId: null, accountId: 777 }) });
    const locks = lockedStandinBookings(
      [g],
      [
        booking("a", "standin"),
        booking("b", "other", accountIdToSteamId64(888)),
      ],
    );
    expect([...locks]).toEqual([["a", "played"]]);
  });

  it("reads the stored Dota account before Steam's", () => {
    const g = game({ 6: line(6, { userId: null, accountId: 999 }) });
    const locks = lockedStandinBookings(
      [g],
      [
        {
          id: "a",
          standinUserId: "standin",
          standin: {
            steamId: accountIdToSteamId64(1),
            dotaAccountIdV2: 999,
            legacyDotaAccountId: null,
          },
        },
      ],
    );
    expect(locks.get("a")).toBe("played");
  });
});

describe("the lock's copy", () => {
  it("points at removal only when removal would pass", () => {
    expect(standinSwapHint("not_played")).toBe(
      "remove that assignment first to swap",
    );
    for (const play of ["played", "unknown"] as const) {
      expect(standinSwapHint(play)).toContain("can't be swapped");
      expect(standinSwapHint(play)).not.toContain("remove that assignment");
    }
  });

  it("names the standin and says the booking stays", () => {
    expect(standinRemoveRefusal("Viking", "played")).toMatch(
      /^Viking played in this series.*stays/,
    );
    expect(standinRemoveRefusal("Viking", "unknown")).toMatch(
      /may include Viking.*stays/,
    );
    expect(standinLockLabel("played")).toBe("Locked: played in this series");
  });
});
