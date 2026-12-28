"use client";

import { pushToast } from "@/components/toaster";
import { useFollows } from "@/components/follows";
import type { FollowedKind } from "@/lib/followed-ids";
import { cn } from "@/lib/utils";

/** The one mark for "you follow this": filled when you do. */
export function Star({ filled, className }: { filled: boolean; className?: string }) {
  return (
    <svg aria-hidden width="18" height="18" viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"}
      stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" className={className}>
      <path d="M12 2.5l3 6.1 6.7 1-4.85 4.7L18 21l-6-3.16L6 21l1.15-6.7-4.85-4.7 6.7-1z" />
    </svg>
  );
}

/**
 * One tap to follow, for a row in a list. It never turns alerts on: those are
 * chosen with the Follow button on the team's, player's or caster's own page.
 */
export function FollowStar({ kind, id, name, label = false, className }: {
  kind: FollowedKind; id: string; name: string;
  /** Show the word beside the star. */
  label?: boolean;
  className?: string;
}) {
  const { followed, toggle, signedIn } = useFollows(kind);
  const on = followed.includes(id);
  return (
    <button
      type="button"
      aria-label={`Follow ${name}`}
      aria-pressed={on}
      title={on ? `Unfollow ${name}` : `Follow ${name}`}
      onClick={() => {
        if (toggle(id, name) === on) return;
        pushToast("info", on ? `Unfollowed ${name}.`
          : signedIn ? `Following ${name}.` : `Following ${name} on this device.`);
      }}
      className={cn(
        "relative inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-lg text-sm font-medium transition-colors hover:bg-surface-3/60 hover:text-accent focus-visible:-outline-offset-2",
        label ? "px-2" : "w-11 self-center",
        on ? "text-accent" : "text-muted",
        className,
      )}
    >
      <Star filled={on} />
      {label ? (on ? "Following" : "Follow") : null}
    </button>
  );
}
