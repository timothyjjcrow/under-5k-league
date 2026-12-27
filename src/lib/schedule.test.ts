import { describe, it, expect } from "vitest";
import {
  focusSlate,
  isRelevantOpenMatch,
  seriesStalled,
  roundRobin,
  byeTeamsByWeek,
  orderScheduleWeeks,
  teamByeWeek,
  weekStartsCollapsed,
  viewerSeriesFirst,
  sharedKickoffTs,
  checkinCountsShown,
  seedOrder,
  playoffFirstRound,
  pickBracketSize,
  bracketRounds,
  roundName,
  nextRoundPairings,
  slotRound,
  hasLaterBracketRound,
  slotIndex,
  bracketSkeleton,
  groupPlayoffRounds,
  matchNightForWeek,
  shiftMatchNight,
  upcomingRoundNight,
  breakCoversNight,
  breakDayNumber,
  leagueDateKey,
  leagueDayNumber,
  roundNight,
  roundSlot,
  rescheduleDeadline,
  leagueMonthWindow,
  scheduleFilterTeamId,
} from "./schedule";
import { LEAGUE_CONFIG } from "./league-config";
import { AUTO_SYNC } from "./constants";

describe("matchNightForWeek", () => {
  const first = new Date("2026-07-12T18:00:00-07:00");

  it("returns the first night for week 1", () => {
    expect(matchNightForWeek(first, 1).getTime()).toBe(first.getTime());
  });

  it("adds exactly 7 days per week", () => {
    const w3 = matchNightForWeek(first, 3);
    expect(w3.getTime() - first.getTime()).toBe(14 * 24 * 3600 * 1000);
  });

  it("keeps fixed intervals when no timezone is given", () => {
    const first = new Date("2026-10-25T18:00:00-07:00");
    expect(matchNightForWeek(first, 2, null).toISOString()).toBe("2026-11-02T01:00:00.000Z");
  });

  it("keeps the US match night at 6 PM Pacific when daylight saving ends", () => {
    const first = new Date("2026-10-25T18:00:00-07:00");
    // Nov 1 2026: clocks fall back, so 6 PM PST is 02:00 UTC, not 01:00.
    expect(matchNightForWeek(first, 2, "America/Los_Angeles").toISOString())
      .toBe("2026-11-02T02:00:00.000Z");
    // And back again in March.
    expect(matchNightForWeek(new Date("2027-03-07T18:00:00-08:00"), 2, "America/Los_Angeles")
      .toISOString()).toBe("2027-03-15T01:00:00.000Z");
  });

  it("defaults to the league's configured clock in every region", () => {
    // The US league used fixed UTC intervals until 2026-09; no region may.
    const first = new Date("2026-10-25T18:00:00-07:00");
    expect(matchNightForWeek(first, 2)).toEqual(matchNightForWeek(first, 2, LEAGUE_CONFIG.timeZone));
    expect(matchNightForWeek(first, 2)).not.toEqual(matchNightForWeek(first, 2, null));
  });

  it.each([
    ["2026-03-22T20:00:00+01:00", "2026-03-29T18:00:00.000Z", 167],
    ["2026-10-18T20:00:00+02:00", "2026-10-25T19:00:00.000Z", 169],
  ])("keeps the European match night at 20:00 from %s", (start, expected, hours) => {
    const first = new Date(start);
    const second = matchNightForWeek(first, 2, "Europe/Berlin");
    expect(second.toISOString()).toBe(expected);
    expect(second.getTime() - first.getTime()).toBe(Number(hours) * 3_600_000);
    expect(matchNightForWeek(second, 0, "Europe/Berlin")).toEqual(first);
  });

  it("handles skipped and repeated local times deterministically", () => {
    expect(matchNightForWeek(new Date("2026-03-22T02:30:00+01:00"), 2, "Europe/Berlin").toISOString())
      .toBe("2026-03-29T01:30:00.000Z");
    expect(matchNightForWeek(new Date("2026-10-18T02:30:00+02:00"), 2, "Europe/Berlin").toISOString())
      .toBe("2026-10-25T00:30:00.000Z");
  });
});

describe("shiftMatchNight", () => {
  it("cascades a one-week European delay without moving the evening clock", () => {
    const previous = new Date("2026-03-22T20:00:00+01:00");
    const next = new Date("2026-03-29T20:00:00+02:00");
    const outlier = new Date("2026-04-06T21:30:00+02:00");
    expect(shiftMatchNight(outlier, previous, next, "Europe/Berlin").toISOString())
      .toBe("2026-04-13T19:30:00.000Z");
    expect(shiftMatchNight(outlier, previous, next, null).toISOString())
      .toBe("2026-04-13T18:30:00.000Z");
  });
});

describe("leagueMonthWindow", () => {
  const iso = (w: { start: Date; end: Date }) => [
    w.start.toISOString(),
    w.end.toISOString(),
  ];

  it("turns the month over at local midnight, not UTC midnight", () => {
    // 03:00 UTC on Oct 1 is still 8 PM on Sept 30 in Los Angeles.
    const w = leagueMonthWindow(
      Date.parse("2026-10-01T03:00:00Z"),
      "America/Los_Angeles",
    );
    expect(w.label).toBe("September 2026");
    expect(iso(w)).toEqual([
      "2026-09-01T07:00:00.000Z",
      "2026-10-01T07:00:00.000Z",
    ]);
    // A minute past local midnight is October.
    expect(
      leagueMonthWindow(Date.parse("2026-10-01T07:01:00Z"), "America/Los_Angeles")
        .label,
    ).toBe("October 2026");
  });

  it("keeps each boundary on local midnight across a clock change", () => {
    // Nov 1 2026 00:00 is still PDT (the change is at 2 AM); Dec 1 is PST.
    const w = leagueMonthWindow(
      Date.parse("2026-11-15T12:00:00Z"),
      "America/Los_Angeles",
    );
    expect(iso(w)).toEqual([
      "2026-11-01T07:00:00.000Z",
      "2026-12-01T08:00:00.000Z",
    ]);
    // Europe: 23:30 UTC on Oct 31 is already November in Berlin (CET, +1).
    const eu = leagueMonthWindow(
      Date.parse("2026-10-31T23:30:00Z"),
      "Europe/Berlin",
    );
    expect(eu.label).toBe("November 2026");
    expect(iso(eu)).toEqual([
      "2026-10-31T23:00:00.000Z",
      "2026-11-30T23:00:00.000Z",
    ]);
  });

  it("rolls the year over in December and uses UTC with no zone", () => {
    const w = leagueMonthWindow(Date.parse("2026-12-31T23:59:59Z"), null);
    expect(w.label).toBe("December 2026");
    expect(iso(w)).toEqual([
      "2026-12-01T00:00:00.000Z",
      "2027-01-01T00:00:00.000Z",
    ]);
  });

  it("defaults to the league's configured clock", () => {
    const now = Date.parse("2026-10-01T03:00:00Z");
    expect(leagueMonthWindow(now)).toEqual(
      leagueMonthWindow(now, LEAGUE_CONFIG.timeZone),
    );
  });
});

describe("upcomingRoundNight with no breaks", () => {
  const first = new Date("2026-07-12T18:00:00-07:00");
  const WEEK = 7 * 24 * 3600 * 1000;

  it("leaves a future night exactly where the arithmetic puts it", () => {
    const now = new Date("2026-07-20T12:00:00-07:00").getTime();
    const w3 = upcomingRoundNight(first, 3, [], now); // Jul 26
    expect(w3.getTime()).toBe(matchNightForWeek(first, 3).getTime());
  });

  it("rolls a past night forward in whole weeks", () => {
    // A bracket created weeks after its arithmetic date must not be born with
    // a kickoff already outside its own auto-sync window.
    const now = new Date("2026-09-20T21:00:00-07:00").getTime();
    const rolled = upcomingRoundNight(first, 3, [], now);
    expect(rolled.getTime()).toBeGreaterThan(now);
    // Still the league's weekday + kickoff time: a whole number of weeks on.
    const delta = rolled.getTime() - matchNightForWeek(first, 3).getTime();
    expect(delta % WEEK).toBe(0);
  });

  it("rolls forward when the night is only just past", () => {
    const w1 = matchNightForWeek(first, 1).getTime();
    const rolled = upcomingRoundNight(first, 1, [], w1 + 1000);
    expect(rolled.getTime()).toBe(w1 + WEEK);
  });

  it("is stable across a whole season of weeks", () => {
    const now = new Date("2026-08-01T12:00:00-07:00").getTime();
    for (let w = 1; w <= 12; w++) {
      expect(upcomingRoundNight(first, w, [], now).getTime()).toBeGreaterThan(now);
    }
  });

  it("rolls late European playoff rounds forward across both clock changes", () => {
    expect(upcomingRoundNight(
      new Date("2026-03-15T20:00:00+01:00"), 2, [],
      new Date("2026-03-29T19:30:00+02:00").getTime(), "Europe/Berlin",
    ).toISOString()).toBe("2026-03-29T18:00:00.000Z");
    expect(upcomingRoundNight(
      new Date("2026-10-11T20:00:00+02:00"), 2, [],
      new Date("2026-10-25T19:30:00+01:00").getTime(), "Europe/Berlin",
    ).toISOString()).toBe("2026-10-25T19:00:00.000Z");
  });

  it("keeps a playoff kickoff that is due exactly now", () => {
    const first = new Date("2026-10-18T20:00:00+02:00");
    const now = new Date("2026-10-25T20:00:00+01:00").getTime();
    expect(upcomingRoundNight(first, 2, [], now, "Europe/Berlin").getTime()).toBe(now);
  });
});

describe("breaks", () => {
  const LA = "America/Los_Angeles";
  // US Season 2's rhythm: Saturdays at 2 PM Pacific from Nov 7.
  const first = new Date("2026-11-07T14:00:00-08:00");
  const day = (iso: string) => leagueDateKey(new Date(iso), LA);

  it("reads only real calendar dates", () => {
    expect(breakDayNumber("2026-12-26")).toBe(Date.UTC(2026, 11, 26) / 864e5);
    expect(breakDayNumber("2026-02-30")).toBeNull();
    expect(breakDayNumber("2026-12-26T00:00")).toBeNull();
    expect(breakDayNumber("26/12/2026")).toBeNull();
  });

  it("dates days on the league's clock, not UTC", () => {
    // 2 PM Pacific on Dec 26 is 22:00 UTC the same day; 8 PM is Dec 27 in UTC.
    expect(leagueDateKey(new Date("2026-12-26T20:00:00-08:00"), LA)).toBe("2026-12-26");
    expect(leagueDateKey(new Date("2026-12-26T20:00:00-08:00"), null)).toBe("2026-12-27");
    expect(leagueDayNumber(new Date("2026-12-26T23:59:00-08:00"), LA)).toBe(
      breakDayNumber("2026-12-26"),
    );
  });

  it("is the weekly rhythm with no breaks", () => {
    for (let round = -1; round <= 12; round += 1) {
      expect(roundNight(first, round, [], LA).getTime()).toBe(
        matchNightForWeek(first, round, LA).getTime(),
      );
      expect(roundSlot(first, round, [], LA)).toBe(round);
    }
  });

  it("plays every round from the break on one night later", () => {
    const breaks = ["2026-12-26"];
    // Weeks 1-7 keep their nights (Nov 7 .. Dec 19).
    for (let round = 1; round <= 7; round += 1) {
      expect(roundNight(first, round, breaks, LA).getTime()).toBe(
        matchNightForWeek(first, round, LA).getTime(),
      );
    }
    expect(day(roundNight(first, 8, breaks, LA).toISOString())).toBe("2027-01-02");
    expect(day(roundNight(first, 9, breaks, LA).toISOString())).toBe("2027-01-09");
    expect(roundNight(first, 9, breaks, LA).toISOString()).toBe("2027-01-09T22:00:00.000Z");
  });

  it("skips back-to-back breaks", () => {
    const breaks = ["2026-12-26", "2027-01-02"];
    expect(day(roundNight(first, 7, breaks, LA).toISOString())).toBe("2026-12-19");
    expect(day(roundNight(first, 8, breaks, LA).toISOString())).toBe("2027-01-09");
    expect(day(roundNight(first, 9, breaks, LA).toISOString())).toBe("2027-01-16");
    expect(roundSlot(first, 9, breaks, LA)).toBe(11);
  });

  it("covers the league night nearest the date, within three days", () => {
    // Christmas Day (a Friday) covers Saturday Dec 26; so does Tuesday Dec 29.
    expect(day(roundNight(first, 8, ["2026-12-25"], LA).toISOString())).toBe("2027-01-02");
    expect(day(roundNight(first, 8, ["2026-12-29"], LA).toISOString())).toBe("2027-01-02");
    // Wednesday Dec 30 is nearer Saturday Jan 2: the semis keep Dec 26.
    expect(day(roundNight(first, 8, ["2026-12-30"], LA).toISOString())).toBe("2026-12-26");
    expect(breakCoversNight(new Date("2026-12-26T14:00:00-08:00"), ["2026-12-23"], LA)).toBe(true);
    expect(breakCoversNight(new Date("2026-12-26T14:00:00-08:00"), ["2026-12-22"], LA)).toBe(false);
  });

  it("keeps covering its week when the night moves to another weekday", () => {
    // The season moved to Sundays: a break stored for Saturday Dec 26 now
    // skips Sunday Dec 27.
    const sunday = new Date("2026-11-08T14:00:00-08:00");
    expect(day(roundNight(sunday, 8, ["2026-12-26"], LA).toISOString())).toBe("2027-01-03");
  });

  it("never skips week 1's own night", () => {
    expect(roundNight(first, 1, ["2026-11-07"], LA).getTime()).toBe(first.getTime());
    expect(day(roundNight(first, 2, ["2026-11-07"], LA).toISOString())).toBe("2026-11-14");
  });

  it("ignores junk dates", () => {
    expect(roundNight(first, 8, ["not a date", "2026-13-01"], LA).getTime()).toBe(
      matchNightForWeek(first, 8, LA).getTime(),
    );
  });

  it("keeps the local time across daylight saving", () => {
    // Berlin, Sundays 20:00 from Oct 11: a break on Oct 25 (the fall-back
    // day) sends week 3 to Nov 1, still 20:00 local.
    const berlin = new Date("2026-10-11T20:00:00+02:00");
    expect(roundNight(berlin, 3, ["2026-10-25"], "Europe/Berlin").toISOString()).toBe(
      "2026-11-01T19:00:00.000Z",
    );
  });

  it("rolls a passed round forward past a break", () => {
    const breaks = ["2026-12-26"];
    // Round 7 (Dec 19) has passed by Dec 20: the next night, Dec 26, is a
    // break, so the round is dated Jan 2.
    const now = new Date("2026-12-20T12:00:00-08:00").getTime();
    expect(day(upcomingRoundNight(first, 7, breaks, now, LA).toISOString())).toBe("2027-01-02");
    // A round already after the break keeps its own night.
    expect(day(upcomingRoundNight(first, 8, breaks, now, LA).toISOString())).toBe("2027-01-02");
    expect(day(upcomingRoundNight(first, 9, breaks, now, LA).toISOString())).toBe("2027-01-09");
  });
});

describe("rescheduleDeadline", () => {
  const first = new Date("2026-09-06T18:00:00-07:00");
  const base = {
    phase: "REGULAR",
    firstMatchNight: first,
    breaks: [] as string[],
    lastRegularWeek: 5,
    earliestPostseasonKickoffMs: null,
    nowMs: new Date("2026-09-20T12:00:00-07:00").getTime(),
    timeZone: "America/Los_Angeles",
  };

  it("is the league night after the last regular week", () => {
    expect(rescheduleDeadline(base)?.toISOString()).toBe(
      matchNightForWeek(first, 6, "America/Los_Angeles").toISOString(),
    );
  });

  it("moves with a break before the tiebreaker night", () => {
    // Week 6 (the tiebreaker night) was Oct 11; a break on Oct 4 makes it Oct 18.
    expect(
      rescheduleDeadline({ ...base, breaks: ["2026-10-04"] })?.toISOString(),
    ).toBe(matchNightForWeek(first, 7, "America/Los_Angeles").toISOString());
  });

  it("prefers a postseason kickoff already on the calendar", () => {
    const ms = new Date("2026-10-08T18:00:00-07:00").getTime();
    expect(rescheduleDeadline({ ...base, earliestPostseasonKickoffMs: ms })?.getTime()).toBe(ms);
  });

  it("sets no limit once the planned playoff night has passed without a bracket", () => {
    const planned = matchNightForWeek(first, 6, "America/Los_Angeles").getTime();
    // A slipped season: the playoff date is now the admin's call, and a
    // limit rolled forward to this week's league night would refuse any
    // reschedule past it.
    expect(rescheduleDeadline({ ...base, nowMs: planned })).toBeNull();
    expect(
      rescheduleDeadline({
        ...base,
        nowMs: new Date("2026-10-20T12:00:00-07:00").getTime(),
      }),
    ).toBeNull();
    // A bracket already on the calendar still sets the limit.
    const kickoff = new Date("2026-10-25T18:00:00-07:00").getTime();
    expect(
      rescheduleDeadline({
        ...base,
        nowMs: planned + 864e5,
        earliestPostseasonKickoffMs: kickoff,
      })?.getTime(),
    ).toBe(kickoff);
  });

  it("sets no limit without a first night, or for postseason matches", () => {
    expect(rescheduleDeadline({ ...base, firstMatchNight: null })).toBeNull();
    expect(rescheduleDeadline({ ...base, phase: "PLAYOFF" })).toBeNull();
    expect(rescheduleDeadline({ ...base, phase: "TIEBREAKER" })).toBeNull();
    expect(rescheduleDeadline({ ...base, lastRegularWeek: 0 })).toBeNull();
  });
});

describe("roundRobin", () => {
  it("has every team play every other exactly once (4 teams)", () => {
    const rounds = roundRobin(["a", "b", "c", "d"]);
    expect(rounds).toHaveLength(3);
    rounds.forEach((r) => expect(r).toHaveLength(2));

    const pairs = new Set(
      rounds.flat().map((p) => [p.home, p.away].sort().join("-")),
    );
    expect(pairs.size).toBe(6); // C(4,2)
  });

  it("handles an odd number of teams with a bye", () => {
    const rounds = roundRobin(["a", "b", "c"]);
    expect(rounds).toHaveLength(3);
    expect(rounds.flat()).toHaveLength(3); // C(3,2), one team rests each round
  });

  it("doubles the fixtures for a double round-robin", () => {
    expect(roundRobin(["a", "b", "c", "d"], true).flat()).toHaveLength(12);
  });

  it("returns nothing for fewer than two teams", () => {
    expect(roundRobin(["a"])).toEqual([]);
    expect(roundRobin([])).toEqual([]);
  });
});

describe("roundRobin home/away balance", () => {
  for (const n of [3, 4, 5, 6, 7, 8, 10]) {
    it(`keeps each team's home vs away within 1 for ${n} teams`, () => {
      const teams = Array.from({ length: n }, (_, i) => `t${i}`);
      const rounds = roundRobin(teams);
      const home = new Map(teams.map((t) => [t, 0]));
      const away = new Map(teams.map((t) => [t, 0]));
      for (const r of rounds)
        for (const p of r) {
          home.set(p.home, (home.get(p.home) ?? 0) + 1);
          away.set(p.away, (away.get(p.away) ?? 0) + 1);
        }
      for (const t of teams) {
        expect(
          Math.abs((home.get(t) ?? 0) - (away.get(t) ?? 0)),
          `${t} has ${home.get(t)}H / ${away.get(t)}A`,
        ).toBeLessThanOrEqual(1);
      }
    });
  }
});

describe("seedOrder", () => {
  it("produces standard bracket ordering", () => {
    expect(seedOrder(4)).toEqual([1, 4, 2, 3]);
    expect(seedOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
  });
});

describe("playoffFirstRound", () => {
  it("pairs top vs bottom seeds", () => {
    const p = playoffFirstRound(["t1", "t2", "t3", "t4"], 4);
    expect(p).toEqual([
      { home: "t1", away: "t4" },
      { home: "t2", away: "t3" },
    ]);
  });
});

describe("pickBracketSize", () => {
  it("picks the largest power of two that fits", () => {
    expect(pickBracketSize(2)).toBe(2);
    expect(pickBracketSize(3)).toBe(2);
    expect(pickBracketSize(4)).toBe(4);
    expect(pickBracketSize(5)).toBe(4);
    expect(pickBracketSize(8)).toBe(8);
    expect(pickBracketSize(9)).toBe(8);
  });
});

describe("bracketRounds", () => {
  it("counts single-elimination rounds", () => {
    expect(bracketRounds(2)).toBe(1);
    expect(bracketRounds(4)).toBe(2);
    expect(bracketRounds(8)).toBe(3);
  });
});

describe("roundName", () => {
  it("names rounds relative to the final", () => {
    expect(roundName(1, 2)).toBe("Grand final");
    expect(roundName(0, 2)).toBe("Semifinals");
    expect(roundName(0, 3)).toBe("Quarterfinals");
    expect(roundName(2, 3)).toBe("Grand final");
  });
});

describe("nextRoundPairings", () => {
  it("pairs winners in bracket order", () => {
    expect(nextRoundPairings(["a", "b", "c", "d"])).toEqual([
      { home: "a", away: "b" },
      { home: "c", away: "d" },
    ]);
  });
});

describe("slotRound", () => {
  it("reads the round index from a bracket slot", () => {
    expect(slotRound("R0M1")).toBe(0);
    expect(slotRound("R2M3")).toBe(2);
    expect(slotRound(null)).toBe(0);
    expect(slotRound("weird")).toBe(0);
  });
});

describe("hasLaterBracketRound", () => {
  it("locks an earlier series once a later playoff round exists", () => {
    const matches = [
      { bracketSlot: "R0M0" },
      { bracketSlot: "R0M1" },
      { bracketSlot: "R1M0" },
    ];

    expect(hasLaterBracketRound(matches, "R0M0")).toBe(true);
    expect(hasLaterBracketRound(matches, "R1M0")).toBe(false);
  });

  it("keeps every series in the latest round correctable", () => {
    const matches = [{ bracketSlot: "R1M0" }, { bracketSlot: "R1M1" }];

    expect(hasLaterBracketRound(matches, "R1M0")).toBe(false);
    expect(hasLaterBracketRound(matches, "R1M1")).toBe(false);
  });
});

describe("groupPlayoffRounds", () => {
  it("groups a 4-team bracket into ordered rounds and reports total rounds", () => {
    const matches = [
      { bracketSlot: "R0M1" },
      { bracketSlot: "R0M0" },
      { bracketSlot: "R1M0" }, // final
    ];
    const { totalRounds, rounds } = groupPlayoffRounds(matches);
    expect(totalRounds).toBe(2); // 2 first-round matches -> 4-team bracket
    expect(rounds.map((r) => r.round)).toEqual([0, 1]);
    // round 0 matches sorted by slot
    expect(rounds[0].matches.map((m) => m.bracketSlot)).toEqual([
      "R0M0",
      "R0M1",
    ]);
    expect(rounds[1].matches).toHaveLength(1);
  });

  it("returns empty when there are no playoff matches", () => {
    expect(groupPlayoffRounds([])).toEqual({ totalRounds: 0, rounds: [] });
  });
});

describe("scheduleFilterTeamId", () => {
  const ids = ["a", "b"];
  it("starts on the reader's own team when the URL names none", () => {
    expect(scheduleFilterTeamId(null, "b", ids)).toBe("b");
    expect(scheduleFilterTeamId(null, undefined, ids)).toBeNull();
  });
  it("follows the team picked in the URL, and 'all' clears it", () => {
    expect(scheduleFilterTeamId("a", "b", ids)).toBe("a");
    expect(scheduleFilterTeamId("all", "b", ids)).toBeNull();
  });
  it("ignores a team that isn't one of this page's teams", () => {
    expect(scheduleFilterTeamId("gone", "b", ids)).toBeNull();
    expect(scheduleFilterTeamId(null, "gone", ids)).toBeNull();
  });
});

describe("slotIndex", () => {
  it("reads the match index from a bracket slot", () => {
    expect(slotIndex("R0M1")).toBe(1);
    expect(slotIndex("R2M12")).toBe(12);
    expect(slotIndex(null)).toBeNull();
    expect(slotIndex("weird")).toBeNull();
  });
});

describe("bracketSkeleton", () => {
  it("builds every round with TBD slots for matches that don't exist yet", () => {
    // 8-team bracket, only the first round created so far.
    const matches = [
      { bracketSlot: "R0M2" },
      { bracketSlot: "R0M0" },
      { bracketSlot: "R0M1" },
      { bracketSlot: "R0M3" },
    ];
    const { totalRounds, rounds } = bracketSkeleton(matches);
    expect(totalRounds).toBe(3);
    expect(rounds.map((r) => r.slots.length)).toEqual([4, 2, 1]);
    expect(rounds[0].slots.map((m) => m?.bracketSlot)).toEqual([
      "R0M0",
      "R0M1",
      "R0M2",
      "R0M3",
    ]);
    expect(rounds[1].slots).toEqual([null, null]);
    expect(rounds[2].slots).toEqual([null]);
  });

  it("places created later rounds into their slots", () => {
    const matches = [
      { bracketSlot: "R0M0" },
      { bracketSlot: "R0M1" },
      { bracketSlot: "R1M0" },
    ];
    const { totalRounds, rounds } = bracketSkeleton(matches);
    expect(totalRounds).toBe(2);
    expect(rounds[1].slots[0]?.bracketSlot).toBe("R1M0");
  });

  it("fills slotless legacy matches in order", () => {
    const matches = [{ bracketSlot: null }, { bracketSlot: null }];
    const { rounds } = bracketSkeleton(matches);
    expect(rounds[0].slots).toEqual(matches);
  });

  it("returns empty when there are no playoff matches", () => {
    expect(bracketSkeleton([])).toEqual({ totalRounds: 0, rounds: [] });
  });
});

describe("byeTeamsByWeek", () => {
  const m = (week: number, home: string, away: string, phase = "REGULAR") => ({
    week,
    homeTeamId: home,
    awayTeamId: away,
    phase,
  });

  it("rotates the bye through a 5-team round robin", () => {
    const teams = ["a", "b", "c", "d", "e"];
    const rounds = roundRobin(teams);
    const matches = rounds.flatMap((round, i) =>
      round.map((p) => m(i + 1, p.home, p.away)),
    );
    const byes = byeTeamsByWeek(matches, teams);
    expect(byes.size).toBe(5); // 5 weeks
    const all = [...byes.values()].flat();
    expect(all).toHaveLength(5); // exactly one bye per week
    expect([...new Set(all)].sort()).toEqual(teams); // everyone rests once
  });

  it("reports no byes with an even team count", () => {
    const byes = byeTeamsByWeek(
      [m(1, "a", "b"), m(1, "c", "d")],
      ["a", "b", "c", "d"],
    );
    expect(byes.get(1)).toEqual([]);
  });

  it("ignores playoff matches", () => {
    const byes = byeTeamsByWeek([m(9, "a", "b", "PLAYOFF")], ["a", "b", "c"]);
    expect(byes.size).toBe(0);
  });
});

describe("teamByeWeek", () => {
  const now = Date.parse("2026-10-01T12:00:00Z");
  const day = 86_400_000;
  const m = (
    id: string,
    week: number,
    home: string,
    away: string,
    status = "SCHEDULED",
    phase = "REGULAR",
  ) => ({
    id,
    week,
    homeTeamId: home,
    awayTeamId: away,
    status,
    phase,
    scheduledAt: new Date(now + (week - 1) * 7 * day + day),
  });
  // Five teams: a rests week 1, b rests week 2.
  const season = [
    m("1a", 1, "b", "c"),
    m("1b", 1, "d", "e"),
    m("2a", 2, "a", "c"),
    m("2b", 2, "d", "e"),
  ];

  it("names the current week when the team sits it out", () => {
    expect(teamByeWeek(season, "a", now)).toBe(1);
    expect(teamByeWeek(season, "b", now)).toBeNull();
  });

  it("moves on with the league's current week", () => {
    const weekOneDone = season.map((match) =>
      match.week === 1 ? { ...match, status: "COMPLETED" } : match,
    );
    expect(teamByeWeek(weekOneDone, "a", now)).toBeNull();
    expect(teamByeWeek(weekOneDone, "b", now)).toBe(2);
  });

  it("says nothing once no regular week is open", () => {
    const done = season.map((match) => ({ ...match, status: "COMPLETED" }));
    expect(teamByeWeek(done, "a", now)).toBeNull();
    expect(
      teamByeWeek(
        [...done, m("f", 9, "b", "c", "SCHEDULED", "PLAYOFF")],
        "a",
        now,
      ),
    ).toBeNull();
  });

  it("does not call a team with no fixtures at all a bye", () => {
    expect(teamByeWeek(season, "z", now)).toBeNull();
  });

  it("skips an overdue week that is no longer current", () => {
    const stale = [
      {
        ...m("0a", 1, "b", "c"),
        scheduledAt: new Date(now - 30 * day),
      },
      m("2a", 2, "a", "c"),
      m("2b", 2, "d", "e"),
    ];
    // Week 1's only open result is long overdue, so week 2 is current and a
    // plays in it; b, with no week-2 fixture, is the one resting.
    expect(teamByeWeek(stale, "a", now)).toBeNull();
    expect(teamByeWeek(stale, "b", now)).toBe(2);
  });
});

describe("orderScheduleWeeks", () => {
  const weeks = [1, 2, 3, 4, 5].map((week) => ({ week }));
  const order = (current: number | null) =>
    orderScheduleWeeks(weeks, current).map(
      (w) => `${w.earlier ? "earlier " : ""}${w.week}`,
    );

  it("reads this week, then the weeks ahead, then earlier weeks newest first", () => {
    expect(order(3)).toEqual(["3", "4", "5", "earlier 2", "earlier 1"]);
  });

  it("keeps a whole season in order before it starts", () => {
    expect(order(1)).toEqual(["1", "2", "3", "4", "5"]);
  });

  it("puts the last week first once no week is current", () => {
    expect(order(5)).toEqual(["5", "earlier 4", "earlier 3", "earlier 2", "earlier 1"]);
    expect(order(null)).toEqual([
      "earlier 5",
      "earlier 4",
      "earlier 3",
      "earlier 2",
      "earlier 1",
    ]);
  });

  it("does not depend on the order it is given", () => {
    expect(
      orderScheduleWeeks([{ week: 4 }, { week: 1 }, { week: 2 }], 2).map(
        (w) => w.week,
      ),
    ).toEqual([2, 4, 1]);
  });
});

describe("weekStartsCollapsed", () => {
  it("closes a finished week before the current one", () => {
    expect(weekStartsCollapsed({ week: 2, completed: 3, total: 3 }, 3)).toBe(true);
  });

  it("keeps the current week, later weeks and unfinished weeks open", () => {
    expect(weekStartsCollapsed({ week: 3, completed: 3, total: 3 }, 3)).toBe(false);
    expect(weekStartsCollapsed({ week: 4, completed: 3, total: 3 }, 3)).toBe(false);
    expect(weekStartsCollapsed({ week: 2, completed: 2, total: 3 }, 3)).toBe(false);
  });

  it("closes every finished week once no week is current", () => {
    expect(weekStartsCollapsed({ week: 7, completed: 3, total: 3 }, null)).toBe(true);
    expect(weekStartsCollapsed({ week: 7, completed: 3, total: 3 }, undefined)).toBe(true);
  });

  it("closes one team's finished week even while the rest of it is open", () => {
    // Under a team filter the header counts that team's series only.
    expect(weekStartsCollapsed({ week: 2, completed: 1, total: 1 }, 3)).toBe(true);
  });

  it("never closes a week with nothing in it (a filtered bye week)", () => {
    expect(weekStartsCollapsed({ week: 2, completed: 0, total: 0 }, 3)).toBe(false);
  });
});

describe("weekStartsCollapsed with a focus week", () => {
  it("starts every week after the focus week closed", () => {
    expect(weekStartsCollapsed({ week: 4, completed: 0, total: 6 }, 3, 3)).toBe(true);
    expect(weekStartsCollapsed({ week: 5, completed: 0, total: 1 }, 3, 3)).toBe(true);
  });

  it("keeps the focus week open, and earlier weeks by the old rule", () => {
    expect(weekStartsCollapsed({ week: 3, completed: 0, total: 6 }, 3, 3)).toBe(false);
    expect(weekStartsCollapsed({ week: 2, completed: 5, total: 6 }, 3, 3)).toBe(false);
    expect(weekStartsCollapsed({ week: 2, completed: 6, total: 6 }, 3, 3)).toBe(true);
  });

  it("closes nothing ahead without one, and never an empty bye week", () => {
    expect(weekStartsCollapsed({ week: 4, completed: 0, total: 6 }, 3, null)).toBe(false);
    expect(weekStartsCollapsed({ week: 4, completed: 0, total: 0 }, 3, 3)).toBe(false);
  });
});

describe("viewerSeriesFirst", () => {
  const week = [
    { id: "m1", homeTeamId: "a", awayTeamId: "b" },
    { id: "m2", homeTeamId: "c", awayTeamId: "d" },
    { id: "m3", homeTeamId: "e", awayTeamId: "f" },
  ];
  it("moves the viewer's series to the front and keeps the rest in order", () => {
    expect(viewerSeriesFirst(week, "f").map((m) => m.id)).toEqual(["m3", "m1", "m2"]);
    expect(viewerSeriesFirst(week, "c").map((m) => m.id)).toEqual(["m2", "m1", "m3"]);
  });
  it("leaves the order alone for a viewer with no series, and copies", () => {
    expect(viewerSeriesFirst(week, null).map((m) => m.id)).toEqual(["m1", "m2", "m3"]);
    expect(viewerSeriesFirst(week, "zz").map((m) => m.id)).toEqual(["m1", "m2", "m3"]);
    expect(viewerSeriesFirst(week, "f")).not.toBe(week);
    expect(week.map((m) => m.id)).toEqual(["m1", "m2", "m3"]);
  });
});

describe("sharedKickoffTs", () => {
  it("is the kickoff every series shares", () => {
    expect(sharedKickoffTs([{ whenTs: 5 }, { whenTs: 5 }, { whenTs: 5 }])).toBe(5);
  });
  it("is null for one series, an unset kickoff or a moved series", () => {
    expect(sharedKickoffTs([{ whenTs: 5 }])).toBeNull();
    expect(sharedKickoffTs([])).toBeNull();
    expect(sharedKickoffTs([{ whenTs: 5 }, { whenTs: null }])).toBeNull();
    expect(sharedKickoffTs([{ whenTs: null }, { whenTs: 5 }])).toBeNull();
    expect(sharedKickoffTs([{ whenTs: 5 }, { whenTs: 6 }])).toBeNull();
  });
});

describe("checkinCountsShown", () => {
  const now = Date.parse("2026-11-10T00:00:00Z");
  const inDays = (days: number) => new Date(now + days * 86_400_000);
  it("shows the counts in the week before kickoff", () => {
    expect(checkinCountsShown({ scheduledAt: inDays(4), now, answered: 0 })).toBe(true);
    expect(checkinCountsShown({ scheduledAt: inDays(8), now, answered: 0 })).toBe(true);
    // A kickoff already past is still this week's.
    expect(checkinCountsShown({ scheduledAt: inDays(-1), now, answered: 0 })).toBe(true);
  });
  it("hides them on a fixture weeks away that nobody has answered", () => {
    expect(checkinCountsShown({ scheduledAt: inDays(11), now, answered: 0 })).toBe(false);
    expect(checkinCountsShown({ scheduledAt: null, now, answered: 0 })).toBe(false);
  });
  it("shows them as soon as anyone has answered", () => {
    expect(checkinCountsShown({ scheduledAt: inDays(30), now, answered: 1 })).toBe(true);
    expect(checkinCountsShown({ scheduledAt: null, now, answered: 2 })).toBe(true);
  });
});

describe("seedsFromFirstRound (bracket-view)", () => {
  it("derives seeds from the frozen R0 pairings, not live standings", async () => {
    const { seedsFromFirstRound } = await import("./bracket-view");
    // 4-team bracket: R0M0 = 1v4, R0M1 = 2v3 (seedOrder(4) = [1,4,2,3]).
    const seeds = seedsFromFirstRound([
      { bracketSlot: "R0M0", homeTeamId: "one", awayTeamId: "four" },
      { bracketSlot: "R0M1", homeTeamId: "two", awayTeamId: "three" },
      // A later round must not affect seeding.
      { bracketSlot: "R1M0", homeTeamId: "one", awayTeamId: "two" },
    ]);
    expect(seeds.get("one")).toBe(1);
    expect(seeds.get("four")).toBe(4);
    expect(seeds.get("two")).toBe(2);
    expect(seeds.get("three")).toBe(3);
  });

  it("handles the 2-team final-only bracket and empty input", async () => {
    const { seedsFromFirstRound } = await import("./bracket-view");
    const seeds = seedsFromFirstRound([
      { bracketSlot: "R0M0", homeTeamId: "a", awayTeamId: "b" },
    ]);
    expect(seeds.get("a")).toBe(1);
    expect(seeds.get("b")).toBe(2);
    expect(seedsFromFirstRound([]).size).toBe(0);
  });
});

describe("matchRoundLabel and friends", () => {
  // An 8-team bracket: R0 quarterfinals (4), R1 semifinals (2), R2 final.
  const bracket8 = [
    ...[0, 1, 2, 3].map((i) => ({ phase: "PLAYOFF", bracketSlot: `R0M${i}` })),
    ...[0, 1].map((i) => ({ phase: "PLAYOFF", bracketSlot: `R1M${i}` })),
    { phase: "FINAL", bracketSlot: "R2M0" },
  ];

  it("reads the bracket depth from the first round, ignoring other phases", async () => {
    const { playoffTotalRounds } = await import("./schedule");
    expect(playoffTotalRounds(bracket8)).toBe(3);
    // Later rounds don't exist yet — the first round alone fixes the depth.
    expect(playoffTotalRounds(bracket8.slice(0, 4))).toBe(3);
    expect(
      playoffTotalRounds([
        { phase: "REGULAR", bracketSlot: null },
        { phase: "TIEBREAKER", bracketSlot: "TB:abc:0" },
        { phase: "PLAYOFF", bracketSlot: "R0M0" },
        { phase: "PLAYOFF", bracketSlot: "R0M1" },
      ]),
    ).toBe(2);
    expect(playoffTotalRounds([{ phase: "REGULAR", bracketSlot: null }])).toBe(0);
  });

  it("names a playoff match by its round, singular, and keeps 'Final' for the grand final", async () => {
    const { matchRoundLabel } = await import("./schedule");
    const m = (phase: string, bracketSlot: string | null, week = 9) => ({
      phase,
      week,
      bracketSlot,
      bestOf: 3,
    });
    expect(matchRoundLabel(m("PLAYOFF", "R0M2"), 3)).toBe("Quarterfinal");
    expect(matchRoundLabel(m("PLAYOFF", "R1M0"), 3)).toBe("Semifinal");
    expect(matchRoundLabel(m("FINAL", "R2M0"), 3)).toBe("Grand final");
    expect(matchRoundLabel(m("PLAYOFF", "R0M0"), 2)).toBe("Semifinal");
    expect(matchRoundLabel(m("PLAYOFF", "R0M0"), 4)).toBe("Round 1");
    // Can't place it: say "Playoffs", never guess and never "Grand final".
    expect(matchRoundLabel(m("PLAYOFF", "R0M0"), 0)).toBe("Playoffs");
    expect(matchRoundLabel(m("PLAYOFF", null), 3)).toBe("Playoffs");
    expect(matchRoundLabel(m("PLAYOFF", "R2M0"), 3)).toBe("Playoffs");
    expect(matchRoundLabel(m("FINAL", null), 0)).toBe("Grand final");
    expect(matchRoundLabel(m("TIEBREAKER", "TB:x:0", 6), 0)).toBe("Tiebreaker");
    expect(matchRoundLabel(m("REGULAR", null, 4), 3)).toBe("Week 4");
  });

  it("appends the series length for postseason fixtures only", async () => {
    const { matchRoundLabel } = await import("./schedule");
    const opts = { bestOf: true };
    expect(
      matchRoundLabel({ phase: "PLAYOFF", week: 9, bracketSlot: "R1M0", bestOf: 3 }, 3, opts),
    ).toBe("Semifinal · Bo3");
    expect(
      matchRoundLabel({ phase: "FINAL", week: 10, bracketSlot: "R2M0", bestOf: 5 }, 3, opts),
    ).toBe("Grand final · Bo5");
    expect(
      matchRoundLabel({ phase: "TIEBREAKER", week: 6, bestOf: 1 }, 0, opts),
    ).toBe("Tiebreaker · Bo1");
    expect(
      matchRoundLabel({ phase: "REGULAR", week: 2, bestOf: 2 }, 0, opts),
    ).toBe("Week 2");
    expect(matchRoundLabel({ phase: "FINAL", week: 10 }, 3, opts)).toBe(
      "Grand final",
    );
  });

  it("heads a same-week group with its round name", async () => {
    const { roundGroupLabel } = await import("./schedule");
    const semi = (i: number) => ({ phase: "PLAYOFF", week: 9, bracketSlot: `R1M${i}` });
    expect(roundGroupLabel([semi(0), semi(1)], 3)).toBe("Semifinals");
    expect(roundGroupLabel([{ phase: "FINAL", week: 10, bracketSlot: "R2M0" }], 3)).toBe(
      "Grand final",
    );
    expect(roundGroupLabel([{ phase: "TIEBREAKER", week: 6 }], 0)).toBe("Tiebreaker");
    expect(roundGroupLabel([{ phase: "REGULAR", week: 3 }], 3)).toBe("Week 3");
    // A mixed week falls back to its number rather than naming one of them.
    expect(
      roundGroupLabel([semi(0), { phase: "REGULAR", week: 9 }], 3),
    ).toBe("Week 9");
    expect(roundGroupLabel([], 3)).toBe("");
  });

  it("names the round a knockout winner advances to", async () => {
    const { nextPlayoffRoundName } = await import("./schedule");
    expect(nextPlayoffRoundName({ phase: "PLAYOFF", week: 8, bracketSlot: "R0M1" }, 3)).toBe(
      "Semifinals",
    );
    expect(nextPlayoffRoundName({ phase: "PLAYOFF", week: 9, bracketSlot: "R1M0" }, 3)).toBe(
      "Grand final",
    );
    expect(nextPlayoffRoundName({ phase: "FINAL", week: 10, bracketSlot: "R2M0" }, 3)).toBeNull();
    expect(nextPlayoffRoundName({ phase: "PLAYOFF", week: 9, bracketSlot: null }, 3)).toBeNull();
    expect(nextPlayoffRoundName({ phase: "PLAYOFF", week: 9, bracketSlot: "R0M0" }, 0)).toBeNull();
    expect(nextPlayoffRoundName({ phase: "REGULAR", week: 3 }, 3)).toBeNull();
  });
});

describe("byKickoff", () => {
  it("orders by kickoff, pushing unscheduled matches last", async () => {
    const { byKickoff } = await import("./schedule");
    const rows = [
      { id: "unsched", scheduledAt: null, week: 1 },
      { id: "late", scheduledAt: new Date(2000), week: 1 },
      { id: "early", scheduledAt: new Date(1000), week: 2 },
    ];
    expect([...rows].sort(byKickoff).map((r) => r.id)).toEqual([
      "early",
      "late",
      "unsched",
    ]);
  });

  it("breaks kickoff ties by week then creation order", async () => {
    const { byKickoff } = await import("./schedule");
    const t = new Date(5000);
    const rows = [
      { id: "w2", scheduledAt: t, week: 2, createdAt: new Date(1) },
      { id: "w1b", scheduledAt: t, week: 1, createdAt: new Date(2) },
      { id: "w1a", scheduledAt: t, week: 1, createdAt: new Date(1) },
    ];
    expect([...rows].sort(byKickoff).map((r) => r.id)).toEqual([
      "w1a",
      "w1b",
      "w2",
    ]);
  });
});

describe("focusSlate", () => {
  const m = (
    id: string,
    week: number,
    status = "SCHEDULED",
    phase = "REGULAR",
  ) => ({ id, week, phase, status });

  it("leads with the earliest week that still has an unplayed fixture", () => {
    const { slate, title } = focusSlate("REGULAR_SEASON", [
      m("a", 1, "COMPLETED"),
      m("b", 2),
      m("c", 2),
      m("d", 3),
    ]);
    expect(slate.map((x) => x.id)).toEqual(["b", "c"]);
    expect(title).toBe("This week · Week 2");
  });

  it("keeps a LIVE match in the slate — a partial series is still tonight", () => {
    const { slate } = focusSlate("REGULAR_SEASON", [
      m("a", 4, "LIVE"),
      m("b", 4, "COMPLETED"),
      m("c", 5),
    ]);
    expect(slate.map((x) => x.id)).toEqual(["a"]);
  });

  it("labels a future slate current instead of an older unreported fixture", () => {
    const now = new Date("2026-08-03T12:00:00Z").getTime();
    const { slate, title } = focusSlate(
      "REGULAR_SEASON",
      [
        { ...m("stale", 1), scheduledAt: new Date("2026-07-01T12:00:00Z") },
        { ...m("next", 2), scheduledAt: new Date("2026-08-04T12:00:00Z") },
      ],
      now,
    );
    expect(slate.map((x) => x.id)).toEqual(["next"]);
    expect(title).toBe("This week · Week 2");
  });

  // US season 2, 2026-11-20: two week-2 Bo2s stopped at 1-0 on Nov 14 and
  // the admins moved the rest to week 3's night. LIVE counted as current
  // forever, so every page said "Week 2" the day before week 3.
  it("moves on to the next week when an earlier series stalled partway", () => {
    const now = new Date("2026-11-20T20:00:00Z").getTime();
    const week2 = new Date("2026-11-14T22:00:00Z");
    const week3 = new Date("2026-11-21T22:00:00Z");
    const { slate, title } = focusSlate(
      "REGULAR_SEASON",
      [
        { ...m("w2-done", 2, "COMPLETED"), scheduledAt: week2 },
        { ...m("w2-stalled-a", 2, "LIVE"), scheduledAt: week2 },
        { ...m("w2-stalled-b", 2, "LIVE"), scheduledAt: week2 },
        { ...m("w3-a", 3), scheduledAt: week3 },
        { ...m("w3-b", 3), scheduledAt: week3 },
      ],
      now,
    );
    expect(slate.map((x) => x.id)).toEqual(["w3-a", "w3-b"]);
    expect(title).toBe("This week · Week 3");
  });

  it("keeps a series that went live tonight in tonight's slate", () => {
    const now = new Date("2026-11-21T23:30:00Z").getTime();
    const tonight = new Date("2026-11-21T22:00:00Z");
    const { slate, title } = focusSlate(
      "REGULAR_SEASON",
      [
        { ...m("live", 3, "LIVE"), scheduledAt: tonight },
        { ...m("later", 4), scheduledAt: new Date("2026-11-28T22:00:00Z") },
      ],
      now,
    );
    expect(slate.map((x) => x.id)).toEqual(["live"]);
    expect(title).toBe("This week · Week 3");
  });

  it("takes every open bracket match during playoffs, whatever the week", () => {
    const { slate, title } = focusSlate("PLAYOFFS", [
      m("r1", 9, "COMPLETED", "PLAYOFF"),
      m("r2", 9, "SCHEDULED", "PLAYOFF"),
      m("f", 10, "SCHEDULED", "FINAL"),
      m("reg", 5, "SCHEDULED", "REGULAR"),
      m("tb", 8, "SCHEDULED", "TIEBREAKER"),
    ]);
    expect(slate.map((x) => x.id)).toEqual(["r2", "f"]);
    expect(title).toBe("The round in progress");
  });

  it("calls a bracket round next until one of its series starts", () => {
    const now = new Date("2026-12-27T12:00:00Z").getTime();
    const later = new Date("2027-01-02T22:00:00Z");
    const semis = (first: Partial<{ status: string; scheduledAt: Date }>) =>
      focusSlate(
        "PLAYOFFS",
        [
          { ...m("qf", 6, "COMPLETED", "PLAYOFF"), scheduledAt: new Date("2026-12-19T22:00:00Z") },
          { ...m("sf1", 7, "SCHEDULED", "PLAYOFF"), scheduledAt: later, ...first },
          { ...m("sf2", 7, "SCHEDULED", "PLAYOFF"), scheduledAt: later },
          { ...m("gf", 8, "SCHEDULED", "FINAL"), scheduledAt: null },
        ],
        now,
      ).title;
    expect(semis({})).toBe("Next round");
    // Kicked off without a game recorded yet, live, or one series done.
    expect(semis({ scheduledAt: new Date(now - 60_000) })).toBe("The round in progress");
    expect(semis({ status: "LIVE" })).toBe("The round in progress");
    expect(semis({ status: "COMPLETED" })).toBe("The round in progress");
  });

  it("is empty once every regular fixture is played", () => {
    const { slate } = focusSlate("REGULAR_SEASON", [
      m("a", 1, "COMPLETED"),
      m("b", 2, "COMPLETED"),
    ]);
    expect(slate).toEqual([]);
  });

  it("shows the next tiebreaker week after regular-season results are complete", () => {
    const { slate, title } = focusSlate("REGULAR_SEASON", [
      m("regular", 5, "COMPLETED"),
      m("tb-done", 6, "COMPLETED", "TIEBREAKER"),
      m("tb-live", 6, "LIVE", "TIEBREAKER"),
      m("tb-later", 7, "SCHEDULED", "TIEBREAKER"),
    ]);
    expect(slate.map((match) => match.id)).toEqual(["tb-live"]);
    expect(title).toBe("Tiebreaker week · Week 6");
  });

  // The dedupe contract: whatever the slate holds, the "coming up" list is the
  // rest — so the two bands can never show the same fixture twice.
  it("partitions the open matches with nothing counted twice", () => {
    const all = [m("a", 1, "COMPLETED"), m("b", 2), m("c", 2), m("d", 3)];
    const { slate } = focusSlate("REGULAR_SEASON", all);
    const slateIds = new Set(slate.map((x) => x.id));
    const later = all.filter(
      (x) => x.status !== "COMPLETED" && !slateIds.has(x.id),
    );
    expect(later.map((x) => x.id)).toEqual(["d"]);
    expect(slate.some((s) => later.some((l) => l.id === s.id))).toBe(false);
  });
});

describe("byKickoff ties", async () => {
  const { byKickoff } = await import("./schedule");
  // One createMany gives every fixture the same createdAt, so without the id
  // a week's unscheduled (or same-time) fixtures had no stable order.
  it("breaks a full tie by id", () => {
    const at = new Date("2026-08-15T21:00:00Z");
    const made = new Date("2026-08-01T00:00:00Z");
    const a = { id: "m-b", scheduledAt: at, week: 1, createdAt: made };
    const b = { id: "m-a", scheduledAt: at, week: 1, createdAt: made };
    expect([a, b].sort(byKickoff).map((m) => m.id)).toEqual(["m-a", "m-b"]);
    expect([b, a].sort(byKickoff).map((m) => m.id)).toEqual(["m-a", "m-b"]);
  });

  it("still orders by kickoff first", () => {
    const made = new Date("2026-08-01T00:00:00Z");
    const later = { id: "a", scheduledAt: new Date("2026-08-16T21:00:00Z"), week: 1, createdAt: made };
    const sooner = { id: "z", scheduledAt: new Date("2026-08-15T21:00:00Z"), week: 1, createdAt: made };
    expect([later, sooner].sort(byKickoff).map((m) => m.id)).toEqual(["z", "a"]);
  });
});

describe("seriesStalled and isRelevantOpenMatch", () => {
  const now = new Date("2026-11-20T20:00:00Z").getTime();
  const windowMs = AUTO_SYNC.WINDOW_HOURS * 3600_000;
  const at = (ms: number) => new Date(ms);
  const row = (status: string, scheduledAt: Date | null) => ({
    id: "m",
    week: 2,
    phase: "REGULAR",
    status,
    scheduledAt,
  });

  it("calls a LIVE series stalled only once its kickoff is past the result window", () => {
    expect(seriesStalled(row("LIVE", at(now - windowMs)), now)).toBe(false);
    expect(seriesStalled(row("LIVE", at(now - windowMs - 1)), now)).toBe(true);
    expect(seriesStalled(row("LIVE", at(now - 3600_000)), now)).toBe(false);
  });

  it("never calls an unplayed, finished or untimed series stalled", () => {
    const old = at(now - 7 * 86_400_000);
    expect(seriesStalled(row("SCHEDULED", old), now)).toBe(false);
    expect(seriesStalled(row("COMPLETED", old), now)).toBe(false);
    expect(seriesStalled(row("LIVE", null), now)).toBe(false);
  });

  it("treats a stalled series as results debt, like an unplayed one", () => {
    const old = at(now - windowMs - 1);
    expect(isRelevantOpenMatch(row("LIVE", old), now)).toBe(false);
    expect(isRelevantOpenMatch(row("SCHEDULED", old), now)).toBe(false);
    expect(isRelevantOpenMatch(row("LIVE", at(now - 3600_000)), now)).toBe(true);
    expect(isRelevantOpenMatch(row("LIVE", null), now)).toBe(true);
    expect(isRelevantOpenMatch(row("SCHEDULED", null), now)).toBe(true);
    expect(isRelevantOpenMatch(row("COMPLETED", at(now)), now)).toBe(false);
  });
});
