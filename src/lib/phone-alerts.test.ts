import { describe, expect, it } from "vitest";
import { matchAlertText, matchMoments, phoneKind, phoneLabel } from "./phone-alerts";

const HOUR = 3_600_000;
const KICKOFF = Date.UTC(2026, 11, 28, 20);
const match = { id: "m", scheduledAt: new Date(KICKOFF) };

describe("matchMoments", () => {
  const at = (since: number, now: number) => {
    const { due, next } = matchMoments([match], since, now);
    return { due: due.map((d) => d.moment), next };
  };
  it("is due a day before, an hour before and at kickoff, once each", () => {
    expect(at(KICKOFF - 25 * HOUR, KICKOFF - 24.5 * HOUR)).toEqual({ due: [], next: KICKOFF - 24 * HOUR });
    expect(at(KICKOFF - 24 * HOUR - 1, KICKOFF - 24 * HOUR)).toEqual({ due: ["checkin"], next: KICKOFF - HOUR });
    // The pass that sent it stamped that moment, so the next one starts after.
    expect(at(KICKOFF - 24 * HOUR, KICKOFF - 24 * HOUR + 60_000)).toEqual({ due: [], next: KICKOFF - HOUR });
    expect(at(KICKOFF - HOUR - 1, KICKOFF - HOUR + 1)).toEqual({ due: ["kickoff"], next: KICKOFF });
    expect(at(KICKOFF - 1, KICKOFF)).toEqual({ due: ["start"], next: null });
  });
  it("ignores moments nobody asked for, and a series with no time", () => {
    expect(matchMoments([match], 0, KICKOFF - 2 * HOUR, (m) => m === "start"))
      .toEqual({ due: [], next: KICKOFF });
    expect(matchMoments([{ scheduledAt: null }], 0, KICKOFF)).toEqual({ due: [], next: null });
  });
});

describe("matchAlertText", () => {
  const text = (moment: "checkin" | "kickoff", answer: string | null, msToKickoff = HOUR) =>
    matchAlertText({ moment, answer, msToKickoff, pairing: "A vs B" });
  it("asks for a check-in only until it's answered", () => {
    expect(text("checkin", null)?.body).toMatch(/Tap to check in/);
    expect(text("checkin", "IN")).toBeNull();
    expect(text("checkin", "OUT")).toBeNull();
  });
  it("tells players who are in that kickoff is near, and never one who is out", () => {
    expect(text("kickoff", "IN")).toEqual({ title: "Your series starts in an hour", body: "A vs B" });
    expect(text("kickoff", null)?.body).toBe("A vs B. You haven't checked in yet.");
    expect(text("kickoff", "OUT")).toBeNull();
    expect(text("kickoff", "IN", 42 * 60_000)?.title).toBe("Your series starts soon");
  });
});

describe("phoneKind", () => {
  const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1";
  const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15";
  const ANDROID = "Mozilla/5.0 (Linux; Android 10; K) Chrome/140 Mobile Safari/537.36";
  const kind = (userAgent: string, over = {}) =>
    phoneKind({ userAgent, maxTouchPoints: 5, standalone: false, hasPush: true, ...over });
  it("sends an iPhone or iPad to its Home Screen first", () => {
    expect(kind(IPHONE)).toBe("iphone-browser");
    expect(kind(MAC)).toBe("iphone-browser");
    expect(kind(IPHONE, { standalone: true })).toBe("ready");
    expect(kind(IPHONE, { standalone: true, hasPush: false })).toBe("unsupported");
  });
  it("is ready on Android and leaves computers to their phones", () => {
    expect(kind(ANDROID)).toBe("ready");
    expect(kind(ANDROID, { hasPush: false })).toBe("unsupported");
    expect(kind(MAC, { maxTouchPoints: 0 })).toBe("computer");
  });
  it("names the phone by what it is", () => {
    expect([phoneLabel(IPHONE), phoneLabel(MAC), phoneLabel(ANDROID)]).toEqual(["iPhone", "iPad", "Android phone"]);
  });
});
