"use client";

import {
  useEffect, useEffectEvent, useId, useReducer, useRef, useState, useSyncExternalStore,
  type CSSProperties, type KeyboardEvent,
} from "react";
import Link from "@/components/app-link";
import { buttonClasses, LinkArrow, textLink } from "@/components/ui";
import { useInteractive } from "@/components/use-interactive";
import { cn } from "@/lib/utils";
import { wrappedPath, wrappedPosterPath, type WrappedSlide, type WrappedStory } from "@/lib/wrapped";
import {
  controlPlayback, startPlayback, swipeStep, wantsPlayback, wrappedCopy, WRAPPED_DWELL_MS,
} from "@/lib/wrapped-playback";
import { WrappedSlideArt } from "./wrapped-slide";
import styles from "./wrapped-player.module.css";

type Props = { story: WrappedStory; playerId: string; seasonId: string; initial: number; pinned?: boolean };

const chapters: Record<WrappedSlide["kind"], string> = {
  intro: "Season", record: "Results", heroes: "Draft", moment: "Best game", impact: "Impact",
  partners: "Allies", rivals: "Rivals", pubs: "Pubs", inhouse: "Inhouse", honors: "Awards", final: "Recap",
};

const reduceMotion = "(prefers-reduced-motion: reduce)";
function watchMotion(refresh: () => void) {
  const query = window.matchMedia(reduceMotion);
  query.addEventListener("change", refresh);
  return () => query.removeEventListener("change", refresh);
}
function watchVisibility(refresh: () => void) {
  document.addEventListener("visibilitychange", refresh);
  return () => document.removeEventListener("visibilitychange", refresh);
}

/** This component lives for one slide. Preserve the exact unspent time on
 * pause, backgrounding and scroll-away. One timeout, no frame-by-frame work. */
function Progress({ playing, finish }: { playing: boolean; finish: () => void }) {
  const remaining = useRef(WRAPPED_DWELL_MS);
  const advance = useEffectEvent(() => {
    if (playing && !document.hidden) finish();
  });
  useEffect(() => {
    if (!playing) return;
    const started = performance.now();
    const timer = window.setTimeout(() => advance(), remaining.current);
    return () => {
      window.clearTimeout(timer);
      remaining.current = Math.max(0, remaining.current - (performance.now() - started));
    };
  }, [playing]);
  return <span className={cn(styles.fill, playing && styles.running)}
    style={{ "--wrapped-duration": WRAPPED_DWELL_MS + "ms" } as CSSProperties} />;
}

function SlideLink({ slide }: { slide: WrappedSlide }) {
  if (!slide.link) return null;
  return (
    <Link href={slide.link.href} className={textLink("inline-flex min-h-11 items-center gap-1 text-sm font-medium")}>
      {slide.link.label} <LinkArrow />
    </Link>
  );
}

function Transcript({ story, playerId, seasonId, pause, open }: Pick<Props, "story" | "playerId" | "seasonId"> & {
  pause: () => void; open: (i: number) => void;
}) {
  return (
    <details data-wrap-transcript className="rounded-xl border border-line-soft bg-surface/60"
      onToggle={e => { if (e.currentTarget.open) pause(); }}>
      <summary className="cursor-pointer rounded-xl px-4 py-3 text-sm font-medium text-info">
        Read all {story.slides.length} slides
      </summary>
      <ol className="divide-y divide-line-soft px-4">
        {story.slides.map((slide, i) => (
          <li key={slide.slug} className="space-y-2 py-4 text-sm">
            <p className="text-xs uppercase tracking-wider text-accent">{i + 1} / {story.slides.length} · {slide.eyebrow}</p>
            <h3 className="font-display text-xl font-semibold">{slide.headline}</h3>
            <p className="font-semibold">{slide.stat} {slide.unit}</p>
            <p className="leading-relaxed text-muted">{slide.body}</p>
            {!!slide.facts.length && (
              <dl className="flex flex-wrap gap-x-6 gap-y-2">
                {slide.facts.map((fact, k) => (
                  <div key={k}>
                    <dt className="text-xs text-muted">{fact.label}</dt>
                    <dd className="font-medium">{fact.value}</dd>
                  </div>
                ))}
              </dl>
            )}
            <div className="flex flex-wrap items-center gap-x-6">
              <Link href={wrappedPath(playerId, seasonId, slide.slug) + "#wrapped-player"} data-wrap-open={slide.slug}
                className={textLink("inline-flex min-h-11 items-center font-medium")}
                onClick={e => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  open(i);
                }}>
                View slide {i + 1}
              </Link>
              <SlideLink slide={slide} />
            </div>
          </li>
        ))}
      </ol>
    </details>
  );
}

function ShareSlide({ playerId, seasonId, story, index, pause }: Omit<Props, "initial"> & {
  index: number; pause: () => void;
}) {
  const [copy, setCopy] = useState<"ready" | "copied" | "manual">("ready");
  const [manual, setManual] = useState("");
  const interactive = useInteractive();
  const slide = story.slides[index];
  async function share() {
    pause();
    const text = wrappedCopy(story, index, playerId, seasonId, window.location.origin);
    try {
      await navigator.clipboard.writeText(text);
      setCopy("copied");
    } catch {
      setManual(text);
      setCopy("manual");
    }
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 border-t border-line-soft p-3 sm:px-4">
      {slide.link && <div data-wrap-link className="min-w-0 grow basis-full px-1 sm:basis-36"><SlideLink slide={slide} /></div>}
      <a href={wrappedPosterPath(playerId, seasonId, slide.slug)} download="season-wrapped.png"
        data-wrap-download className={buttonClasses("secondary", "md", "min-h-11 grow sm:grow-0 sm:ml-auto")}
        onClick={pause}>
        Download slide
      </a>
      {interactive && <button type="button" data-wrap-copy onClick={share}
        className={buttonClasses("accent", "md", "min-h-11 grow sm:grow-0")} aria-live="polite">
        {copy === "copied" ? "Copied for Discord" : "Copy for Discord"}
      </button>}
      {copy === "manual" && <label className="w-full text-sm">Copy this slide for Discord
        <textarea readOnly rows={4} value={manual} onFocus={e => e.currentTarget.select()}
          className="mt-1 block w-full rounded-lg border border-line bg-surface-2 p-2 text-base" />
      </label>}
    </div>
  );
}

const arrow = buttonClasses("secondary", "sm", "min-h-11 w-11 px-0");
function Chevron({ back = false }: { back?: boolean }) {
  return (
    <svg aria-hidden width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor"
      strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d={back ? "m12 5-5 5 5 5" : "m8 5 5 5-5 5"} />
    </svg>
  );
}

export function WrappedPlayer({ story, playerId, seasonId, initial, pinned }: Props) {
  const count = story.slides.length;
  const [state, dispatch] = useReducer(
    (s: ReturnType<typeof startPlayback>, action: Parameters<typeof controlPlayback>[1]) => controlPlayback(s, action, count),
    initial, i => startPlayback(i, count, pinned),
  );
  const [inView, setInView] = useState(true);
  const interactive = useInteractive();
  const reduced = useSyncExternalStore(watchMotion, () => window.matchMedia(reduceMotion).matches, () => true);
  const visible = useSyncExternalStore(watchVisibility, () => !document.hidden, () => false);
  const player = useRef<HTMLElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const finger = useRef<{ x: number; y: number } | null>(null);
  const instructions = useId();
  useEffect(() => {
    if (!frame.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting));
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);

  const index = Math.min(state.index, count - 1);
  const slide = story.slides[index];
  // Keep the address bar shareable without a route load or a Back entry for
  // every slide. Leave the initial story link unpinned until playback moves.
  const slug = index || pinned || state.mode !== "auto" ? slide?.slug : null;
  useEffect(() => {
    if (!slug) return;
    const url = new URL(window.location.href);
    const season = url.searchParams.get("season");
    if (url.pathname !== "/players/" + encodeURIComponent(playerId) + "/wrapped" || (season && season !== seasonId)) return;
    if (season === seasonId && url.searchParams.get("slide") === slug) return;
    url.searchParams.set("season", seasonId);
    url.searchParams.set("slide", slug);
    window.history.replaceState(null, "", url);
  }, [playerId, seasonId, slug]);
  if (!slide) return null;
  const last = index === count - 1;
  const active = wantsPlayback(state, count, reduced);
  const playing = active && visible && inView;
  const label = last ? "Replay" : active ? "Pause" : "Play";
  const pause = () => dispatch({ type: "pause" });
  const toggle = () => dispatch({ type: "toggle", reduced });
  const go = (to: number) => dispatch({ type: "jump", to });
  function keyDown(e: KeyboardEvent<HTMLElement>) {
    if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || e.target instanceof HTMLTextAreaElement) return;
    switch (e.key) {
      case "ArrowLeft": go(index - 1); break;
      case "ArrowRight": go(index + 1); break;
      case "Home": go(0); break;
      case "End": go(count - 1); break;
      case " ":
        if (e.target !== e.currentTarget) return;
        toggle();
        break;
      default: return;
    }
    e.preventDefault();
  }
  return (
    <div className="mx-auto w-full min-w-0 max-w-[60rem] space-y-3 [overflow-wrap:anywhere]">
      <section id="wrapped-player" ref={player} data-wrap-player data-wrap-playing={playing}
        aria-label={story.player + " · " + story.season + " Wrapped"}
        aria-roledescription="carousel" aria-describedby={interactive ? instructions : undefined}
        tabIndex={interactive ? 0 : undefined} onKeyDown={keyDown}
        onFocusCapture={e => { if (e.target.matches(":focus-visible")) pause(); }}
        className="scroll-mt-24 overflow-hidden rounded-2xl border border-line bg-surface shadow-lg focus-visible:outline-2 focus-visible:outline-accent">
        {interactive && <p id={instructions} className="sr-only">
          Use left and right arrows to move between slides. Home and End go to the first and last slide. Space toggles playback.
        </p>}
        <div className="flex items-center justify-between gap-2 px-3 pt-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-3">
            <span className="shrink-0 text-sm tabular-nums text-muted">
              <strong className="font-display text-xl text-fg">{index + 1}</strong> / {count}
            </span>
            <span className="hidden truncate border-l border-line pl-3 text-sm text-muted lg:block">{story.player} · {story.season}</span>
            <span className="hidden text-sm font-medium text-accent min-[390px]:block lg:hidden">{chapters[slide.kind]}</span>
          </div>
          {interactive && (
            <div className="flex shrink-0 items-center gap-1.5">
              <button type="button" className={arrow} data-wrap-back disabled={!index} aria-label="Previous slide"
                onClick={() => go(index - 1)}><Chevron back /></button>
              <button type="button" data-wrap-toggle onClick={toggle}
                className={buttonClasses("secondary", "sm", "min-h-11 w-22 px-1 text-accent")}>
                <svg width="14" height="14" aria-hidden viewBox="0 0 16 16" fill="currentColor">
                  {last ? <path d="M8 1a7 7 0 1 1-6.7 9h2.2A5 5 0 1 0 5 4l2 2H1V0l2.5 2.5A7 7 0 0 1 8 1Z" />
                    : <path d={active ? "M3 1h4v14H3zm6 0h4v14H9z" : "M3 1l11 7-11 7z"} />}
                </svg>
                {label}
              </button>
              <button type="button" className={arrow} data-wrap-next disabled={last} aria-label="Next slide"
                onClick={() => go(index + 1)}><Chevron /></button>
            </div>
          )}
        </div>
        <nav aria-label="Choose a slide" className="flex px-1.5 sm:px-4">
          {story.slides.map((item, i) => (
            <Link key={item.slug} data-wrap-jump={item.slug} href={wrappedPath(playerId, seasonId, item.slug)}
              aria-label={`Slide ${i + 1} of ${count} · ${chapters[item.kind]} · ${item.headline}`}
              title={chapters[item.kind] + " · " + item.headline}
              aria-current={i === index ? "step" : undefined}
              className="group flex h-10 min-w-0 flex-1 flex-col items-center justify-center gap-1.5 rounded lg:h-14 px-0.5 focus-visible:outline-2 focus-visible:outline-accent"
              onClick={e => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                e.preventDefault();
                go(i);
              }}>
              <span className={cn("h-1.5 w-full overflow-hidden rounded-full group-hover:ring-1 group-hover:ring-white/60",
                i < index || (last && i === index) ? "bg-accent" : i === index ? "bg-accent/45" : "bg-line")}>
                {i === index && !last && <Progress playing={playing} finish={() => dispatch({ type: "tick", from: index })} />}
              </span>
              <span className={cn("hidden text-xs font-medium group-hover:text-fg lg:block",
                i === index ? "text-accent" : "text-muted")}>{chapters[item.kind]}</span>
            </Link>
          ))}
        </nav>
        <div ref={frame} data-wrap-gesture className={styles.gesture} aria-live={active ? "off" : "polite"} aria-atomic="true"
          onTouchStart={e => {
            const first = e.touches[0];
            finger.current = e.touches.length === 1 ? { x: first.clientX, y: first.clientY } : null;
          }}
          onTouchCancel={() => { finger.current = null; }}
          onTouchEnd={e => {
            const start = finger.current;
            finger.current = null;
            if (!start || e.touches.length || e.changedTouches.length !== 1) return;
            const end = e.changedTouches[0];
            const step = swipeStep(end.clientX - start.x, end.clientY - start.y);
            if (step) go(index + step);
          }}>
          <div key={slide.slug} data-wrap-slide={slide.slug} role="group" aria-roledescription="slide"
            aria-label={`${index + 1} of ${count}`}>
            <WrappedSlideArt slide={slide} story={story} />
          </div>
        </div>
        <ShareSlide key={slide.slug} story={story} playerId={playerId} seasonId={seasonId} index={index} pause={pause} />
      </section>
      <Transcript story={story} playerId={playerId} seasonId={seasonId} pause={pause} open={i => {
        go(i);
        player.current?.focus({ preventScroll: true });
        player.current?.scrollIntoView({ block: "start" });
      }} />
    </div>
  );
}
