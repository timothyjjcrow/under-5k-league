import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requireUser } from "@/lib/auth";
import { checkCoachReplay } from "@/app/actions/coach";
import { loadCoach } from "@/lib/coach-data";
import { prisma } from "@/lib/prisma";
import { __resetRateLimits } from "@/lib/rate-limit";
import { decodeGamePlayers } from "@/lib/player-stats";
import { makeSeason, makeCaptain, makeUser, resetDb, sessionFor } from "./factories";

vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
const session = vi.mocked(requireUser);
const network = vi.fn<typeof fetch>();
beforeEach(async () => {
  session.mockReset();
  network.mockReset();
  __resetRateLimits();
  vi.stubEnv("OPENDOTA_API_KEY", "fixture-only-never-use-this");
  vi.stubGlobal("fetch", network);
  await resetDb();
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

async function fixture() {
  const season = await makeSeason();
  const me = await makeCaptain(season.id, "My carry", 500, 1);
  const rival = await makeCaptain(season.id, "Opponent", 500, 2);
  const m = await prisma.match.create({ data: {
    seasonId: season.id, week: 3, homeTeamId: me.team.id, awayTeamId: rival.team.id,
  } });
  const lines = Array.from({ length: 10 }, (_, i) => ({
    accountId: 4000 + i, heroId: 1 + i, isRadiant: i < 5,
    userId: i === 0 ? me.user.id : i === 5 ? rival.user.id : null,
    teamId: i < 5 ? me.team.id : rival.team.id, kills: 1, deaths: 1, assists: 3, gpm: 400 + i,
    legacyData: "preserve me",
  }));
  const game = await prisma.game.create({ data: {
    dotaMatchId: "888666555", matchId: m.id, startTime: 1777000000, durationSecs: 2000,
    radiantWin: true, radiantScore: 5, direScore: 5, players: JSON.stringify(lines),
  } });
  const body = {
    match_id: Number(game.dotaMatchId), start_time: game.startTime, duration: game.durationSecs,
    radiant_win: true, version: 22,
    players: lines.map((p, i) => ({
      account_id: p.accountId, hero_id: p.heroId, player_slot: i < 5 ? i : i + 123,
      kills: 1, deaths: 1, assists: 3, obs_placed: i, camps_stacked: i + 1,
      purchase_log: [{ time: 140, key: "boots" }, { time: 850, key: "force_staff" }],
    })),
  };
  session.mockResolvedValue(sessionFor(me.user));
  return { game, body, lines, season, me, rival };
}

describe("private coach and replay checks", () => {
  it("authorizes participation before any request and never accepts an external match ID", async () => {
    const { game } = await fixture();
    const outsider = await makeUser("Visitor", "ADMIN");
    session.mockResolvedValue(sessionFor(outsider));
    expect(await loadCoach(outsider.id)).toBeNull();
    expect((await checkCoachReplay(game.id)).ok).toBe(false);
    expect((await checkCoachReplay(game.dotaMatchId)).ok).toBe(false);
    session.mockRejectedValue(new Error("expired"));
    expect((await checkCoachReplay(game.id)).ok).toBe(false);
    expect(network).not.toHaveBeenCalled();
  });

  it("derives only replay facts without the API key, preserves the source and reindexes once", async () => {
    const { game, body, lines, me, rival, season } = await fixture();
    network.mockResolvedValueOnce(Response.json(body));
    expect(await checkCoachReplay(game.id)).toMatchObject({ ok: true });
    expect(network.mock.calls[0][0]).toBe("https://api.opendota.com/api/matches/" + game.dotaMatchId);
    const saved = await prisma.game.findUniqueOrThrow({ where: { id: game.id } });
    const enriched = JSON.parse(saved.players);
    expect(enriched[0]).toMatchObject({ ...lines[0], coachReplay: { firstBoots: 140, stacks: 1, observerWards: 0 } });
    expect(saved.players).not.toContain("purchase_log");
    expect(decodeGamePlayers(saved.players).players[0]).not.toHaveProperty("coachReplay");
    expect(saved.participantSource).toBe(saved.players);
    expect(await prisma.gameParticipant.count({ where: { gameId: game.id } })).toBe(10);
    expect((await loadCoach(me.user.id, season.id))?.mine[0].replay?.firstUtility?.seconds).toBe(850);
    expect(await loadCoach(me.user.id, "unrelated")).toBeNull();
    session.mockResolvedValue(sessionFor(rival.user));
    expect((await checkCoachReplay(game.id)).ok).toBe(true);
    expect(network).toHaveBeenCalledTimes(1);
  });

  it("allows a player to recover stored facts that all fall outside the actual game", async () => {
    const { game, body, lines, me } = await fixture();
    const players = JSON.stringify([{ ...lines[0], coachReplay: { firstBoots: 4000, deaths10: 2 } }, ...lines.slice(1)]);
    await prisma.game.update({ where: { id: game.id }, data: { players } });
    expect((await loadCoach(me.user.id))?.mine[0].replay).toBeNull();
    network.mockResolvedValueOnce(Response.json(body));
    expect((await checkCoachReplay(game.id)).ok).toBe(true);
    expect((await loadCoach(me.user.id))?.mine[0].replay?.firstBoots).toBe(140);
    expect(network).toHaveBeenCalledTimes(1);
  });

  it("rejects incomplete or mismatched provider evidence and bounds all repeat requests", async () => {
    const { game, body, rival } = await fixture();
    body.players[9].account_id++;
    network.mockResolvedValueOnce(Response.json(body));
    expect((await checkCoachReplay(game.id)).ok).toBe(false);
    session.mockResolvedValue(sessionFor(rival.user));
    expect((await checkCoachReplay(game.id)).ok).toBe(false);
    expect(network).toHaveBeenCalledTimes(1);
    expect((await prisma.game.findUniqueOrThrow({ where: { id: game.id } })).players).toBe(game.players);
  });

  it("never overwrites an attribution correction made during the provider request", async () => {
    const { game, body, lines } = await fixture();
    lines[0].userId = null;
    const players = JSON.stringify(lines);
    network.mockImplementationOnce(async () => {
      await prisma.game.update({ where: { id: game.id }, data: { players } });
      return Response.json(body);
    });
    expect((await checkCoachReplay(game.id)).ok).toBe(false);
    expect((await prisma.game.findUniqueOrThrow({ where: { id: game.id } })).players).toBe(players);
  });
});
