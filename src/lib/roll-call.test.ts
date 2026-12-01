import { describe, expect, it } from "vitest";
import {
  buildRollCallView,
  captainsInLine,
  captainsNotInMessage,
  draftSeatCount,
  draftSpotsLine,
  parseMatchNight,
  rollCallCannotOpen,
  rollCallCountLine,
  rollCallDraftLine,
  rollCallLive,
  rollCallPhase,
  sameMatchNight,
} from "./roll-call";

const LA = "America/Los_Angeles";
const BERLIN = "Europe/Berlin";

describe("parseMatchNight", () => {
  it("reads the shape every page prints, in both leagues", () => {
    expect(parseMatchNight("Saturdays at 2:00 PM Pacific time", LA, "en-US")).toEqual({
      day: 6,
      minute: 14 * 60,
    });
    expect(parseMatchNight("Wednesdays at 20:00 Berlin time", BERLIN, "en-GB")).toEqual({
      day: 3,
      minute: 20 * 60,
    });
  });

  it("reads the ways an admin types the night", () => {
    for (const text of [
      "Saturday 2pm PT",
      "Sat 2:00 p.m.",
      "Every Saturday at 2 PM PST",
      "saturdays, 2:00pm pacific.",
      "Saturday 14:00",
      "Saturday at 2 PM Pacific Daylight Time",
    ]) {
      expect(parseMatchNight(text, LA, "en-US"), text).toEqual({ day: 6, minute: 840 });
    }
    expect(parseMatchNight("Sun 8:30 PM CET", BERLIN, "en-GB")).toEqual({
      day: 0,
      minute: 20 * 60 + 30,
    });
    expect(parseMatchNight("Thursdays 12 AM", LA, "en-US")).toEqual({ day: 4, minute: 0 });
    expect(parseMatchNight("Thursdays 12 PM", LA, "en-US")).toEqual({ day: 4, minute: 720 });
  });

  it("gives up rather than guess", () => {
    for (const text of [
      // Another zone: converting it as Pacific would be three hours out.
      "Saturdays at 2 PM EST",
      "Saturdays at 2 PM Pacific, 5 PM Eastern",
      "Saturdays and Sundays at 2 PM",
      "Saturday or Sunday 2 PM",
      // A 12-hour clock without AM or PM.
      "Saturdays at 2:00",
      "Saturday 2",
      "Saturdays",
      "2 PM",
      "Match night to be announced",
      "Saturday 13 PM",
      "Saturday 2:75 PM",
      "",
    ]) {
      expect(parseMatchNight(text, LA, "en-US"), text).toBeNull();
    }
    expect(parseMatchNight(null, LA, "en-US")).toBeNull();
    // Berlin isn't the US league's zone.
    expect(parseMatchNight("Wednesdays at 20:00 Berlin time", LA, "en-US")).toBeNull();
  });

  it("reads a 24-hour time without AM or PM only where it can't be misread", () => {
    expect(parseMatchNight("Wednesdays 8:00", BERLIN, "en-GB")).toEqual({ day: 3, minute: 480 });
    expect(parseMatchNight("Wednesdays 08:00", LA, "en-US")).toEqual({ day: 3, minute: 480 });
    expect(parseMatchNight("Wednesdays 8:00", LA, "en-US")).toBeNull();
    expect(parseMatchNight("Wednesdays 20", BERLIN, "en-GB")).toBeNull();
  });
});

describe("sameMatchNight", () => {
  it("matches a reworded night and refuses a moved one", () => {
    expect(
      sameMatchNight("Saturdays at 2:00 PM Pacific time", "Saturday 2pm PT", LA, "en-US"),
    ).toBe(true);
    expect(
      sameMatchNight("Saturdays at 2:00 PM Pacific time", "Saturdays at 3:00 PM Pacific time", LA, "en-US"),
    ).toBe(false);
    expect(
      sameMatchNight("Saturdays at 2:00 PM Pacific time", "Sundays at 2:00 PM Pacific time", LA, "en-US"),
    ).toBe(false);
  });

  it("compares words when either side can't be read", () => {
    expect(sameMatchNight("Weekends, time TBD", "weekends,  time TBD ", LA, "en-US")).toBe(true);
    expect(sameMatchNight("Weekends, time TBD", "Saturdays at 2 PM", LA, "en-US")).toBe(false);
  });
});

describe("rollCallLive and rollCallCannotOpen", () => {
  const open = new Date("2026-10-20T12:00:00Z");
  const night = "Saturdays at 2:00 PM Pacific time";

  it("runs only during signups and the draft", () => {
    expect(rollCallPhase("SIGNUPS")).toBe(true);
    expect(rollCallPhase("DRAFT")).toBe(true);
    for (const status of ["REGULAR_SEASON", "PLAYOFFS", "COMPLETE"]) {
      expect(rollCallPhase(status)).toBe(false);
      expect(rollCallLive({ status, openedAt: open, night, pollDecidesNight: false })).toBe(false);
      expect(rollCallCannotOpen({ status, night, pollDecidesNight: false })).toMatch(/signups and the draft/);
    }
  });

  it("is up only once opened, with a settled night", () => {
    const base = { status: "SIGNUPS", openedAt: open, night, pollDecidesNight: false };
    expect(rollCallLive(base)).toBe(true);
    expect(rollCallLive({ ...base, openedAt: null })).toBe(false);
    expect(rollCallLive({ ...base, night: null })).toBe(false);
    expect(rollCallLive({ ...base, pollDecidesNight: true })).toBe(false);
  });

  it("names what to fix before it can open", () => {
    expect(rollCallCannotOpen({ status: "SIGNUPS", night, pollDecidesNight: false })).toBeNull();
    expect(rollCallCannotOpen({ status: "SIGNUPS", night, pollDecidesNight: true })).toMatch(/poll/);
    expect(rollCallCannotOpen({ status: "DRAFT", night: null, pollDecidesNight: false })).toMatch(
      /Settings on the Season tab/,
    );
  });
});

describe("buildRollCallView", () => {
  const night = "Saturdays at 2:00 PM Pacific time";
  const players = [
    { id: "u-zed", name: "zed", avatar: null },
    { id: "u-amy", name: "Amy", avatar: null },
    { id: "u-bo", name: "bo", avatar: "https://avatars.example/bo.jpg" },
    { id: "u-cy", name: "Cy", avatar: null },
  ];
  const at = new Date("2026-10-20T18:00:00Z");
  const view = (
    viewerId: string | null,
    answers: { userId: string; matchNight: string; answeredAt: Date }[],
    status = "SIGNUPS",
  ) =>
    buildRollCallView({
      seasonName: "Season 2",
      status,
      night,
      timeZone: LA,
      locale: "en-US",
      nowMs: at.getTime(),
      clockAt: at.getTime(),
      players,
      answers,
      viewerId,
      line: null,
    });

  it("splits the list into in and still to answer, each by name", () => {
    const v = view(null, [
      { userId: "u-zed", matchNight: night, answeredAt: at },
      { userId: "u-bo", matchNight: night, answeredAt: at },
    ]);
    expect(v.locked.map((p) => p.name)).toEqual(["bo", "zed"]);
    expect(v.waiting.map((p) => p.name)).toEqual(["Amy", "Cy"]);
    expect(v.viewer).toBe("signed-out");
    expect(v.slot).toMatchObject({ day: 6, minute: 840, key: "6@840" });
    expect(v.slot?.label).toBe("Saturdays at 2:00 PM Pacific time");
  });

  it("asks again when the night moved since the answer", () => {
    const v = view("u-amy", [
      { userId: "u-amy", matchNight: "Sundays at 2:00 PM Pacific time", answeredAt: at },
    ]);
    expect(v.viewer).toBe("renew");
    expect(v.locked).toEqual([]);
    expect(v.answeredAtMs).toBeNull();
  });

  it("counts an answer only while its player is on the list", () => {
    const v = view("u-gone", [
      { userId: "u-gone", matchNight: night, answeredAt: at },
      { userId: "u-cy", matchNight: night, answeredAt: at },
    ]);
    expect(v.viewer).toBe("not-listed");
    expect(v.locked.map((p) => p.id)).toEqual(["u-cy"]);
    expect(v.locked.length + v.waiting.length).toBe(players.length);
  });

  it("says where the viewer stands", () => {
    const answers = [{ userId: "u-cy", matchNight: "Saturday 2pm PT", answeredAt: at }];
    expect(view("u-cy", answers)).toMatchObject({ viewer: "in", answeredAtMs: at.getTime() });
    expect(view("u-amy", answers).viewer).toBe("owed");
    expect(view("u-amy", answers).signupsOpen).toBe(true);
    expect(view("u-amy", answers, "DRAFT").signupsOpen).toBe(false);
  });

  it("sorts names the way people read them", () => {
    const v = buildRollCallView({
      seasonName: "Season 2",
      status: "SIGNUPS",
      night,
      timeZone: LA,
      locale: "en-US",
      nowMs: 0,
      clockAt: 0,
      players: ["Player 10", "player 2", "Player 1", "Ärger"].map((name, i) => ({
        id: `u-${i}`,
        name,
        avatar: null,
      })),
      answers: [],
      viewerId: null,
      line: null,
    });
    expect(v.waiting.map((p) => p.name)).toEqual(["Ärger", "Player 1", "player 2", "Player 10"]);
  });

  it("prints a night it can't read as typed, with no slot", () => {
    const v = buildRollCallView({
      seasonName: "Season 2",
      status: "SIGNUPS",
      night: "Weekends, time TBD",
      timeZone: LA,
      locale: "en-US",
      nowMs: 0,
      clockAt: 0,
      players,
      answers: [],
      viewerId: null,
      line: null,
    });
    expect(v.slot).toBeNull();
    expect(v.night).toBe("Weekends, time TBD");
  });
});

describe("rollCallCountLine", () => {
  it("reads against everyone expected", () => {
    expect(rollCallCountLine(41, 66)).toBe("41 of 66 players are in");
    expect(rollCallCountLine(0, 66)).toBe("0 of 66 players are in");
    expect(rollCallCountLine(66, 66)).toBe("All 66 players are in");
    expect(rollCallCountLine(1, 1)).toBe("The 1 player is in");
    expect(rollCallCountLine(0, 0)).toBe("No players signed up yet");
  });
});

describe("the draft line", () => {
  const night = "Saturdays at 21:00 Berlin time";
  const t = (minute: number) => new Date(Date.UTC(2026, 11, 1, 10, minute));
  const line = (
    answers: { userId: string; matchNight?: string; answeredAt: Date }[],
    over: Partial<Parameters<typeof rollCallDraftLine>[0]> = {},
  ) =>
    rollCallDraftLine({
      seats: 3,
      captainIds: ["cap-a", "cap-b"],
      playerIds: ["cap-a", "cap-b", "p1", "p2", "p3", "p4", "p5"],
      answers: answers.map((a) => ({ matchNight: night, ...a })),
      night,
      timeZone: BERLIN,
      locale: "en-GB",
      ...over,
    });

  it("has one seat per roster place a captain doesn't hold", () => {
    expect(draftSeatCount(8, 5)).toBe(32);
    expect(draftSeatCount(0, 5)).toBe(0);
    expect(draftSeatCount(4, 1)).toBe(0);
  });

  it("takes the first players to lock in, one per seat, and leaves the rest past the line", () => {
    const l = line([
      { userId: "p4", answeredAt: t(1) },
      { userId: "p2", answeredAt: t(2) },
      { userId: "p5", answeredAt: t(3) },
      { userId: "p1", answeredAt: t(4) },
    ]);
    expect(l.order).toEqual(["p4", "p2", "p5", "p1"]);
    expect(l.inDraft).toEqual(["p4", "p2", "p5"]);
    expect(l.past).toEqual(["p1"]);
  });

  it("never gives a captain a seat, but says which captains are still to lock in", () => {
    const l = line([
      { userId: "cap-b", answeredAt: t(0) },
      { userId: "p3", answeredAt: t(1) },
    ]);
    expect(l.order).toEqual(["p3"]);
    expect(l.captainsIn).toEqual(["cap-b"]);
    expect(l.captainsOut).toEqual(["cap-a"]);
  });

  it("breaks a same-millisecond tie by user id, the same way everywhere", () => {
    const l = line([
      { userId: "p3", answeredAt: t(5) },
      { userId: "p1", answeredAt: t(5) },
    ]);
    expect(l.order).toEqual(["p1", "p3"]);
  });

  it("skips an answer for an old night and anyone who isn't a signed-up player", () => {
    const l = line([
      { userId: "p1", matchNight: "Sundays at 20:00 Berlin time", answeredAt: t(0) },
      { userId: "standin", answeredAt: t(1) },
      { userId: "p2", matchNight: "Saturday 21:00", answeredAt: t(2) },
    ]);
    expect(l.order).toEqual(["p2"]);
  });

  it("counts nobody when there is no night to agree to", () => {
    const l = line([{ userId: "p1", answeredAt: t(0) }], { night: "" });
    expect(l.order).toEqual([]);
    expect(l.captainsOut).toEqual(["cap-a", "cap-b"]);
  });

  it("words the counts and the refusal", () => {
    expect(draftSpotsLine(7, 32)).toBe("7 of 32 draft spots taken");
    expect(draftSpotsLine(32, 32)).toBe("All 32 draft spots taken");
    expect(draftSpotsLine(35, 32)).toBe("All 32 draft spots taken, 3 more in line");
    expect(draftSpotsLine(0, 0)).toBe("No draft spots yet");
    expect(captainsInLine(2, 8)).toBe("Captains: 2 of 8 in");
    expect(captainsInLine(8, 8)).toBe("All 8 captains in");
    expect(captainsNotInMessage(["Horizon"])).toMatch(/: Horizon hasn't yet\./);
    expect(captainsNotInMessage(["Horizon", "Kouragg"])).toMatch(
      /: Horizon and Kouragg haven't yet\. They tap I'm in on Home, or close the roll call/,
    );
  });

  it("numbers the card's line and places the viewer in it", () => {
    const players = ["cap-a", "cap-b", "p1", "p2", "p3"].map((id) => ({
      id,
      name: id.toUpperCase(),
      avatar: null,
    }));
    const v = buildRollCallView({
      seasonName: "Season 1",
      status: "SIGNUPS",
      night,
      timeZone: BERLIN,
      locale: "en-GB",
      nowMs: 0,
      clockAt: 0,
      players,
      answers: [
        { userId: "p3", matchNight: night, answeredAt: t(1) },
        { userId: "cap-a", matchNight: night, answeredAt: t(2) },
        { userId: "p1", matchNight: night, answeredAt: t(3) },
      ],
      viewerId: "p1",
      line: { seats: 4, captainIds: ["cap-b", "cap-a"] },
    });
    expect(v.line?.order.map((p) => p.id)).toEqual(["p3", "p1"]);
    expect(v.line?.viewerPlace).toBe(2);
    expect(v.line?.viewerIsCaptain).toBe(false);
    expect(v.line?.captains).toEqual([
      { player: players[0], in: true },
      { player: players[1], in: false },
    ]);
    // The by-name lists still hold everyone, captains included.
    expect(v.locked.map((p) => p.id)).toEqual(["CAP-A", "P1", "P3"].map((n) => n.toLowerCase()));
  });
});
