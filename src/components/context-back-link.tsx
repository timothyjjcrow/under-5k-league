"use client";

import Link from "@/components/app-link";
import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useSyncExternalStore, type ReactNode } from "react";
import {
  canReturnToList,
  isLeagueDetail,
  navigationContextKey,
  parseNavigationContext,
  sectionHash,
  sourceLabel,
  SAVE_LIST_CONTEXT_EVENT,
  type NavigationContext,
} from "@/lib/navigation-context";

let pendingReturn: NavigationContext | null = null;
const subscribe = () => () => {};
const serverSnapshot = () => null;

function storedContext(pathname: string) {
  try {
    return sessionStorage.getItem(navigationContextKey(pathname));
  } catch {
    return null;
  }
}

/** Keeps the original, useful fallback on direct visits and without JavaScript. */
export function ContextBackLink({
  href,
  children,
  className,
  onlyOnReturn = false,
}: {
  href: string;
  children: ReactNode;
  className?: string;
  /** Additional route back to the source alongside the permanent season link. */
  onlyOnReturn?: boolean;
}) {
  const pathname = usePathname();
  const raw = useSyncExternalStore(
    subscribe,
    () => storedContext(pathname),
    serverSnapshot,
  );
  const context = parseNavigationContext(raw, href);
  if (onlyOnReturn && (!context || new URL(context.anchorHref, "https://league.invalid").pathname !== pathname))
    return null;
  return (
    <Link
      href={context?.href ?? href}
      className={className}
      scroll={context ? false : undefined}
      onNavigate={() => {
        pendingReturn = context;
      }}
      data-context-back
    >
      {children}
    </Link>
  );
}

/** An extra way back to the previous page, alongside the usual directory
 * link. The saved destination must match both ends of this exact visit. */
export function SourceBackLink() {
  const pathname = usePathname();
  const raw = useSyncExternalStore(subscribe, () => storedContext(pathname), serverSnapshot);
  const context = parseNavigationContext(raw, null);
  if (!context || new URL(context.anchorHref, "https://league.invalid").pathname !== pathname) return null;
  const label = sourceLabel(new URL(context.href, "https://league.invalid").pathname);
  if (!label) return null;
  return (
    <Link href={context.href} scroll={false} data-context-back
      className="inline-flex min-h-10 items-center text-sm font-medium text-info hover:underline"
      onNavigate={() => { pendingReturn = context; }}>
      ← {label}
    </Link>
  );
}

/** One small listener remembers list context for all existing entity links. */
export function NavigationContextTracker() {
  const pathname = usePathname();
  // Next 16.4 can retain a first-load fragment in its production route
  // cache. Correct the address before streamed section links read it.
  useLayoutEffect(() => {
    const url = new URL(location.href);
    const fragment = sectionHash(url.hash);
    if (fragment !== url.hash) {
      url.hash = fragment;
      history.replaceState(null, "", url);
    }
  }, [pathname]);

  useEffect(() => {
    function remember(event: MouseEvent) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const link =
        event.target instanceof Element
          ? event.target.closest<HTMLAnchorElement>("a[href]")
          : null;
      if (
        !link ||
        link.hasAttribute("data-context-back") ||
        link.target ||
        link.download
      )
        return;
      const destination = new URL(link.href, location.href);
      if (
        destination.origin !== location.origin ||
        (!isLeagueDetail(destination.pathname) && destination.pathname !== "/players/compare") ||
        destination.pathname === location.pathname
      )
        return;
      try {
        const key = navigationContextKey(destination.pathname);
        sessionStorage.removeItem(key);
        if (!canReturnToList(location.pathname, destination.pathname) || !link.closest("#main")) return;
        // Flush a directory's debounced URL before a quick result click.
        window.dispatchEvent(new Event(SAVE_LIST_CONTEXT_EVENT));
        const anchors = Array.from(
          document.querySelectorAll<HTMLAnchorElement>("#main a[href]"),
        ).filter((anchor) => anchor.href === link.href);
        sessionStorage.setItem(
          key,
          JSON.stringify({
            href: location.pathname + location.search + location.hash,
            scrollY: window.scrollY,
            anchorHref:
              destination.pathname + destination.search + destination.hash,
            anchorIndex: Math.max(0, anchors.indexOf(link)),
            anchorTop: link.getBoundingClientRect().top,
          } satisfies NavigationContext),
        );
      } catch {
        // Private browsing/storage limits must never prevent normal navigation.
      }
    }
    document.addEventListener("click", remember, true);
    return () => document.removeEventListener("click", remember, true);
  }, []);

  useEffect(() => {
    const context = pendingReturn;
    if (
      !context ||
      pathname !== new URL(context.href, location.origin).pathname
    )
      return;
    pendingReturn = null;
    let finished = false;
    let frame = 0;
    const restore = () => {
      if (finished) return;
      const anchors = Array.from(
        document.querySelectorAll<HTMLAnchorElement>("#main a[href]"),
      ).filter(
        (anchor) =>
          anchor.href === new URL(context.anchorHref, location.origin).href,
      );
      const anchor = anchors[context.anchorIndex];
      if (!anchor || anchor.getClientRects().length === 0) return;
      // Two frames let the streamed list and its URL-driven filters lay out.
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          if (finished) return;
          window.scrollTo({
            top:
              window.scrollY +
              anchor.getBoundingClientRect().top -
              context.anchorTop,
            behavior: "instant",
          });
          anchor.focus({ preventScroll: true });
          stop();
        });
      });
    };
    const observer = new MutationObserver(restore);
    const stop = () => {
      finished = true;
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("pointerdown", stop);
      window.removeEventListener("keydown", stop);
      window.removeEventListener("wheel", stop);
    };
    observer.observe(document.getElementById("main") ?? document.body, {
      childList: true,
      subtree: true,
      // A restored tab or opened week can reveal its link without adding nodes.
      attributes: true,
      attributeFilter: ["hidden", "open"],
    });
    window.addEventListener("pointerdown", stop, { once: true });
    window.addEventListener("keydown", stop, { once: true });
    window.addEventListener("wheel", stop, { once: true, passive: true });
    const timeout = window.setTimeout(() => {
      if (!finished)
        window.scrollTo({ top: context.scrollY, behavior: "instant" });
      stop();
    }, 4000);
    restore();
    return () => {
      clearTimeout(timeout);
      stop();
    };
  }, [pathname]);
  return null;
}
