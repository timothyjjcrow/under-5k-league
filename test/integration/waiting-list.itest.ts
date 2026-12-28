import { beforeEach, describe, expect, it } from "vitest";
import { getSeasonDraftStatus, type SeasonSnapshot } from "@/lib/queries";
import { prisma } from "@/lib/prisma";
import { SEASON_STATUS } from "@/lib/constants";
import { loadWaitingRows } from "@/lib/waiting-list-service";
import { makeCaptain, makePlayer, makeSeason, resetDb } from "./factories";

// Home's "Waiting on you" card gathers its rows from the rules other surfaces
// use. These pin what the gathering adds: whose rows, and which are left out.

const HOUR = 3_600_000;

async function setup() {
  const season = await makeSeason({ status: SEASON_STATUS.REGULAR_SEASON, teamSize: 2 });
  const home = await makeCaptain(season.id, "Home", 100, 1);
  const away = await makeCaptain(season.id, "Away", 100, 2);
  const player = await makePlayer(season.id, "Paz", 3000);
  const mate = await makePlayer(season.id, "Mate", 3000);
  await prisma.teamMember.createMany({
    data: [
      { seasonId: season.id, teamId: home.team.id, userId: player.id },
      { seasonId: season.id, teamId: away.team.id, userId: mate.id },
    ],
  });
  const nowMs = Date.now();
  const match = (week: number, hours: number, data: Record<string, unknown> = {}) =>
    prisma.match.create({
      data: {
        seasonId: season.id, week, homeTeamId: home.team.id, awayTeamId: away.team.id,
        scheduledAt: new Date(nowMs + hours * HOUR), bestOf: 2, ...data,
      },
    });
  const load = async (
    viewerId: string,
    options: { teamId?: string | null; captain?: boolean; nextMatchId?: string } = {},
  ) => {
    const [teams, matches, draftStatus] = await Promise.all([
      prisma.team.findMany({ where: { seasonId: season.id } }),
      prisma.match.findMany({ where: { seasonId: season.id } }),
      getSeasonDraftStatus(season.id),
    ]);
    return loadWaitingRows({
      snapshot: { season, draftStatus, teams } as unknown as SeasonSnapshot,
      viewerId,
      teamId: options.teamId === undefined ? home.team.id : options.teamId,
      captain: options.captain ?? false,
      matches,
      nextMatchId: options.nextMatchId ?? null,
      nowMs,
    });
  };
  return { season, home, away, player, mate, nowMs, match, load };
}

describe("loadWaitingRows", () => {
  beforeEach(resetDb);

  it("lists a player's other check-in, and leaves the next one to the panel", async () => {
    const { player, match, load } = await setup();
    const tonight = await match(1, 3);
    const later = await match(2, 20);
    const rows = await load(player.id, { nextMatchId: tonight.id });
    expect(rows).toMatchObject([
      { kind: "checkin", matchId: later.id, detail: "Week 2 · Home's Team vs Away's Team", cta: "Check in" },
    ]);
    await prisma.matchAvailability.create({
      data: { matchId: later.id, userId: player.id, status: "IN" },
    });
    expect(await load(player.id, { nextMatchId: tonight.id })).toEqual([]);
  });

  it("asks a player to vote on a new time, whatever their alert settings say", async () => {
    const { away, player, match, load, nowMs } = await setup();
    const week2 = await match(2, 200);
    const option = new Date(nowMs + 100 * HOUR);
    const other = new Date(nowMs + 124 * HOUR);
    await prisma.notificationPreference.create({
      data: { userId: player.id, enabled: "", revision: "off" },
    });
    const request = await prisma.rescheduleRequest.create({
      data: {
        matchId: week2.id, proposedById: away.user.id, proposedTime: option,
        options: JSON.stringify([option.getTime(), other.getTime()]),
      },
    });
    // Every time on offer, so nobody thinks the first is the only one.
    expect(await load(player.id)).toMatchObject([
      {
        kind: "new-time", matchId: week2.id, title: "New time proposed",
        times: [option.getTime(), other.getTime()],
      },
    ]);
    await prisma.rescheduleVote.create({
      data: { requestId: request.id, userId: player.id, time: option, ready: true },
    });
    expect(await load(player.id)).toMatchObject([{ kind: "new-time", times: [other.getTime()] }]);
  });

  it("gives a captain their duties, once each, and a player none of them", async () => {
    const { away, home, player, match, load, nowMs } = await setup();
    const played = await match(1, -30);
    const week2 = await match(2, 20);
    const option = new Date(nowMs + 100 * HOUR);
    await prisma.rescheduleRequest.create({
      data: {
        matchId: week2.id, proposedById: away.user.id, proposedTime: option,
        options: JSON.stringify([option.getTime()]),
      },
    });
    const rows = await load(home.user.id, { captain: true, nextMatchId: week2.id });
    expect(rows.map((r) => [r.kind, r.matchId])).toEqual([
      ["result", played.id],
      ["new-time", week2.id],
      ["team-checkins", week2.id],
    ]);
    expect(rows[2].title).toBe("1 teammate hasn't checked in");
    // The player sees the vote, never the captain's jobs.
    expect((await load(player.id, { nextMatchId: week2.id })).map((r) => r.kind)).toEqual([
      "new-time",
    ]);
  });

  it("counts picks only for someone who plays Pick'em, and only the ones due in a day", async () => {
    const { season, player, match, load, home } = await setup();
    const old = await match(1, -30, { status: "COMPLETED", homeScore: 2, winnerTeamId: home.team.id });
    const soon = await match(2, 5);
    await match(3, 100);
    const outsider = await makePlayer(season.id, "Watcher", 3000);
    expect(await load(outsider.id, { teamId: null })).toEqual([]);
    await prisma.prediction.create({
      data: { matchId: old.id, userId: outsider.id, pickedTeamId: home.team.id },
    });
    expect(await load(outsider.id, { teamId: null })).toMatchObject([
      { kind: "picks", title: "1 pick to make", href: `/pickem#pick-${soon.id}` },
    ]);
    await prisma.prediction.create({
      data: { matchId: soon.id, userId: outsider.id, pickedTeamId: home.team.id },
    });
    expect(await load(outsider.id, { teamId: null })).toEqual([]);
    expect((await load(player.id)).map((r) => r.kind)).toEqual(["checkin"]);
  });

  it("asks nothing outside a running season", async () => {
    const { season, player, match, load } = await setup();
    await match(1, 3);
    season.isActive = false;
    expect(await load(player.id)).toEqual([]);
  });
});
