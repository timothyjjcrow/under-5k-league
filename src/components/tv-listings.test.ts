import { expect, it, vi } from "vitest";
import { observeTvListings, publishTvListings } from "./tv-listings";
import { refreshViewing } from "./tv-player";
import { screenId, type TvStream } from "@/lib/tv-selection";

it("off-guide players see fresh observations even if the header is unchanged", () => {
  const observe = vi.fn();
  publishTvListings([]);
  const stop = observeTvListings(observe);
  publishTvListings([], -1);
  expect(observe).not.toHaveBeenCalled();
  publishTvListings([]);
  stop();
  publishTvListings([]);
  expect(observe).toHaveBeenCalledExactlyOnceWith([]);
});

it("when a player goes off air, the remaining screen keeps its slot and the last exit has a recovery path", () => {
  const streams: TvStream[] = ["one", "two"].map(login => ({
    login, userId: login, name: login, avatarUrl: null, url: "", label: "Dota 2", match: null,
  }));
  const screens = streams.map((stream, slot) => ({ id: screenId(stream), slot, src: stream.login }));
  const single = refreshViewing({ streams, screens, serial: 1 }, [streams[1]]);
  expect(single).toMatchObject({ screens: [screens[1]], ended: streams[0] });
  expect(refreshViewing(single, [])).toMatchObject({ screens: [], ended: streams[1] });
});
