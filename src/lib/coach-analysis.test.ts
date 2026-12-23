import { describe, expect, it } from "vitest";
import { analyzeCoach, type CoachReport } from "./coach-analysis";
import type { CoachGame, CoachReplay } from "./coach-types";

function replay(fields: Partial<CoachReplay> = {}): CoachReplay {
  return {
    lastHits10: null, gold10: null, laneEfficiency: null, deaths10: null,
    observerWards: null, sentryWards: null, dewards: null, stacks: null,
    stuns: null, deadSeconds: null, firstWard: null, firstBoots: null,
    firstUtility: null, ...fields,
  };
}

function game(fields: Partial<CoachGame> = {}): CoachGame {
  return {
    id: "game", matchId: "series", dotaMatchId: "123", heroId: 2, userId: "me",
    durationSecs: 1800, startTime: 10_000, won: true, position: 3,
    positionSource: "played", mmr: 3000, kills: 2, deaths: 3, assists: 5,
    teamKills: 10, gpm: 500, xpm: 600, lastHits: 150,
    heroDamage: 18_000, towerDamage: 300, replay: null, ...fields,
  };
}

function mine(n: number, fields: Partial<CoachGame> = {}) {
  return Array.from({ length: n }, (_, i) => game({ id: "game-" + i, ...fields }));
}

function peers(n = 20, fields: Partial<CoachGame> = {}) {
  return Array.from({ length: n }, (_, i) => game({
    userId: "opponent-" + (i % 5), id: "peer-game-" + Math.floor(i / 5), ...fields,
  }));
}

function metric(report: CoachReport, key: string) {
  const item = report.metrics.find(m => m.key === key);
  if (!item) throw new Error("Missing metric " + key);
  return item;
}

describe("personal coach measurements", () => {
  it("returns no report for missing or mixed owners", () => {
    const none = { metrics: [], focus: [], strengths: [] };
    expect(analyzeCoach([], peers())).toEqual(none);
    expect(analyzeCoach([game(), game({ userId: "someone-else" })], peers())).toEqual(none);
  });

  it("measures a game in its own units, then averages appearances equally across durations", () => {
    const report = analyzeCoach([
      game({ replay: replay({ stuns: 9, deadSeconds: 180, dewards: 3 }) }),
      game({ id: "long", durationSecs: 3600, replay: replay({ stuns: 6, deadSeconds: 180, dewards: 3 }) }),
    ], []);
    expect(metric(report, "participation")).toMatchObject({ value: 70, unit: "%" });
    expect(metric(report, "deathsPer10")).toMatchObject({ value: 0.75, lower: true });
    expect(metric(report, "stuns").value).toBe(2);
    expect(metric(report, "deadSeconds")).toMatchObject({ value: 7.5, unit: "%" });
    expect(metric(report, "dewards").value).toBe(0.75);
    expect(metric(report, "heroDamage").value).toBe(450);
    expect(metric(report, "towerDamage").value).toBe(7.5);
    expect(metric(report, "lastHits").value).toBe(3.75);
  });

  it("preserves pregame, zero and missing purchases as distinct cases", () => {
    const report = analyzeCoach([
      game({ replay: replay({ firstWard: -60, firstBoots: 0, firstUtility: { key: "pipe", seconds: 1250 } }) }),
      game({ id: "other", replay: replay({ firstWard: 0, firstBoots: null }) }),
      game({ id: "other-item", replay: replay({ firstUtility: { key: "boots", seconds: 5 } }) }),
      game({ id: "legacy" }),
    ], []);
    expect(metric(report, "firstWard")).toMatchObject({ unit: "time", value: -30, count: 2 });
    expect(metric(report, "firstBoots")).toMatchObject({ value: 0, count: 1 });
    expect(metric(report, "firstUtility")).toMatchObject({ value: 1250, count: 1 });
    expect(metric(report, "firstUtility").definition).toContain("Pipe of Insight");
  });

  it("omits absent and invalid data without blanking the rest of a game", () => {
    const report = analyzeCoach([
      game({ durationSecs: 0, teamKills: 0, xpm: NaN, replay: null }),
      game({ id: "short", durationSecs: 599, teamKills: 4, xpm: Infinity,
        replay: replay({ firstWard: 800, deadSeconds: 601, deaths10: 0, lastHits10: 12 }) }),
      game({ id: "zero", teamKills: null, xpm: null, replay: replay({ lastHits10: 0, observerWards: 0 }) }),
    ], []);
    expect(metric(report, "deathsPer10").count).toBe(2);
    expect(metric(report, "observerWards")).toMatchObject({ value: 0, count: 1 });
    expect(metric(report, "lastHits10")).toMatchObject({ value: 0, count: 1 });
    for (const key of ["participation", "xpm", "deaths10", "firstWard", "deadSeconds"]) {
      expect(report.metrics.some(m => m.key === key)).toBe(false);
    }
  });

  it("uses the latest measured game and a distinct contrasting example, never a peer or duplicate", () => {
    const selected = [
      game({ id: "missing" }),
      game({ id: "latest", replay: replay({ lastHits10: 20, firstWard: -17 }) }),
      game({ id: "latest", replay: replay({ lastHits10: 99 }) }),
      game({ id: "older", replay: replay({ lastHits10: 0, firstWard: -17 }) }),
      game({ id: "oldest", replay: replay({ lastHits10: 29 }) }),
    ];
    const report = analyzeCoach(selected, peers(20, { replay: replay({ lastHits10: 88 }) }));
    expect(metric(report, "lastHits10").examples).toEqual([{ index: 1, value: 20 }, { index: 3, value: 0 }]);
    expect(metric(report, "firstWard").examples).toEqual([{ index: 1, value: -17 }]);
    expect(metric(report, "gpm").examples).toEqual([{ index: 0, value: 500 }]);
  });

  it("reports newest versus oldest halves and ignores the odd middle game", () => {
    const games = mine(7).map((g, i) => ({ ...g, gpm: i < 3 ? 450 : i === 3 ? 900 : 600 }));
    const item = metric(analyzeCoach(games, []), "gpm");
    expect(item).toMatchObject({ count: 7, recent: 450, previous: 600, recentCount: 3, previousCount: 3 });
    expect(item.value).toBeCloseTo(4050 / 7);
  });

  it("holds back trends until both halves have enough valid observations", () => {
    const games = mine(8).map((g, i) => ({ ...g, gpm: i < 6 ? 500 : null }));
    expect(metric(analyzeCoach(games, []), "gpm")).toMatchObject({
      count: 6, recent: null, previous: null, recentCount: 4, previousCount: 2,
    });
  });
});

describe("coach comparisons", () => {
  it("uses the median known rating, includes band boundaries and stops at the narrow band", () => {
    const games = [2800, 3200, 3300, 5000, null, 0].map((mmr, i) => game({ mmr, id: "game-" + i }));
    const others: CoachGame[] = peers().map((g, i) => ({ ...g, mmr: i % 2 ? 2850 : 3650, gpm: i % 2 ? 450 : 550 }));
    others.push(game({ mmr: 3651, gpm: 1000, userId: "farther" }));
    expect(metric(analyzeCoach(games, others), "gpm")).toMatchObject({
      baseline: 500, sample: 20, players: 5, spread: 400, position: 3,
    });
  });

  it("widens separately for each metric, counting only peers with an observation", () => {
    const games = mine(3, { replay: replay({ deaths10: 0 }) });
    const others = peers(20, { replay: replay({ deaths10: 1 }) });
    others[0].replay = null;
    others.push(game({ userId: "wide", mmr: 2200, replay: replay({ deaths10: 0 }) }));
    const report = analyzeCoach(games, others);
    expect(metric(report, "gpm")).toMatchObject({ spread: 400, sample: 20 });
    expect(metric(report, "deaths10")).toMatchObject({ spread: 800, sample: 20, players: 6, baseline: 0.95 });
  });

  it("does not count self, other positions, unknown ratings, duplicate appearances or out-of-band peers", () => {
    const others = peers(19);
    others.push(others[0], game(), game({ userId: "wrong", position: 2 }), game({ userId: "high", mmr: 3801 }),
      game({ userId: "unknown", mmr: null }), game({ userId: "unranked", mmr: 0 }));
    expect(metric(analyzeCoach(mine(3), others), "gpm")).toMatchObject({
      baseline: null, spread: null, sample: 19, players: 5,
    });
  });

  it("requires five distinct peers with a reading, even across twenty or more appearances", () => {
    const others = peers(30).filter(g => g.userId !== "opponent-4");
    expect(metric(analyzeCoach(mine(3), others), "gpm")).toMatchObject({
      sample: 24, players: 4, baseline: null,
    });
    others.push(game({ userId: "wider", mmr: 3800 }));
    expect(metric(analyzeCoach(mine(3), others), "gpm")).toMatchObject({
      sample: 25, players: 5, spread: 800, baseline: 500,
    });
  });

  it("requires three distinct own readings plus one known position and a known rating", () => {
    const games = mine(3);
    for (const selected of [
      mine(2), [...mine(2), games[0]], mine(3, { mmr: null }), mine(3, { position: null }),
      [...games, game({ position: 4 })], [...games, game({ position: null })],
    ]) {
      const report = analyzeCoach(selected, peers(25, { gpm: 200 }));
      expect(metric(report, "gpm").baseline).toBeNull();
      expect(report.focus).toEqual([]);
      expect(report.strengths).toEqual([]);
    }
    games[0].gpm = null;
    const report = analyzeCoach(games, peers(25));
    expect(metric(report, "gpm").baseline).toBeNull();
    expect(metric(report, "xpm").baseline).toBe(600);
  });

  it("keeps private references and ratings out of aggregate output", () => {
    const report = analyzeCoach(mine(4, { mmr: 3127 }), peers(20, { mmr: 3221 }));
    expect(JSON.stringify(report)).not.toMatch(/opponent-|userId|heroId|matchId|3127|3221/);
  });
});

describe("practice prompts", () => {
  it("honors direction, avoids repeating related measures and prioritizes the largest practical gaps", () => {
    const report = analyzeCoach(
      mine(6, { deaths: 7, gpm: 400, replay: replay({ lastHits10: 15, deaths10: 2 }) }),
      peers(20, { deaths: 3, gpm: 550, xpm: 500, replay: replay({ lastHits10: 45, deaths10: 1 }) }),
    );
    expect(report.focus.map(m => m.key)).toEqual(["lastHits10", "deathsPer10"]);
    expect(report.strengths.map(m => m.key)).toEqual(["xpm"]);
    expect(report.focus.every(m => m.drill.length > 20)).toBe(true);
  });

  it("offers ward coverage to supports and farm practice to cores from the same stats", () => {
    for (const position of [1, 2, 3, 4, 5]) {
      const report = analyzeCoach(
        mine(4, { position, gpm: 400, replay: replay({ observerWards: 0 }) }),
        peers(20, { position, gpm: 550, replay: replay({ observerWards: 6 }) }),
      );
      expect(report.focus.map(m => m.key)).toEqual(position <= 3 ? ["gpm"] : ["observerWards"]);
    }
  });

  it("avoids judging tiny differences or treating earlier item purchases as inherently better", () => {
    const report = analyzeCoach(
      mine(3, { gpm: 499, replay: replay({ firstBoots: 10, firstUtility: { key: "pavise", seconds: 600 } }) }),
      peers(20, { replay: replay({ firstBoots: 300, firstUtility: { key: "pipe", seconds: 1400 } }) }),
    );
    expect(report.focus).toEqual([]);
    expect(report.strengths).toEqual([]);
  });
});
