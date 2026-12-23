import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { watchRoom } from "./team-room-poll";

const page = Object.assign(new EventTarget(), { hidden: false });
const browser = { onLine: true };
const events = new EventTarget();
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", Object.assign(events, { setTimeout, clearTimeout }));
  vi.stubGlobal("document", page);
  vi.stubGlobal("navigator", browser);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("team room reads", () => {
  it("backs off quiet rooms and returns to a short interval after a change", async () => {
    const refresh = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValue(true);
    const stop = watchRoom(refresh);
    await vi.advanceTimersByTimeAsync(50_000);
    expect(refresh).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(refresh).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(25_001);
    expect(refresh).toHaveBeenCalledTimes(4);
    stop();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(refresh).toHaveBeenCalledTimes(4);
  });

  it("suspends hidden and offline reads and rechecks on return", async () => {
    const refresh = vi.fn().mockResolvedValue(false);
    const stop = watchRoom(refresh);
    page.hidden = true;
    page.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(120_000);
    expect(refresh).not.toHaveBeenCalled();
    page.hidden = false;
    page.dispatchEvent(new Event("visibilitychange"));
    expect(refresh).toHaveBeenCalledTimes(1);
    browser.onLine = false;
    events.dispatchEvent(new Event("offline"));
    await vi.advanceTimersByTimeAsync(120_000);
    expect(refresh).toHaveBeenCalledTimes(1);
    browser.onLine = true;
    events.dispatchEvent(new Event("online"));
    expect(refresh).toHaveBeenCalledTimes(2);
    stop();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(refresh).toHaveBeenCalledTimes(2);
  });
});
