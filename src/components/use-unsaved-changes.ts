"use client";

import { useEffect } from "react";

/** Native unload handles closing/reloading. Next links usually keep the
 * document alive, so ask before they can unmount an in-memory draft. */
export function useUnsavedChanges(dirty: boolean, message: string) {
  useEffect(() => {
    if (!dirty) return;
    const protect = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true; };
    const preventLoss = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey ||
        !(e.target instanceof Element)) return;
      const link = e.target.closest<HTMLAnchorElement>("a[href]");
      if (!link || link.origin !== location.origin || link.target === "_blank" || link.hasAttribute("download") ||
        (link.pathname === location.pathname && link.search === location.search && link.hash)) return;
      if (!window.confirm(message)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", protect);
    document.addEventListener("click", preventLoss, true);
    return () => {
      window.removeEventListener("beforeunload", protect);
      document.removeEventListener("click", preventLoss, true);
    };
  }, [dirty, message]);
}
