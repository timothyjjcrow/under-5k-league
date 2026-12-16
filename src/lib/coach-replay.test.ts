import { describe, expect, it } from "vitest";
import type { OpenDotaMatch } from "./dota";
import { canCheckReplay, coachReplay, parseCoachReplay, savedReplay } from "./coach-replay";
import { buildParticipantProjection } from "./game-participants";
import { readImportEvidence, serializeImportEvidence } from "./import-candidates";
import { buildPlayers } from "./match-import";
import { decodeGamePlayers, parseGamePlayers } from "./player-stats";

function fixture(): OpenDotaMatch {
  const m: OpenDotaMatch = {
    match_id: 8100000001, radiant_win: true, start_time: 1790000000, duration: 2100, version: 21,
    players: Array.from({ length: 10 }, (_, i) => ({
      player_slot: i < 5 ? i : i + 123, account_id: 100 + i, hero_id: i + 1,
      kills: 0, deaths: 0, assists: 1, kills_log: [],
    })),
  };
  Object.assign(m.players[1], {
    deaths: 4, times: [-60, 0, 60, 600, 660], gold_t: [0, 600, 680, 5300, 5620],
    lh_t: [0, 0, 1, 71, 76], lane_efficiency_pct: 107,
    stuns: 17.375, life_state_dead: 170, camps_stacked: 3, obs_placed: 2, sen_placed: 4,
    observer_kills: 1, sentry_kills: 99,
    obs_log: [{ time: 30, key: "[private]" }, { time: -35 }],
    purchase_log: [
      { time: 915, key: "pipe" }, { time: 40, key: "recipe_force_staff" },
      { time: 425, key: "force_staff" }, { time: 61, key: "boots" }, { time: -22, key: "boots" },
    ],
  });
  m.players[5].kills = 4;
  m.players[5].kills_log = [-37, 0, 599, 600].map(time => ({ time, key: "npc_dota_hero_axe" }));
  return m;
}

describe("private coaching measurements", () => {
  it("uses timestamps, enemy credit, actual observer placements and the earliest qualifying purchases", () => {
    const m = fixture();
    expect(coachReplay(m, m.players[1])).toEqual({
      lastHits10: 71, gold10: 5300, laneEfficiency: 107, deaths10: 2,
      observerWards: 2, sentryWards: 4, dewards: 1, stacks: 3, stuns: 17.375,
      deadSeconds: 170, firstWard: -35, firstBoots: -22,
      firstUtility: { key: "force_staff", seconds: 425 },
    });
    expect(coachReplay(m, m.players[5])?.deaths10).toBe(0);
  });

  it("omits unparsed, incomplete and invalid evidence without inventing zeros", () => {
    const m = fixture();
    const p = m.players[1];
    for (const version of [undefined, null, 0, NaN, -5, 0.5]) {
      expect(coachReplay({ ...m, version }, p)).toBeNull();
    }
    expect(coachReplay({ ...m, duration: 300 }, p)).toMatchObject({
      deaths10: null, lastHits10: null, gold10: null, laneEfficiency: null,
      firstUtility: null, observerWards: 2,
    });
    p.times = [0, 60, 600, 600, 720];
    p.obs_log = [{ time: 15 }];
    p.life_state_dead = 2500;
    p.purchase_log = [{ time: 55, key: "arcane_boots" }, { time: 77, key: "recipe_glimmer_cape" }];
    expect(coachReplay(m, p)).toMatchObject({
      firstWard: null, firstBoots: null, firstUtility: null,
      deadSeconds: null, lastHits10: null, gold10: null,
    });
    p.times = null;
    expect(coachReplay(m, p)?.lastHits10).toBeNull();
    p.times = [0, 600];
    expect(coachReplay(m, p)?.gold10).toBeNull();
    p.obs_log = [{ time: 42 }, { time: Infinity }];
    p.purchase_log = [{ time: 42, key: "boots" }, { time: NaN, key: "cyclone" }];
    expect(coachReplay(m, p)).toMatchObject({ firstWard: null, firstBoots: null, firstUtility: null });
  });

  it("withholds deaths at ten for missing, mismatched or ambiguous observations", () => {
    for (const mutate of [
      (m: OpenDotaMatch) => { m.players[6].kills_log = null; },
      (m: OpenDotaMatch) => { m.players[5].kills_log!.pop(); },
      (m: OpenDotaMatch) => { m.players[5].kills_log![1].time = 600; },
      (m: OpenDotaMatch) => { m.players[5].kills_log![1].time = m.duration + 1; },
      (m: OpenDotaMatch) => { m.players[5].kills_log![1].key = "npc_dota_hero_unknown"; },
      (m: OpenDotaMatch) => { m.players[1].deaths = 1; },
      (m: OpenDotaMatch) => { m.players[9].hero_id = 2; },
      (m: OpenDotaMatch) => { m.players[9].player_slot = 129; },
      (m: OpenDotaMatch) => { m.players[9].isRadiant = true; },
      (m: OpenDotaMatch) => { m.players.pop(); },
    ]) {
      const m = fixture();
      mutate(m);
      expect(coachReplay(m, m.players[1])).toMatchObject({ deaths10: null, observerWards: 2 });
    }
  });

  it("bounds stored values, retains measured zeros and removes arbitrary fields", () => {
    expect(parseCoachReplay({ firstUtility: { key: "random", seconds: 8 }, firstWard: "42", dewards: -1 })).toBeNull();
    expect(parseCoachReplay({
      observerWards: 0, stuns: Infinity, firstWard: -20, firstBoots: -1_000,
      lastHits10: 0, deaths10: 10.1, stacks: 1e8, gold10: -Infinity, arbitrary: 5,
      firstUtility: { key: "lotus_orb", seconds: 1, secret: "never retained" },
    })).toEqual({
      lastHits10: 0, gold10: null, laneEfficiency: null, deaths10: null,
      observerWards: 0, sentryWards: null, dewards: null, stacks: null, stuns: null,
      deadSeconds: null, firstWard: null, firstBoots: null,
      firstUtility: { key: "lotus_orb", seconds: 1 },
    });
  });

  it("round trips only compact facts through saved evidence and ignores provider aggregate keys", () => {
    const m = fixture();
    Object.assign(m.players[1], { coachReplay: { firstBoots: 9999, stacks: 111 } });
    Object.assign(m.players[6], { coachReplay: { stacks: 999 } });
    const payload = serializeImportEvidence(m);
    expect(payload).not.toMatch(/kills_log|purchase_log|obs_log|private|npc_dota_hero|recipe_force_staff/);
    expect(Buffer.byteLength(payload)).toBeLessThan(64 * 1024);
    const stored = readImportEvidence(payload, String(m.match_id))!;
    expect(stored.players[1]).not.toHaveProperty("coachReplay");
    expect(coachReplay(stored, stored.players[1])).toMatchObject({ firstBoots: -22, stacks: 3, deaths10: 2 });
    expect(coachReplay(stored, stored.players[6])?.stacks).toBeNull();
    // An ordinary JSON field from an API response cannot stand in for a trusted cache read.
    const spoof = JSON.parse(payload);
    expect(coachReplay(spoof, spoof.players[1])).toBeNull();
    expect(buildPlayers(stored, new Map())).toEqual(buildPlayers(m, new Map()));
    const twice = readImportEvidence(serializeImportEvidence(stored), String(m.match_id))!;
    expect(buildPlayers(twice, new Map())).toEqual(buildPlayers(m, new Map()));
  });

  it("keeps facts out of public, projection and scrim readers, and preserves historical lines", () => {
    const m = fixture();
    const lines = buildPlayers(m, new Map());
    const json = JSON.stringify(lines);
    expect(lines[1].coachReplay?.deaths10).toEqual(2);
    expect(buildPlayers(m, new Map(), "scrim")[1]).not.toHaveProperty("coachReplay");
    expect(buildPlayers({ ...m, version: null }, new Map())[1]).not.toHaveProperty("coachReplay");
    expect(parseGamePlayers(json)[1]).not.toHaveProperty("coachReplay");
    expect(decodeGamePlayers(json).players[1]).not.toHaveProperty("coachReplay");
    const report = decodeGamePlayers(json, { coach: true, durationSecs: m.duration });
    expect(report.completeRoster).toBe(true);
    expect(report.players[1].coachReplay).toEqual(lines[1].coachReplay);
    const corrected = JSON.stringify([{ ...lines[1], deaths: 1 }]);
    expect(decodeGamePlayers(corrected, { coach: true, durationSecs: 300 }).players[0].coachReplay)
      .toMatchObject({ firstUtility: null, deaths10: null, firstWard: -35 });
    expect(buildParticipantProjection(json).rows[1]).not.toHaveProperty("coachReplay");
    expect(decodeGamePlayers(JSON.stringify([{ ...lines[1], coachReplay: "invalid" }]), { coach: true, durationSecs: m.duration })
      .players[0]).not.toHaveProperty("coachReplay");
  });
});

describe("replay facts against an actual scorecard", () => {
  it("drops impossible timings and early deaths while retaining usable stats", () => {
    const facts = { firstWard: -3, firstBoots: 902, lastHits10: 30, deadSeconds: 901, deaths10: 3 };
    expect(parseCoachReplay(facts, 900, 2)).toMatchObject({
      firstWard: -3, firstBoots: null, lastHits10: 30, deadSeconds: null, deaths10: null,
    });
    expect(parseCoachReplay({ lastHits10: 20, firstWard: 600 }, 599, 3)).toBeNull();
  });

  it("allows legacy scorecards with unknown duration but rejects unsupported provider IDs", () => {
    expect(canCheckReplay("1234567", 1800)).toBe(true);
    expect(canCheckReplay("1", 0)).toBe(true);
    expect(savedReplay({ firstBoots: 150 }, 0, 1)?.firstBoots).toBe(150);
    expect(canCheckReplay("1", -1)).toBe(false);
    expect(canCheckReplay("1234567890123456", 600)).toBe(false);
    expect(canCheckReplay("unknown", 2800)).toBe(false);
  });
});
