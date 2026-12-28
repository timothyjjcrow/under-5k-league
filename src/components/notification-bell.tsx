"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import Link from "@/components/app-link";
import { Avatar, LinkArrow, textLink } from "@/components/ui";
import { SiteResult } from "@/components/tv-spoilers";
import { LocalTime } from "@/components/local-time";
import { formatLeagueMatchTime } from "@/lib/match-time";
import type { BellPreview, NotificationItem } from "@/lib/notification-types";
import { syncFollows } from "@/components/follows";
import { cn } from "@/lib/utils";

const refreshEvent = "league-notifications-changed";
export function refreshBell() {
  window.dispatchEvent(new Event(refreshEvent));
}

// Reuse the freshly rendered inbox on entry, manual refresh and marking
// items read. No second request for the same set of notifications.
export function InboxBellSync({ preview }: { preview: BellPreview }) {
  useEffect(() => {
    window.dispatchEvent(new CustomEvent(refreshEvent, { detail: preview }));
  }, [preview]);
  return null;
}

const row = "league-menu-item flex min-h-11 items-center gap-2 rounded-lg px-2 py-2 focus-visible:outline-accent";

function PreviewSection({ label, items }: { label: string; items: NotificationItem[] }) {
  if (!items.length) return null;
  return (
    <section className="border-t border-line pt-2">
      <h3 className="px-2 text-xs font-semibold text-muted">{label}</h3>
      <ul className="pb-1">
        {items.map(item => {
          const date = item.time ?? (item.undated ? null : item.at);
          return (
            <li key={item.key}>
              <Link href={item.href} className={row}>
                <span className={cn("size-1.5 shrink-0 rounded-full", !item.read && "bg-accent")}>
                  {!item.read && <span className="sr-only">Unread</span>}
                </span>
                <span className="min-w-0">
                  <span className="line-clamp-2 font-medium">
                    <SiteResult fallback={item.safeTitle ?? item.title}>{item.title}</SiteResult>
                  </span>
                  <span className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-muted">
                    {item.detail && (
                      <span className="line-clamp-2 text-info">
                        <SiteResult fallback={item.safeTitle ? null : item.detail}>{item.detail}</SiteResult>
                      </span>
                    )}
                    {date != null && <LocalTime ts={date} variant="short" initial={formatLeagueMatchTime(new Date(date), "short")} />}
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// The shared header persists between routes. Keep one preview for this
// account, independent of page rendering and the live room's polling loop.
export function NotificationBell({ userId }: { userId: string }) {
  const [preview, setPreview] = useState<BellPreview | null>(null);
  const [failed, setFailed] = useState(false);
  const [openPath, setOpenPath] = useState<string | null>(null);
  const path = usePathname();
  const open = openPath === path;
  if (openPath !== null && !open) setOpenPath(null);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const active = useRef<AbortController | null>(null);
  const last = useRef(0);
  const id = useId();

  const load = useCallback(async (force = false) => {
    if (!force && (active.current || Date.now() - last.current < 15_000)) return;
    active.current?.abort();
    const request = new AbortController();
    active.current = request;
    const readAt = Date.now();
    try {
      const response = await fetch("/api/notifications", { cache: "no-store", signal: request.signal });
      const data: BellPreview | null = response.ok ? await response.json() : null;
      if (request.signal.aborted) return;
      // A different tab can change the login without remounting this header.
      if (!data || data.userId !== userId) throw new Error();
      setPreview(data);
      syncFollows(userId, data.followed, readAt);
      setFailed(false);
      last.current = Date.now();
    } catch {
      if (!request.signal.aborted) {
        setPreview(null);
        setFailed(true);
      }
    } finally {
      if (active.current === request) active.current = null;
    }
  }, [userId]);

  useEffect(() => {
    const poll = () => { if (document.visibilityState === "visible") void load(); };
    const changed = (event: Event) => {
      const data: BellPreview | undefined = (event as CustomEvent).detail;
      if (!data) { void load(true); return; }
      if (data.userId !== userId || document.visibilityState !== "visible") return;
      active.current?.abort();
      setPreview(data);
      syncFollows(userId, data.followed, Date.now());
      setFailed(false);
      last.current = Date.now();
    };
    let resume: number | undefined;
    const visibility = () => {
      clearTimeout(resume);
      if (document.visibilityState === "hidden") {
        setOpenPath(null);
        active.current?.abort();
        setPreview(null);
        last.current = 0;
      } else {
        // Avoid repeated background requests while flipping between tabs.
        resume = window.setTimeout(poll, 1200);
      }
    };
    const initial = window.setTimeout(poll, 350);
    const timer = window.setInterval(poll, 120_000);
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener(refreshEvent, changed);
    return () => {
      active.current?.abort();
      clearTimeout(initial);
      clearTimeout(resume);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener(refreshEvent, changed);
    };
  }, [load, userId]);

  useEffect(() => {
    if (!open) return;
    function outside(event: Event) {
      if (!root.current?.contains(event.target as Node)) setOpenPath(null);
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setOpenPath(null);
      trigger.current?.focus({ preventScroll: true });
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  const unread = preview?.unread ?? 0;
  const label = unread ? `Alerts · ${unread} unread` : "Alerts";
  return (
    <div ref={root}>
      <button
        ref={trigger}
        type="button"
        aria-label={label}
        title={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => {
          if (!open) void load();
          setOpenPath(open ? null : path);
        }}
        className={cn(
          "relative grid size-11 place-items-center rounded-full text-muted transition-colors hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
          open && "bg-surface-2 text-fg",
        )}
      >
        <svg aria-hidden width="20" height="20" viewBox="0 0 24 24" fill="none"
          stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M18 9a6 6 0 0 0-12 0c0 5-2.5 6-2.5 8h17C20.5 15 18 14 18 9ZM10 20a2.4 2.4 0 0 0 4 0" />
        </svg>
        {unread > 0 && (
          <span aria-hidden className="absolute right-2.5 top-2.5 size-2 rounded-full bg-accent ring-2 ring-bg" />
        )}
      </button>
      {open && (
        <nav id={id} aria-label="Alerts"
          onClick={event => { if ((event.target as Element).closest("a")) setOpenPath(null); }}
          className="league-popover absolute right-0 top-full z-40 mt-3 max-h-[calc(100dvh-var(--mobile-dock-height)-6rem)] w-[23rem] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-xl border border-line p-2 text-sm [overflow-wrap:anywhere] max-[360px]:max-w-[calc(100vw-1rem)]">
          <div className="flex items-center gap-1 pb-1">
            <h2 className="ml-2 font-display text-xl font-semibold">Alerts</h2>
            {unread > 0 && <span className="ml-1 text-xs text-accent">{unread} new</span>}
            <Link href="/me/notifications" aria-label="View all alerts"
              className={textLink("my-0 ml-auto inline-flex min-h-11 items-center px-1.5 text-xs font-medium")}>
              View all
            </Link>
            <Link href="/me/notifications#settings" aria-label="Alert settings" title="Alert settings"
              className={cn(row, "size-11 justify-center text-muted")}>
              <svg aria-hidden width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                <path d="M3 6h3m5 0h10M3 12h10m5 0h3M3 18h5m5 0h8" />
                <circle cx="8.5" cy="6" r="2.5" /><circle cx="15.5" cy="12" r="2.5" /><circle cx="10.5" cy="18" r="2.5" />
              </svg>
            </Link>
          </div>
          {!preview ? (
            <p role="status" className="px-2 py-4 text-sm text-muted">
              {failed ? <>Couldn’t load updates. <button type="button" className={textLink()} onClick={() => void load(true)}>Retry</button></> : "Loading updates…"}
            </p>
          ) : preview.items.length ? (
            <>
              <PreviewSection label="Needs your attention" items={preview.items.filter(i => i.action)} />
              <PreviewSection label="Recent" items={preview.items.filter(i => !i.action)} />
            </>
          ) : (
            <p className="border-t border-line px-2 py-4 text-sm text-muted">You’re all caught up.</p>
          )}
          <div className="flex items-center justify-between gap-3 border-t border-line px-2">
            <Link href="/me/following" className="flex min-h-11 items-center gap-2 font-semibold hover:text-info">
              My follows {preview && <span className="text-xs text-muted">{preview.followingCount}</span>}
            </Link>
            <Link href="/me/following#settings" className={textLink("my-0 inline-flex min-h-11 items-center gap-1 text-xs")}>
              {preview?.followingCount ? "Manage" : "Find players"} <LinkArrow />
            </Link>
          </div>
          {!!preview?.follows.length && (
            <ul className="grid grid-cols-2 gap-x-1">
              {preview.follows.map(f => (
                <li key={f.href + f.label} className="min-w-0">
                  <Link href={f.href} title={f.label} className={row}>
                    <span aria-hidden><Avatar name={f.label} size={28} className="bg-surface-2 text-info" /></span>
                    <span className="line-clamp-2 text-xs leading-snug">{f.label}<span className="sr-only"> · {f.kind}</span></span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </nav>
      )}
    </div>
  );
}
