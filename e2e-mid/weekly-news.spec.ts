import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { weeklyNewsId } from "@/lib/news";
import { weekWrapPath } from "@/lib/week-wrap";
import { MID_DB_URL } from "../playwright.midseason.config";
import { expectNoHorizontalOverflow, trackPageErrors } from "./helpers";

test("the weekly newsletter opens from Home with its byline, stories and results", async ({ page }) => {
  const noErrors = trackPageErrors(page);
  const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
  const { seasonId, week } = await db.match.findFirstOrThrow({
    where: { season: { isActive: true }, phase: "REGULAR", status: "COMPLETED" },
    orderBy: { week: "asc" },
    select: { seasonId: true, week: true },
  });
  const id = weeklyNewsId(seasonId, "REGULAR", week);
  const title = "How one split handed Dire Wolves the lead";
  const lead = "The Raiders needed one more win. Ancient Order made them wait.";
  const body = [
    lead,
    "## A long way back\nGame 1 took just 23 minutes. Game 2 lasted almost an hour.",
    "When Ancient Order finally broke through, they’d taken a point off the leaders.",
    "## Who benefits?",
    "Dire Wolves swept Roshan Pit and took first place.",
    "Results\nAncient Order 1–1 Radiant Raiders\nDire Wolves 2–0 Roshan Pit",
    "## On Discord\nAxe’s last blink got a second look in the match thread.",
    "Highlights from the admins\nhttps://example.com/highlights",
  ].join("\r\n\r\n");
  await db.newsPost.create({ data: { id, title, body } });
  try {
    await page.goto("/");
    const main = page.locator("#main");
    await expect(main.getByText("Weekly newsletter", { exact: true })).toBeVisible();
    await expect(main.getByText("Written by AI", { exact: true })).toBeVisible();
    await expect(main.getByText(lead, { exact: true })).toBeVisible();
    await main.getByRole("link", { name: title, exact: true }).click();
    await expect(page).toHaveURL(`/news?post=${id}#${id}`);
    const issue = main.getByRole("article");
    await expect(issue.getByRole("heading", { level: 2, name: title })).toBeVisible();
    await expect(issue.getByText("Written by AI", { exact: true })).toBeVisible();
    await expect(issue.getByText(`Week ${week}`, { exact: true })).toBeVisible();
    await expect(issue.getByRole("heading", { level: 3 })).toHaveText([
      "A long way back", "Who benefits?", "Results", "On Discord",
    ]);
    const firstStory = issue.locator("section").filter({ hasText: "A long way back" });
    await expect(firstStory.locator("p")).toHaveText([
      "Game 1 took just 23 minutes. Game 2 lasted almost an hour.",
      "When Ancient Order finally broke through, they’d taken a point off the leaders.",
    ]);
    await expect(issue).not.toContainText("##");
    await expect(issue).toContainText("Axe’s last blink");
    await expect(issue).toContainText("Highlights from the admins");
    await expect(issue.getByRole("link", { name: "https://example.com/highlights" }))
      .toHaveAttribute("href", "https://example.com/highlights");
    await expectNoHorizontalOverflow(page, "weekly newsletter");
    await page.setViewportSize({ width: 360, height: 812 });
    await expectNoHorizontalOverflow(page, "weekly newsletter on a phone");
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
    await expectNoHorizontalOverflow(page, "weekly newsletter editor");
    noErrors();
  } finally {
    await db.newsPost.delete({ where: { id } });
    await db.$disconnect();
  }
});
