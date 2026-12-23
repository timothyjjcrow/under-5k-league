import { describe, expect, it } from "vitest";
import { getHighlights, getWeeklyHighlights } from "@/lib/highlights";
import { weeklyNewsId } from "@/lib/news";
import { prisma } from "@/lib/prisma";
import { makeSeason, makeTeam, makeUser } from "./factories";

async function fixture(active = true) {
  const { id: seasonId } = await makeSeason({
    isActive: active, status: active ? "REGULAR_SEASON" : "COMPLETE",
  });
  const home = await makeTeam(seasonId, "Radiant", 1);
  const away = await makeTeam(seasonId, "Dire", 2);
  const submitter = await makeUser("Submitter");
  const series = (week: number, phase = "REGULAR") => prisma.match.create({
    data: {
      seasonId, week, phase, homeTeamId: home.id, awayTeamId: away.id,
      status: "COMPLETED", homeScore: 1, winnerTeamId: home.id,
    },
  });
  const clip = (matchId: string, id: string, options: {
    voters?: string[];
    status?: string;
    playerId?: string;
    momentId?: string;
    gameNumber?: number;
    broadcasterId?: string;
    submitted?: number;
  } = {}) => prisma.highlight.create({
    data: {
      id, clipId: "Twitch" + id, title: "Play " + id, matchId,
      status: options.status ?? "APPROVED", momentId: options.momentId ?? id,
      submittedById: submitter.id, playerId: options.playerId,
      gameNumber: options.gameNumber ?? 1, broadcasterId: options.broadcasterId,
      clockSeconds: 0, duration: 18.5, broadcaster: "Caster", creator: "Fan",
      createdAt: new Date(1700000000000 + (options.submitted ?? 0)),
      votes: { create: (options.voters ?? []).map((userId) => ({ userId })) },
    },
  });
  return { seasonId, series, clip, submitter, player: home.captainId, voter: away.captainId };
}

describe("public highlights", () => {
  it("combines replay team, game and caster filters without exposing unpublished clips", async () => {
    const { series, clip } = await fixture();
    const match = await series(2);
    const options = { gameNumber: 2, broadcasterId: "999" };
    await clip(match.id, "selected", options);
    await clip(match.id, "hidden", { ...options, status: "PENDING" });
    await clip(match.id, "wrong-game", { ...options, gameNumber: 1 });
    await clip(match.id, "wrong-channel", { ...options, broadcasterId: "998" });
    for (const teamId of [match.homeTeamId, match.awayTeamId]) {
      expect(await getHighlights({ ...options, teamId })).toMatchObject([{ id: "selected" }]);
    }
    expect(await getHighlights({ ...options, teamId: "other" })).toEqual([]);
  });

  it("keeps the owner and voters private and counts only approved angles, even across pages", async () => {
    const { series, clip, submitter, player, voter, seasonId } = await fixture();
    const { id: matchId } = await series(2);
    const momentId = "shared";
    await clip(matchId, "first", { momentId, voters: [voter], playerId: player });
    await clip(matchId, "second", { momentId });
    for (const status of ["PENDING", "WITHDRAWN", "REJECTED"]) {
      await clip(matchId, status, { status, momentId, voters: [player, voter], playerId: player });
      expect(await getHighlights({ highlightId: status })).toEqual([]);
    }

    const publicList = await getHighlights({ momentId, limit: 1, playerId: player });
    expect(publicList).toEqual([{
      id: "first", title: "Play first", clipId: "Twitchfirst", matchId,
      broadcaster: "Caster", creator: "Fan", duration: 18.5, matchLabel: "Radiant vs Dire",
      seasonId, gameNumber: 1, clockSeconds: 0, momentId, angleCount: 2,
      votes: 1, owned: false, voted: false, open: true, player: { id: player, name: "Radiant Captain" },
    }]);
    expect(await getHighlights({ matchId, viewerId: voter })).toMatchObject([
      { id: "first", voted: true, owned: false },
      { id: "second", voted: false, owned: false, player: null },
    ]);
    expect(await getHighlights({ matchId, highlightId: "first", viewerId: submitter.id }))
      .toMatchObject([{ id: "first", voted: false, owned: true }]);
    expect(await getHighlights({ matchId: "other", highlightId: "first" })).toEqual([]);
  });

  it("breaks ties by submission time then id, with stable top and recent pagination", async () => {
    const { series, clip, player, voter, seasonId } = await fixture();
    const { id } = await series(1);
    await clip(id, "b", { voters: [voter] });
    await clip(id, "a", { voters: [player] });
    await clip(id, "c", { submitted: 1, voters: [voter] });
    await clip(id, "d", { submitted: 2, voters: [player, voter] });
    await clip(id, "e", { submitted: 3 });
    const order = (rows: Awaited<ReturnType<typeof getHighlights>>) => rows.map((row) => row.id);
    expect(order(await getHighlights({ seasonId }))).toEqual(["d", "a", "b", "c", "e"]);
    expect(order(await getHighlights({ seasonId, offset: 1, limit: 2 }))).toEqual(["a", "b"]);
    expect(order(await getHighlights({ seasonId, sort: "recent" }))).toEqual(["e", "d", "c", "b", "a"]);
  });

  it("keeps week and edition leaders scoped to the correct season, phase and week", async () => {
    const { series, clip, player, voter, seasonId } = await fixture();
    const archive = await fixture(false);
    const regular = { seasonId, phase: "REGULAR", week: 1 };
    const playoff = { ...regular, phase: "PLAYOFF" };
    const past = { ...regular, seasonId: archive.seasonId };
    const { id } = await series(1);
    await clip(id, "first", { playerId: player });
    await clip(id, "leader", { playerId: player, voters: [voter] });
    await clip(id, "hidden", { status: "PENDING", voters: [player, voter] });
    await clip((await series(2)).id, "unrelated", { voters: [player, voter] });
    await clip((await series(1, "PLAYOFF")).id, "playoff");
    await archive.clip((await archive.series(1)).id, "archive", { playerId: player });

    expect(await getHighlights(regular)).toMatchObject([{ id: "leader" }, { id: "first" }]);
    expect(await getHighlights({ playerId: player })).toMatchObject([
      { id: "leader", open: true }, { id: "archive", open: false }, { id: "first", open: true },
    ]);
    const winners = await getWeeklyHighlights([regular, playoff, past, { ...regular, week: 3 }]);
    expect(winners.size).toBe(3);
    expect(winners.get(weeklyNewsId(seasonId, "REGULAR", 1))).toEqual({
      id: "leader", title: "Play leader", broadcaster: "Caster", votes: 1,
    });
    expect(winners.get(weeklyNewsId(seasonId, "PLAYOFF", 1))?.id).toBe("playoff");
    expect(winners.get(weeklyNewsId(archive.seasonId, "REGULAR", 1))?.id).toBe("archive");
    expect(await getWeeklyHighlights([])).toEqual(new Map());
  });
});
