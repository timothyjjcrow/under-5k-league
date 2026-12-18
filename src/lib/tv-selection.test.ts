import { expect, it } from "vitest";
import {
  channelGroups, featuredFirst, focusSound, liveGuide, multiviewPath, playingScreens, replaceScreen, requestedSeries,
  screenId, selectAngle, sharedView, swapScreens, tune, watchPath, type TvStream,
} from "./tv-selection";

function feed(login: string, id = "final") {
  return { login, url: `https://twitch.tv/${login}`, label: "Spectator", name: login,
    match: { id, home: "Sun", away: "Moon", homeScore: 1, awayScore: 0, bestOf: 3 } } satisfies TvStream;
}
const cast = feed("caster");
const pov = feed("player");
const other = feed("other", "second");
const host = "eu.ggd2l.com";

it("shares visual positions while keeping the same players and DOM slots across moves", () => {
  const pair = tune(tune([], cast, host, false), pov, host, true);
  const swapped = swapScreens(pair, pair[0].id, pair[1].id);
  expect(swapped[0]).toBe(pair[1]);
  expect(swapped[1]).toBe(pair[0]);
  expect(swapScreens(swapped, "ended", pair[0].id)).toBe(swapped);
  const ids = new URL(multiviewPath(swapped), "https://" + host).searchParams.getAll("view");
  expect(sharedView(ids, [cast, pov])).toEqual([pov, cast]);
  const replaced = replaceScreen(swapped, pair[0].id, other, host);
  const audio = focusSound(replaced, screenId(other), [pov, other], host);
  expect(audio.map(s => s.slot)).toEqual([1, 0]);
  const added = tune([audio[0]], cast, host, true);
  expect(added.map(s => s.slot)).toEqual([1, 2]);
  const three = tune(added, other, host, true);
  const featured = featuredFirst(three, screenId(other));
  expect(featured.map(s => s.slot)).toEqual([3, 1, 2]);
  expect(swapScreens(featured, screenId(other), screenId(cast)).map(s => s.slot)).toEqual([2, 1, 3]);
  expect(featuredFirst(three, "stale")).toBe(three);
});

it("changes just the chosen tile and ignores duplicate channels and retired tiles", () => {
  const initial = tune(tune([], cast, host, false), pov, host, true);
  const swapped = replaceScreen(initial, initial[0].id, other, host);
  expect(swapped[1]).toBe(initial[1]);
  expect(new URL(swapped[0].src).searchParams.get("muted")).toBe("true");
  expect(playingScreens(swapped, [cast, pov, other]).map(s => s.stream)).toEqual([other, pov]);
  expect(replaceScreen(swapped, initial[0].id, cast, host)).toBe(swapped);
  expect(replaceScreen(swapped, swapped[0].id, pov, host)).toBe(swapped);
});

it("shares the screen order, dropping switched, duplicate and unverified channels before playback", () => {
  const pair = tune(tune([], pov, host, false), other, host, true);
  const path = multiviewPath(pair);
  expect(path).not.toContain(host);
  const ids = new URL(path, "https://" + host).searchParams.getAll("view");
  expect(sharedView(ids, [other, pov])).toEqual([pov, other]);
  expect(sharedView([ids[0], "unlisted", ...ids], [other, pov])).toEqual([pov, other]);
  expect(sharedView(ids, [feed("player", "elsewhere"), other])).toEqual([other]);
  expect(sharedView("https://example.org", [other, pov])).toEqual([]);
  expect(sharedView([...ids, ...ids, ids[0]], [other, pov])).toEqual([]);
});

it("can promote a verified channel but cannot turn a query parameter into a listing", () => {
  const live = [cast, other, pov];
  expect(channelGroups(live, "unlisted")).toEqual([[cast, pov], [other]]);
  expect(channelGroups(live, "other")).toEqual([[other], [cast, pov]]);
  expect(channelGroups(live, "player")).toEqual([[pov, cast], [other]]);
  expect(live).toEqual([cast, other, pov]);
});

it("retains playback through score changes but drops a switched, stopped or stale channel", () => {
  const initial = tune([], cast, host, false);
  const pair = tune(initial, other, host, true);
  const updated = { ...other, match: { ...other.match, awayScore: 1 } };
  const [remaining] = playingScreens(pair, [feed("caster", "second"), updated]);
  expect(remaining).toEqual({ ...pair[1], stream: updated });
  expect(playingScreens(pair, [updated])).toEqual([remaining]);
  expect(playingScreens(pair, [])).toEqual([]);
});

it("adds muted screens only once up to four, or replaces the entire selection", () => {
  const screens = [cast, pov, other, feed("fourth")].reduce<ReturnType<typeof tune>>(
    (s, f) => tune(s, f, host, true), [],
  );
  expect(screens).toHaveLength(4);
  expect(tune([screens[0]], cast, host, true)).toEqual([screens[0]]);
  expect(tune(screens, feed("extra"), host, true)).toBe(screens);
  expect(screens.map((s) => new URL(s.src).searchParams.get("muted"))).toEqual([null, "true", "true", "true"]);
  expect(tune(screens, pov, host, false)).toEqual(tune([], pov, host, false));
});

function player(login: string): TvStream {
  return {
    login, name: login, userId: "user-" + login, avatarUrl: null,
    url: `https://twitch.tv/${login}`, label: "Dota 2", match: null,
  };
}

it("groups player streams separately after series unless a player link was requested", () => {
  const one = player("one");
  const two = player("two");
  const live = [one, cast, two, other, pov];
  expect(channelGroups(live)).toEqual([[cast, pov], [other], [one, two]]);
  expect(channelGroups(live, "two")).toEqual([[two, one], [cast, pov], [other]]);
  expect(channelGroups([one, two], "unlisted")).toEqual([[one, two]]);
});

it("can mix player and match streams but never follows a switch between them", () => {
  const pub = player("one");
  const pair = tune(tune([], cast, host, false), pub, host, true);
  expect(new URL(pair[1].src).searchParams.get("muted")).toBe("true");
  expect(playingScreens(pair, [pub, cast]).map(s => s.stream)).toEqual([cast, pub]);
  expect(playingScreens(pair, [feed("one"), cast]).map(s => s.stream)).toEqual([cast]);
  expect(playingScreens(pair, [pub, player(cast.login)]).map(s => s.stream)).toEqual([pub]);
});

it("preserves the series across switched channels and cannot promote an unverified match", () => {
  const first = { ...pov, kind: "pov" as const };
  const final = { ...cast, kind: "commentary" as const };
  const pub = player("pub");
  expect(watchPath(first)).toBe("/watch?match=final&channel=player");
  expect(watchPath(pub)).toBe("/watch?channel=pub");
  expect(liveGuide([other, pub, first, final], "final", "other", "auto")).toMatchObject({
    spotlight: final, unavailable: true,
  });
  expect(liveGuide([pub, other], "final", "pub", "pov").spotlight).toBeUndefined();
  expect(liveGuide([pub, other], "final", undefined, "auto").spotlight).toBeUndefined();
  expect(liveGuide([pub, other], undefined, "pub", "auto").spotlight).toBe(pub);
  expect(liveGuide([first, other], "final", "player", "auto").spotlight).toBe(first);
  expect(requestedSeries("a-b_233")).toBe("a-b_233");
  for (const invalid of ["", ["id", "id"], "//phish", "../other", "x".repeat(129)]) {
    expect(requestedSeries(invalid)).toBeNull();
    expect(liveGuide([first, pub], requestedSeries(invalid), "pub", "auto").spotlight).toBeUndefined();
  }
});

it("honors the chosen angle before automatic ranking but never overrides a direct channel invitation", () => {
  const first = { ...pov, kind: "pov" as const };
  const final = { ...cast, kind: "commentary" as const };
  const observer = { ...other, kind: "spectator" as const };
  expect(selectAngle([first, observer, final], "auto")).toBe(final);
  expect(selectAngle([first, observer], "commentary")).toBe(observer);
  expect(selectAngle([first, observer, final], "pov")).toBe(first);
  expect(selectAngle([first, observer, final], "pov", "caster")).toBe(final);
  expect(selectAngle([], "pov")).toBeUndefined();
});

it("shares mixed TV grids and changes audio without rebuilding unaffected Twitch URLs", () => {
  const pub = player("pub");
  const live = [cast, pov, pub];
  const original = live.reduce<ReturnType<typeof tune>>((s, f) => tune(s, f, host, true), []);
  const shared = new URL(multiviewPath(original), "https://" + host).searchParams.getAll("view");
  expect(sharedView(shared, live)).toEqual(live);
  const next = focusSound(original, screenId(pub), live, host);
  expect(next.map(s => new URL(s.src).searchParams.get("muted"))).toEqual(["true", "true", null]);
  expect(next[1]).toEqual(original[1]);
  expect(next.map(s => s.id)).toEqual(original.map(s => s.id));
  expect(focusSound(next, "invalid", live, host)).toBe(next);
  const muted = focusSound(next, null, [cast, pov], host);
  expect(muted).toHaveLength(2);
  expect(muted.every(item => item.src.includes("muted=true"))).toBe(true);
});
