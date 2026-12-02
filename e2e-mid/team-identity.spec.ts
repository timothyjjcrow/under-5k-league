import { crc32, deflateSync } from "node:zlib";
import { expect, test } from "@playwright/test";
import { expectNoHorizontalOverflow, trackPageErrors } from "./helpers";

// Read-only: nothing here presses Save, so the staged team names other specs
// rely on stay as they are (an upload only stores a picture). The save
// itself is covered by test/integration/team-identity.itest.ts.

/** A real, decodable PNG: a wide striped banner, larger than a logo needs. */
function stripedPng(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8); // 8-bit RGBA
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = y * (width * 4 + 1) + 1 + x * 4;
      const stripe = Math.floor(x / 40) % 2 === 0;
      rows.set(stripe ? [214, 40, 40, 255] : [20, 20, 30, 255], at);
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
test("a captain edits their own team from its page with a live crest preview", async ({
  page,
}) => {
  const noErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  // stage.ts gives this identity to a scheduled fixture's home captain.
  await page.goto(
    "/api/auth/dev?name=Identity+Captain&steamId=76561190000991001&redirect=/",
  );
  // A captain's team tab is Captains, whose Team page link opens the team
  // page and its name and logo form.
  const dock = page.getByRole("navigation", { name: "Quick navigation" });
  await dock.getByRole("link", { name: "Captains", exact: true }).click();
  await expect(page).toHaveURL(/\/captains$/);
  await page
    .locator("#team")
    .getByRole("link", { name: /Team page/ })
    .click();
  await expect(page).toHaveURL(/\/teams\/[^/]+$/);
  const teamName = (
    await page.getByRole("heading", { level: 1 }).textContent()
  )?.trim();
  expect(teamName).toBeTruthy();

  const edit = page.locator("summary", { hasText: "Edit team name and logo" });
  await expect(edit).toBeVisible();
  await edit.click();
  await expect(
    page.getByRole("textbox", { name: `Name for ${teamName}`, exact: true }),
  ).toHaveValue(teamName!);
  const logo = page.getByRole("textbox", {
    name: `Logo URL for ${teamName}`,
    exact: true,
  });
  const save = page.getByRole("button", { name: "Save team", exact: true });

  // An expiring Discord upload is flagged before anyone presses Save.
  await logo.fill(
    "https://cdn.discordapp.com/attachments/1/2/logo.png?ex=66f00000&is=66ee0000&hm=abc&",
  );
  await expect(
    page.getByText(/Discord image links stop working after about a day/),
  ).toBeVisible();
  await expect(save).toBeDisabled();
  await logo.fill("");
  await expect(
    page.getByText(/No logo, so the crest shows the team's initials/),
  ).toBeVisible();
  await expect(save).toBeEnabled();

  // Upload image shrinks the picture in the browser, stores it on the site
  // and fills the field with its address; the crest previews it and Save
  // team is still the step that saves.
  await expect(
    page.getByRole("button", { name: `Upload image for ${teamName}`, exact: true }),
  ).toBeVisible();
  await page
    .getByLabel(`Logo image file for ${teamName}`, { exact: true })
    .setInputFiles({
      name: "banner.png",
      mimeType: "image/png",
      buffer: stripedPng(1200, 600),
    });
  await expect(logo).toHaveValue(/^\/team-logos\/[0-9a-f]{64}\.(png|webp)$/);
  await expect(
    page.getByText("Uploaded. Press Save team to put it on the team."),
  ).toBeVisible();
  await expect(save).toBeEnabled();
  const uploaded = await logo.inputValue();
  const served = await page.request.get(uploaded);
  expect(served.status()).toBe(200);
  expect(served.headers()["cache-control"]).toBe("public, max-age=31536000, immutable");
  expect((await served.body()).byteLength).toBeLessThanOrEqual(56 * 1024);
  // The preview crest draws the stored picture (once typing settles),
  // shrunk to fit 256px.
  await expect
    .poll(() =>
      page.evaluate((src) => {
        const img = [...document.images].find((i) => i.getAttribute("src") === src);
        return img?.complete ? { w: img.naturalWidth, h: img.naturalHeight } : null;
      }, uploaded),
    )
    .toEqual({ w: 256, h: 128 });
  await expect(page.getByText("Uploaded. Press Save team to put it on the team.")).toBeVisible();
  await expectNoHorizontalOverflow(page, "/teams/[id] captain edit form");

  // A teammate who isn't the captain sees the same page without the form.
  await page.goto(
    "/api/auth/dev?name=Identity+Teammate&steamId=76561190000991003&redirect=/",
  );
  await dock.getByRole("link", { name: "My Team", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(teamName!);
  await expect(
    page.locator("summary", { hasText: "Edit team name and logo" }),
  ).toHaveCount(0);

  // On /teams the teammate's own card, and only that one, is tagged.
  await page.goto("/teams");
  const rosters = page.getByRole("region", { name: "Team rosters" });
  await expect(rosters.getByText("Your team", { exact: true })).toHaveCount(1);
  noErrors();
});
