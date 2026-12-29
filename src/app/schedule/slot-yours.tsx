"use client";

import { useSyncExternalStore } from "react";
import { slotOnClock } from "@/lib/match-night";

const never = () => () => {};

/** " · Sunday, 3:00 AM your time", when the reader's clock differs. */
export function SlotYours({ ts }: { ts: number }) {
  // Only the browser knows the reader's zone, so the server prints nothing.
  const text = useSyncExternalStore(never, () => slotOnClock(ts), () => null);
  return text ? <>{" "}<span className="block sm:inline"><span className="max-sm:hidden">· </span>{text} your time</span></> : null;
}
