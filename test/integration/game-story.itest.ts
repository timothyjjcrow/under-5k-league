import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import payload from "../fixtures/opendota-story.json";
import { prisma } from "@/lib/prisma";
import type { OpenDotaMatch } from "@/lib/dota";
import { fillGameStories, loadGameStories, saveFetchedGameStory } from "@/lib/game-story-service";
import { resetDb } from "./factories";

const NOW = Math.floor(Date.now() / 1000);
const real = payload as unknown as OpenDotaMatch;
const parsed = (id: string): OpenDotaMatch => ({ ...real, match_id: Number(id), start_time: NOW - 3600 });
const unparsed = (id: string): OpenDotaMatch => ({ ...parsed(id), radiant_gold_adv: null, objectives: null, version: null });

const answers = new Map<string, OpenDotaMatch | number>();
let asked: string[] = [];

beforeEach(async () => {
  await resetDb();
  answers.clear();
  asked = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const id = /matches\/(\d+)/.exec(String(url))![1];
    asked.push(id);
    const answer = answers.get(id) ?? 404;
    return typeof answer === "number"
      ? new Response("{}", { status: answer })
      : Response.json(answer);
  }));
});
afterEach(() => vi.unstubAllGlobals());

const inhouse = (dotaMatchId: string, minutesAgo: number, status = "COMPLETED") =>
  prisma.inhouseLobby.create({ data: { status, dotaMatchId, completedAt: new Date(Date.now() - minutesAgo * 60_000) } });
const row = (dotaMatchId: string) => prisma.gameStory.findUnique({ where: { dotaMatchId } });

describe("fillGameStories", () => {
  it("fetches the newest games it lacks, a few a pass, and never asks twice", async () => {
    await inhouse("7001", 30);
    await inhouse("7002", 20);
    await inhouse("7003", 10);
    await inhouse("7004", 5, "CANCELLED");
    for (const id of ["7001", "7002", "7003"]) answers.set(id, parsed(id));

    expect(await fillGameStories(2)).toEqual({ saved: 2, stoppedOnFailure: false });
    expect(asked).toEqual(["7003", "7002"]);
    expect(await fillGameStories(2)).toEqual({ saved: 1, stoppedOnFailure: false });
    expect(await fillGameStories(2)).toEqual({ saved: 0, stoppedOnFailure: false });
    expect(asked).toEqual(["7003", "7002", "7001"]);
    expect((await loadGameStories(["7001", null, "9"])).get("7001")?.gold).toHaveLength(44);
  });

  it("shows the draft at once and comes back for the replay", async () => {
    await inhouse("7001", 5);
    answers.set("7001", unparsed("7001"));
    expect(await fillGameStories(5)).toMatchObject({ saved: 1 });
    expect(await row("7001")).toMatchObject({ parsed: false, checks: 1, nextCheckAt: expect.any(Date) });
    // Not due yet.
    await fillGameStories(5);
    expect(asked).toHaveLength(1);

    await prisma.gameStory.update({ where: { dotaMatchId: "7001" }, data: { nextCheckAt: new Date(0) } });
    expect(await fillGameStories(5)).toMatchObject({ saved: 0 });
    expect(await row("7001")).toMatchObject({ parsed: false, checks: 2 });

    answers.set("7001", parsed("7001"));
    await prisma.gameStory.update({ where: { dotaMatchId: "7001" }, data: { nextCheckAt: new Date(0) } });
    expect(await fillGameStories(5)).toMatchObject({ saved: 1 });
    expect(await row("7001")).toMatchObject({ parsed: true, nextCheckAt: null });
  });

  it("stops at a refusal and stores nothing for it, but settles a 404", async () => {
    await inhouse("7001", 10);
    await inhouse("7002", 5);
    answers.set("7002", 429);
    expect(await fillGameStories(5)).toEqual({ saved: 0, stoppedOnFailure: true });
    expect(asked).toEqual(["7002"]);
    expect(await prisma.gameStory.count()).toBe(0);

    answers.set("7002", 404);
    expect(await fillGameStories(5)).toEqual({ saved: 0, stoppedOnFailure: false });
    expect(await row("7002")).toMatchObject({ data: "{}", nextCheckAt: null });
    expect((await loadGameStories(["7002"])).size).toBe(0);
  });
});

describe("saveFetchedGameStory", () => {
  it("never lets a late unparsed answer replace a parsed story", async () => {
    await saveFetchedGameStory(parsed("7001"));
    await saveFetchedGameStory(unparsed("7001"));
    expect(await row("7001")).toMatchObject({ parsed: true });
    expect((await loadGameStories(["7001"])).get("7001")?.gold).toHaveLength(44);
  });

  it("leaves a payload without the fields for the hourly pass", async () => {
    await saveFetchedGameStory({ ...parsed("7001"), picks_bans: undefined, radiant_gold_adv: undefined });
    expect(await row("7001")).toBeNull();
  });
});
