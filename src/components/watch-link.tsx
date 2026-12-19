"use client";

import type { ComponentProps } from "react";
import Link from "./app-link";

// A Watch click can cross a streamed route boundary. Carry the one-shot
// intent in this tab's JS only, never in a copied URL, cookie or storage.
let pending: { search: string; time: number } | undefined;
export const WATCH_REQUEST = "ggd2l-watch-request";

export function takeWatchRequest(search: string) {
  if (!pending || pending.search !== search || location.pathname !== "/watch" ||
      new URLSearchParams(location.search).toString() !== search) return false;
  const request = pending;
  pending = undefined;
  return performance.now() - request.time < 30_000;
}

export function WatchLink({ href, ...props }: Omit<ComponentProps<typeof Link>, "onNavigate" | "href"> & { href: string }) {
  return <Link {...props} href={href} onNavigate={() => {
    const target = new URL(href, location.origin);
    if (target.pathname !== "/watch") return;
    pending = { search: target.searchParams.toString(), time: performance.now() };
    // The header picker can choose the same channel again after closing it.
    window.dispatchEvent(new Event(WATCH_REQUEST));
  }} />;
}
