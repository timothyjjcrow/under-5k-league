import { describe, expect, it } from "vitest";
import {
  STANDIN_BOARD_AHEAD_DAYS,
  STANDIN_BOARD_BEHIND_HOURS,
  orderStandinBoard,
  sortStandinOffers,
  standinAcceptNamesSeats,
  standinBoardWindow,
  standinHomeLine,
  standinHubPath,
  standinReleasedToast,
  standinNeedLabel,
  standinOfferCountLabel,
  standinOfferOutcomeLine,
  standinOfferPath,
  standinOfferStanding,
  standinOpenSeatLine,
  standinSeatLine,
  standinSideNeed,
  standinViewerMmrLine,
  type StandinOfferCommitment,
} from "./standin-offer";

const NIGHT = new Date("2026-11-22T23:00:00Z");

function roster(...mmrs: number[]) {
  return mmrs.map((mmr, i) => ({ userId: `p${i + 1}`, name: `P${i + 1}`, mmr }));
}

const none: ReadonlySet<string> = new Set();

describe("standinSideNeed", () => {
  it("needs nobody when the roster is full and everyone can play", () => {
    expect(
      standinSideNeed({
        teamSize: 5,
        roster: roster(3000, 2800, 2600, 2400, 2200),
        outUserIds: none,
        bookedUserIds: none,
        askedUserIds: none,
        emptySeatsTaken: 0,
      }),
    ).toMatchObject({ seats: 0, emptySeats: 0, baselineMmr: null });
  });

  it("counts a player who is out and judges the seat by their MMR", () => {
    expect(
      standinSideNeed({
        teamSize: 5,
        roster: roster(3000, 2800, 2600, 2400, 2200),
        outUserIds: new Set(["p2"]),
        bookedUserIds: none,
        askedUserIds: none,
        emptySeatsTaken: 0,
      }),
    ).toMatchObject({ seats: 1, emptySeats: 0, baselineMmr: 2800 });
  });

  it("judges every out seat by the lowest absentee, as the booking does", () => {
    // p1 (3000) and p4 (2400) are both out: naming p1 still counts as 2400.
    expect(
      standinSideNeed({
        teamSize: 5,
        roster: roster(3000, 2800, 2600, 2400, 2200),
        outUserIds: new Set(["p1", "p4"]),
        bookedUserIds: none,
        askedUserIds: none,
        emptySeatsTaken: 0,
      }),
    ).toMatchObject({ seats: 2, emptySeats: 0, baselineMmr: 2400 });
  });

  it("leaves out a seat a booking or a waiting request already holds", () => {
    expect(
      standinSideNeed({
        teamSize: 5,
        roster: roster(3000, 2800, 2600, 2400, 2200),
        outUserIds: new Set(["p1", "p2", "p3"]),
        bookedUserIds: new Set(["p1"]),
        askedUserIds: new Set(["p2"]),
        emptySeatsTaken: 0,
      }).seats,
    ).toBe(1);
  });

  it("a request is not cover: its player still lowers the other seats", () => {
    // p4 (2400) is asked for, not booked, so p1's seat still counts as 2400.
    expect(
      standinSideNeed({
        teamSize: 5,
        roster: roster(3000, 2800, 2600, 2400, 2200),
        outUserIds: new Set(["p1", "p4"]),
        bookedUserIds: none,
        askedUserIds: new Set(["p4"]),
        emptySeatsTaken: 0,
      }),
    ).toMatchObject({ seats: 1, emptySeats: 0, baselineMmr: 2400 });
  });

  it("counts empty roster seats against the team's lowest MMR", () => {
    expect(
      standinSideNeed({
        teamSize: 5,
        roster: roster(3000, 2800, 2600),
        outUserIds: none,
        bookedUserIds: none,
        askedUserIds: none,
        emptySeatsTaken: 1,
      }),
    ).toMatchObject({ seats: 1, emptySeats: 1, baselineMmr: 2600 });
  });

  it("takes the seat that suits a standin best when seats differ", () => {
    // An empty seat (lowest 2200) and p1 out (3000): the out seat is higher.
    expect(
      standinSideNeed({
        teamSize: 5,
        roster: roster(3000, 2800, 2600, 2200),
        outUserIds: new Set(["p1"]),
        bookedUserIds: none,
        askedUserIds: none,
        emptySeatsTaken: 0,
      }),
    ).toMatchObject({ seats: 2, emptySeats: 1, baselineMmr: 3000 });
  });

  it("keeps an unknown seat unknown", () => {
    expect(
      standinSideNeed({
        teamSize: 5,
        roster: roster(0, 2800, 2600, 2400, 2200),
        outUserIds: new Set(["p1"]),
        bookedUserIds: none,
        askedUserIds: none,
        emptySeatsTaken: 0,
      }),
    ).toMatchObject({ seats: 1, emptySeats: 0, baselineMmr: null });
  });

  // The accept card names each seat (Tim, 2026-11-21): who is out, by name,
  // then the empty seats, each with the MMR the booking would judge.
  it("lists each open seat: the players who are out by name, then empty seats", () => {
    const need = standinSideNeed({
      teamSize: 5,
      // Out: "Zed" (3000) and "Amy" (2400); one empty seat; p3 is booked.
      roster: [
        { userId: "u1", name: "Zed", mmr: 3000 },
        { userId: "u2", name: "Amy", mmr: 2400 },
        { userId: "u3", name: "Bo", mmr: 2200 },
        { userId: "u4", name: "Cy", mmr: 2600 },
      ],
      outUserIds: new Set(["u1", "u2", "u3"]),
      bookedUserIds: new Set(["u3"]),
      askedUserIds: none,
      emptySeatsTaken: 0,
    });
    expect(need.openSeats).toEqual([
      { player: { userId: "u2", name: "Amy", mmr: 2400 }, baselineMmr: 2400 },
      // Zed's seat is judged at Amy's 2400, as the booking would.
      { player: { userId: "u1", name: "Zed", mmr: 3000 }, baselineMmr: 2400 },
      { player: null, baselineMmr: 2200 },
    ]);
    expect(need.seats).toBe(need.openSeats.length);
  });

  it("lists no seat when nobody is needed", () => {
    expect(
      standinSideNeed({
        teamSize: 5,
        roster: roster(3000, 2800, 2600, 2400, 2200),
        outUserIds: none,
        bookedUserIds: none,
        askedUserIds: none,
        emptySeatsTaken: 0,
      }).openSeats,
    ).toEqual([]);
  });
});

describe("the accept card", () => {
  // Named check-in answers are for captains and admins; a standin who could
  // take the seat is the one other person who sees who they'd replace.
  it("names who is out only to a standin who could accept", () => {
    expect(standinAcceptNamesSeats({ kind: "open", outcome: "book" })).toBe(true);
    expect(standinAcceptNamesSeats({ kind: "offered", outcome: "ask" })).toBe(true);
    expect(standinAcceptNamesSeats({ kind: "signed-out" })).toBe(false);
    expect(standinAcceptNamesSeats({ kind: "no-signup" })).toBe(false);
    expect(standinAcceptNamesSeats({ kind: "blocked", reason: "x" })).toBe(false);
  });

  it("says each seat's player and MMR", () => {
    expect(
      standinOpenSeatLine({
        player: { userId: "u1", name: "Zed", mmr: 3000 },
        baselineMmr: 2400,
      }),
    ).toEqual({ who: "Zed", mmr: "3,000 MMR" });
    expect(
      standinOpenSeatLine({
        player: { userId: "u1", name: "Zed", mmr: 0 },
        baselineMmr: null,
      }),
    ).toEqual({ who: "Zed", mmr: "MMR unknown" });
    expect(standinOpenSeatLine({ player: null, baselineMmr: 2200 })).toEqual({
      who: "Empty roster seat",
      mmr: "counts as 2,200 MMR",
    });
    expect(standinOpenSeatLine({ player: null, baselineMmr: null })).toEqual({
      who: "Empty roster seat",
      mmr: "MMR unknown",
    });
  });

  it("says the standin's own MMR", () => {
    expect(standinViewerMmrLine(2850)).toBe("Your signup MMR is 2,850.");
    expect(standinViewerMmrLine(0)).toBe("Your signup MMR isn't set.");
  });
});

describe("standinOfferStanding", () => {
  const need = {
    matchId: "m1",
    teamId: "t1",
    baselineMmr: 2400,
    scheduledAt: NIGHT,
    week: 3,
  };
  const base = {
    signedIn: true,
    activeSignup: true,
    rostered: false,
    mmr: 2450,
    offered: false,
    need,
    commitments: [] as StandinOfferCommitment[],
  };
  const commitment = (
    over: Partial<StandinOfferCommitment>,
  ): StandinOfferCommitment => ({
    matchId: "m2",
    teamId: "t9",
    homeName: "Alpha",
    awayName: "Beta",
    scheduledAt: NIGHT,
    week: 3,
    kind: "booked",
    ...over,
  });

  it("sends a signed-out visitor to sign in", () => {
    expect(standinOfferStanding({ ...base, signedIn: false })).toEqual({
      kind: "signed-out",
    });
  });

  it("sends a player without a signup to register", () => {
    expect(standinOfferStanding({ ...base, activeSignup: false })).toEqual({
      kind: "no-signup",
    });
  });

  it("refuses a rostered player without an eligible opt-in, signup or not", () => {
    expect(standinOfferStanding({ ...base, rostered: true }).kind).toBe(
      "blocked",
    );
    expect(
      standinOfferStanding({ ...base, rostered: true, activeSignup: false })
        .kind,
    ).toBe("blocked");
  });

  it("lets playoff volunteers offer under the same MMR and booking rules", () => {
    const volunteer = { ...base, rostered: true, playoffVolunteer: true };
    expect(standinOfferStanding(volunteer)).toEqual({ kind: "open", outcome: "book" });
    expect(standinOfferStanding({ ...volunteer, offered: true, mmr: 2600 }))
      .toEqual({ kind: "offered", outcome: "ask" });
    expect(standinOfferStanding({ ...volunteer, activeSignup: false }).kind).toBe("blocked");
    expect(standinOfferStanding({ ...volunteer, commitments: [commitment({})] }).kind).toBe("blocked");
  });

  it("is open, and books straight away within the allowance", () => {
    expect(standinOfferStanding({ ...base, mmr: 2500 })).toEqual({
      kind: "open",
      outcome: "book",
    });
  });

  it("is open over the allowance, but needs the other captain", () => {
    expect(standinOfferStanding({ ...base, mmr: 2501 })).toEqual({
      kind: "open",
      outcome: "ask",
    });
  });

  it("an unknown MMR on either side needs the other captain", () => {
    expect(standinOfferStanding({ ...base, mmr: 0 })).toEqual({
      kind: "open",
      outcome: "ask",
    });
    expect(
      standinOfferStanding({ ...base, need: { ...need, baselineMmr: null } }),
    ).toEqual({ kind: "open", outcome: "ask" });
  });

  it("says they're on the list once offered", () => {
    expect(standinOfferStanding({ ...base, offered: true })).toEqual({
      kind: "offered",
      outcome: "book",
    });
  });

  it("refuses someone already booked or asked for in this match", () => {
    expect(
      standinOfferStanding({
        ...base,
        commitments: [commitment({ matchId: "m1", teamId: "t2" })],
      }),
    ).toMatchObject({ kind: "blocked", reason: expect.stringMatching(/booked in this match/) });
    expect(
      standinOfferStanding({
        ...base,
        commitments: [commitment({ matchId: "m1", kind: "asked" })],
      }),
    ).toMatchObject({ kind: "blocked", reason: expect.stringMatching(/asked for you/) });
  });

  it("refuses someone declined for this team, but not for the other side", () => {
    expect(
      standinOfferStanding({
        ...base,
        commitments: [
          commitment({ matchId: "m1", teamId: "t1", kind: "declined" }),
        ],
      }).kind,
    ).toBe("blocked");
    expect(
      standinOfferStanding({
        ...base,
        commitments: [
          commitment({ matchId: "m1", teamId: "t2", kind: "declined" }),
        ],
      }).kind,
    ).toBe("open");
  });

  it("refuses a clash with a booking the same night, and names it", () => {
    expect(
      standinOfferStanding({ ...base, commitments: [commitment({})] }),
    ).toEqual({
      kind: "blocked",
      reason: "You're booked for Alpha vs Beta that night.",
    });
  });

  it("a request or a decline elsewhere that night doesn't block", () => {
    expect(
      standinOfferStanding({
        ...base,
        commitments: [
          commitment({ kind: "asked" }),
          commitment({ kind: "declined" }),
        ],
      }).kind,
    ).toBe("open");
  });

  it("a booking another night doesn't block", () => {
    expect(
      standinOfferStanding({
        ...base,
        commitments: [
          commitment({
            scheduledAt: new Date("2026-11-29T23:00:00Z"),
            week: 4,
          }),
        ],
      }).kind,
    ).toBe("open");
  });
});

describe("orderStandinBoard", () => {
  // Soonest first, as the board loads them.
  const a = { matchId: "m1", teamId: "red" };
  const b = { matchId: "m1", teamId: "blue" };
  const c = { matchId: "m2", teamId: "green" };
  const d = { matchId: "m3", teamId: "red" };
  const board = [a, b, c, d];

  it("keeps the soonest-first order for a viewer with no team and no link", () => {
    expect(orderStandinBoard(board, { ownTeamId: null, linked: null })).toEqual(
      board,
    );
  });

  it("leads with a player's own team's games, soonest first", () => {
    expect(
      orderStandinBoard(board, { ownTeamId: "red", linked: null }),
    ).toEqual([a, d, b, c]);
  });

  it("puts a shared link's game next, and first when it is their own", () => {
    expect(
      orderStandinBoard(board, { ownTeamId: null, linked: c }),
    ).toEqual([c, a, b, d]);
    expect(
      orderStandinBoard(board, { ownTeamId: "red", linked: { ...c } }),
    ).toEqual([a, d, c, b]);
    expect(
      orderStandinBoard(board, { ownTeamId: "red", linked: { ...d } }),
    ).toEqual([a, d, b, c]);
  });

  it("matches a link on its match and its side, never the match alone", () => {
    expect(
      orderStandinBoard(board, {
        ownTeamId: null,
        linked: { matchId: "m1", teamId: "blue" },
      }),
    ).toEqual([b, a, c, d]);
  });

  it("leaves the list it was given alone", () => {
    const copy = [...board];
    orderStandinBoard(board, { ownTeamId: "red", linked: c });
    expect(board).toEqual(copy);
  });
});

describe("board window and copy", () => {
  it("lists kickoffs from just past to a week out", () => {
    const now = Date.UTC(2026, 10, 15, 12);
    const { from, to } = standinBoardWindow(now);
    expect(now - from.getTime()).toBe(STANDIN_BOARD_BEHIND_HOURS * 3_600_000);
    expect(to.getTime() - now).toBe(STANDIN_BOARD_AHEAD_DAYS * 86_400_000);
  });

  it("words the need, the count and the seat", () => {
    expect(standinNeedLabel(1)).toBe("needs a standin");
    expect(standinNeedLabel(2)).toBe("needs 2 standins");
    expect(standinOfferCountLabel(0)).toBe("");
    expect(standinOfferCountLabel(3)).toBe("3 said they can play");
    expect(standinSeatLine(2400)).toBe(
      "Best fit: up to 2,500 MMR. Higher can still offer; the other captain then has to agree.",
    );
    expect(standinSeatLine(null)).toMatch(/unknown/);
  });

  it("says what a pick would do, and never that an offer books", () => {
    expect(standinOfferOutcomeLine("book", "Beta")).toBe(
      "You fit this seat: if the captain picks you, you're in.",
    );
    expect(standinOfferOutcomeLine("ask", "Beta")).toBe(
      "You can offer. If the captain picks you, the Beta captain also has to agree.",
    );
    // Once on the list, only what happens next.
    expect(standinOfferOutcomeLine("book", "Beta", true)).toBe(
      "If the captain picks you, you're in.",
    );
    expect(standinOfferOutcomeLine("ask", "Beta", true)).toBe(
      "If the captain picks you, the Beta captain also has to agree.",
    );
    for (const outcome of ["book", "ask"] as const) {
      expect(standinOfferOutcomeLine(outcome, "Beta")).not.toMatch(/booked|straight away/i);
    }
  });

  it("words Home's line by how many games need someone", () => {
    expect(standinHomeLine(0).text).toMatch(/^No game needs a standin/);
    expect(standinHomeLine(0).cta).toBe("Open the Standins page");
    expect(standinHomeLine(1)).toEqual({
      text: "1 game needs a standin. Say you can play, and that team's captain picks from everyone who did.",
      cta: "See the game",
    });
    expect(standinHomeLine(3).text).toMatch(/^3 games need a standin/);
    expect(standinHomeLine(3).cta).toBe("See the games");
  });

  it("never asks a standin to offer again for a game they're on the list for", () => {
    const raccoons = { teamName: "Raccoons", opponentName: "Straits" };
    expect(standinHomeLine(1, [raccoons])).toEqual({
      title: "You said you can play",
      text: "You're on the list for Raccoons vs Straits. The captain picks. Check the match page for confirmation.",
      cta: "Open the Standins page",
    });
    expect(standinHomeLine(3, [raccoons]).text).toMatch(
      /Raccoons vs Straits\..* 2 more games need a standin\.$/,
    );
    expect(standinHomeLine(2, [raccoons, raccoons]).text).toMatch(
      /^You're on the list for 2 games\./,
    );
    for (const line of [standinHomeLine(1, [raccoons]), standinHomeLine(4, [raccoons])]) {
      expect(line.text).not.toMatch(/Say you can play/);
    }
  });

  it("links a game on the Standins page, which books nothing", () => {
    expect(standinHubPath("m 1")).toBe("/standins?match=m%201");
    expect(standinHubPath("m1")).not.toContain("play=");
  });

  it("tells a standin who gave their seat back that the captain knows", () => {
    expect(standinReleasedToast("Raccoons")).toBe(
      "You're off this match. The Raccoons captain can see the open seat on the Standins page.",
    );
  });

  it("builds the shared link", () => {
    expect(standinOfferPath("m1", "t1")).toBe(
      "/standins?match=m1&team=t1",
    );
  });

  it("orders offers first come, first listed", () => {
    const t = (s: number) => new Date(Date.UTC(2026, 10, 15, 12, 0, s));
    expect(
      sortStandinOffers([
        { userId: "b", createdAt: t(5) },
        { userId: "c", createdAt: t(1) },
        { userId: "a", createdAt: t(5) },
      ]).map((o) => o.userId),
    ).toEqual(["c", "a", "b"]);
  });
});
