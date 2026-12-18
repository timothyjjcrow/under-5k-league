import { describe, expect, it } from "vitest";
import { matchNotices } from "@/lib/notification-matches";
import type { NotificationKind } from "@/lib/notification-types";
import { prisma } from "@/lib/prisma";
import { makeCaptain, makePlayer, makeSeason } from "./factories";

const HOUR = 3600_000;

async function fixture() {
  const season = await makeSeason({ status: "REGULAR_SEASON", teamSize: 2 });
  const { user: home, team } = await makeCaptain(season.id, "Home", 100, 0);
  const { user: away, team: other } = await makeCaptain(season.id, "Away", 100, 1);
  const player = await makePlayer(season.id, "Mid", 3000);
  const cover = await makePlayer(season.id, "Cover", 3100);
  const high = await makePlayer(season.id, "Needs approval", 3101);
  await prisma.teamMember.create({
    data: { seasonId: season.id, teamId: team.id, userId: player.id },
  });
  const now = Date.now() + 1_000;
  const match = await prisma.match.create({
    data: {
      seasonId: season.id, week: 1, homeTeamId: team.id, awayTeamId: other.id,
      scheduledAt: new Date(now + HOUR), bestOf: 2,
    },
  });
  const read = (userId: string, kinds: NotificationKind[], clock = now) =>
    matchNotices({ season, userId, now: clock, enabled: k => kinds.includes(k), follows: [] });
  const answer = (userId: string, status: "IN" | "OUT") =>
    prisma.matchAvailability.create({ data: { matchId: match.id, userId, status } });
  return { season, home, away, team, other, player, cover, high, now, match, read, answer };
}

describe("personal and captain notifications", () => {
  it("resets check-ins and reminder keys for a new kickoff, suppresses absentees and expires finished fixtures", async () => {
    const { player, cover, home, now, match, read, answer } = await fixture();
    const kinds: NotificationKind[] = ["kickoff", "checkin", "scheduleChange"];
    const first = await read(player.id, kinds);
    expect(first).toMatchObject([{ kind: "kickoff", action: true }]);
    expect(await read(player.id, kinds, now - 1)).toMatchObject([{ kind: "checkin", action: true }]);
    expect(await read(player.id, ["checkin"])).toMatchObject([{ kind: "checkin", action: true }]);
    expect(await read(player.id, ["kickoff"])).toMatchObject([{ kind: "kickoff", action: false }]);
    expect(await read(player.id, ["kickoff"], now - 1)).toEqual([]);
    expect(await read(cover.id, kinds)).toEqual([]);
    await answer(player.id, "OUT");
    expect(await read(player.id, kinds)).toEqual([]);
    expect(await read(home.id, ["unavailable"])).toMatchObject([{ title: "Mid can’t play" }]);
    await prisma.match.update({ where: { id: match.id }, data: { scheduleRevision: 1 } });
    const moved = await read(player.id, kinds);
    expect(moved.map(n => n.kind).sort()).toEqual(["kickoff", "scheduleChange"]);
    expect(moved.every(n => first.every(prior => prior.key !== n.key))).toBe(true);
    expect(moved.find(n => n.kind === "scheduleChange")).toMatchObject({ undated: true, time: now + HOUR });
    expect(await read(home.id, ["unavailable"])).toEqual([]);
    await prisma.match.update({ where: { id: match.id }, data: { status: "COMPLETED" } });
    expect(await read(player.id, kinds)).toEqual([]);
  });

  it("uses the board’s immediate MMR limit and current offers, then switches the check-in to the booked player", async () => {
    const { team, home, away, player, match, cover, high, read, answer } = await fixture();
    const opening = () => read(cover.id, ["standinOpening"]);
    const forUs = (n: { href: string }) => n.href.includes(team.id);
    await answer(player.id, "OUT");
    expect((await opening()).filter(forUs)).toHaveLength(1);
    expect((await read(high.id, ["standinOpening"])).filter(forUs)).toEqual([]);
    expect(await read(home.id, ["standinOpening"])).toEqual([]);
    await prisma.standinOffer.create({ data: { matchId: match.id, teamId: team.id, userId: cover.id } });
    expect((await opening()).filter(forUs)).toEqual([]);
    expect(await read(home.id, ["standinOffer"])).toMatchObject([{ action: true, href: "/standins?match=" + match.id }]);
    expect(await read(away.id, ["standinOffer", "unavailable"])).toEqual([]);
    expect(await read(player.id, ["standinOffer", "unavailable"])).toEqual([]);
    await prisma.standinAssignment.create({
      data: { matchId: match.id, teamId: team.id, standinUserId: cover.id, replacingUserId: player.id },
    });
    expect(await opening()).toEqual([]);
    expect(await read(player.id, ["kickoff", "standinBooked", "checkin"])).toEqual([]);
    expect(await read(cover.id, ["standinBooked"])).toMatchObject([{ time: match.scheduledAt!.getTime() }]);
    expect(await read(cover.id, ["checkin"])).toHaveLength(1);
    await answer(home.id, "IN");
    expect(await read(home.id, ["unavailable", "standinOffer", "allCheckedIn"])).toEqual([]);
    await answer(cover.id, "IN");
    expect(await read(home.id, ["allCheckedIn"])).toHaveLength(1);
    expect(await read(cover.id, ["allCheckedIn"])).toEqual([]);
    await answer(away.id, "IN");
    expect(await read(away.id, ["allCheckedIn"])).toEqual([]); // only one seat filled
  });

  it("prompts only for outstanding future votes and an agreed lock, then uses the actual locked time", async () => {
    const { home, away, player, cover, now, match, read } = await fixture();
    const proposedTime = new Date(now + 3 * HOUR);
    const request = await prisma.rescheduleRequest.create({
      data: { matchId: match.id, proposedById: home.id, proposedTime },
    });
    const vote = (userId: string) => prisma.rescheduleVote.create({
      data: { userId, requestId: request.id, time: proposedTime, ready: true },
    });
    expect(await read(home.id, ["reschedule"])).toEqual([]);
    expect(await read(cover.id, ["reschedule"])).toEqual([]);
    expect(await read(player.id, ["reschedule"])).toMatchObject([{ action: true, time: proposedTime.getTime() }]);
    await vote(player.id);
    expect(await read(player.id, ["reschedule"])).toEqual([]);
    await vote(away.id);
    expect(await read(home.id, ["reschedule"])).toMatchObject([{ title: "You can lock in a new match time" }]);
    expect(await read(home.id, ["reschedule"], proposedTime.getTime())).toEqual([]);
    await prisma.rescheduleRequest.update({
      where: { id: request.id }, data: { status: "ACCEPTED", lockedAt: new Date(now) },
    });
    await prisma.match.update({ where: { id: match.id }, data: { scheduledAt: proposedTime, scheduleRevision: 1 } });
    expect(await read(home.id, ["reschedule", "scheduleChange"])).toMatchObject([
      { kind: "scheduleChange", at: now, time: proposedTime.getTime() },
    ]);
  });

  it("routes approvals to the other captain, suppresses held absences and waits for the series finish estimate", async () => {
    const { home, away, player, high, match, team, read, now, answer } = await fixture();
    await answer(player.id, "OUT");
    await prisma.standinRequest.create({
      data: {
        matchId: match.id, teamId: team.id, standinUserId: high.id, standinMmr: 3101, baselineMmr: 3000,
        requestedById: home.id, replacingUserId: player.id,
      },
    });
    expect(await read(home.id, ["standinRequest", "unavailable"])).toEqual([]);
    expect(await read(away.id, ["standinRequest"])).toMatchObject([{ action: true, href: "/standins?match=" + match.id }]);
    expect(await read(home.id, ["roster"])).toMatchObject([{ title: "Mid joined " + team.name }]);
    expect(await read(away.id, ["roster"])).toEqual([]);
    expect(await read(home.id, ["missingResult"], now + 3 * HOUR)).toEqual([]);
    expect(await read(home.id, ["missingResult"], now + 4 * HOUR)).toMatchObject([{ action: true }]);
    expect(await read(player.id, ["missingResult"], now + 4 * HOUR)).toEqual([]);
    await prisma.match.update({ where: { id: match.id }, data: { status: "LIVE" } });
    expect(await read(home.id, ["missingResult"], now + 4 * HOUR)).toEqual([]);
    expect(await read(home.id, ["missingResult"], now + 7 * HOUR)).toHaveLength(1);
  });
});
