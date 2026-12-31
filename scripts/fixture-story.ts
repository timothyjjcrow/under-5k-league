import { HEROES } from "../src/lib/heroes";
import type { GameStory, StoryEvent } from "../src/lib/game-story";

/** A made-up but believable story for a fixture game: same seed, same story. */
export function fixtureStory(
  lines: { heroId: number; isRadiant: boolean; kills: number }[],
  radiantWin: boolean,
  durationSecs: number,
  seed: number,
): GameStory {
  let state = (seed * 2_654_435_761) % 4_294_967_296 || 1;
  const random = () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
    return state / 4_294_967_296;
  };
  const minutes = Math.floor(durationSecs / 60);
  const win = radiantWin ? 1 : -1;
  // Even for the first third, then the winner pulls away; every third game
  // the losers lead first.
  const swing = seed % 3 === 0 ? -7_000 : 900;
  const gold: number[] = [0];
  for (let m = 1; m <= minutes; m++) {
    const t = m / minutes;
    const trend = win * (t < 0.55 ? (swing * t) / 0.55 : swing + ((t - 0.55) / 0.45) * (15_000 - swing));
    gold.push(Math.round(trend + (random() - 0.5) * 1_800));
  }
  const events: StoryEvent[] = [];
  for (let i = 0; i < 6; i++) events.push({ at: 600 + Math.floor(random() * (durationSecs - 700)), kind: "tower", radiant: random() < 0.5 });
  events.push({ at: Math.floor(durationSecs * 0.58), kind: "roshan", radiant: radiantWin });
  events.push({ at: Math.floor(durationSecs * 0.84), kind: "roshan", radiant: radiantWin });
  for (const at of [0.72, 0.9]) events.push({ at: Math.floor(durationSecs * at), kind: "barracks", radiant: radiantWin });
  events.sort((a, b) => a.at - b.at);

  const used = new Set(lines.map((l) => l.heroId));
  const spare = HEROES.map((h) => h.id).filter((id) => !used.has(id));
  const ban = () => spare.splice(Math.floor(random() * spare.length), 1)[0];
  const sides = [lines.filter((l) => l.isRadiant), lines.filter((l) => !l.isRadiant)];
  const first = seed % 2;
  const draft: GameStory["draft"] = [];
  const bans = (n: number) => { for (let i = 0; i < n; i++) draft.push({ heroId: ban(), radiant: (i + first) % 2 === 0, pick: false }); };
  const picks = (from: number, to: number) => {
    for (let i = from; i < to; i++) for (const s of [first, 1 - first]) {
      if (sides[s][i]) draft.push({ heroId: sides[s][i].heroId, radiant: s === 0, pick: true });
    }
  };
  bans(7); picks(0, 1); bans(3); picks(1, 4); bans(4); picks(4, 5);

  const lanes = [1, 2, 3, 3, 1];
  const heroes = sides.flatMap((side, s) => side.map((l, i) => ({
    heroId: l.heroId,
    radiant: s === 0,
    multi: l.kills > 12 ? (seed + i) % 4 === 0 ? 5 : 3 : l.kills > 7 ? 2 : 0,
    streak: l.kills > 9 ? 4 + (seed % 7) : 0,
    lane: s === 0 ? lanes[i] : [3, 2, 1, 1, 3][i],
    gold10: i < 3 ? 3_000 + Math.floor(random() * 1_800) : 1_400 + Math.floor(random() * 700),
    observers: i > 2 ? 6 + Math.floor(random() * 10) : 0,
    sentries: i > 2 ? 5 + Math.floor(random() * 14) : 1,
    dewards: i > 2 ? Math.floor(random() * 9) : 0,
    stacks: Math.floor(random() * 6),
  })));
  const fb = heroes[Math.floor(random() * heroes.length)];
  return { draft, gold, events, heroes, firstBlood: fb ? { at: 40 + Math.floor(random() * 180), heroId: fb.heroId, radiant: fb.radiant } : null };
}
