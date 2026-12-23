"use client";

import { useCallback, useState, type ComponentProps, type ReactNode } from "react";
import Link from "@/components/app-link";
import { InhouseBoxScore } from "@/components/inhouse-box-score";
import { textLink } from "@/components/ui";

/** Keep the native disclosure and its anchor in the first response. Only the
 * newest game needs its ten player rows and grade breakdowns immediately. */
export function RecentResult({
  initiallyOpen,
  summary,
  ...score
}: ComponentProps<typeof InhouseBoxScore> & {
  initiallyOpen: boolean;
  summary: ReactNode;
}) {
  const [revealed, setRevealed] = useState(initiallyOpen);
  // Also catch a disclosure opened before hydration. Keep the table mounted
  // after the first reveal so nested grade disclosures retain their state.
  const reveal = useCallback((element: HTMLDetailsElement | null) => {
    if (element?.open) setRevealed(true);
  }, []);
  const id = score.lobby.id;
  return (
    <details
      id={`result-${id}`}
      ref={reveal}
      open={initiallyOpen}
      onToggle={event => reveal(event.currentTarget)}
      className="group scroll-mt-24 overflow-hidden rounded-[var(--radius)] border border-line bg-surface/80 shadow-sm"
    >
      <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 hover:bg-surface-2/40 [&::-webkit-details-marker]:hidden">
        {summary}
        <span aria-hidden className="shrink-0 text-muted transition-transform group-open:rotate-180">
          ▾
        </span>
      </summary>
      <div className="border-t border-line">
        {initiallyOpen || revealed ? (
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
