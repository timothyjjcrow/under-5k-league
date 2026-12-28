import { createServer, get, type RequestOptions } from "node:http";
import type { AddressInfo } from "node:net";
import { beforeEach, describe, expect, it } from "vitest";
import {
  countDay, countPage, flushPageCounts, PAGE_COUNT_KEEP_DAYS, readPageCounts, startPageCounts,
} from "@/lib/page-count-service";
import { prisma } from "@/lib/prisma";
import { resetDb } from "./factories";

const NOW = Date.UTC(2026, 11, 28, 20);
const DAY = 86_400_000;

describe("page counts", () => {
  beforeEach(async () => {
    await resetDb();
    await prisma.pageCount.deleteMany();
    await flushPageCounts(NOW);
    await prisma.pageCount.deleteMany();
  });

  it("adds up across flushes and processes, and forgets old days", async () => {
    await prisma.pageCount.create({ data: { day: countDay(NOW - (PAGE_COUNT_KEEP_DAYS + 1) * DAY), page: "/", views: 9 } });
    // Another process had already written today.
    await prisma.pageCount.create({ data: { day: countDay(NOW), page: "/", views: 5, phoneViews: 1 } });
    countPage({ page: "/", phone: true }, NOW);
    countPage({ page: "/", phone: false }, NOW);
    countPage({ page: "/teams", phone: true }, NOW - 3 * DAY);
    countPage({ page: "/teams", phone: true }, NOW - 8 * DAY);
    await flushPageCounts(NOW);
    await flushPageCounts(NOW); // nothing new to write
    expect(await readPageCounts(7, NOW)).toEqual([
      { page: "/", name: "Home", views: 7, phoneShare: 29 },
      { page: "/teams", name: "Teams", views: 1, phoneShare: 100 },
    ]);
    expect(await prisma.pageCount.count({ where: { day: { lt: "2026-07-01" } } })).toBe(0);
  });

  it("hears a real server: opened pages count, redirects and missing pages don't", async () => {
    startPageCounts();
    const server = createServer((req, res) => {
      // Next moves the address on while it answers; the one asked for counts.
      const asked = req.url;
      req.url = "/rewritten";
      res.statusCode = asked === "/login" ? 307 : asked === "/rules" ? 404 : 200;
      res.end("ok");
    }).listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const { port } = server.address() as AddressInfo;
    const open = (path: string, headers: RequestOptions["headers"] = { "sec-fetch-dest": "document" }) =>
      new Promise<void>((resolve, reject) => {
        get({ host: "127.0.0.1", port, path, headers, agent: false }, (res) => {
          res.resume().on("end", resolve);
        }).on("error", reject);
      });
    try {
      for (const path of ["/schedule?week=2", "/schedule", "/login", "/rules", "/nothing"]) await open(path);
      await open("/schedule", {});
      await new Promise((resolve) => setImmediate(resolve));
      await flushPageCounts();
      expect((await readPageCounts(7)).map((p) => [p.page, p.views])).toEqual([["/schedule", 2]]);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
