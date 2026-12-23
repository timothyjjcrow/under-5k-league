import { describe, expect, it } from "vitest";
import type { WrappedStory } from "./wrapped";
import { controlPlayback, startPlayback, swipeStep, wantsPlayback, wrappedCopy } from "./wrapped-playback";

describe("Wrapped playback", () => {
  const first = startPlayback(0, 3);
  const tick = { type: "tick", from: 0 } as const;
  it("waits for explicit playback with reduced motion or a shared moment", () => {
    expect(wantsPlayback(first, 3, true)).toBe(false);
    expect(wantsPlayback(first, 3, false)).toBe(true);
    const playing = controlPlayback(first, { type: "toggle", reduced: true }, 3);
    expect(wantsPlayback(playing, 3, true)).toBe(true);
    expect(wantsPlayback(startPlayback(1, 3), 3, false)).toBe(false);
    expect(wantsPlayback(startPlayback(0, 3, true), 3, false)).toBe(false);
    expect(startPlayback(-1, 3)).toEqual(first);
    expect(startPlayback(3, 3)).toEqual(first);
  });
  it("keeps manual selections and pauses safe against delayed callbacks", () => {
    const next = controlPlayback(first, { type: "jump", to: 1 }, 3);
    expect(next).toEqual({ index: 1, mode: "pause" });
    expect(controlPlayback(next, { type: "tick", from: 1 }, 3)).toBe(next);
    const resume = controlPlayback(next, { type: "toggle", reduced: false }, 3);
    expect(controlPlayback(resume, tick, 3)).toBe(resume);
    const stop = controlPlayback(first, { type: "pause" }, 3);
    expect(controlPlayback(stop, tick, 3)).toBe(stop);
    expect(controlPlayback(first, { type: "jump", to: -1 }, 3)).toEqual(stop);
    expect(controlPlayback(first, { type: "jump", to: 3 }, 3).index).toBe(2);
  });
  it("stops at the final slide until a replay and never chains a second timer", () => {
    const second = controlPlayback(first, tick, 3);
    expect(wantsPlayback(second, 3, false)).toBe(true);
    const last = controlPlayback(second, { type: "tick", from: 1 }, 3);
    expect(last.index).toBe(2);
    expect(wantsPlayback(last, 3, false)).toBe(false);
    expect(controlPlayback(last, { type: "tick", from: 2 }, 3)).toBe(last);
    expect(controlPlayback(last, { type: "toggle", reduced: false }, 3)).toEqual({ index: 0, mode: "play" });
  });
  it("ignores taps and vertical swipes and follows intentional horizontal motion", () => {
    expect(swipeStep(43, 0)).toBe(0);
    expect(swipeStep(-60, 64)).toBe(0);
    expect(swipeStep(73, -22)).toBe(-1);
    expect(swipeStep(-48, 14)).toBe(1);
  });
  it("copies only the requested slide with an escaped caption and the current league origin", () => {
    const story: WrappedStory = {
      player: "@everyone\n[free](https://x.test)", season: "S2", finished: false,
      slides: [
        { slug: "intro", kind: "intro", eyebrow: "", headline: "First", stat: "5", unit: "games", body: "", facts: [] },
        { slug: "moment", kind: "moment", eyebrow: "", headline: "Against **B**", stat: "17", unit: "kills", body: "", facts: [] },
      ],
    };
    const lines = wrappedCopy(story, 1, "p", "s 2", "https://league.example").split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain("\\@everyone");
    expect(lines[0]).not.toContain("https://");
    expect(lines[0]).toContain("S2 so far");
    expect(lines[1]).toBe("Against \\*\\*B\\*\\* · 17 kills");
    expect(lines[2]).toBe("https://league.example/players/p/wrapped?season=s+2&slide=moment");
    expect(wrappedCopy({ ...story, finished: true }, 0, "p", "s", "https://league.example")).toContain("S2 Wrapped");
  });
});
