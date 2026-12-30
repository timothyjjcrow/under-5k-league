"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { FoldChevron } from "@/components/ui";
import { cn } from "@/lib/utils";

export type Fold = {
  key: string;
  label: string;
  /** What a phone's row has room for; the label still names the button. */
  short?: string;
  body: ReactNode;
};

/**
 * The things a screen needs now and then, in one row: a button each, and the
 * one that is open underneath. It keeps a live stage on one screen where a
 * stack of <details> took a line apiece. Closed bodies stay mounted, so a
 * half-typed match id survives a look at another fold.
 */
export function FoldRow({
  folds,
  lead,
  className,
}: {
  folds: readonly Fold[];
  /** A control that belongs in the row but opens nothing. */
  lead?: ReactNode;
  className?: string;
}) {
  const id = useId();
  const [open, setOpen] = useState<string | null>(null);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) body.current?.scrollIntoView({ block: "nearest" });
  }, [open]);
  if (folds.length === 0 && !lead) return null;
  return (
    <div className={cn("min-w-0", className)}>
      <div className="flex flex-wrap gap-1 max-sm:flex-nowrap sm:gap-1.5">
        {lead}
        {folds.map((fold) => (
          <button
            key={fold.key}
            type="button"
            aria-label={fold.label}
            aria-expanded={open === fold.key}
            aria-controls={`${id}-${fold.key}`}
            onClick={() => setOpen(open === fold.key ? null : fold.key)}
            className="inline-flex min-h-9 items-center justify-center gap-1 whitespace-nowrap rounded-lg border border-line bg-surface-2/40 px-2 text-xs font-medium text-muted max-sm:flex-1 max-sm:px-1 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 aria-expanded:border-accent/50 aria-expanded:text-fg"
          >
            {fold.short ? (
              <>
                <span className="sm:hidden">{fold.short}</span>
                <span className="max-sm:hidden">{fold.label}</span>
              </>
            ) : (
              fold.label
            )}
            <FoldChevron className={cn("size-3.5", open === fold.key && "rotate-180")} />
          </button>
        ))}
      </div>
      {folds.map((fold) => (
        <div
          key={fold.key}
          id={`${id}-${fold.key}`}
          ref={open === fold.key ? body : undefined}
          hidden={open !== fold.key}
          className="mt-2 scroll-mb-24 rounded-lg border border-line bg-surface-2/40 p-3"
        >
          {fold.body}
        </div>
      ))}
    </div>
  );
}
