import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveOverlayDelay, rotateOverlaySource } from "@/app/actions/overlay-source";
import { GET } from "@/app/api/overlay-source/route";
import { requireUser } from "@/lib/auth";
import { STREAM_NIGHT_MS, STREAM_RECONNECT_MS } from "@/lib/match-stream";
import { getOverlaySource, resolveOverlaySource } from "@/lib/overlay-source";
import { prisma } from "@/lib/prisma";
import { __resetRateLimits } from "@/lib/rate-limit";
import { makeSeason, makeTeam, makeUser, sessionFor } from "./factories";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));

beforeEach(() => {
  __resetRateLimits();
  vi.mocked(requireUser).mockReset();
  vi.stubEnv("AUTH_SECRET", "x".repeat(40));
  vi.stubEnv("TWITCH_CLIENT_ID", "local");
  vi.stubEnv("TWITCH_CLIENT_SECRET", "local-test-secret");
});
afterEach(() => vi.unstubAllEnvs());

async function broadcaster(id = "41234") {
  const user = await makeUser("Player" + id);
  const channel = await prisma.streamChannel.create({
    data: { userId: user.id, twitchUserId: id, login: "player" + id, displayName: "Player" + id },
  });
  const source = (await getOverlaySource(user.id))!;
  return { user, channel, source };
}

function delay(value: string) {
  const data = new FormData();
  data.set("delaySeconds", value);
  return data;
}

async function read(token: string) {
  return GET(new Request("https://example.test/api/overlay-source", {
    headers: { authorization: "Bearer " + token },
  }));
}

describe("OBS follows only the owner's current series", () => {
  it("keeps one link for pre-live setup, switching and stopping, and expires old selections", async () => {
    const { channel, source } = await broadcaster();
    const season = await makeSeason({ status: "REGULAR_SEASON" });
    const home = await makeTeam(season.id, "North", 1);
    const away = await makeTeam(season.id, "South", 2);
    const now = Date.now();
    const fixture = (week: number) => prisma.match.create({
      data: {
        homeTeamId: home.id, awayTeamId: away.id, seasonId: season.id, week, scheduledAt: new Date(now),
      },
    });
    const a = await fixture(1);
    const b = await fixture(2);
    const choose = (matchId: string | null) => prisma.streamChannel.update({
      where: { id: channel.id }, data: { matchId, matchSelectedAt: matchId ? new Date(now) : null },
    });
    const get = async () => (await read(source.token)).json();
    expect(await get()).toEqual({ matchId: null, delaySeconds: 0 });
    await choose(a.id);
    expect(await get()).toEqual({ matchId: a.id, delaySeconds: 0 });
    await choose(b.id);
    expect(await get()).toEqual({ matchId: b.id, delaySeconds: 0 });
    await choose(null);
    expect(await get()).toEqual({ matchId: null, delaySeconds: 0 });
    await choose(a.id);
    expect(await resolveOverlaySource(source.token, now + STREAM_NIGHT_MS)).toMatchObject({ matchId: null });
    await prisma.liveStream.create({
      data: { channelId: channel.id, twitchStreamId: "201", startedAt: new Date(now), endedAt: new Date(now + 1) },
    });
    expect(await resolveOverlaySource(source.token, now + 2)).toMatchObject({ matchId: a.id });
    expect(await resolveOverlaySource(source.token, now + STREAM_RECONNECT_MS + 1)).toMatchObject({ matchId: null });
    await prisma.match.update({ where: { id: a.id }, data: { status: "COMPLETED" } });
    expect(await get()).toEqual({ matchId: null, delaySeconds: 0 });
    await prisma.streamChannel.delete({ where: { id: channel.id } });
    expect((await read(source.token)).status).toBe(404);
  });

  it("protects actions with login, applies delay and rotation only to the session owner, and revokes the old link", async () => {
    const owner = await broadcaster();
    const other = await broadcaster("58234");
    const input = delay("600");
    input.set("userId", other.user.id);
    input.set("channelId", other.channel.id);
    vi.mocked(requireUser).mockRejectedValue(new Error("login"));
    expect(await saveOverlayDelay(null, input)).toHaveProperty("error");
    expect(await rotateOverlaySource(null, input)).toHaveProperty("error");
    vi.mocked(requireUser).mockResolvedValue(sessionFor(owner.user));
    expect(await saveOverlayDelay(null, input)).toMatchObject({ ok: true });
    expect(await getOverlaySource(owner.user.id)).toEqual({ ...owner.source, delaySeconds: 600 });
    expect(await rotateOverlaySource(null, input)).toMatchObject({ ok: true });
    const changed = (await getOverlaySource(owner.user.id))!;
    expect(changed.token).not.toEqual(owner.source.token);
    expect((await read(owner.source.token)).status).toBe(404);
    expect(await (await read(changed.token)).json()).toEqual({ matchId: null, delaySeconds: 600 });
    expect(await getOverlaySource(other.user.id)).toEqual(other.source);
    vi.stubEnv("TWITCH_CLIENT_ID", "");
    expect((await read(changed.token)).status).toBe(404);
    expect(await getOverlaySource(owner.user.id)).toBeNull();
  });

  it("rejects invalid or duplicate values, unlinked viewers and excessive rotations", async () => {
    const { user, source } = await broadcaster();
    vi.mocked(requireUser).mockResolvedValue(sessionFor(user));
    for (const value of ["", "-1", "0.5", "601", "2e2", " 60", "abc"]) {
      expect(await saveOverlayDelay(null, delay(value))).toHaveProperty("error");
    }
    const repeated = delay("2");
    repeated.append("delaySeconds", "3");
    expect(await saveOverlayDelay(null, repeated)).toHaveProperty("error");
    expect(await getOverlaySource(user.id)).toEqual(source);
    for (let i = 0; i < 4; ++i) expect(await rotateOverlaySource(null, new FormData())).toMatchObject({ ok: true });
    expect(await rotateOverlaySource(null, new FormData())).toHaveProperty("error");
    const unlinked = await makeUser("Unlinked");
    vi.mocked(requireUser).mockResolvedValue(sessionFor(unlinked));
    expect(await saveOverlayDelay(null, delay("1"))).toHaveProperty("error");
    expect(await rotateOverlaySource(null, new FormData())).toHaveProperty("error");
    expect(await getOverlaySource(unlinked.id)).toBeNull();
  });
});
