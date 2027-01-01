"use client";

import { useState, type ReactNode } from "react";
import { FoldChevron } from "@/components/ui";

/**
 * A live game the viewer isn't in, on one line under what is theirs: the
 * queue, or their own game (Tim, 2026-12-28: "queue first"). `children`
 * hears whether it is open, so a folded game never pins its clock under the
 * site header.
 */
export function OtherGameFold({
  name,
  code,
  text,
  jumpGroup,
  defaultOpen = false,
  children,
}: {
  name: string;
  code: string;
  text: ReactNode;
  jumpGroup?: string;
  /** Open for an admin with no game of their own: they came to run it. */
  defaultOpen?: boolean;
  children: (open: boolean) => ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <details
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
      data-jump-group={jumpGroup}
      aria-label={name}
      className="group/game rounded-[var(--radius)] border border-line bg-[color-mix(in_srgb,var(--color-surface)_40%,var(--color-bg))]"
    >
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-4 text-sm text-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 [&::-webkit-details-marker]:hidden">
        <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-success" />
        <h2 className="flex shrink-0 items-center gap-2 font-medium text-fg">
          {name}
          <span className="font-mono text-[11px] font-normal text-muted">#{code}</span>
        </h2>
        <span className="min-w-0 flex-1 truncate">{text}</span>
        <FoldChevron className="text-muted group-open/game:rotate-180" />
      </summary>
      <div className="space-y-3 border-t border-line p-2.5 sm:p-4">{children(open)}</div>
    </details>
  );
}
