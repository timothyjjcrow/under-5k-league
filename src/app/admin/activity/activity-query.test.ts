import { describe, expect, it } from "vitest";
import {
  activityFilters, activityHref, activityProblem, activityTitle, activityWhere,
} from "./activity-query";

const cursor = { id: "entry-2", createdAt: new Date("2026-12-12T17:00:00Z") };

describe("admin activity log", () => {
  it("whitelists and bounds search fields, preserving a blank log view", () => {
    const filters = activityFilters({ q: " ".repeat(5) + "x".repeat(150), topic: "unknown", action: ["a", "b"] });
    expect(filters.q).toHaveLength(100);
    expect(filters.topic).toBe("");
    expect(filters.action).toBe("");
    expect(activityWhere(activityFilters({}), null)).toEqual({});
  });

  it("combines the draft shortcut, summary, actor, key and stable older cursor", () => {
    const filters = activityFilters({
      q: " Pause draft ", season: "global", topic: "draft", actor: "Dana", before: cursor.id,
    });
    expect(activityWhere(filters, cursor)).toMatchObject({
      seasonId: null, actorName: { contains: "Dana" },
      AND: [
        { action: { in: expect.arrayContaining(["pauseDraft", "resumeDraft", "voidCurrentLot"]) } },
        { OR: [
          { summary: { contains: "Pause draft" } }, { actorName: { contains: "Pause draft" } },
          { action: { contains: "Pausedraft" } },
        ] },
        { OR: [
          { createdAt: { lt: cursor.createdAt } },
          { createdAt: cursor.createdAt, id: { lt: cursor.id } },
        ] },
      ],
    });
  });

  it("uses greater-than on both stable keys for the page immediately above this one", () => {
    const filters = activityFilters({ after: cursor.id, from: "2026-12-12", to: "2026-12-12" });
    expect(activityWhere(filters, cursor)).toMatchObject({
      createdAt: { gte: new Date("2026-12-12"), lt: new Date("2026-12-13") },
      AND: [{ OR: [
        { createdAt: { gt: cursor.createdAt } },
        { createdAt: cursor.createdAt, id: { gt: cursor.id } },
      ] }],
    });
  });

  it("retains search criteria across pages and resets a stale cursor on a new topic", () => {
    const filters = activityFilters({ q: "A & B", topic: "draft", before: "old" });
    expect(activityHref(filters, { after: "new" })).toBe("/admin/activity?q=A+%26+B&topic=draft&after=new");
    expect(activityHref(filters, { topic: "stops" })).toBe("/admin/activity?q=A+%26+B&topic=stops");
    expect(activityHref(activityFilters({}))).toBe("/admin/activity");
  });

  it("includes cleared nights but excludes ordinary schedule posts from stops", () => {
    const filters = activityFilters({ topic: "stops" });
    expect(activityWhere(filters, null)).toMatchObject({ AND: [{ OR: [
      { action: { in: expect.not.arrayContaining(["setDraftNight"]) } },
      { action: "setDraftNight", summary: { startsWith: "Cleared the scheduled draft night" } },
    ] }] });
  });

  it("flags invalid or backwards UTC bounds before querying", () => {
    expect(activityProblem(activityFilters({ from: "2026-02-29" }))).toMatch(/valid UTC/);
    expect(activityProblem(activityFilters({ from: "2026-08-16", to: "2026-08-15" }))).toMatch(/before/);
    expect(activityProblem(activityFilters({ from: "2026-08-16", to: "2026-08-16" }))).toBeNull();
  });

  it("renders readable headings while preserving keys for further filtering", () => {
    expect(activityTitle("pauseDraft")).toBe("Pause draft");
    expect(activityTitle("setRegistrationMmr")).toBe("Set registration MMR");
    expect(activityTitle("discardWaitingDiscordPosts")).toBe("Discard waiting Discord posts");
  });
});
