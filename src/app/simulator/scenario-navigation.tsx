"use client";

import { useRouter } from "next/navigation";
import { useTransition, type ReactNode } from "react";

/** Each link contains a complete snapshot. A second pick must see the
 * updated snapshot before it can be applied, including new bracket feeders.
 * Leave real anchor behavior intact for new tabs, copy link and no JS. */
export function ScenarioNavigation({ children }: { children: ReactNode }) {
  const [pending, transition] = useTransition();
  const router = useRouter();
  return (
    <div className="relative" aria-busy={pending} data-sim-navigation>
      <div className={pending ? "space-y-5 cursor-progress [&_a]:pointer-events-none [&_button]:pointer-events-none" : "space-y-5"}
        onClickCapture={(event) => {
          if (event.defaultPrevented || event.button || event.metaKey || event.shiftKey || event.altKey || event.ctrlKey) return;
          const node = event.target instanceof Element ? event.target.closest("a,button") : null;
          if (pending && node) {
            event.preventDefault();
            event.stopPropagation();
            return;
          }
          const href = node?.getAttribute("href");
          if (!href?.startsWith("/simulator?") || node?.getAttribute("target")) return;
          event.preventDefault();
          transition(() => router.push(href, { scroll: false }));
        }}>
        {children}
      </div>
      <div role="status" className="pointer-events-none fixed inset-x-0 bottom-20 z-40 mx-auto flex justify-center">
        {pending && <span className="rounded-full border border-line bg-surface-2 px-4 py-2 text-sm font-semibold shadow-lg">Updating picks…</span>}
      </div>
    </div>
  );
}
