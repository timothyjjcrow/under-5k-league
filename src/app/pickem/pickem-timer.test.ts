import { afterEach, describe, expect, it, vi } from "vitest";
import { atPickDeadline } from "@/components/pickem-timer";

describe("Pick'em kickoff timer", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps fixtures beyond the browser timer limit open until kickoff", () => {
    vi.useFakeTimers();
    const lock = vi.fn();
    const duration = 35 * 24 * 60 * 60 * 1000;
    atPickDeadline(Date.now() + duration, lock);
    vi.advanceTimersByTime(duration - 1);
    expect(lock).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(lock).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cancels the rearmed timer when a fixture is rescheduled", () => {
    vi.useFakeTimers();
    const lock = vi.fn();
    const cancel = atPickDeadline(Date.now() + 2_200_000_000, lock);
    vi.advanceTimersByTime(2_147_483_647);
    cancel();
    vi.runAllTimers();
    expect(lock).not.toHaveBeenCalled();
  });

  it("locks on the next tick when the page arrives after kickoff", () => {
    vi.useFakeTimers();
    const lock = vi.fn();
    atPickDeadline(Date.now() - 50, lock);
    vi.advanceTimersByTime(0);
    expect(lock).toHaveBeenCalledOnce();
  });
});
