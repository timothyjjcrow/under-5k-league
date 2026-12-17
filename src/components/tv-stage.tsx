"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import Link from "@/components/app-link";
import { Button, Card, textLink } from "@/components/ui";
import { CopyPostLink } from "@/components/copy-post-link";
import { TwitchFrame } from "@/components/stream-player";
import { useSpoilers } from "@/components/tv-spoilers";
import { useTvListings } from "@/components/tv-listings";
import type { Update, Viewing } from "@/components/tv-player";
import {
  focusSound, multiviewPath, playingScreens, replaceScreen, screenId, watchPath,
} from "@/lib/tv-selection";

const labelStyle = "text-xs text-muted [overflow-wrap:anywhere]";
const text = textLink("inline-flex min-h-11 items-center");
const control = "min-h-11 sm:min-h-9";
const room = "(min-width: 800px) and (min-height: 535px)";

type StageProps = { session: Viewing; update: Update; stop: () => void };

export default function TvStage({ session, update, stop }: StageProps) {
  const path = usePathname();
  const listings = useTvListings();
  const atTV = path === "/watch";
  const { hidden } = useSpoilers();
  const [pinnedAt, pin] = useState<number | null>(null);
  const [left, move] = useState(false);
  const [theater, expand] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [feature, setFeature] = useState<string | null>(null);
  const stage = useRef<HTMLElement>(null);
  const { serial, streams, screens } = session;
  const dock = !atTV || pinnedAt === serial;
  const active = playingScreens(screens, streams);
  const audible = active.find(s => new URL(s.src).searchParams.get("muted") !== "true");
  const primary = audible ?? active[0];
  const visible = dock && primary ? [primary] : active;
  const multi = visible.length > 1;
  const lead = multi && visible.some(s => s.id === feature) ? feature : null;
  const available = streams.filter(s => !active.some(item => item.id === screenId(s)));
  const wide = theater && !dock;
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const changed = () => setFullscreen(document.fullscreenElement === el);
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !document.fullscreenElement) expand(false);
    };
    document.addEventListener("fullscreenchange", changed);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("fullscreenchange", changed);
      document.removeEventListener("keydown", key);
    };
  }, []);

  useEffect(() => {
    if (!dock) {
      stage.current?.scrollIntoView({ block: "start" });
      return;
    }
    const media = window.matchMedia(room);
    const resize = () => { if (!media.matches) stop(); };
    resize();
    media.addEventListener("change", resize);
    return () => media.removeEventListener("change", resize);
  }, [dock, serial, stop]);

  // On leaving TV keep only the chosen audio feed. A background tile must
  // never keep playing offscreen. Reuse the shared guide heartbeat elsewhere.
  useEffect(() => {
    if (!dock || !primary) return;
    const stream = primary.stream;
    if (!atTV && listings && !listings.some(item =>
      item.login === stream.login && item.matchId === (stream.match?.id ?? null) &&
      item.userId === (stream.userId ?? null))) {
      stop();
      return;
    }
    if (screens.length > 1) {
      update(current => ({ ...current, screens: current.screens.filter(s => s.id === primary.id) }));
    }
  }, [atTV, dock, primary, screens.length, listings, update, stop]);

  // Observe available width, including a resize with the theater open.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0 && entry.contentRect.width < 402) stop();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [stop]);

  if (!primary) return null;
  function sound(selected: string | null) {
    update(current => ({ ...current,
      screens: focusSound(current.screens, selected, current.streams, window.location.hostname) }));
  }
  function close(id: string) {
    if (screens.length === 1) stop();
    else update(current => ({ ...current, screens: current.screens.filter(item => item.id !== id) }));
  }
  function full() {
    if (document.fullscreenElement) { void document.exitFullscreen(); return; }
    const el = stage.current;
    if (!el?.requestFullscreen) expand(true);
    else void el.requestFullscreen().catch(() => expand(true));
  }
  return (
    <section ref={stage} id="tv-stage" data-tv-mode={dock ? "mini" : wide || fullscreen ? "theater" : "inline"}
      aria-label="TV player" className={dock
        ? "fixed bottom-5 z-40 w-[418px] rounded-xl border border-line bg-bg p-1 shadow-2xl " + (left ? "left-4" : "right-4")
        : (wide ? "fixed inset-0 z-[80] overflow-auto overscroll-contain bg-bg p-2 sm:p-4 " :
          "mb-5 min-w-0 scroll-mt-24 ") + "space-y-3 fullscreen:overflow-auto fullscreen:bg-bg fullscreen:p-2"}>
      {!dock && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="font-display text-xl font-semibold">{multi ? "Multiview · " + active.length + " of 4" : "Watching now"}</h2>
            {multi && <CopyPostLink key={multiviewPath(active)} path={multiviewPath(active)} title="Multiview" />}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {multi && <Button size="sm" variant="secondary" className={control}
              onClick={() => sound(null)}>Start all muted</Button>}
            {!multi && !fullscreen && <Button size="sm" variant="secondary" className={control + " hidden min-[800px]:[@media(min-height:535px)]:inline-flex"}
              onClick={() => { expand(false); pin(serial); }}>Mini player</Button>}
            {!fullscreen && <Button size="sm" variant="secondary" className={control}
              onClick={() => expand(!theater)}>{theater ? "Exit theater" : "Theater"}</Button>}
            <Button size="sm" variant="secondary" className={control} onClick={full}>
              {fullscreen ? "Exit fullscreen" : "Fullscreen"}
            </Button>
            {multi && <Button size="sm" variant="ghost" className={control} onClick={stop}>Close all</Button>}
          </div>
        </div>
      )}
      <div className={multi ? "grid grid-cols-1 items-start gap-3 lg:grid-cols-2" : "min-w-0"}>
        {visible.map(({ id, stream, src }) => {
          const { match, login } = stream;
          const title = match ? match.home + " vs " + match.away : stream.name;
          return (
            <Card key={id} className={"min-w-0 overflow-hidden " + (lead === id ? "order-first lg:col-span-2" : "")}>
              <div className="relative aspect-video min-h-[300px] w-full bg-black"
                style={{ maxHeight: dock ? 300 : (wide || fullscreen) && multi && !lead ? "calc(50dvh - 135px)" : "calc(100dvh - 180px)" }}>
                <TwitchFrame src={src} title={"Twitch stream by " + stream.name + " · " + title} />
              </div>
              {dock ? (
                <div className="flex items-center justify-between gap-2 px-2 text-sm">
                  <span className="min-w-0 truncate font-semibold" title={title}>@{login}</span>
                  {atTV
                    ? <button className={text} onClick={() => pin(null)}>Back to TV</button>
                    : <Link href={watchPath(stream)} className={text} onClick={() => pin(null)}>Back to TV</Link>}
                  <button className={text} onClick={() => move(!left)}>Move {left ? "right" : "left"}</button>
                  <button aria-label={"Remove @" + login} className={text} onClick={stop}>Close</button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2 text-sm">
                  <div className="min-w-0 [overflow-wrap:anywhere]">
                    <h3 className="font-semibold">{match && !hidden
                      ? <>{match.home} <span data-tv-score className="text-accent">{match.homeScore} – {match.awayScore}</span> {match.away}</>
                      : title}</h3>
                    <p className={labelStyle}>@{login} · {stream.label}</p>
                  </div>
                  <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
                    {multi && <>
                      <Button size="sm" variant="secondary" className={control} aria-label={"Focus audio on @" + login}
                        aria-pressed={audible?.id === id} onClick={() => sound(id)}>{audible?.id === id ? "Audio focus" : "Listen"}</Button>
                      <Button size="sm" variant="secondary" className={control} aria-label={"Enlarge @" + login}
                        aria-pressed={lead === id} onClick={() => setFeature(lead === id ? null : id)}>
                        {lead === id ? "Equal grid" : "Enlarge"}
                      </Button>
                    </>}
                    {available.length > 0 && (
                      <select aria-label={"Replace @" + login} value=""
                        className="h-11 w-40 max-w-full rounded-lg border border-line bg-surface-2 px-2 text-base sm:h-9 sm:text-sm"
                        onChange={event => {
                          const next = available.find(s => screenId(s) === event.target.value);
                          if (next) update(current => ({ ...current, screens:
                            replaceScreen(current.screens, id, next, window.location.hostname) }));
                        }}>
                        <option disabled value="">Change channel</option>
                        {available.map(s => (
                          <option key={screenId(s)} value={screenId(s)}>
                            @{s.login} · {s.label}{s.match ? " · " + s.match.home + " vs " + s.match.away : ""}
                          </option>
                        ))}
                      </select>
                    )}
                    <CopyPostLink path={watchPath(stream)} title={stream.name} />
                    <a href={stream.url} className={text} target="_blank" rel="noreferrer">Twitch ↗</a>
                    <Button variant="secondary" className={control} size="sm" aria-label={"Remove @" + login}
                      onClick={() => close(id)}>Close</Button>
                  </div>
                </div>
              )}
            </Card>
          );
        })}
      </div>
      {!dock && multi && (
        <p className="text-xs text-muted">
          Extra streams start muted. Listen reloads feeds whose audio setting changes. Use Twitch’s controls for fine volume adjustments.
          On desktop, only the main feed stays open when you leave TV.
        </p>
      )}
    </section>
  );
}
