import { beforeEach, describe, expect, it, vi } from "vitest";
import { revalidatePath } from "next/cache";
import { reviewHighlight, submitHighlight, voteHighlight, withdrawHighlight } from "@/app/actions/highlights";
import { requireUser } from "@/lib/auth";
import { getSubmissionOptions } from "@/lib/highlight-eligibility";
import { prisma } from "@/lib/prisma";
import { __resetRateLimits } from "@/lib/rate-limit";
import { SIGN_IN_REQUIRED } from "@/lib/sign-in";
import { fetchVerifiedClip } from "@/lib/twitch-api";
import { twitchClipId } from "@/lib/twitch-clip";
import { makeCaptain, makeSeason, makeUser, raceAll, sessionFor } from "./factories";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
vi.mock("@/lib/twitch-api", () => ({ fetchVerifiedClip: vi.fn() }));

const session = vi.mocked(requireUser);
const twitch = vi.mocked(fetchVerifiedClip);
const metadata = { title: "Aegis steal", broadcaster: "Caster", creator: "Fan", duration: 18.5 };

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

function submit(matchId: string, clipId: string, more: Record<string, string> = {}) {
  return submitHighlight(null, form({
    matchId, url: `https://clips.twitch.tv/${clipId}`, gameNumber: "1", ...more,
  }));
}
const read = (clipId: string) => prisma.highlight.findUniqueOrThrow({ where: { clipId } });
const vote = (id: string, on = "1") => voteHighlight(null, form({ id, on }));
const review = (id: string, status = "APPROVED", expectedStatus = "PENDING") =>
  reviewHighlight(null, form({ id, status, expectedStatus }));

async function fixture() {
  const { id: seasonId } = await makeSeason({ status: "REGULAR_SEASON" });
  const home = await makeCaptain(seasonId, "Home", 100, 1);
  const away = await makeCaptain(seasonId, "Away", 100, 2);
  const createMatch = (week: number) => prisma.match.create({
    data: { week, seasonId, homeTeamId: home.team.id, awayTeamId: away.team.id, bestOf: 3, status: "LIVE" },
  });
  const { id: matchId } = await createMatch(1);
  const owner = sessionFor(await makeUser("Viewer"));
  const admin = sessionFor(await makeUser("Moderator", "ADMIN"));
  session.mockResolvedValue(owner);
  return { matchId, seasonId, owner, admin, home, away, createMatch };
}

beforeEach(() => {
  __resetRateLimits();
  vi.clearAllMocks();
  session.mockReset().mockRejectedValue(new Error("UNAUTHORIZED"));
  twitch.mockReset().mockImplementation(async (url) => ({ ...metadata, clipId: twitchClipId(url)! }));
});

describe("community highlight actions", () => {
  it("authenticates every action, rejects forged clip details and fails closed on Twitch errors", async () => {
    for (const action of [submitHighlight, reviewHighlight, withdrawHighlight, voteHighlight]) {
      expect(await action(null, new FormData())).toEqual({ error: SIGN_IN_REQUIRED });
    }
    const { matchId, owner } = await fixture();
    expect(await review("fake")).toEqual({ error: "Not authorized" });
    const invalid: Record<string, string>[] = [
      { url: "https://example.com/clip" }, { clock: "12:60" }, { gameNumber: "1.2" },
      { gameNumber: "4" }, { playerId: owner.id },
    ];
    for (const fields of invalid) {
      expect(await submit(matchId, "No", fields)).toHaveProperty("error");
    }
    expect(twitch).not.toHaveBeenCalled();
    twitch.mockResolvedValueOnce(null);
    expect(await submit(matchId, "No")).toHaveProperty("error");
    expect(await prisma.highlight.count()).toBe(0);
  });

  it("uses Twitch metadata, guards approval, and preserves other voters and removed clip history", async () => {
    const { matchId, owner, admin, home, seasonId } = await fixture();
    expect(await submit(matchId, "Steal", {
      gameNumber: "2", clock: "0:00", playerId: home.user.id,
      submittedById: admin.id, title: "Fake", status: "APPROVED", momentId: "fake",
    })).toHaveProperty("ok", true);
    const clip = await read("Steal");
    const { id } = clip;
    expect(clip).toMatchObject({
      ...metadata, matchId, submittedById: owner.id, playerId: home.user.id,
      clockSeconds: 0, gameNumber: 2, status: "PENDING",
    });
    expect(clip.momentId).not.toBe("fake");
    expect(await vote(id)).toHaveProperty("error");
    expect(await review(id)).toHaveProperty("error");
    expect(await submit(matchId, "Steal", { url: "https://www.twitch.tv/caster/clip/Steal?ref=1" }))
      .toHaveProperty("error");
    expect(twitch).toHaveBeenCalledTimes(1);
    session.mockResolvedValue(admin);
    expect(await review(id)).toHaveProperty("ok", true);
    expect(await review(id, "REJECTED")).toHaveProperty("error"); // stale pending form
    expect(await review(id, "PENDING", "APPROVED")).toHaveProperty("error");
    expect((await read("Steal")).status).toBe("APPROVED");
    expect(await prisma.adminAction.findMany()).toMatchObject([
      { action: "reviewHighlight", actorId: admin.id, seasonId },
    ]);
    expect(revalidatePath).toHaveBeenCalledWith(`/players/${home.user.id}`);
    expect(await vote(id, "true")).toHaveProperty("error");
    expect(await vote(id)).toHaveProperty("ok", true);
    expect(await vote(id)).toHaveProperty("ok", true);
    expect(await prisma.highlightVote.count()).toBe(1);
    expect(await withdrawHighlight(null, form({ id, ownerId: owner.id }))).toHaveProperty("error");
    session.mockResolvedValue(owner);
    expect(await vote(id)).toHaveProperty("ok", true);
    expect(await prisma.highlightVote.count()).toBe(2);
    expect(await voteHighlight(null, form({ id, on: "0", userId: admin.id }))).toHaveProperty("ok", true);
    expect(await prisma.highlightVote.findMany()).toMatchObject([{ userId: admin.id }]);
    expect(await withdrawHighlight(null, form({ id }))).toHaveProperty("ok", true);
    expect((await read("Steal")).status).toBe("WITHDRAWN");
    expect(await vote(id)).toHaveProperty("error");
    expect(await prisma.highlightVote.count()).toBe(1);
  });

  it("inherits an approved moment only in its own series and keeps angles independent", async () => {
    const { matchId, admin, owner, createMatch } = await fixture();
    await submit(matchId, "Main", { gameNumber: "2", clock: "43:12" });
    const source = await read("Main");
    const angleOf = source.id;
    expect(await submit(matchId, "Angle", { angleOf })).toHaveProperty("error");
    session.mockResolvedValue(admin);
    await review(source.id);
    expect(await submit((await createMatch(2)).id, "Angle", { angleOf })).toHaveProperty("error");
    expect(await submit(matchId, "Angle", { angleOf, gameNumber: "3", clock: "00:10" })).toHaveProperty("ok", true);
    const second = await read("Angle");
    expect(second).toMatchObject({ momentId: source.momentId, gameNumber: 2, clockSeconds: 2592, status: "PENDING" });
    await review(second.id);
    session.mockResolvedValue(owner);
    await withdrawHighlight(null, form({ id: source.id }));
    expect((await read("Angle")).status).toBe("APPROVED");
    expect(await submit(matchId, "Third", { angleOf })).toHaveProperty("error");
  });

  it("allows roster and standin tags until the actual imported game is available, then rechecks on approval", async () => {
    const { matchId, admin, home } = await fixture();
    const standin = await makeUser("Standin");
    await prisma.standinAssignment.create({
      data: { matchId, teamId: home.team.id, standinUserId: standin.id },
    });
    expect(await submit(matchId, "Standin", { playerId: standin.id })).toHaveProperty("ok", true);
    expect(await submit(matchId, "Roster", { playerId: home.user.id })).toHaveProperty("ok", true);
    const players = Array.from({ length: 10 }, (_, i) => ({
      userId: i === 0 ? standin.id : null, isRadiant: i < 5, heroId: i + 1, kills: 0, deaths: 0, assists: 0,
    }));
    await prisma.game.create({
      data: { matchId, dotaMatchId: "101", players: JSON.stringify(players), durationSecs: 1800, radiantWin: true },
    });
    await prisma.match.update({ where: { id: matchId }, data: { status: "COMPLETED", homeScore: 2 } });
    const options = await getSubmissionOptions(matchId);
    expect(options).toHaveLength(2);
    expect(options[0].players).toEqual([{ id: standin.id, name: standin.name }]);
    expect(await submit(matchId, "TooLate", { clock: "30:01" })).toHaveProperty("error");
    expect(await submit(matchId, "NoGame", { gameNumber: "3" })).toHaveProperty("error");
    session.mockResolvedValue(admin);
    expect(await review((await read("Roster")).id)).toHaveProperty("error");
    expect(await review((await read("Standin")).id)).toHaveProperty("ok", true);
  });

  it("rechecks season closure after Twitch, freezes voting and approvals, and still allows moderation", async () => {
    const { matchId, seasonId, admin } = await fixture();
    session.mockResolvedValue(admin);
    await submit(matchId, "Approved");
    const { id } = await read("Approved");
    await review(id);
    await vote(id);
    await submit(matchId, "Pending");
    twitch.mockImplementationOnce(async () => {
      await prisma.season.update({ where: { id: seasonId }, data: { status: "COMPLETE" } });
      return { ...metadata, clipId: "Late" };
    });
    expect(await submit(matchId, "Late")).toHaveProperty("error");
    expect(await review((await read("Pending")).id)).toHaveProperty("error");
    expect(await vote(id, "0")).toHaveProperty("error");
    expect(await review(id, "REJECTED", "APPROVED")).toHaveProperty("ok", true);
    expect((await read("Approved")).status).toBe("REJECTED");
    expect(await prisma.highlightVote.count()).toBe(1);
    expect(await prisma.highlight.count()).toBe(2);
  });

  it("applies per-user limits and lets only one competing review of a pending clip win", async () => {
    const { matchId, admin } = await fixture();
    for (let i = 0; i < 5; i++) expect(await submit(matchId, "Clip" + i)).toHaveProperty("ok", true);
    for (let i = 0; i < 3; i++) expect(await submit(matchId, "Overflow")).toHaveProperty("error");
    expect(await submit(matchId, "Blocked")).toMatchObject({ error: expect.stringMatching(/wait a minute/i) });
    expect(twitch).toHaveBeenCalledTimes(5);
    const { id } = await read("Clip0");
    session.mockResolvedValue(admin);
    const results = await raceAll([() => review(id), () => review(id, "REJECTED")]);
    expect(results.filter((result) => result?.ok)).toHaveLength(1);
    expect(await prisma.adminAction.count()).toBe(1);
  });
});
