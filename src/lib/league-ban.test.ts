import { describe, expect, it } from "vitest";
import {
  leagueBanCovers,
  leagueBanEndsAt,
  leagueBanLogSummary,
  leagueBanRefusal,
  leagueBanSavedMessage,
  parseLeagueBanForm,
} from "./league-ban";

const NOW = Date.UTC(2027, 0, 1, 12);
const ban = { endsAt: null, seasonId: null, liftedAt: null };
const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
};

describe("leagueBanCovers", () => {
  it("covers every season while permanent or unexpired", () => {
    expect(leagueBanCovers(ban, "s1", NOW)).toBe(true);
    expect(leagueBanCovers(ban, null, NOW)).toBe(true);
    const six = { ...ban, endsAt: leagueBanEndsAt("6m", NOW) };
    expect(six.endsAt).toEqual(new Date(Date.UTC(2027, 6, 1, 12)));
    expect(leagueBanCovers(six, "s2", NOW)).toBe(true);
    expect(leagueBanCovers(six, "s2", six.endsAt!.getTime())).toBe(false);
  });
  it("covers only its own season when it is a season's", () => {
    const season = { ...ban, seasonId: "s1" };
    expect(leagueBanCovers(season, "s1", NOW)).toBe(true);
    expect(leagueBanCovers(season, "s2", NOW)).toBe(false);
    expect(leagueBanCovers(season, null, NOW)).toBe(false);
  });
  it("covers nothing once lifted", () => {
    expect(leagueBanCovers({ ...ban, liftedAt: new Date(NOW) }, "s1", NOW)).toBe(false);
  });
});

describe("parseLeagueBanForm", () => {
  it("needs a player, a known length and a reason", () => {
    expect(parseLeagueBanForm(form({ length: "6m", reason: "x" }))).toMatchObject({ ok: false });
    expect(parseLeagueBanForm(form({ userId: "u", length: "9y", reason: "x" }))).toMatchObject({
      ok: false,
    });
    expect(parseLeagueBanForm(form({ userId: "u", length: "6m", reason: "  " }))).toMatchObject({
      ok: false,
    });
  });
  it("bans from inhouses only when asked", () => {
    const fields = { userId: "u", length: "permanent", reason: " Abuse " };
    expect(parseLeagueBanForm(form(fields))).toEqual({
      ok: true,
      input: { userId: "u", length: "permanent", reason: "Abuse", inhouse: null },
    });
    expect(parseLeagueBanForm(form({ ...fields, inhouse: "permanent" }))).toMatchObject({
      input: { inhouse: "permanent" },
    });
  });
});

describe("the words", () => {
  it("say how long, why and what it undid", () => {
    expect(leagueBanRefusal({ endsAt: null, seasonId: "s1", reason: "Abuse" })).toBe(
      "You're banned from the league for this season. Reason: Abuse",
    );
    const saved = {
      name: "Zed",
      endsAt: null,
      seasonId: null,
      teamName: "Foxes",
      signupRemoved: true,
      bookings: 1,
    };
    expect(leagueBanSavedMessage(saved)).toBe(
      "Zed is banned from the league permanently. They're off Foxes, which now has an open seat. 1 standin booking cancelled, and each captain is told.",
    );
    expect(leagueBanLogSummary({ ...saved, reason: "Abuse" })).toContain(
      "Banned Zed from the league permanently: Abuse",
    );
  });
});
