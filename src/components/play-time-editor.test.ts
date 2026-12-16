import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { addTimeException, applyHours, evening, nextPlayRange, reviewHours, weekend, workdays } from "@/lib/play-time-edits";
import type { PlayTimes } from "@/lib/play-time-types";
import { PlayTimeEditor } from "./play-time-editor";

function blank(): PlayTimes {
  return { zone: "Australia/Lord_Howe", week: Array.from({ length: 7 }, () => []), exceptions: [] };
}
function render(value: PlayTimes) {
  return renderToStaticMarkup(createElement(PlayTimeEditor, { value, onChange: () => {}, today: "2028-02-29" }));
}

describe("weekly play time editor", () => {
  it("keeps a saved zone selected on first render and always offers explicit zone detection", () => {
    const html = render(blank());
    expect(html).toContain('value="Australia/Lord_Howe" selected=""');
    expect(html).toContain('data-time-detect=""');
    expect(html).toContain("daylight saving");
    expect(html).toContain('value="2028-02-29"');
    expect(html.match(/data-time-day=/g)).toHaveLength(7);
    expect(html.match(/data-time-add=/g)).toHaveLength(7);
    expect(html).not.toContain('type="submit"');
    expect(html).not.toContain("<form");
  });

  it("applies presets to empty days and handles Sunday's zero index without sharing mutable ranges", () => {
    const original = blank().week;
    original[1] = [{ start: 0, end: 120 }];
    const usual = applyHours(original, workdays, [evening], true);
    const all = applyHours(usual, weekend, [evening], true);
    expect(usual[0]).toEqual([]);
    expect(usual[1]).toEqual([{ start: 0, end: 120 }]);
    expect(usual[2]).toEqual([{ start: 1080, end: 1320 }]);
    expect(all[0]).toEqual([evening]);
    expect(all[6]).toEqual([evening]);
    expect(original[6]).toEqual([]);
    const copy = applyHours(all, [0, 6], all[1]);
    copy[0][0].end = 300;
    expect(copy[6][0].end).toBe(120);
    expect(original[1][0].end).toBe(120);
    expect(all[0]).toEqual([evening]);
  });

  it("suggests only unoccupied half-hours and respects the four-window cap", () => {
    expect(nextPlayRange([])).toEqual(evening);
    expect(nextPlayRange([evening])).toEqual({ start: 1320, end: 1440 });
    expect(nextPlayRange([{ start: 0, end: 30 }, { start: 60, end: 1440 }])).toEqual({ start: 30, end: 60 });
    expect(nextPlayRange([{ start: 0, end: 1440 }])).toBeNull();
    expect(nextPlayRange([0, 60, 120, 180].map(start => ({ start, end: start + 30 })))).toBeNull();
  });

  it("bounds each select by adjacent ranges and leaves a full day removable", () => {
    const value = blank();
    value.week[0] = [{ start: 0, end: 720 }, { start: 720, end: 1440 }];
    const html = render(value).split('data-time-day="0"')[1];
    expect(html).toContain('aria-label="Sunday start 1"');
    expect(html).toContain('value="1440" selected="">24:00');
    expect(html.split('data-time-end="0"')[1].split("</select>")[0]).not.toContain('value="750"');
    expect(html.split('data-time-start="1"')[1].split("</select>")[0]).not.toContain('value="690"');
    expect(html).not.toContain("data-time-add=");
    expect(html).toContain('data-time-remove="1"');
    expect(html).toContain('data-time-copy=""');
  });
});

describe("specific date edits", () => {
  it("makes a distinct copy of the recurring weekday and keeps dates sorted", () => {
    const value = blank();
    value.week[0] = [{ start: 60, end: 180 }];
    value.exceptions.push({ date: "2028-03-01", ranges: [] });
    const result = addTimeException(value, "2028-02-27", true);
    expect(result.exceptions?.[0]).toEqual({ date: "2028-02-27", ranges: value.week[0] });
    expect(result.exceptions?.[0].ranges[0]).not.toBe(value.week[0][0]);
    expect(value.exceptions).toHaveLength(1);
    expect(addTimeException(value, "2028-02-29", true).exceptions?.[0].ranges).toEqual([evening]);
    expect(addTimeException(value, "2028-02-27", false).exceptions?.[0].ranges).toEqual([]);
  });

  it("allows cleanup of elapsed dates without counting today as past", () => {
    const value = blank();
    value.exceptions = ["2028-02-28", "2028-02-29", "2028-03-01"].map(date => ({ date, ranges: [] }));
    const html = render(value);
    expect(html).toContain('min="2028-02-29"');
    expect(html).toContain("Remove past dates (1)");
  });

  it("rejects impossible, duplicate and excess entries, keeps a day off visible and reversible", () => {
    const value = blank();
    value.exceptions = [{ date: "2028-02-29", ranges: [] }];
    for (const date of ["", "1999-01-01", "2027-02-29", "2028-02-29", "2101-01-01"]) {
      expect(addTimeException(value, date, true).error).toBeTruthy();
    }
    const html = render(value);
    expect(html).toContain('data-time-exception="2028-02-29"');
    expect(html).toContain("Day off");
    expect(html).toContain('aria-label="Restore usual hours for 2028-02-29"');
    value.exceptions = Array.from({ length: 60 }, (_, i) => ({ date: String(2000 + i) + "-01-01", ranges: [] }));
    expect(addTimeException(value, "2099-01-01", true).error).toBeTruthy();
    expect(render(value)).not.toContain("data-time-date=");
  });
});

describe("recovering concurrent schedule edits", () => {
  it("combines independent days and keeps clearing a date distinct from taking it off", () => {
    const draft = blank(), latest = blank(), original = blank();
    original.exceptions = [{ date: "2030-02-01", ranges: [] }];
    draft.week[1] = [evening];
    latest.week[2] = [evening];
    latest.exceptions = [...original.exceptions, { date: "2030-02-02", ranges: [] }];
    const { merged, differences } = reviewHours(original, draft, latest);
    expect(merged?.week.slice(1, 3)).toEqual([[evening], [evening]]);
    expect(merged?.exceptions).toEqual([{ date: "2030-02-02", ranges: [] }]);
    expect(differences).toContainEqual(["2030-02-01", "Usual hours", "Unavailable"]);
    expect(differences).toContainEqual(["Monday", "18:00–22:00", "Unavailable"]);
    expect(original.week[1]).toEqual([]);
  });

  it("leaves same-day collisions, zone changes and over-limit merges to the player", () => {
    const draft = blank(), latest = blank();
    draft.week[3] = [evening];
    latest.week[3] = [{ start: 0, end: 1440 }];
    expect(reviewHours(null, draft, latest).merged).toBeNull();
    expect(reviewHours(blank(), draft, { ...blank(), zone: "UTC" }).merged).toBeNull();
    latest.week = blank().week;
    latest.exceptions = Array.from({ length: 60 }, (_, i) => ({ date: String(2030 + i) + "-01-01", ranges: [] }));
    draft.exceptions = [{ date: "2099-01-01", ranges: [] }];
    expect(reviewHours(blank(), draft, latest).merged).toBeNull();
  });
});
