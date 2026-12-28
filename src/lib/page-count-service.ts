// Counting page opens (page-counts.ts has the rules). One listener on Node's
// own HTTP server, so no page, middleware or browser script takes part: a
// view costs a few string checks in memory, and the totals are written every
// ten minutes, one small row per page opened that day.
//
// Each process keeps its own tally, and the writes add up, so a release's two
// processes both count. What a process hadn't written when it stopped (ten
// minutes at most) is lost, which doesn't change what the counts are for.

import diagnostics from "node:diagnostics_channel";
import type { IncomingMessage, ServerResponse } from "node:http";
import { LEAGUE_CONFIG } from "./league-config";
import { openedPage, pageTotals } from "./page-counts";
import { prisma } from "./prisma";

export const PAGE_COUNT_FLUSH_MS = 10 * 60_000;
export const PAGE_COUNT_KEEP_DAYS = 180;
const DAY = 86_400_000;

type Tally = Map<string, { day: string; page: string; views: number; phoneViews: number }>;
let tally: Tally = new Map();

/** The league's date, "2026-12-28", which sorts as text. */
export function countDay(at: number): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: LEAGUE_CONFIG.timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(at);
}

export function countPage(opened: { page: string; phone: boolean }, now = Date.now()) {
  const day = countDay(now);
  const key = `${day} ${opened.page}`;
  const row = tally.get(key) ?? { day, page: opened.page, views: 0, phoneViews: 0 };
  row.views++;
  if (opened.phone) row.phoneViews++;
  tally.set(key, row);
}

/** Write what has been counted since the last time, and drop old days. */
export async function flushPageCounts(now = Date.now()): Promise<void> {
  if (!tally.size) return;
  const rows = [...tally.values()];
  // Views that arrive during the writes go to the next flush.
  tally = new Map();
  for (const { day, page, views, phoneViews } of rows) {
    // A failed write loses that page's few views; it is never retried, so
    // it can't pile up or count twice.
    await prisma.pageCount.upsert({
      where: { day_page: { day, page } },
      create: { day, page, views, phoneViews },
      update: { views: { increment: views }, phoneViews: { increment: phoneViews } },
    });
  }
  await prisma.pageCount.deleteMany({ where: { day: { lt: countDay(now - PAGE_COUNT_KEEP_DAYS * DAY) } } });
}

export async function readPageCounts(days: number, now = Date.now()) {
  const rows = await prisma.pageCount.groupBy({
    by: ["page"], where: { day: { gt: countDay(now - days * DAY) } },
    _sum: { views: true, phoneViews: true },
  });
  return pageTotals(rows.map(({ page, _sum }) => ({
    page, views: _sum.views ?? 0, phoneViews: _sum.phoneViews ?? 0,
  })));
}

/** Called once per process by src/instrumentation.ts. */
export function startPageCounts() {
  // Next rewrites some addresses on the way in, so read the one asked for.
  const opened = new WeakMap<IncomingMessage, NonNullable<ReturnType<typeof openedPage>>>();
  diagnostics.subscribe("http.server.request.start", (message) => {
    const { request } = message as { request: IncomingMessage };
    const page = openedPage(request);
    if (page) opened.set(request, page);
  });
  diagnostics.subscribe("http.server.response.finish", (message) => {
    const { request, response } = message as { request: IncomingMessage; response: ServerResponse };
    const page = opened.get(request);
    // A redirect or a missing page isn't one that was opened.
    if (page && response.statusCode === 200) countPage(page);
  });
  let writing = false;
  setInterval(() => {
    if (writing) return;
    writing = true;
    flushPageCounts()
      .catch((error: { code?: string }) => console.error("[page-counts] write failed", error?.code ?? ""))
      .finally(() => { writing = false; });
  }, PAGE_COUNT_FLUSH_MS).unref();
}
