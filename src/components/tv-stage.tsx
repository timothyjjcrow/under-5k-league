"use client";

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { usePathname } from "next/navigation";
import Link from "@/components/app-link";
import { textLink } from "@/components/ui";
import { CopyPostLink } from "@/components/copy-post-link";
import { TwitchChat } from "@/components/stream-player";
import { TvVideo } from "@/components/tv-video";
import { countTvEvent } from "@/lib/tv-events";
import { TvChannelPicker } from "@/components/tv-channel-picker";
import { useSpoilers } from "@/components/tv-spoilers";
import { observeTvListings } from "@/components/tv-listings";
import { refreshViewing, type Update, type Viewing } from "@/components/tv-player";
import {
  featuredFirst, focusSound, multiviewPath, playingScreens, replaceScreen, screenId, swapScreens,
  selectAngle, tune, watchPath, type TvStream,
} from "@/lib/tv-selection";
import styles from "./tv-stage.module.css";

const text = textLink("inline-flex min-h-11 items-center");
const room = "(min-width: 800px) and (min-height: 535px)";
const gutter = 12;
const minWidth = 400;

const icons = {
  swap: "M3 7h18l-5-5M21 17H3l5 5",
  stack: "M3 4h18v16H3zM3 12h18",
  columns: "M3 4h18v16H3zM12 4v16",
  mini: "M2 4h20v16H2zM12 11h7v6h-7z",
  theater: "M2 6h20v12H2z",
  full: "M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6",
  exit: "M3 9h6V3m6 0v6h6m0 6h-6v6m-6 0v-6H3",
  listen: "M3 9h4l5-5v16l-5-5H3zM16 8q4 4 0 8m3-11q7 7 0 14",
  muted: "M3 9h4l5-5v16l-5-5H3zM16 9l6 6m0-6-6 6",
  enlarge: "M14 4h6v6M4 14v6h6M20 4l-6 6M4 20l6-6",
  switch: "M3 10a9 9 0 0 1 16-4l2 3m0-6v6h-6M21 14a9 9 0 0 1-16 4l-2-3m0 6v-6h6",
  external: "M14 3h7v7m0-7L10 14M10 5H4v15h15v-6",
  close: "M5 5l14 14M19 5 5 19",
  grip: "M8 5v1m0 5v1m0 5v1m8-13v1m0 5v1m0 5v1",
  chat: "M3 4h18v13H9l-6 4zM7 9h10M7 13h6",
};

function Icon({ name }: { name: keyof typeof icons }) {
  return <svg width="18" height="18" aria-hidden viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={name === "grip" ? 3 : 1.8}>
    <path d={icons[name]} />
  </svg>;
}

type StageProps = { session: Viewing; update: Update; stop: () => void };

export default function TvStage({ session, update, stop }: StageProps) {
  const pathname = usePathname();
  const atTV = pathname === "/watch" || pathname.startsWith("/watch/") || pathname === "/highlights";
  const { hidden, sitewide, toggle } = useSpoilers();
  const [pinnedAt, pin] = useState<number | null>(null);
  const [left, move] = useState(false);
  const [theater, expand] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [feature, setFeature] = useState<string | null>(null);
  const [width, setWidth] = useState(0);
  // The stage only mounts on the client after playback was requested.
  const [stack, setStack] = useState(() => {
    try { return localStorage.getItem("league.tv.layout") === "stack"; } catch { return false; }
  });
  const [split, setSplit] = useState(() => {
    try {
      const saved = Number(localStorage.getItem("league.tv.split"));
      return saved > 0 && saved < 100 ? saved : 50;
    } catch { return 50; }
  });
  useEffect(() => {
    const save = () => {
      try {
        localStorage.setItem("league.tv.layout", stack ? "stack" : "columns");
        localStorage.setItem("league.tv.split", String(split));
      } catch { /* Private browsing can disable storage. */ }
    };
    const timer = setTimeout(save, 200);
    return () => clearTimeout(timer);
  }, [stack, split]);
  const [drop, setDrop] = useState<string | null>(null);
  const [chatId, setChat] = useState<string | null>(null);
  const [single, setSingle] = useState<{ id: string; serial: number } | null>(null);
  const stage = useRef<HTMLElement>(null);
  const { serial, streams, screens, ended } = session;
  const soloId = single?.serial === serial ? single.id : null;
  const setSolo = (id: string | null) => setSingle(id ? { id, serial } : null);
  const dock = !atTV || pinnedAt === serial;
  const active = playingScreens(screens, streams);
  const audible = active.find(s => new URL(s.src).searchParams.get("muted") !== "true");
  const multi = !dock && active.length > 1;
  const solo = multi && !!soloId;
  const primary = audible ?? active.find(s => s.id === soloId) ?? active[0];
  const grid = multi && !solo;
  const pair = grid && active.length === 2;
  const available = streams.filter(s => !active.some(item => item.id === screenId(s)));
  const alternate = ended?.match && selectAngle(available.filter(s => s.match?.id === ended.match?.id), "auto");
  const wide = (theater || fullscreen) && !dock;
  const mounted = !!primary || wide;
  const chat = !dock && active.find(s => s.id === chatId);
  const sideChat = !!chat && width >= (grid && !(pair && stack) ? 2 * minWidth + gutter : minWidth) + 320 + gutter;
  const roomWidth = sideChat ? width - 320 - gutter : width;
  const fitsPair = roomWidth >= 2 * minWidth + gutter;
  const columns = grid && fitsPair && !(pair && stack) ? 2 : 1;
  const minimum = fitsPair ? Math.ceil(100 * minWidth / (roomWidth - gutter)) : 50;
  const share = pair && columns === 2 ? Math.max(minimum, Math.min(split, 100 - minimum)) : 50;
  const lead = columns === 2 && !pair ? feature : null;
  const ordered = featuredFirst(active, lead);
  const visible = (dock || solo) && primary ? [primary] : ordered;
  const sharePath = multiviewPath(ordered);

  // A closed chat should never reopen merely because a listing returns.
  if (chatId && !chat) setChat(null);
  if (single && (!multi || !soloId)) setSingle(null);

  const lastCount = useRef(0);
  useEffect(() => {
    if (lastCount.current < 2 && active.length >= 2) void countTvEvent("second");
    lastCount.current = active.length;
  }, [active.length]);

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const changed = () => setFullscreen(document.fullscreenElement === el);
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !document.fullscreenElement && !document.querySelector("dialog[open]")) {
        expand(false);
      }
    };
    document.addEventListener("fullscreenchange", changed);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("fullscreenchange", changed);
      document.removeEventListener("keydown", key);
    };
  }, [mounted]);

  useLayoutEffect(() => {
    if (!dock) {
      if (!wide) stage.current?.scrollIntoView({ block: "start", behavior: "instant" });
      return;
    }
    const media = window.matchMedia(room);
    const resize = () => { if (!media.matches) stop(); };
    resize();
    media.addEventListener("change", resize);
    return () => media.removeEventListener("change", resize);
  }, [dock, serial, stop, wide]);

  // While the theater is open keep keyboard navigation in the player.
  useEffect(() => {
    const el = stage.current;
    if (!wide || !el) return;
    const behind: HTMLElement[] = [];
    for (let node: HTMLElement | null = el; node && node !== document.body; node = node.parentElement) {
      for (const sibling of node.parentElement?.children ?? []) {
        if (sibling !== node && sibling instanceof HTMLElement && !sibling.inert) {
          sibling.setAttribute("inert", "");
          behind.push(sibling);
        }
      }
    }
    return () => { for (const sibling of behind) sibling.removeAttribute("inert"); };
  }, [wide]);

  // Away from the live guide we still have the shared listing heartbeat.
  // Prune stopped channels, including the picker, without refetching the
  // full guide on archive, caster, or creator pages.
  useEffect(() => {
    if (pathname === "/watch") return;
    return observeTvListings(listings => {
      const live = streams.filter(stream => listings.some(item =>
        item.login === stream.login && item.matchId === (stream.match?.id ?? null) &&
        item.userId === (stream.userId ?? null)));
      if (live.length === streams.length) return;
      update(current => current.streams === streams ? refreshViewing(current, live) : current);
    });
  }, [pathname, streams, update]);

  // Outside TV keep just the selected feed in the mini player.
  useEffect(() => {
    if (!dock || !primary || screens.length < 2) return;
    update(current => ({ ...current, screens: current.screens.filter(s => s.id === primary.id) }));
  }, [dock, primary, screens.length, update]);

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      const width = Math.floor(entry.contentRect.width);
      if (width > 0 && width < minWidth) stop();
      else setWidth(width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [stop, mounted]);

  if (!mounted) return null;
  function backToGuide() {
    if (atTV) void countTvEvent("back");
    stop();
  }
  function sound(selected: string | null) {
    update(current => ({ ...current,
      screens: focusSound(current.screens, selected, current.streams, window.location.hostname) }));
  }
  function manualMute(id: string, muted: boolean) {
    // Ignore late events from a removed player or a previous focus.
    update(current => {
      if (!current.screens.some(s => s.id === id)) return current;
      const audible = current.screens.find(s => new URL(s.src).searchParams.get("muted") !== "true");
      if (muted && audible?.id !== id) return current;
      return { ...current, screens: focusSound(current.screens, muted ? null : id, current.streams, window.location.hostname) };
    });
  }
  function close(id: string) {
    if (screens.length === 1) backToGuide();
    else update(current => ({ ...current, screens: current.screens.filter(item => item.id !== id) }));
  }
  function full() {
    if (document.fullscreenElement) { void document.exitFullscreen(); return; }
    const el = stage.current;
    if (!el?.requestFullscreen) expand(true);
    else void el.requestFullscreen().catch(() => expand(true));
  }
  function choose(stream: TvStream, replace?: string) {
    const host = window.location.hostname;
    if (solo) setSolo(screenId(stream));
    update(current => {
      if (!current.streams.some(s => screenId(s) === screenId(stream))) return current;
      const next = replace ? replaceScreen(current.screens, replace, stream, host)
        : tune(current.screens, stream, host, true);
      return { ...current, ended: undefined,
        screens: solo ? focusSound(next, audible ? screenId(stream) : null, current.streams, host) : next };
    });
  }
  function swap(a: string, b: string) {
    setFeature(null);
    update(current => ({ ...current, screens: swapScreens(featuredFirst(current.screens, lead), a, b) }));
  }
  function targetAt(e: PointerEvent) {
    return document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-tv-tile]")?.dataset.tvTile;
  }
  function resizeSplit(e: PointerEvent<HTMLDivElement>) {
    const bounds = e.currentTarget.parentElement!.getBoundingClientRect();
    const percent = Math.round(100 * (e.clientX - bounds.left - gutter / 2) / (bounds.width - gutter));
    setSplit(Math.max(minimum, Math.min(percent, 100 - minimum)));
  }
  const swapLabel = columns === 2 ? "Swap sides" : "Swap positions";
  const layoutLabel = stack ? "Side by side" : "Stack";
  return (
    <section ref={stage} id="tv-stage" data-tv-mode={dock ? "mini" : wide ? "theater" : "inline"}
      aria-label="TV player" className={styles.stage + (dock ? left ? " left-4" : " right-4" : "")}>
      {!dock && (
        <div className={styles.toolbar}>
          <h2 className="mr-1 flex items-center gap-2 font-display text-xl font-semibold">
            {primary && <span className="size-2 rounded-full bg-danger" aria-hidden />}
            {solo ? "One video" : multi ? "Multiview" : primary ? "Watching now" : "Stream unavailable on TV"}
            {multi && <span className="text-sm font-normal tabular-nums text-muted">{active.length}/4</span>}
          </h2>
          {!!available.length && <TvChannelPicker available={available} playing={ordered.map(s => s.stream)} choose={choose} />}
          {pair && <>
            <button type="button" className={styles.control} aria-label={swapLabel} title={swapLabel}
              onClick={() => swap(visible[0].id, visible[1].id)}>
              <Icon name="swap" /><span className={styles.word}>{swapLabel}</span>
            </button>
            {fitsPair && <button type="button" className={styles.control} title={layoutLabel} aria-label={layoutLabel}
              onClick={() => setStack(!stack)}>
              <Icon name={stack ? "columns" : "stack"} /><span className={styles.word}>{layoutLabel}</span>
            </button>}
            {share !== 50 && <button type="button" className={styles.control} title="Equal split" aria-label="Equal split"
              onClick={() => setSplit(50)}><Icon name="columns" />50/50</button>}
          </>}
          {grid && <button type="button" className={styles.control} title="Mute all streams"
            aria-label="Mute all streams" onClick={() => sound(null)}>
            <Icon name="muted" /><span className={styles.word}>Mute all</span>
          </button>}
          {multi && <button type="button" className={styles.control} aria-pressed={solo}
            title="Save bandwidth by playing only one selected stream"
            onClick={() => setSolo(solo ? null : primary.id)}>
            {solo ? "Restore multiview" : "One video"}
          </button>}
          {!!primary && <label className={styles.control + " relative"} title="Choose one Twitch chat. Chat may contain spoilers.">
            <Icon name="chat" /><span>Chat</span>
            <select aria-label="Twitch chat" value={chat ? chat.id : ""} onChange={event => setChat(event.target.value || null)}>
              <option value="">Chat off</option>
              {active.map(s => <option key={s.id} value={s.id}>Chat with @{s.stream.login}</option>)}
            </select>
          </label>}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {wide && active.some(s => s.stream.match) && <button type="button" className={styles.control}
              aria-pressed={hidden} onClick={toggle}>{sitewide ? "Show results sitewide" : hidden ? "Show scores" : "Hide scores"}</button>}
            {multi && <CopyPostLink key={sharePath} path={sharePath} title="Multiview" label="Share multiview" />}
            {!!primary && !multi && !fullscreen && <button type="button" title="Mini player" aria-label="Mini player"
              className={styles.control + " " + styles.mini}
              onClick={() => { expand(false); pin(serial); }}>
              <Icon name="mini" /><span className={styles.word}>Mini player</span>
            </button>}
            {!fullscreen && <button type="button" className={styles.control} aria-pressed={theater}
              title={theater ? "Exit theater" : "Theater"} aria-label={theater ? "Exit theater" : "Theater"}
              onClick={() => expand(!theater)}>
              <Icon name="theater" /><span className={styles.word}>{theater ? "Exit theater" : "Theater"}</span>
            </button>}
            <button type="button" className={styles.control} title={fullscreen ? "Exit fullscreen" : "Fullscreen"}
              aria-label={fullscreen ? "Exit fullscreen" : "Fullscreen"} onClick={full}>
              <Icon name={fullscreen ? "exit" : "full"} /><span className={styles.word}>{fullscreen ? "Exit fullscreen" : "Fullscreen"}</span>
            </button>
            {multi && <button type="button" className={styles.control} aria-label="Close all" title="Close all" onClick={backToGuide}>
              <Icon name="close" /><span className={styles.word}>Close all</span>
            </button>}
          </div>
        </div>
      )}
      {wide && ended && (
        <div className={styles.ended} role="status">
          <strong>Coverage from @{ended.login} was interrupted.</strong>
          {alternate && <button className={text} onClick={() => choose(alternate)}>Continue with @{alternate.login}</button>}
          {ended.match && <>
            <Link className={text} href={"/watch/archive?match=" + ended.match.id} onClick={backToGuide}>Replay archive</Link>
            <Link className={text} href={"/watch/archive?type=clips&match=" + ended.match.id} onClick={backToGuide}>Series highlights</Link>
          </>}
          {primary
            ? <button className={text} onClick={() => update(current => ({ ...current, ended: undefined }))}>Dismiss</button>
            : <button className={text} onClick={backToGuide}>Back to guide</button>}
        </div>
      )}
      {solo && <div className={styles.toolbar}>
        <span className="text-xs text-muted">Only one video uses bandwidth.</span>
        {active.map(s => <button type="button" key={s.id} className={styles.control}
          aria-pressed={primary.id === s.id} onClick={() => { setSolo(s.id); sound(audible ? s.id : null); }}>
          @{s.stream.login}
        </button>)}
      </div>}
      <div className={styles.view} data-side={sideChat || undefined}>
      <div className={styles.grid} data-columns={columns} style={{ "--share": share / 100 } as CSSProperties}>
        {visible.slice().sort((a, b) => a.slot - b.slot).map(({ id, stream, src }) => {
          const index = visible.findIndex(s => s.id === id);
          const { match, login } = stream;
          const title = match ? match.home + " vs " + match.away : stream.name;
          const enlarged = pair ? (index === 0 ? share > 50 : share < 50) : lead === id;
          const listening = audible?.id === id;
          const next = visible[(index + 1) % visible.length];
          return (
            <div key={id} data-tv-tile={id} data-drop={drop === id || undefined}
              className={styles.tile + (lead === id ? " " + styles.featured : "")}
              style={{ order: index }}>
              <div className={styles.video}>
                <TvVideo src={src} login={login} title={"Twitch stream by " + stream.name + " · " + title}
                  onMute={muted => manualMute(id, muted)} />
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
                <div className={styles.caption}>
                  {grid && <button type="button" className={styles.control + " " + styles.grip}
                    aria-label={"Move @" + login + " to position " + ((index + 1) % visible.length + 1)}
                    title="Drag to another stream or click to move to the next position"
                    onPointerDown={e => {
                      if (e.button === 0) e.currentTarget.setPointerCapture(e.pointerId);
                    }}
                    onPointerMove={e => {
                      if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                      const target = targetAt(e);
                      setDrop(target && target !== id ? target : null);
                    }}
                    onPointerUp={e => {
                      if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                      const target = targetAt(e);
                      if (target && target !== id) swap(id, target);
                      else if (e.currentTarget.contains(document.elementFromPoint(e.clientX, e.clientY))) swap(id, next.id);
                    }}
                    onLostPointerCapture={() => setDrop(null)}
                    onClick={e => { if (!e.detail) swap(id, next.id); }}>
                    <Icon name="grip" />{index + 1}
                  </button>}
                  <div className="min-w-0 flex-1 px-1" title={title + " · @" + login + " · " + stream.label}>
                    <h3 className="truncate text-sm font-semibold">{match && !hidden
                      ? <>{match.home} <span data-tv-score className="text-accent">{match.homeScore} – {match.awayScore}</span> {match.away}</>
                      : title}</h3>
                    <p className="truncate text-xs text-muted">@{login} · {stream.label}</p>
                  </div>
                  {(grid || !audible) && <button type="button" className={styles.control} aria-label={"Focus audio on @" + login}
                    aria-pressed={listening} title={listening ? "Audio focus" : "Listen to @" + login}
                    onClick={() => sound(id)}><Icon name={listening ? "listen" : "muted"} />
                    <span className={styles.word}>{listening ? "Audio" : "Listen"}</span>
                  </button>}
                  {grid && columns === 2 && (!pair || minimum < 50) && <button type="button"
                    className={styles.control} aria-label={"Enlarge @" + login} aria-pressed={enlarged}
                    title={enlarged ? "Equal grid" : "Enlarge @" + login}
                    onClick={() => pair ? setSplit(enlarged ? 50 : index === 0 ? 66 : 34) : setFeature(enlarged ? null : id)}>
                    <Icon name={enlarged ? "exit" : "enlarge"} />
                  </button>}
                  {!!available.length && (
                    <label className={styles.control + " relative"} title="Change channel">
                      <Icon name="switch" /><span aria-hidden className={styles.word}>Change</span>
                      <select aria-label={"Replace @" + login} value="" onChange={event => {
                        const next = available.find(s => screenId(s) === event.target.value);
                        if (next) choose(next, id);
                      }}>
                        <option disabled value="">Change channel</option>
                        {available.map(s => (
                          <option key={screenId(s)} value={screenId(s)}>
                            @{s.login} · {s.label}{s.match ? " · " + s.match.home + " vs " + s.match.away : ""}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <CopyPostLink path={watchPath(stream)} title={stream.name} />
                  <a href={stream.url} className={styles.control} target="_blank" rel="noreferrer"
                    aria-label={"Watch @" + login + " on Twitch"} title="Open on Twitch">
                    <Icon name="external" /><span className={styles.word}>Twitch</span>
                  </a>
                  <button type="button" className={styles.control} aria-label={"Remove @" + login}
                    title={"Close @" + login} onClick={() => close(id)}><Icon name="close" /></button>
                </div>
              )}
            </div>
          );
        })}
        {pair && columns === 2 && minimum < 50 && (
          <div role="separator" tabIndex={0} aria-label="Resize streams" aria-orientation="vertical"
            aria-valuenow={share} aria-valuemin={minimum} aria-valuemax={100 - minimum}
            aria-valuetext={share + "% left, " + (100 - share) + "% right"}
            title="Drag or use arrow keys to resize. Double-click for equal halves."
            className={styles.divider} onDoubleClick={() => setSplit(50)}
            onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); resizeSplit(e); }}
            onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) resizeSplit(e); }}
            onKeyDown={e => {
              if (e.key === "ArrowLeft") setSplit(Math.max(minimum, share - 5));
              else if (e.key === "ArrowRight") setSplit(Math.min(100 - minimum, share + 5));
              else if (e.key === "Home") setSplit(minimum);
              else if (e.key === "End") setSplit(100 - minimum);
              else if (e.key === "Enter") setSplit(50);
              else return;
              e.preventDefault();
            }} />
        )}
      </div>
      {chat && (
        <aside className={styles.chat} aria-label="Stream chat">
          <div className="flex items-center justify-between gap-2 px-3 text-sm">
            <strong className="min-w-0 truncate">@{chat.stream.login}</strong>
            <button type="button" className={text} onClick={() => setChat(null)}>Close chat</button>
          </div>
          <TwitchChat login={chat.stream.login} />
          <p className="p-2 text-xs text-muted">Twitch chat · Channel rules apply. May contain spoilers.</p>
        </aside>
      )}
      </div>
      {grid && <p className={"px-1 text-xs text-muted " + (wide ? "sr-only" : "")}>
        Drag a numbered handle to swap streams. {pair && columns === 2 && minimum < 50 && "Drag the divider to resize. "}
        Extra streams start muted. Use Listen to switch audio or One video to save bandwidth.
      </p>}
    </section>
  );
}
