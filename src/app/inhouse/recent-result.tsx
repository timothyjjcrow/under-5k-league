"use client";

import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import Link from "@/components/app-link";
import { InhouseBoxScore } from "@/components/inhouse-box-score";
import { textLink } from "@/components/ui";

/** Keep the native disclosure and its anchor in the first response. The newest
 * game opens itself on a wide screen; on a phone its ten player rows ran about
 * two screens, between the ladder and everything under it. */
export function RecentResult({
  newest,
  summary,
  ...score
}: ComponentProps<typeof InhouseBoxScore> & {
  newest: boolean;
  summary: ReactNode;
}) {
  const [revealed, setRevealed] = useState(false);
  const details = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const element = details.current;
    if (!element) return;
    if (newest && window.matchMedia("(min-width: 64rem)").matches) element.open = true;
    // Also catch a disclosure opened before hydration. Keep the table mounted
    // after the first reveal so nested grade disclosures retain their state.
    if (element.open) setRevealed(true);
  }, [newest]);
  const id = score.lobby.id;
  return (
    <details
      id={`result-${id}`}
      ref={details}
      onToggle={event => event.currentTarget.open && setRevealed(true)}
      className="group scroll-mt-24 overflow-hidden rounded-[var(--radius)] border border-line bg-surface/80 shadow-sm"
    >
      <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 hover:bg-surface-2/40 [&::-webkit-details-marker]:hidden">
        {summary}
        <span aria-hidden className="shrink-0 text-muted transition-transform group-open:rotate-180">
          ▾
        </span>
      </summary>
      <div className="border-t border-line">
        {revealed ? (
          <InhouseBoxScore {...score} />
        ) : (
          <Link
            href={`/inhouse/history?game=${encodeURIComponent(id)}#result-${encodeURIComponent(id)}`}
            className={textLink("inline-flex min-h-11 items-center px-4 text-sm")}
          >
            Open full box score →
          </Link>
        )}
      </div>
    </details>
  );
}
