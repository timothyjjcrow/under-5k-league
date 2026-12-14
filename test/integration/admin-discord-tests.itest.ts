import { expect, it, vi } from "vitest";
import {
  testDiscordWebhook,
  testInhouseWebhook,
  discardWaitingDiscordPosts,
} from "@/app/actions/admin-discord";
import { sendDiscordMessage, sendInhouseDiscordMessage } from "@/lib/discord";
import { enqueueLeagueAnnouncement } from "@/lib/league-announcement-outbox";
import { prisma } from "@/lib/prisma";

vi.mock("@/app/actions/admin-shared", () => ({
  adminOrError: async () => ({ id: "operator" }),
  refresh: vi.fn(),
}));
vi.mock("@/lib/discord", async (original) => ({
  ...(await original<typeof import("@/lib/discord")>()),
  getWebhookUrl: async () =>
    "https://discord.test/api/webhooks/100/placeholder",
  getInhouseAlertWebhookUrl: async () =>
    "https://discord.test/api/webhooks/100/placeholder",
  sendDiscordMessage: vi.fn(async () => true),
  sendInhouseDiscordMessage: vi.fn(async () => true),
}));

it("limits concurrent league and inhouse tests of a shared webhook to one post", async () => {
  const results = await Promise.all([
    testDiscordWebhook({}, new FormData()),
    testInhouseWebhook({}, new FormData()),
  ]);
  expect(
    results.filter((result) => result?.error?.includes("already requested")),
  ).toHaveLength(1);
  expect(
    vi.mocked(sendDiscordMessage).mock.calls.length +
      vi.mocked(sendInhouseDiscordMessage).mock.calls.length,
  ).toBe(1);
  const entry = await prisma.setting.findFirstOrThrow({
    where: { key: { startsWith: "discordTest:" } },
  });
  expect(JSON.stringify(entry)).not.toContain("placeholder");
});

it("allows an immediate retest after a refused message", async () => {
  vi.mocked(sendDiscordMessage).mockResolvedValueOnce(false);
  expect((await testDiscordWebhook({}, new FormData()))?.error).toMatch(
    /failed/i,
  );
  expect((await testInhouseWebhook({}, new FormData()))?.message).toMatch(
    /sent/i,
  );
});

it("never interprets an empty single-post selection as discard-all", async () => {
  const event = await enqueueLeagueAnnouncement({ content: "keep" });
  const form = new FormData();
  form.set("postId", "");
  form.set("upTo", String(event.createdAt.getTime()));
  expect((await discardWaitingDiscordPosts({}, form))?.error).toBeTruthy();
  expect(await prisma.leagueAnnouncement.findFirstOrThrow()).toMatchObject({
    status: "PENDING",
  });
});
