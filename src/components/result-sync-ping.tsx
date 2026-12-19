"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { publishTvListings } from "./tv-listings";
import type { TvListing } from "@/lib/tv-discovery";
import { AUTO_SYNC } from "@/lib/constants";
import {
  syncPingSkipsPage,
  syncPingStep,
  syncPingWakesOnNavigation,
} from "@/lib/result-sync";

const STATUS_READ_TIMEOUT_MS = 10_000;

// Invisible sitewide observer for automatic result sync: reads /api/sync on
// mount, then keeps a slow heartbeat — fast (WATCH_POLL_SECONDS) while the
// server says matches are in their detection window or an inhouse game is
// live, near-free (IDLE_POLL_SECONDS) otherwise. When something landed,
// router.refresh() re-renders the page's server components, so whoever is
// parked on the dashboard/standings sees results appear on their own.
// The refresh/delay/cursor rule is pure `syncPingStep` (result-sync.ts) —
// the two-triggers rationale (why `updated` alone strands parked tabs) lives
// on it. A page that keeps itself current (`syncPingSkipsPage`: the /inhouse
// room) is skipped like a hidden tab, and leaving it wakes the loop. This
// component keeps only the timer, the inFlight latch, the visibility
// listener, and the fetch. Mounted once in the root layout; renders nothing.
export function ResultSyncPing({
  initialCursor,
}: {
  initialCursor: string | null;
}) {
  const router = useRouter();
  const pathname = usePathname();
  // Read by the loop, which outlives navigations: restarting it on each one
  // would reset its cursor baseline and refresh pages that just rendered.
  const pathRef = useRef(pathname);
  const wakeRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const from = pathRef.current;
    pathRef.current = pathname;
    if (syncPingWakesOnNavigation(from, pathname)) wakeRef.current?.();
  }, [pathname]);

  useEffect(() => {
    let alive = true;
    let inFlight = false;
    let wakePending = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    // The Server Component render supplies the causality baseline. Starting at
    // null used to make a losing FIRST concurrent heartbeat silently adopt the
    // newer cursor and leave its page stale; null here now deliberately means
    // "there was no result cursor when this page rendered."
    let lastCursor: string | null = initialCursor;
    let lastStreams: string | undefined;

    const schedule = (ms: number) => {
      if (!alive) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(tick, ms);
    };

    const tick = async () => {
      // inFlight also covers a visibilitychange firing mid-request — the
      // active call reschedules when it finishes.
      if (!alive || inFlight) return;
      if (
        document.visibilityState === "hidden" ||
        syncPingSkipsPage(pathRef.current)
      ) {
        // Hidden tabs don't ping (browsers throttle them anyway), nor does a
        // page that keeps itself current; check back lazily and let the
        // visibility listener or a navigation wake us properly.
        schedule(AUTO_SYNC.IDLE_POLL_SECONDS * 1000);
        return;
      }
      inFlight = true;
      let delay = AUTO_SYNC.IDLE_POLL_SECONDS * 1000;
      try {
        const startedAt = performance.now();
        const res = await fetch("/api/sync", {
          // A request that connects and never answers must not latch inFlight
          // forever. This endpoint is read-only now, so a short status-read
          // budget is enough; OpenDota work runs only in the cron worker.
          signal: AbortSignal.timeout(STATUS_READ_TIMEOUT_MS),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            updated?: boolean;
            watch?: boolean;
            cursor?: string | null;
            streamCursor?: string;
            tv?: TvListing[];
          };
          if (!alive) return;
          publishTvListings(data.tv ?? [], startedAt);
          const step = syncPingStep(data, lastCursor);
          delay = step.delayMs;
          lastCursor = step.cursor;
          const path = pathRef.current;
          // A stream can end between rendering any listing and the first ping.
          // Compare with what the viewer actually sees, even on a cold tab.
          const onGuide = path === "/watch" || path === "/watch/studio" || path === "/rooting" || path === "/simulator";
          const shown = document.querySelector<HTMLElement>("[data-tv-cursor]")?.dataset.tvCursor;
          const baseline = shown ?? lastStreams;
          const streamsChanged = baseline !== undefined && baseline !== data.streamCursor;
          lastStreams = data.streamCursor;
          const showsStreams = path === "/" || path === "/schedule" || onGuide || path.startsWith("/watch/casters") ||
            path.startsWith("/matches/");
          if (step.refresh || (streamsChanged && showsStreams)) router.refresh();
        }
      } catch {
        // Best-effort: a failed ping (the abort's TimeoutError included) just
        // waits for the next heartbeat.
      } finally {
        inFlight = false;
      }
      // A visibility change during an older read needs one fresh observation.
      schedule(wakePending ? 0 : delay);
      wakePending = false;
    };

    // Tabbing back to the site on match night should sync immediately, not in
    // up-to-IDLE_POLL minutes.
    const onVisibility = () => {
      if (document.visibilityState !== "visible") return;
      if (inFlight) wakePending = true;
      else tick();
    };
    document.addEventListener("visibilitychange", onVisibility);
    wakeRef.current = () => {
      if (document.visibilityState === "visible") tick();
    };
    tick();

    return () => {
      alive = false;
      wakeRef.current = null;
      document.removeEventListener("visibilitychange", onVisibility);
      if (timer) clearTimeout(timer);
    };
  }, [router, initialCursor]);

  return null;
}
