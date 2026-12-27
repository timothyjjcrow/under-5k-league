import { expect, it } from "vitest";
import { INHOUSE } from "@/lib/constants";
import { serializeInhouseNight } from "@/lib/inhouse-night";
import { leagueNotices } from "@/lib/notification-league";
import type { NotificationContext, NotificationKind } from "@/lib/notification-types";
import { prisma } from "@/lib/prisma";
import { SETTING_KEYS } from "@/lib/settings";
import { makePlayer, makeSeason, makeTeam, makeUser } from "./factories";

const DAY = 86_400_000;
function context(userId: string, season: NotificationContext["season"], ...kinds: NotificationKind[]): NotificationContext {
  return { userId, season, follows: [], enabled: kind => kinds.includes(kind), now: Date.now() + 1000 };
}

it("distinguishes new signups, stand-ins, players and removed players on roll call", async () => {
  const { id: seasonId } = await makeSeason();
  const season = await prisma.season.update({
    where: { id: seasonId }, data: { rollCallOpenedAt: new Date(), matchSchedule: "Saturday 2pm" },
  });
  const { id: userId } = await makeUser("Player");
  const ctx = context(userId, season, "registration", "rollCall");
  expect(await leagueNotices(ctx)).toMatchObject([{ kind: "registration", href: "/me#profile-signup" }]);
  // For as long as signups stay open, not the week other news gets.
  expect(await leagueNotices({ ...ctx, now: ctx.now + 30 * DAY })).toMatchObject([{ kind: "registration" }]);
  expect(await leagueNotices({ ...ctx, season: { ...season, status: "DRAFT" } })).toEqual([]);
  const { id } = await prisma.registration.create({ data: { userId, seasonId, type: "STANDIN" } });
  expect(await leagueNotices(ctx)).toEqual([]);
  await prisma.registration.update({ where: { id }, data: { type: "PLAYER" } });
  const [roll] = await leagueNotices(ctx);
  expect(roll).toMatchObject({ kind: "rollCall", action: true, href: "/#roll-call" });
  expect(await leagueNotices({ ...ctx, season: { ...season, matchSchedule: "Sat 2:00 PM" } }))
    .toMatchObject([{ key: roll.key }]);
  await prisma.rollCallAnswer.create({ data: { seasonId, userId, matchNight: "Sat 2:00 PM" } });
  expect(await leagueNotices(ctx)).toEqual([]);
  const moved = { ...ctx, season: { ...season, matchSchedule: "Friday 2pm" } };
  const [renew] = await leagueNotices(moved);
  expect(renew.kind).toBe("rollCall");
  expect(renew.key).not.toEqual(roll.key);
  await prisma.registration.update({ where: { id }, data: { status: "REMOVED" } });
  expect(await leagueNotices(moved)).toEqual([]);
});

it("suppresses roll call during voting and checks ballots even between seasons", async () => {
  const { id: seasonId } = await makeSeason();
  const season = await prisma.season.update({
    where: { id: seasonId }, data: { rollCallOpenedAt: new Date(), matchSchedule: "Friday 7pm" },
  });
  const { id: userId } = await makePlayer(seasonId, "Voter", 3200);
  const ctx = context(userId, season, "rollCall", "poll");
  const closesAt = new Date(ctx.now + DAY);
  const { id: pollId } = await prisma.matchNightPoll.create({
    data: { closesAt, slots: '[{"day":6,"minute":840}]', question: "When can you play?" },
  });
  expect(await leagueNotices({ ...ctx, enabled: kind => kind === "rollCall" })).toEqual([]);
  expect(await leagueNotices(ctx)).toMatchObject([{ kind: "poll", time: +closesAt, href: "/#match-night-poll" }]);
  expect(await leagueNotices({ ...ctx, now: +closesAt })).toMatchObject([{ kind: "rollCall" }]);
  await prisma.season.update({ where: { id: seasonId }, data: { isActive: false } });
  const offseason = { ...ctx, season: null };
  expect(await leagueNotices(offseason)).toMatchObject([{ kind: "poll" }]);
  await prisma.matchNightBallot.create({ data: { pollId, userId, ranking: "[]" } });
  expect(await leagueNotices(offseason)).toEqual([]);
});

it("requires a winning auction lot and a live bracket, not just membership or a tiebreaker", async () => {
  const season = await makeSeason({ status: "DRAFT" });
  const seasonId = season.id;
  const { id: userId } = await makePlayer(seasonId, "Player", 2500);
  const team = await makeTeam(seasonId, "Home", 1);
  const away = await makeTeam(seasonId, "Away", 2);
  const teamId = team.id;
  const member = await prisma.teamMember.create({ data: { userId, seasonId, teamId } });
  const ctx = context(userId, season, "drafted", "bracket");
  expect(await leagueNotices(ctx)).toEqual([]);
  const run = await prisma.draftRun.create({
    data: { seasonId, runNumber: 1, provenance: "COMMAND", status: "RUNNING" },
  });
  const lot = await prisma.draftLot.create({ data: {
    runId: run.id, nominatedUserId: userId, soldTeamId: teamId, soldAt: member.createdAt, status: "SOLD",
    provenance: "COMMAND", openingKind: "MANUAL", sourceMembershipId: member.id,
    nomineeSnapshot: "{}", nominatorSnapshot: "{}", acceptedBidsSnapshot: "{}",
  } });
  await prisma.rosterTenure.create({ data: {
    seasonId, teamId, userId, draftLotId: lot.id, sourceMembershipId: member.id,
    joinedAt: member.createdAt, startProvenance: "COMMAND", acquisitionKind: "AUCTION",
    acquisitionPrice: 1, playerNameSnapshot: "Player", teamNameSnapshot: team.name,
  } });
  expect(await leagueNotices(ctx)).toMatchObject([{ kind: "drafted", href: "/teams/" + teamId }]);
  await prisma.draftLot.update({ where: { id: lot.id }, data: { status: "UNDONE" } });
  expect(await leagueNotices(ctx)).toEqual([]);
  const playoffs = { ...ctx, season: { ...season, status: "PLAYOFFS" } };
  const fixture = { seasonId, homeTeamId: teamId, awayTeamId: away.id, week: 2, createdAt: member.createdAt };
  await prisma.match.create({ data: { ...fixture, phase: "TIEBREAKER" } });
  expect(await leagueNotices(playoffs)).toEqual([]);
  await prisma.match.create({ data: { ...fixture, phase: "PLAYOFF" } });
  expect(await leagueNotices(playoffs)).toMatchObject([{ kind: "bracket", href: "/schedule#playoff-bracket" }]);
  expect(await leagueNotices({ ...playoffs, now: ctx.now + 8 * DAY })).toEqual([]);
});

it("shows only recent pinned news and the viewer's own review, without private notes", async () => {
  const { id: userId } = await makeUser("Viewer");
  const other = await makeUser("Other");
  const ctx = context(userId, null, "medal", "announcement");
  const createdAt = new Date(ctx.now - 100);
  const post = await prisma.newsPost.create({ data: { pinned: true, title: "Schedule", body: "", createdAt } });
  await prisma.newsPost.create({ data: { title: "Unpinned", body: "", createdAt } });
  await prisma.medalApproval.create({ data: {
    userId, decidedAt: createdAt, status: "APPROVED", mmr: 4000, note: "private note", decidedByName: "secret",
  } });
  const notices = await leagueNotices(ctx);
  expect(notices).toMatchObject([
    { kind: "announcement", href: "/news?post=" + post.id }, { kind: "medal", href: "/me" },
  ]);
  expect(JSON.stringify(notices)).not.toMatch(/secret|private note/);
  expect(await leagueNotices({ ...ctx, userId: other.id })).toMatchObject([{ kind: "announcement" }]);
  expect(await leagueNotices({ ...ctx, now: ctx.now + 8 * DAY })).toEqual([]);
  expect(await leagueNotices({ ...ctx, enabled: () => false })).toEqual([]);
});

it("counts only present players and follows saved before they queued", async () => {
  const { id: userId } = await makeUser("Viewer");
  const ctx = context(userId, null, "queue", "queuedPlayer");
  const players = await Promise.all(Array.from({ length: INHOUSE.QUEUE_PING_AT }, (_, i) => makeUser("Player " + i)));
  const joinedAt = new Date(ctx.now - 1000);
  await prisma.inhouseQueueEntry.createMany({
    data: players.map(user => ({ userId: user.id, joinedAt, lastSeenAt: joinedAt })),
  });
  const followed = players[0];
  const rule = {
    id: "rule", userId, kind: "player", subjectId: followed.id, label: followed.name,
    categories: "live", discordId: null, hideScores: true, updatedAt: new Date(+joinedAt - 100),
  };
  expect(await leagueNotices({ ...ctx, follows: [rule] })).toMatchObject([
    { kind: "queue" }, { kind: "queuedPlayer", title: expect.stringContaining(followed.name) },
  ]);
  expect(await leagueNotices({ ...ctx, follows: [{ ...rule, updatedAt: new Date(ctx.now) }] }))
    .toMatchObject([{ kind: "queue" }]);
  await prisma.inhouseQueueEntry.update({
    where: { userId: followed.id }, data: { idleExpiresAt: new Date(ctx.now - 1) },
  });
  expect(await leagueNotices({ ...ctx, follows: [rule] })).toEqual([]);
});

it("reminds only website RSVPs during the day before the current inhouse night", async () => {
  const { id: userId } = await makeUser("Viewer");
  const ctx = context(userId, null, "inhouseNight");
  const startsAtMs = ctx.now + DAY;
  const value = serializeInhouseNight({
    id: "night", createdAtMs: ctx.now - DAY, startsAtMs, note: "", revision: 0, discordEventId: null,
  });
  await prisma.setting.create({ data: { key: SETTING_KEYS.INHOUSE_NIGHT, value } });
  expect(await leagueNotices(ctx)).toEqual([]);
  await prisma.inhouseNightRsvp.create({ data: { nightId: "night", userId } });
  expect(await leagueNotices({ ...ctx, now: ctx.now - 1 })).toEqual([]);
  expect(await leagueNotices(ctx)).toMatchObject([{ kind: "inhouseNight", time: startsAtMs }]);
  expect(await leagueNotices({ ...ctx, now: startsAtMs })).toEqual([]);
});
