import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Hidden cells drop out of a fixed-layout table. Hide their columns too,
 * or, when a divider still spans the full grid, size the unused trailing
 * tracks explicitly. WebKit treats width: 0 as flexible and can reduce
 * names to a single character. StandingsTable has its own rendered test.
 */
const TABLE_SOURCES = [
  "src/components/hero-meta-table.tsx",
  "src/app/inhouse/ladder-search.tsx",
];
// Each table uses one series of breakpoints: viewport or container.
const BREAKPOINTS = ["", "sm", "md", "lg", "xl", "@xl", "@2xl", "@4xl", "@6xl"] as const;

type Table = { cols: string[]; headers: string[]; firstRow: string[] };

function tablesIn(source: string): Table[] {
  const tables: Table[] = [];
  for (const group of source.matchAll(/<colgroup>([\s\S]*?)<\/colgroup>/g)) {
    const cols = [...group[1].matchAll(/<col\b([^>]*?)\/>/g)].map(
      (m) => /className="([^"]*)"/.exec(m[1])?.[1] ?? "",
    );
    const after = source.slice(group.index! + group[0].length);
    const head = /<thead\b[^>]*>([\s\S]*?)<\/thead>/.exec(after)?.[1] ?? "";
    const headers = [...head.matchAll(/<(?:th|SortHeader)\b([^>]*)>/g)].map(
      (m) => m[1],
    );
    const body = /<tbody\b[\s\S]*?<tr\b[\s\S]*?>([\s\S]*?)<\/tr>/.exec(after)?.[1] ?? "";
    const firstRow = [...body.matchAll(/<t[dh]\b([^>]*)>/g)].map((m) => m[1]);
    tables.push({ cols, headers, firstRow });
  }
  return tables;
}

/** Whether a cell with these attributes is shown at breakpoint `at`. */
function shownAt(attrs: string, at: number, role: "cell" | "column" = "cell"): boolean {
  if (!/(^|[\s"(])hidden(\s|")/.test(attrs)) return true;
  return BREAKPOINTS.slice(1, at + 1).some((bp) =>
    new RegExp(`(^|\\s)${bp}:table-${role}(\\s|"|$)`).test(attrs),
  );
}

/** The width class a <col> resolves to at breakpoint `at` ("auto" if none). */
function widthAt(classes: string, at: number): string {
  let width = "auto";
  for (const token of classes.split(/\s+/)) {
    const m = /^(?:([^:]+):)?w-(.+)$/.exec(token);
    if (!m) continue;
    const index = BREAKPOINTS.indexOf((m[1] ?? "") as (typeof BREAKPOINTS)[number]);
    if (index >= 0 && index <= at) width = m[2];
  }
  return width;
}

describe("fixed-layout tables put every visible cell on a sized <col>", () => {
  for (const file of TABLE_SOURCES) {
    const tables = tablesIn(readFileSync(file, "utf8"));

    it(`${file}: finds its tables`, () => {
      expect(tables.length).toBeGreaterThan(0);
      for (const table of tables) {
        expect(table.headers).toHaveLength(table.cols.length);
        expect(table.firstRow).toHaveLength(table.cols.length);
      }
    });

    tables.forEach((table, n) => {
      it(`${file}: table ${n + 1} at every breakpoint`, () => {
        BREAKPOINTS.forEach((bp, at) => {
          const shown = table.headers.filter((attrs) => shownAt(attrs, at));
          const rowShown = table.firstRow.filter((attrs) => shownAt(attrs, at));
          const where = `${bp || "base"}`;
          expect(rowShown.length, `${where}: body cells vs headers`).toBe(shown.length);
          const tracks = table.cols.filter((col) => shownAt(col, at, "column"));
          expect(tracks.length, `${where}: enough visible tracks`).toBeGreaterThanOrEqual(shown.length);
          tracks.forEach((col, i) => {
            const width = widthAt(col, at);
            if (i < shown.length) {
              expect(["px", "0"], `${where}: col ${i + 1} holds a visible cell`).not.toContain(width);
            } else {
              expect(width, `${where}: col ${i + 1} is empty`).toBe("px");
            }
          });
        });
      });
    });
  }
});
