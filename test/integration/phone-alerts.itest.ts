import { createDecipheriv, createECDH, hkdfSync, type ECDH } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { INHOUSE_STATUS, SEASON_STATUS } from "@/lib/constants";
import { maybeFormLobby } from "@/lib/inhouse-service";
import {
  choosePhoneAlerts, listPhones, nextPhoneAlertAt, phoneAlertPublicKey, removePhone,
  savePhone, sendDuePhoneAlerts, sendFirstPhoneAlert,
} from "@/lib/phone-alert-service";
import { MAX_PHONES, type PhoneMessage } from "@/lib/phone-alerts";
import { prisma } from "@/lib/prisma";
import { makeCaptain, makePlayer, makeSeason, raceAll, resetDb } from "./factories";

// Phone alerts end to end but for the push service itself: who is sent what,
// once, and what the phone reads after decrypting it.

const HOUR = 3_600_000;
const phones = new Map<string, { ecdh: ECDH; auth: Buffer; owner: string }>();
let got: ({ owner: string } & PhoneMessage)[] = [];
let answer = 201;

function open(sealedBody: Uint8Array, { ecdh, auth }: { ecdh: ECDH; auth: Buffer }) {
  const body = Buffer.from(sealedBody);
  const theirs = body.subarray(21, 86);
  const hkdf = (k: Uint8Array, s: Uint8Array, info: Buffer, n: number) => Buffer.from(hkdfSync("sha256", k, s, info, n));
  const key = hkdf(ecdh.computeSecret(theirs), auth,
    Buffer.concat([Buffer.from("WebPush: info\0"), ecdh.getPublicKey(), theirs]), 32);
  const salt = body.subarray(0, 16);
  const cipher = createDecipheriv("aes-128-gcm",
    hkdf(key, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16),
    hkdf(key, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  cipher.setAuthTag(body.subarray(-16));
  return JSON.parse(Buffer.concat([cipher.update(body.subarray(86, -16)), cipher.final()]).subarray(0, -1).toString());
}

let made = 0;
async function phoneFor(userId: string, choices: Parameters<typeof choosePhoneAlerts>[2] = {}) {
  const ecdh = createECDH("prime256v1");
  const point = ecdh.generateKeys();
  const auth = Buffer.alloc(16, ++made);
  const endpoint = `https://fcm.googleapis.com/fcm/send/${made}`;
  phones.set(endpoint, { ecdh, auth, owner: userId });
  const target = { endpoint, p256dh: point.toString("base64url"), auth: auth.toString("base64url") };
  const phone = await savePhone(userId, target, "Android phone");
  await choosePhoneAlerts(userId, phone.id, choices);
  return { ...phone, target };
}

beforeEach(async () => {
  await resetDb();
  phones.clear();
  got = [];
  answer = 201;
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://league.example");
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const phone = phones.get(url);
    if (!phone) throw new Error("no such phone");
    if (answer === 201) got.push({ owner: phone.owner, ...open(init.body as Uint8Array, phone) });
    return new Response(null, { status: answer });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function league() {
  const season = await makeSeason({ status: SEASON_STATUS.REGULAR_SEASON, teamSize: 2 });
  const home = await makeCaptain(season.id, "Home", 100, 1);
  const away = await makeCaptain(season.id, "Away", 100, 2);
  const player = await makePlayer(season.id, "Paz", 3000);
  await prisma.teamMember.create({ data: { seasonId: season.id, teamId: home.team.id, userId: player.id } });
  const outsider = await makePlayer(season.id, "Fan", 3000);
  const match = (msFromNow: number) => prisma.match.create({ data: {
    seasonId: season.id, week: 1, homeTeamId: home.team.id, awayTeamId: away.team.id,
    scheduledAt: new Date(Date.now() + msFromNow), bestOf: 2,
  } });
  return { season, home, away, player, outsider, match };
}

describe("a league's key", () => {
  it("is made once, however many players arrive at the same moment", async () => {
    const keys = await raceAll(Array.from({ length: 6 }, () => () => phoneAlertPublicKey()));
    expect(new Set(keys).size).toBe(1);
    expect(await prisma.setting.count({ where: { key: "phoneAlertKeys" } })).toBe(1);
  });
  it("is never replaced when it can't be read, which would silence every phone", async () => {
    await prisma.setting.create({ data: { key: "phoneAlertKeys", value: "{}" } });
    await expect(phoneAlertPublicKey()).rejects.toThrow();
    expect((await prisma.setting.findUniqueOrThrow({ where: { key: "phoneAlertKeys" } })).value).toBe("{}");
  });
});

describe("a player's phones", () => {
  it("belong to one account at a time, and only that account can change them", async () => {
    const { player, outsider } = await league();
    const phone = await phoneFor(player.id, { following: true });
    expect(await choosePhoneAlerts(outsider.id, phone.id, { matches: false })).toBe(false);
    expect(await removePhone(phone.id, outsider.id)).toBe(false);
    // The next account to sign in on it starts from the usual choices.
    const moved = await savePhone(outsider.id, phone.target, "Android phone");
    expect(moved).toMatchObject({ id: phone.id, matchFound: true, matches: true, results: false, following: false });
    expect(await listPhones(player.id)).toEqual([]);
  });
  it("make room for a new one by dropping the oldest", async () => {
    const { player } = await league();
    const first = await phoneFor(player.id);
    await prisma.phoneAlert.update({ where: { id: first.id }, data: { createdAt: new Date(0) } });
    for (let i = 0; i < MAX_PHONES; i++) await phoneFor(player.id);
    const left = await listPhones(player.id);
    expect(left).toHaveLength(MAX_PHONES);
    expect(left.map((p) => p.id)).not.toContain(first.id);
  });
  it("are forgotten once the push service says they're gone, and kept through its bad moments", async () => {
    const { player } = await league();
    const phone = await phoneFor(player.id);
    answer = 503;
    expect(await sendFirstPhoneAlert(phone.id)).toBe(false);
    expect(await listPhones(player.id)).toHaveLength(1);
    answer = 410;
    expect(await sendFirstPhoneAlert(phone.id)).toBe(false);
    expect(await listPhones(player.id)).toEqual([]);
  });
});

describe("the worker's sweep", () => {
  it("asks for a check-in a day before, from players who haven't answered", async () => {
    const { home, away, player, outsider, match } = await league();
    for (const id of [home.user.id, away.user.id, player.id, outsider.id]) await phoneFor(id);
    const m = await match(24 * HOUR - 60_000);
    await prisma.matchAvailability.create({ data: { matchId: m.id, userId: player.id, status: "IN" } });
    expect(await nextPhoneAlertAt(Date.now())).toBeLessThanOrEqual(Date.now());
    await sendDuePhoneAlerts();
    expect(got.map((g) => g.owner).sort()).toEqual([home.user.id, away.user.id].sort());
    expect(got[0]).toMatchObject({ body: "Home's Team vs Away's Team starts in a day. Tap to check in.", url: `/matches/${m.id}` });
    // Then sleeps until an hour before.
    expect(await nextPhoneAlertAt(Date.now())).toBe(m.scheduledAt!.getTime() - HOUR);
  });

  it("sends kickoff once however many workers run, never to a player who is out or turned it off", async () => {
    const { home, away, player, match } = await league();
    await phoneFor(home.user.id);
    await phoneFor(away.user.id, { matches: false });
    await phoneFor(player.id);
    const m = await match(HOUR - 60_000);
    await prisma.matchAvailability.create({ data: { matchId: m.id, userId: player.id, status: "OUT" } });
    await raceAll([sendDuePhoneAlerts, sendDuePhoneAlerts, sendDuePhoneAlerts]);
    await sendDuePhoneAlerts();
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ owner: home.user.id, title: "Your series starts in an hour" });
  });

  it("follows a new time: moved kickoffs get their own alert", async () => {
    const { home, match } = await league();
    await phoneFor(home.user.id);
    const m = await match(HOUR - 60_000);
    await sendDuePhoneAlerts();
    await prisma.match.update({ where: { id: m.id }, data: { scheduleRevision: { increment: 1 } } });
    await prisma.setting.deleteMany({ where: { key: "phoneAlertScanAt" } });
    await sendDuePhoneAlerts();
    expect(got).toHaveLength(2);
  });

  it("tells a follower when the series starts, but not someone playing in it", async () => {
    const { home, player, outsider, match } = await league();
    const follow = (userId: string) => prisma.followRule.create({ data: {
      userId, kind: "team", subjectId: home.team.id, label: "Home", categories: "start",
      revision: "r", updatedAt: new Date(Date.now() - HOUR),
    } });
    await phoneFor(outsider.id, { matches: false, following: true });
    await phoneFor(player.id, { matches: false, following: true });
    await follow(outsider.id);
    await follow(player.id);
    await match(-60_000);
    await sendDuePhoneAlerts();
    expect(got.map((g) => g.owner)).toEqual([outsider.id]);
  });

  it("wakes nobody while no phone asked for a match alert", async () => {
    const { home, match } = await league();
    await match(HOUR - 60_000);
    expect(await nextPhoneAlertAt(Date.now())).toBeNull();
    await phoneFor(home.user.id, { matches: false });
    expect(await nextPhoneAlertAt(Date.now())).toBeNull();
  });
});

describe("news", () => {
  // Written before its transaction commits, so it is only read once settled.
  const settled = () => new Date(Date.now() - 15_000);

  it("asks for a check-in with the buttons an Android phone can answer on", async () => {
    const { home, away, match } = await league();
    await phoneFor(home.user.id);
    const m = await match(24 * HOUR - 60_000);
    await prisma.standinAssignment.create({ data: {
      matchId: m.id, teamId: away.team.id, standinUserId: (await makePlayer(m.seasonId, "Sub", 3000)).id,
    } });
    await sendDuePhoneAlerts();
    expect(got).toEqual([expect.objectContaining({
      checkin: { matchId: m.id, revision: 0, userId: home.user.id, canDecline: true },
    })]);
  });

  it("tells both teams a series moved, once, and asks who still has to answer", async () => {
    const { home, player, outsider, match } = await league();
    for (const id of [home.user.id, player.id, outsider.id]) await phoneFor(id);
    const m = await match(72 * HOUR);
    await prisma.match.update({ where: { id: m.id }, data: { scheduleRevision: 1, kickoffChangedAt: new Date() } });
    await prisma.matchAvailability.create({ data: {
      matchId: m.id, userId: player.id, status: "IN", scheduleRevision: 1,
    } });
    // Too fresh: the pass waits for it to settle, and says when.
    await sendDuePhoneAlerts();
    expect(got).toEqual([]);
    const next = await nextPhoneAlertAt(Date.now());
    expect(next! - Date.now()).toBeGreaterThan(0);
    expect(next! - Date.now()).toBeLessThanOrEqual(10_000);

    await prisma.match.update({ where: { id: m.id }, data: { kickoffChangedAt: settled() } });
    expect(await nextPhoneAlertAt(Date.now())).toBeLessThanOrEqual(Date.now());
    await raceAll([sendDuePhoneAlerts, sendDuePhoneAlerts]);
    await sendDuePhoneAlerts();
    expect(got.map((g) => g.owner).sort()).toEqual([home.user.id, player.id].sort());
    const of = (id: string) => got.find((g) => g.owner === id)!;
    expect(of(home.user.id)).toMatchObject({
      title: "Your series has a new time", when: m.scheduledAt!.getTime(), url: `/matches/${m.id}`,
      checkin: { matchId: m.id, revision: 1, userId: home.user.id, canDecline: true },
    });
    expect(of(player.id).checkin).toBeUndefined();
  });

  it("sends one alert when a whole season moves, about the next series", async () => {
    const { home, match } = await league();
    await phoneFor(home.user.id);
    const [later, next] = [await match(240 * HOUR), await match(72 * HOUR)];
    await prisma.match.updateMany({ data: { scheduleRevision: 1, kickoffChangedAt: settled() } });
    await sendDuePhoneAlerts();
    expect(got).toHaveLength(1);
    expect(got[0].url).toBe(`/matches/${next.id}`);
    expect(got[0].url).not.toContain(later.id);
    expect(got[0].body).toContain("1 more of your series moved too");
  });

  it("tells a standin they're booked, without a button that would free the seat", async () => {
    const { home, player, outsider, match } = await league();
    await phoneFor(outsider.id);
    await phoneFor(home.user.id);
    const m = await match(5 * HOUR);
    const booking = await prisma.standinAssignment.create({ data: {
      matchId: m.id, teamId: home.team.id, standinUserId: outsider.id, replacingUserId: player.id,
      createdAt: settled(),
    } });
    await sendDuePhoneAlerts();
    expect(got).toEqual([expect.objectContaining({
      owner: outsider.id, title: "You're standing in for Home's Team", when: m.scheduledAt!.getTime(),
      checkin: { matchId: m.id, revision: 0, userId: outsider.id, canDecline: false },
    })]);
    // Taken off again before the pass: nothing to tell.
    got = [];
    await prisma.followReceipt.deleteMany();
    await prisma.setting.deleteMany({ where: { key: "phoneAlertScanAt" } });
    await prisma.standinAssignment.delete({ where: { id: booking.id } });
    await sendDuePhoneAlerts();
    expect(got).toEqual([]);
  });

  it("sends a result only to phones that asked, from their own side", async () => {
    const { home, away, player, match } = await league();
    await phoneFor(home.user.id, { results: true });
    await phoneFor(away.user.id, { results: true, matches: false });
    await phoneFor(player.id);
    const m = await match(-2 * HOUR);
    const forfeit = await match(-3 * HOUR);
    await prisma.match.update({ where: { id: forfeit.id }, data: {
      status: "COMPLETED", forfeit: true, homeScore: 2, completedAt: settled(),
    } });
    await prisma.match.update({ where: { id: m.id }, data: {
      status: "COMPLETED", homeScore: 2, awayScore: 0, completedAt: settled(),
    } });
    await sendDuePhoneAlerts();
    expect(Object.fromEntries(got.map((g) => [g.owner, g.title]))).toEqual({
      [home.user.id]: "You won 2\u20130", [away.user.id]: "You lost 0\u20132",
    });
  });

  it("sends an inhouse result with the Elo it moved, even between seasons", async () => {
    const season = await makeSeason({ status: SEASON_STATUS.COMPLETE, isActive: false });
    const [won, lost] = [await makePlayer(season.id, "W", 3000), await makePlayer(season.id, "L", 3000)];
    await phoneFor(won.id, { results: true });
    await phoneFor(lost.id);
    const lobby = await prisma.inhouseLobby.create({ data: {
      status: INHOUSE_STATUS.COMPLETED, winnerTeam: 1, completedAt: settled(),
      eloDeltas: JSON.stringify({ [won.id]: 16, [lost.id]: -16 }),
      players: { create: [
        { userId: won.id, mmr: 3000, team: 1 }, { userId: lost.id, mmr: 3000, team: 2 },
      ] },
    } });
    await sendDuePhoneAlerts();
    expect(got).toEqual([expect.objectContaining({
      owner: won.id, title: "You won your inhouse", body: "+16 Elo",
      url: `/inhouse/history?game=${lobby.id}#result-${lobby.id}`,
    })]);
  });
});

it("never reaches a real phone from a local server", async () => {
  const { player } = await league();
  const phone = await phoneFor(player.id);
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "http://localhost:3000");
  expect(await sendFirstPhoneAlert(phone.id)).toBe(false);
  expect(got).toEqual([]);
});

describe("match found", () => {
  it("reaches the ten who must accept, with the time they have", async () => {
    const season = await makeSeason({ status: SEASON_STATUS.SIGNUPS });
    const players = [];
    for (let i = 0; i < 10; i++) players.push(await makePlayer(season.id, `P${i}`, 3000));
    const waiting = await makePlayer(season.id, "Not queued", 3000);
    const now = new Date();
    await prisma.inhouseQueueEntry.createMany({ data: players.map((p, i) => ({
      userId: p.id, mmr: 3000, joinedAt: new Date(now.getTime() - 60_000 + i), lastSeenAt: now,
    })) });
    await phoneFor(players[3].id);
    await phoneFor(players[4].id, { matchFound: false });
    await phoneFor(waiting.id);
    await maybeFormLobby();
    const lobby = await prisma.inhouseLobby.findFirstOrThrow({ where: { status: INHOUSE_STATUS.READY_CHECK } });
    expect(got).toEqual([expect.objectContaining({
      owner: players[3].id, title: "Match found", url: "/inhouse", acceptBy: lobby.acceptEndsAt!.getTime(),
    })]);
  });
});
