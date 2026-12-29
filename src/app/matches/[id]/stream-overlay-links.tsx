"use client";

import { FoldChevron } from "@/components/ui";
import { useState } from "react";
import Link from "@/components/app-link";
import { OverlayPicker } from "@/components/overlay-picker";
import type { OverlayFixture } from "@/lib/overlay-fixtures";

export function StreamOverlayLinks({ matchId, home, away, setupHref }: {
  matchId: string;
  home: OverlayFixture["home"];
  away: OverlayFixture["away"];
  setupHref: string | null;
}) {
  const [active, setActive] = useState(false);
  return (
    <details id="match-overlay" onToggle={e => setActive(e.currentTarget.open)}
      className="group scroll-mt-20 rounded-[var(--radius)] border border-line bg-surface/70">
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 rounded-[var(--radius)] px-4 py-3 font-semibold hover:bg-surface-2/50 sm:px-5 [&::-webkit-details-marker]:hidden">
        Stream overlays for OBS
        <FoldChevron className="text-muted group-open:rotate-180" />
      </summary>
      <OverlayPicker key={matchId} active={active} match={{ id: matchId, home, away }} setupHref={setupHref} />
      <div className="border-t border-line-soft px-4 py-3 text-sm text-info sm:px-5">
        <Link href="/overlay?general=1" className="hover:underline">Get graphics without a match →</Link>
      </div>
    </details>
  );
}
