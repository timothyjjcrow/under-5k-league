import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { weeklyNewsId } from "@/lib/news";
import { weekWrapPath } from "@/lib/week-wrap";
import { MID_DB_URL } from "../playwright.midseason.config";
import { expectNoHorizontalOverflow, trackPageErrors } from "./helpers";

test("a weekly recap opens from Home and links to the right week's results", async ({ page }) => {
  const noErrors = trackPageErrors(page);
  const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
  const { seasonId, week } = await db.match.findFirstOrThrow({
    where: { season: { isActive: true }, phase: "REGULAR", status: "COMPLETED" },
    orderBy: { week: "asc" },
    select: { seasonId: true, week: true },
  });
  const id = weeklyNewsId(seasonId, "REGULAR", week);
  const title = `Week ${week} · Ancient Order rally for a split`;
  const lead = "Ancient Order won the second game after losing the opener.";
  const body = [
    lead,
    "Results\nAncient Order 1–1 Radiant Raiders\nDire Wolves 2–0 Roshan Pit",
    "Inside the games\nAxe won both games he played.",
    "Standings\nDire Wolves took the lead.",
    "Around Discord\nDrafts featured in 15 messages.",
    "Up next\nAncient Order face Dire Wolves.",
    "Highlights from the admins\nhttps://example.com/highlights",
  ].join("\n\n");
  await db.newsPost.create({ data: { id, title, body } });
  try {
    await page.goto("/");
    const main = page.locator("#main");
    await expect(main.getByText("Weekly recap", { exact: true })).toBeVisible();
    await expect(main.getByText(lead, { exact: true })).toBeVisible();
    await main.getByRole("link", { name: title, exact: true }).click();
    await expect(page).toHaveURL(`/news?post=${id}#${id}`);
    const issue = main.getByRole("article");
    await expect(issue.getByRole("heading", { level: 2, name: title })).toBeVisible();
    await expect(issue.getByText("Automated weekly recap")).toBeVisible();
    await expect(issue.getByRole("heading", { level: 3 })).toHaveText([
      "Results", "Inside the games", "Standings", "Around Discord", "Up next",
    ]);
    await expect(issue).toContainText("Drafts featured in 15 messages.");
    await expect(issue).toContainText("Highlights from the admins");
    await expect(issue.getByRole("link", { name: "https://example.com/highlights" }))
      .toHaveAttribute("href", "https://example.com/highlights");
    await expectNoHorizontalOverflow(page, "weekly recap");
    await page.setViewportSize({ width: 360, height: 812 });
    await expectNoHorizontalOverflow(page, "weekly recap on a phone");
    const wrap = `Week ${week} wrap`;
    await issue.getByRole("link", { name: wrap }).click();
    await expect(page).toHaveURL(weekWrapPath(seasonId, week));
    await expect(main.getByRole("heading", { name: wrap, level: 1 })).toBeVisible();

    // The link retry never exposes the announcement webhook's ping control.
    await page.goto("/api/auth/dev?name=News+Admin&admin=1&steamId=76561190000994831&redirect=%2Fadmin%2Fdiscord");
    await page.locator("#adm-news > summary").click();
    const row = page.locator("#adm-news li").filter({ hasText: title });
    await row.locator(":scope > details > summary").click();
    await expect(row.getByRole("checkbox", { name: /Retry the link in #community-content/ }))
      .not.toBeChecked();
    await expect(row.locator('[name="audience"], [name="pingEveryone"]')).toHaveCount(0);
    await expect(row.getByText(/Discord preview/)).toHaveCount(0);
    await expectNoHorizontalOverflow(page, "weekly recap editor");
    noErrors();
  } finally {
    await db.newsPost.delete({ where: { id } });
    await db.$disconnect();
  }
});
