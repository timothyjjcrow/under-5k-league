import { beforeEach, describe, expect, it, vi } from "vitest";
import { savePlayTimes } from "@/app/actions/play-times";
import { requireUser } from "@/lib/auth";
import { SEASON_STATUS } from "@/lib/constants";
import { personalHours, sharedTimes, writeHours } from "@/lib/play-time-service";
import { emptyPlayTimes } from "@/lib/play-times";
import { prisma } from "@/lib/prisma";
import { makeCaptain, makeSeason, makeUser, resetDb, sessionFor } from "./factories";

vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
const session = vi.mocked(requireUser);
const raw = JSON.stringify({ ...emptyPlayTimes("Pacific/Chatham"),
  week: Array.from({ length: 7 }, () => [{ start: 0, end: 1440 }]) });
beforeEach(async () => { session.mockReset(); await resetDb(); });

describe("private play times", () => {
  it("keeps hours under the signed-in account and rejects forged settings", async () => {
    const owner = await makeUser("Owner"), other = await makeUser("Second");
    session.mockRejectedValueOnce(new Error("expired"));
    expect((await savePlayTimes(owner.id, "", raw)).ok).toBe(false);
    session.mockResolvedValue(sessionFor(owner));
    expect((await savePlayTimes(owner.id, "", JSON.stringify({ ...JSON.parse(raw), userId: other.id }))).ok).toBe(false);
    expect((await savePlayTimes(owner.id, "", JSON.stringify(emptyPlayTimes("UTC")))).ok).toBe(false);
    const expired = { ...emptyPlayTimes("UTC"), exceptions: [{ date: "2000-01-01", ranges: [{ start: 0, end: 60 }] }] };
    expect((await savePlayTimes(owner.id, "", JSON.stringify(expired))).ok).toBe(false);
    const result = await savePlayTimes(owner.id, "", raw);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("Save failed");
    expect(await savePlayTimes(owner.id, "", raw)).toMatchObject({ ok: false, stale: true, latest: result.data });
    session.mockResolvedValue(sessionFor(other));
    expect(await savePlayTimes(owner.id, result.data.revision, null)).toMatchObject({ ok: false, switched: true });
    const rejected = await savePlayTimes(owner.id, "", raw);
    expect(rejected).toMatchObject({ ok: false, switched: true });
    expect(rejected).not.toHaveProperty("latest");
    expect((await personalHours(other.id)).times).toBeNull();
    expect((await personalHours(owner.id)).times?.zone).toBe("Pacific/Chatham");
    session.mockResolvedValue(sessionFor(owner));
    expect(await savePlayTimes(owner.id, result.data.revision, null)).toEqual({ ok: true, data: { revision: "", times: null } });
    expect(await prisma.playerPlayTimes.count()).toBe(0);
  });

  it("protects a newer save from stale updates and deletion", async () => {
    const { id } = await makeUser("Simultaneous");
    const created = await writeHours(id, "", raw);
    if (!created.ok) throw new Error("Save failed");
    const revision = created.data.revision;
    const results = await Promise.all([writeHours(id, revision, raw), writeHours(id, revision, raw)]);
    expect(results.filter(r => r.ok)).toHaveLength(1);
    expect(await writeHours(id, revision, null)).toMatchObject({ ok: false, stale: true });
    expect(await writeHours(id, "", raw)).toMatchObject({ ok: false, stale: true });
  });

  it("shares only combined suggested slots with the two current captains and accounts for booked cover", async () => {
    const now = Date.parse("2026-12-16T03:00:00Z");
    const { id: seasonId } = await makeSeason({ status: SEASON_STATUS.REGULAR_SEASON });
    const home = await makeCaptain(seasonId, "Home", 100, 1);
    const away = await makeCaptain(seasonId, "Away", 100, 2);
    const player = await makeUser("Player"), rival = await makeUser("Rival"), standin = await makeUser("Cover");
    const admin = await makeUser("Observer", "ADMIN");
    const match = await prisma.match.create({ data: {
      seasonId, week: 1, homeTeamId: home.team.id, awayTeamId: away.team.id,
      bestOf: 2, scheduledAt: new Date(now + 86_400_000),
    } });
    await prisma.teamMember.createMany({ data: [
      { teamId: home.team.id, userId: player.id, seasonId }, { teamId: away.team.id, userId: rival.id, seasonId },
    ] });
    const slots = (userId: string) => sharedTimes(match, userId, now, ts => ts > now + 48 * 3600_000);
    for (const user of [home.user, player, away.user]) await writeHours(user.id, "", raw);
    expect(await slots(home.user.id)).toBeNull();
    await writeHours(rival.id, "", raw);
    for (const user of [admin, player, rival]) expect(await slots(user.id)).toBeNull();
    const result = await slots(home.user.id);
    expect(result?.minutes).toBe(150);
    expect(result?.options.length).toBeGreaterThan(0);
    for (const option of result!.options) {
      expect(option).toEqual({ ts: expect.any(Number), shared: 4, available: 4, seats: 6 });
      expect(option.ts).toBeGreaterThan(now + 48 * 3600_000);
    }
    expect(JSON.stringify(result)).not.toContain("Chatham");
    await prisma.standinAssignment.create({ data: {
      matchId: match.id, teamId: home.team.id, standinUserId: standin.id, replacingUserId: player.id,
    } });
    expect(await slots(away.user.id)).toBeNull();
    await writeHours(standin.id, "", raw);
    expect(await slots(away.user.id)).toEqual(result);
    await prisma.match.update({ where: { id: match.id }, data: { scheduleRevision: { increment: 1 } } });
    expect(await slots(home.user.id)).toBeNull();
  });
});
