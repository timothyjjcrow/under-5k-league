import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ user: null as { id: string; name: string } | null }));
vi.mock("@/lib/auth", () => ({ getSessionUser: async () => session.user }));
vi.mock("next/cache", async (load) => ({
  ...await load<typeof import("next/cache")>(), revalidatePath: vi.fn(), revalidateTag: vi.fn(),
}));

import { POST } from "@/app/api/checkin/route";
import { SEASON_STATUS } from "@/lib/constants";
import { prisma } from "@/lib/prisma";
import { makeCaptain, makeSeason, resetDb } from "./factories";

// The buttons on an Android phone alert. The rules themselves are the
// check-in card's (availability.itest.ts); this is the door to them.

const ORIGIN = "http://localhost:3000";
const post = (body: unknown, headers: Record<string, string> = {}) => POST(new NextRequest(`${ORIGIN}/api/checkin`, {
  method: "POST", body: JSON.stringify(body),
  headers: { "content-type": "application/json", origin: ORIGIN, ...headers },
}));

let match: { id: string };
let home: Awaited<ReturnType<typeof makeCaptain>>;
beforeEach(async () => {
  await resetDb();
  const season = await makeSeason({ status: SEASON_STATUS.REGULAR_SEASON, teamSize: 2 });
  home = await makeCaptain(season.id, "Home", 100, 1);
  const away = await makeCaptain(season.id, "Away", 100, 2);
  match = await prisma.match.create({ data: {
    seasonId: season.id, week: 1, homeTeamId: home.team.id, awayTeamId: away.team.id,
    scheduledAt: new Date(Date.now() + 3_600_000), scheduleRevision: 2,
  } });
  session.user = { id: home.user.id, name: "Home" };
});
const answer = (over: object = {}) => ({ matchId: match.id, revision: 2, userId: home.user.id, status: "IN", ...over });
const saved = () => prisma.matchAvailability.findMany({ select: { userId: true, status: true } });

it("saves the answer the player tapped, and the change of mind after it", async () => {
  expect((await post(answer())).status).toBe(200);
  expect(await saved()).toEqual([{ userId: home.user.id, status: "IN" }]);
  expect((await post(answer({ status: "OUT" }))).status).toBe(200);
  expect(await saved()).toEqual([{ userId: home.user.id, status: "OUT" }]);
});

it("saves nothing for another account, another site, an old kickoff or a signed-out phone", async () => {
  expect((await post(answer({ userId: "someone-else" }))).status).toBe(403);
  expect((await post(answer(), { origin: "https://evil.example" })).status).toBe(403);
  expect((await post(answer(), { "content-type": "text/plain" })).status).toBe(415);
  expect((await post(answer({ status: "MAYBE" }))).status).toBe(400);
  expect((await post(answer({ revision: "2" }))).status).toBe(400);
  const stale = await post(answer({ revision: 1 }));
  expect(stale.status).toBe(409);
  expect((await stale.json()).error).toMatch(/kickoff changed/);
  session.user = null;
  expect((await post(answer())).status).toBe(401);
  expect(await saved()).toEqual([]);
});
