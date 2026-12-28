"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "@/components/app-link";
import { useTeamPins } from "@/components/team-pins";
import { Button, textLink } from "@/components/ui";
import type { TvGuide } from "@/lib/tv-guide";

const preference = "league.tv.teamsFirst";
function savedOrder() {
  try { return localStorage.getItem(preference) === "1"; } catch { return false; }
}
function subscribe(change: () => void) {
  window.addEventListener("storage", change);
  return () => window.removeEventListener("storage", change);
}

export function useGuideOrder(guide: TvGuide) {
  const { pinned } = useTeamPins(guide.seasonId ?? "");
  const saved = useSyncExternalStore(subscribe, savedOrder, () => false);
  const [temporary, setTemporary] = useState<boolean | null>(null);
  const enabled = temporary ?? saved;
  const matches = new Set(guide.fixtures.filter(f => pinned.includes(f.home.id) || pinned.includes(f.away.id)).map(f => f.id));
  function toggle() {
    try {
      localStorage.setItem(preference, enabled ? "0" : "1");
      window.dispatchEvent(new StorageEvent("storage", { key: preference }));
      setTemporary(null);
    } catch { setTemporary(!enabled); }
  }
  return { enabled, toggle, matches, hasPins: pinned.length > 0 };
}

export type GuideOrder = ReturnType<typeof useGuideOrder>;

export function TeamOrder({ order }: { order: GuideOrder }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3">
      <Button variant={order.enabled ? "selected" : "secondary"} size="sm" className="min-h-11 sm:min-h-9"
        aria-pressed={order.enabled} onClick={order.toggle}>
        <span aria-hidden>★</span> My teams first
      </Button>
      {order.enabled && !order.hasPins && (
        <Link href="/teams" className={textLink("inline-flex min-h-11 items-center text-sm")}>Pin teams →</Link>
      )}
    </div>
  );
}
