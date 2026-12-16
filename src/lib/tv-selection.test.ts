import { expect, it } from "vitest";
import { channelGroups, multiviewPath, playingScreens, replaceScreen, sharedView, tune, type TvStream } from "./tv-selection";

function feed(login: string, id = "final"): TvStream {
  return { login, url: `https://twitch.tv/${login}`, label: "Spectator", name: login,
    match: { id, home: "Sun", away: "Moon", homeScore: 1, awayScore: 0, bestOf: 3 } };
}
const cast = feed("caster");
const pov = feed("player");
const other = feed("other", "second");
const host = "eu.ggd2l.com";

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
