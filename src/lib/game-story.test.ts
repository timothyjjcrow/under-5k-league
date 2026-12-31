import { describe, expect, it } from "vitest";
import payload from "../../test/fixtures/opendota-story.json";
import type { OpenDotaMatch } from "./dota";
import {
  buildGameStory, comeback, gameClock, laneResults, nextStoryCheck, parseGameStory, storyMoments,
} from "./game-story";

// A real parsed game, cut down to the fields a story reads.
const real = payload as unknown as OpenDotaMatch;
const built = buildGameStory(real)!;

describe("buildGameStory", () => {
  it("reads a real parsed game: draft in order, gold by the minute, who got what", () => {
    expect(built.parsed).toBe(true);
    const { draft, gold, events, firstBlood, heroes } = built.story;
    expect(draft).toHaveLength(23);
    expect(draft[0]).toEqual({ heroId: 121, radiant: true, pick: false });
    // Every pick was played by the side the draft gives it.
    const played = new Map(heroes.map((h) => [h.heroId, h.radiant]));
    for (const step of draft.filter((s) => s.pick)) expect(played.get(step.heroId)).toBe(step.radiant);
    expect([gold.length, gold[0], gold.at(-1)]).toEqual([44, 0, -18567]);
    expect(firstBlood).toEqual({ at: 117 + 1, heroId: 30, radiant: false });
    // A fallen Radiant tower is Dire's; Roshan went to team 3, Dire.
    expect(events[0]).toEqual({ at: 633, kind: "tower", radiant: false });
    expect(events.filter((e) => e.kind === "roshan")).toEqual([
      { at: 1599, kind: "roshan", radiant: false }, { at: 2231, kind: "roshan", radiant: false },
    ]);
    expect(events.filter((e) => e.kind === "barracks" && !e.radiant)).toHaveLength(6);
  });

  it("survives its own storage unchanged", () => {
    expect(parseGameStory(JSON.stringify(built.story))).toEqual(built.story);
  });

  it("keeps the draft before the replay is read, and nothing it would have to guess", () => {
    const early = buildGameStory({ ...real, radiant_gold_adv: null, objectives: null, version: null })!;
    expect(early.parsed).toBe(false);
    expect(early.story).toEqual({ draft: built.story.draft, gold: [], events: [], heroes: [], firstBlood: null });
  });

  it("tells no story from a payload without the fields", () => {
    expect(buildGameStory({ ...real, picks_bans: undefined, radiant_gold_adv: undefined })).toBeNull();
  });

  it("drops a gold line with a hole in it, since one gap shifts every later minute", () => {
    expect(buildGameStory({ ...real, radiant_gold_adv: [0, 100, null, 300] })!.parsed).toBe(false);
  });
});

it("parseGameStory drops what is malformed and keeps the rest", () => {
  expect(parseGameStory("{}")).toBeNull();
  expect(parseGameStory("not json")).toBeNull();
  expect(parseGameStory(JSON.stringify({
    draft: [{ heroId: 1, radiant: true, pick: true }, { heroId: "1", radiant: true, pick: true }, null],
    gold: [0, "x"], events: [{ at: 5, kind: "party", radiant: true }], heroes: [{ heroId: 1, radiant: true, multi: 9 }],
    firstBlood: { at: 3 },
  }))).toEqual({
    draft: [{ heroId: 1, radiant: true, pick: true }], gold: [], events: [], firstBlood: null,
    heroes: [{ heroId: 1, radiant: true, multi: 0, streak: 0, lane: null, gold10: null, observers: 0, sentries: 0, dewards: 0, stacks: 0 }],
  });
});

describe("what a story says", () => {
  it("compares each lane's richest hero at ten minutes", () => {
    expect(laneResults(built.story)).toEqual([
      { lane: "Top", radiantHero: 135, direHero: 42, lead: 3163 - 4496 },
      { lane: "Mid", radiantHero: 74, direHero: 120, lead: 3284 - 3827 },
      { lane: "Bottom", radiantHero: 70, direHero: 86, lead: 3982 - 2402 },
    ]);
  });

  it("names the big moments, biggest first", () => {
    const moments = storyMoments(built.story);
    expect(moments.map((m) => [m.heroId, m.text])).toEqual([
      [42, "Triple kill"], [70, "Triple kill"], [30, "First blood at 1:58"], [42, "14 kills in a row"], [30, "40 wards placed"],
    ]);
  });

  it("calls it a comeback only for the winners, from 1,000 gold down", () => {
    expect(comeback({ gold: [0, 4200, -900, -8000] }, false)).toEqual({ gold: 4200, minute: 1 });
    expect(comeback({ gold: [0, 4200, -900, 8000] }, true)).toBeNull();
    expect(comeback(built.story, false)).toBeNull();
  });

  it("shows a first blood before the horn as a minus time", () => {
    expect([gameClock(-29), gameClock(754), gameClock(0)]).toEqual(["-0:29", "12:34", "0:00"]);
    const early = { ...built.story, firstBlood: { ...built.story.firstBlood!, at: -29 } };
    expect(storyMoments(early).find((m) => m.key === "first-blood")?.text).toBe("First blood before the horn");
  });
});

it("looks for a replay three more times, and never for one Valve has deleted", () => {
  const now = Date.UTC(2026, 11, 31);
  const start = now / 1000 - 3600;
  expect([1, 2, 3, 4].map((checks) => nextStoryCheck(checks, start, now)?.getTime() ?? null))
    .toEqual([now + 30 * 60_000, now + 3 * 3_600_000, now + 24 * 3_600_000, null]);
  expect(nextStoryCheck(1, start - 15 * 86_400, now)).toBeNull();
});
