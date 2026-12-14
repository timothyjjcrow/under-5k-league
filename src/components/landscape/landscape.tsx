"use client";

import {
  type CSSProperties,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { paintScene, paintings, type LandscapeName } from "./scene";
import styles from "./landscape.module.css";

const key = "ggd2l:pause-scenery";
const reduce = "(prefers-reduced-motion: reduce)";
let override: boolean | undefined;

function initialMotion() {
  if (override != null) return override;
  try {
    if (localStorage.getItem(key)) return false;
  } catch {
    /* Private browsing can disable storage. */
  }
  const connection = (
    navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string };
    }
  ).connection;
  return (
    !window.matchMedia(reduce).matches &&
    !connection?.saveData &&
    !/(^|-)2g$/.test(connection?.effectiveType ?? "")
  );
}

function subscribe(refresh: () => void) {
  const media = window.matchMedia(reduce);
  const reset = () => {
    override = undefined;
    refresh();
  };
  const sync = (event: StorageEvent) => {
    if (event.key === key) reset();
  };
  window.addEventListener(key, refresh);
  window.addEventListener("storage", sync);
  media.addEventListener("change", reset);
  return () => {
    window.removeEventListener(key, refresh);
    window.removeEventListener("storage", sync);
    media.removeEventListener("change", reset);
  };
}

const still = () => false;

// Keep a player's lighting choice on the way back from another page.
// Motion remains a separate, device-wide preference.
type Sky = "cycle" | "sunset" | "moonlight";
const skyKey = "ggd2l:sky";
const defaultSky = (): Sky => "cycle";
function readSky(): Sky {
  try {
    const choice = sessionStorage.getItem(skyKey);
    if (choice === "sunset" || choice === "moonlight") return choice;
  } catch {
    // No storage in this tab.
  }
  return "cycle";
}
function watchSky(refresh: () => void) {
  window.addEventListener(skyKey, refresh);
  return () => window.removeEventListener(skyKey, refresh);
}
let chosenSky: Sky | undefined;
const currentSky = () => chosenSky ?? readSky();
function chooseSky(choice: Sky) {
  chosenSky = choice;
  try {
    if (choice === "cycle") sessionStorage.removeItem(skyKey);
    else sessionStorage.setItem(skyKey, choice);
  } catch {
    // Keep the setting for client-side navigation.
  }
  window.dispatchEvent(new Event(skyKey));
}

/** The queue keeps this beside its sound switch so no button covers a slot. */
export function SceneryControl() {
  const playing = useSyncExternalStore(subscribe, initialMotion, still);
  const label = playing ? "Pause scenery" : "Play scenery";
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      className={styles.button}
      onClick={() => {
        override = !playing;
        try {
          if (playing) localStorage.setItem(key, "1");
          else localStorage.removeItem(key);
        } catch {
          /* The current tab still honours the switch. */
        }
        window.dispatchEvent(new Event(key));
      }}
    >
      <svg
        aria-hidden
        width="17"
        height="17"
        viewBox="0 0 24 24"
        fill="currentColor"
      >
        {playing ? (
          <path d="M5 4h5v16H5zm9 0h5v16h-5z" />
        ) : (
          <path d="M6 3 21 12 6 21z" />
        )}
      </svg>
    </button>
  );
}

const order = Object.keys(paintings) as LandscapeName[];

// One small playhead per painting. Navigation, a change in crop or opening
// the artwork should never restart a flight or skip ahead through a pause.
type Playhead = { time: number; light: number; sky: Sky };
const clocks = new Map<LandscapeName, Playhead>();
const playheadKey = (place: LandscapeName) => "ggd2l:scenery:" + place;

function readClock(place: LandscapeName, sky: Sky): Playhead {
  try {
    const value = sessionStorage.getItem(playheadKey(place));
    const saved = value && JSON.parse(value);
    if (
      saved &&
      Number.isFinite(saved.time) &&
      saved.time >= 0 &&
      saved.time <= Number.MAX_SAFE_INTEGER / 1000 &&
      Number.isFinite(saved.light) &&
      saved.light >= 0 &&
      saved.light <= 1 &&
      (saved.sky === "sunset" ||
        saved.sky === "moonlight" ||
        saved.sky === "cycle")
    )
      return saved;
  } catch {
    // A new tab, unavailable storage or a damaged entry starts at the opening frame.
  }
  return {
    time: 0,
    light: place === "home" && sky === "moonlight" ? 1 : 0,
    sky,
  };
}

function moonlit(time: number) {
  const hour = time % 512;
  return hour >= 155 && hour < 432;
}

export function Landscape({
  place,
  controls = place === "inhouse" ? "external" : "inline",
}: {
  place: LandscapeName;
  controls?: "external" | "inline" | "expand";
}) {
  const [viewing, setViewing] = useState(false);
  const closeViewer = useCallback(() => setViewing(false), []);
  return (
    <>
      <Painting
        place={place}
        controls={controls}
        suspended={viewing}
        onExpand={() => setViewing(true)}
      />
      {viewing &&
        createPortal(
          <ArtViewer initial={place} onClose={closeViewer} />,
          document.body,
        )}
    </>
  );
}

function Painting({
  place,
  controls,
  suspended = false,
  pan = false,
  onExpand,
}: {
  place: LandscapeName;
  controls: "external" | "inline" | "expand" | "viewer";
  suspended?: boolean;
  pan?: boolean;
  onExpand?: () => void;
}) {
  const playing = useSyncExternalStore(subscribe, initialMotion, still);
  const canvas = useRef<HTMLCanvasElement>(null);
  const twilight = useRef<HTMLDivElement>(null);

  const mapInput = useRef<HTMLInputElement>(null);
  const skyControl = useRef<HTMLButtonElement>(null);
  const sky = useSyncExternalStore(watchSky, currentSky, defaultSky);
  const [afterDusk, setAfterDusk] = useState(false);
  const cycling = place === "home" && sky === "cycle";
  const night = place === "home" && (cycling ? afterDusk : sky === "moonlight");
  useEffect(() => {
    if (suspended) return;
    const surface = canvas.current;
    const pen = surface?.getContext("2d");
    if (!surface || !pen) return;
    const tint = twilight.current;
    const clock = clocks.get(place) ?? readClock(place, sky);
    clocks.set(place, clock);
    // Persist only when leaving the painting. Hidden time never advances it.
    function remember() {
      try {
        sessionStorage.setItem(playheadKey(place), JSON.stringify(clock));
      } catch {
        // In-memory clocks still work for the lifetime of this document.
      }
    }
    function updateLight(dt: number) {
      if (place !== "home") return;
      const dark = cycling ? moonlit(clock.time) : sky === "moonlight";
      const changed = clock.sky !== sky;
      clock.sky = sky;
      if (dark !== night) setAfterDusk(dark);
      const shift = dt / (cycling ? 20 : 1.6);
      if (!playing && changed) clock.light = dark ? 1 : 0;
      else
        clock.light = dark
          ? Math.min(1, clock.light + shift)
          : Math.max(0, clock.light - shift);
    }
    updateLight(0);
    let disposed = false;
    let frame = 0;
    let previous = 0;
    let visible = false;
    let scale = 1;
    let offsetX = 0;
    let offsetY = 0;
    // A 30 Hz cap divides evenly into common display refresh rates.
    const interval = 1000 / 30;
    let nextFrame = 0;
    const slider = mapInput.current;

    function draw() {
      if (!surface || !pen) return;
      pen.setTransform(1, 0, 0, 1, 0, 0);
      pen.clearRect(0, 0, surface.width, surface.height);
      pen.setTransform(scale, 0, 0, scale, offsetX, offsetY);
      paintScene(pen, place, clock.time, clock.light);
      if (tint && tint.style.opacity !== String(clock.light)) {
        tint.style.opacity = String(clock.light);
      }
    }

    const resize = () => {
      if (disposed) return;
      const { width, height } = surface.getBoundingClientRect();
      if (!width || !height) return;
      // Bound the backing store even on 4K displays and high-DPI phones.
      const ratio = Math.min(
        1.75,
        window.devicePixelRatio,
        1920 / width,
        900 / height,
      );
      surface.width = Math.round(width * ratio);
      surface.height = Math.round(height * ratio);
      // Mirror CSS background-size: cover, including the mobile focal point.
      scale = Math.max(surface.width / 1800, surface.height / 600);
      const position = getComputedStyle(surface.parentElement!);
      const left = parseFloat(position.backgroundPositionX);
      offsetX = ((surface.width - 1800 * scale) * left) / 100;
      if (slider) {
        slider.value = String(left);
        slider.style.setProperty("--map", position.backgroundImage);
        slider.style.setProperty(
          "--visible",
          Math.min(100, (width / (height * 3)) * 100) + "%",
        );
      }
      offsetY =
        ((surface.height - 600 * scale) *
          parseFloat(position.backgroundPositionY)) /
        100;
      draw();
    };

    // Move the actual crop under the pointer. A phone need only rasterize
    // the visible part of a panorama, even when the painting fills its height.
    const layer = surface.parentElement!;
    let startX = 0;
    let startLeft = 0;
    function startDrag(event: PointerEvent) {
      if (!event.isPrimary || event.button !== 0) return;
      startX = event.clientX;
      startLeft = parseFloat(getComputedStyle(layer).backgroundPositionX);
      layer.setPointerCapture(event.pointerId);
    }
    function drag(event: PointerEvent) {
      if (!layer.hasPointerCapture(event.pointerId)) return;
      const span = layer.clientHeight * 3 - layer.clientWidth;
      if (span <= 0) return;
      moveTo(startLeft - ((event.clientX - startX) * 100) / span);
    }
    function moveTo(value: number) {
      const percent = Math.max(0, Math.min(100, value));
      if (slider) slider.value = String(percent);
      layer.style.backgroundPositionX = percent + "%";
      if (tint) tint.style.setProperty("--focal-point", percent + "% 12%");
      offsetX = ((surface!.width - 1800 * scale) * percent) / 100;
      draw();
    }
    const seek = () => {
      if (slider) moveTo(slider.valueAsNumber);
    };
    if (pan) {
      slider?.addEventListener("input", seek);
      layer.addEventListener("pointerdown", startDrag);
      layer.addEventListener("pointermove", drag);
    } else if (controls === "viewer") {
      layer.style.removeProperty("background-position-x");
      tint?.style.removeProperty("--focal-point");
    }
    const tick = (stamp: number) => {
      if (disposed) return;
      frame = requestAnimationFrame(tick);
      if (stamp < nextFrame - 0.8) return;
      // Carry sub-frame drift forward, without catching up after a stall.
      nextFrame = (stamp - nextFrame < interval ? nextFrame : stamp) + interval;
      const dt = previous ? Math.min(0.25, (stamp - previous) / 1000) : 0;
      previous = stamp;
      clock.time += dt;
      updateLight(dt);
      draw();
    };
    const update = () => {
      if (disposed) return;
      cancelAnimationFrame(frame);
      previous = 0;
      nextFrame = 0;
      if (document.hidden) remember();
      else if (playing && visible) frame = requestAnimationFrame(tick);
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      update();
    });
    const size = new ResizeObserver(resize);
    observer.observe(surface);
    size.observe(surface);
    document.addEventListener("visibilitychange", update);
    window.addEventListener("pagehide", remember);
    return () => {
      remember();
      window.removeEventListener("pagehide", remember);
      disposed = true;
      slider?.removeEventListener("input", seek);
      layer.removeEventListener("pointerdown", startDrag);
      layer.removeEventListener("pointermove", drag);
      cancelAnimationFrame(frame);
      size.disconnect();
      observer.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, [controls, cycling, night, place, playing, sky, suspended, pan]);

  const artwork = paintings[place];
  const lightLabel = night ? "Show sunset" : "Show moonlight";
  return (
    <>
      <div
        aria-hidden="true"
        className={styles.scene}
        style={
          {
            "--full-painting": 'url("/brand/' + artwork.file + '.webp")',
            "--small-painting": 'url("/brand/' + artwork.file + '-small.webp")',
            "--anchor": artwork.position,
            "--portrait": artwork.portrait,
          } as CSSProperties
        }
        data-landscape={place}
        data-playing={playing}
      >
        {place === "home" && <div className={styles.twilight} ref={twilight} />}
        <canvas ref={canvas} />
      </div>
      {pan && (
        <input
          ref={mapInput}
          data-moon={place === "home" && night ? true : undefined}
          type="range"
          min="0"
          max="100"
          step="0.5"
          aria-label="Pan artwork"
          title="Drag or use the arrow keys to explore"
          className={styles.pan}
        />
      )}
      {controls !== "external" && (
        <div className={styles.controls} role="group" aria-label="Scenery">
          {place === "home" && !cycling && (
            <button
              type="button"
              className={styles.auto}
              title="Restore automatic day and night"
              aria-label="Auto · restore the day and night cycle"
              onClick={() => {
                chooseSky("cycle");
                skyControl.current?.focus({ preventScroll: true });
              }}
            >
              Auto
            </button>
          )}
          {place === "home" && (
            <button
              type="button"
              ref={skyControl}
              title={lightLabel}
              aria-label={lightLabel}
              className={styles.button}
              onClick={() => chooseSky(night ? "sunset" : "moonlight")}
            >
              <svg
                aria-hidden
                width="19"
                height="19"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              >
                {night ? (
                  <>
                    <circle cx="12" cy="12" r="4" />
                    <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" />
                  </>
                ) : (
                  <path d="M21 14.5A10 10 0 0 1 9.5 3 9.5 9.5 0 1 0 21 14.5Z" />
                )}
              </svg>
            </button>
          )}
          {controls !== "expand" && <SceneryControl />}
          {onExpand && (
            <button
              type="button"
              aria-label="View full artwork"
              title="View full artwork"
              aria-haspopup="dialog"
              onClick={onExpand}
              className={styles.button}
            >
              <svg
                aria-hidden
                width="17"
                height="17"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5" />
              </svg>
            </button>
          )}
        </div>
      )}
    </>
  );
}

function ArtViewer({
  initial,
  onClose,
}: {
  initial: LandscapeName;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const dismiss = useRef<HTMLButtonElement>(null);
  const [place, setPlace] = useState(initial);
  // A panorama fitted to the width of a portrait phone leaves large empty margins.
  // The miniature shows the rest of the landscape and doubles as a slider.
  const [fill, setFill] = useState(
    () => window.matchMedia("(orientation: portrait)").matches,
  );
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const index = order.indexOf(place);
  const next = (step: number) =>
    setPlace(order[(index + step + order.length) % order.length]);
  useEffect(() => {
    const box = dialog.current!;
    box.showModal();
    dismiss.current?.focus({ preventScroll: true });
    const close = () => {
      if (!box.open) onClose();
    };
    box.addEventListener("close", close);
    return () => {
      box.removeEventListener("close", close);
      box.close();
    };
  }, [onClose]);
  return (
    <dialog
      className={styles.viewer}
      aria-label="League artwork"
      ref={dialog}
      onKeyDown={(event) => {
        if (
          event.target instanceof HTMLInputElement ||
          event.target instanceof HTMLSelectElement ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey
        )
          return;
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault();
          next(event.key === "ArrowRight" ? 1 : -1);
        }
      }}
    >
      <div
        className={styles.image}
        data-fill={fill}
        onPointerDown={(event) => {
          // Only capture the painting itself. Capturing a button's pointer
          // would redirect its click to the frame on release.
          if (
            fill ||
            event.button !== 0 ||
            event.target !== event.currentTarget
          )
            return;
          swipe.current = event.isPrimary
            ? { x: event.clientX, y: event.clientY }
            : null;
          if (swipe.current)
            event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerCancel={() => {
          swipe.current = null;
        }}
        onPointerUp={(event) => {
          const start = swipe.current;
          swipe.current = null;
          if (fill || !start) return;
          const dx = event.clientX - start.x;
          if (
            Math.abs(dx) > Math.max(45, 2 * Math.abs(event.clientY - start.y))
          )
            next(dx < 0 ? 1 : -1);
        }}
      >
        <Painting key={place} place={place} controls="viewer" pan={fill} />
      </div>
      <button
        className={styles.close}
        ref={dismiss}
        type="button"
        onClick={() => dialog.current?.close()}
        aria-label="Close artwork"
        title="Close artwork (Esc)"
      >
        <svg
          aria-hidden
          width="20"
          height="20"
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
        >
          <path d="m4 4 12 12M16 4 4 16" />
        </svg>
      </button>
      <div className={styles.tools}>
        <button
          aria-label="Previous painting"
          title="Previous painting (←)"
          type="button"
          onClick={() => next(-1)}
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden
          >
            <path d="m13 3-7 7 7 7" />
          </svg>
        </button>
        <div className={styles.picker}>
          <div aria-live="polite" aria-atomic="true">
            <span>
              {String(index + 1).padStart(2, "0")} /{" "}
              {String(order.length).padStart(2, "0")}
            </span>
            <strong>{paintings[place].title}</strong>
          </div>
          <svg
            width="14"
            height="14"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden
          >
            <path d="m3 6 5 5 5-5" stroke="currentColor" strokeWidth="2" />
          </svg>
          <select
            aria-label="Choose painting"
            title="Choose painting"
            value={place}
            onChange={(event) =>
              setPlace(event.currentTarget.value as LandscapeName)
            }
          >
            {order.map((name) => (
              <option key={name} value={name}>
                {paintings[name].title} · {paintings[name].section}
              </option>
            ))}
          </select>
        </div>
        <button
          aria-label="Next painting"
          title="Next painting (→)"
          type="button"
          onClick={() => next(1)}
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden
          >
            <path d="m7 3 7 7-7 7" />
          </svg>
        </button>
        <button
          type="button"
          aria-pressed={fill}
          onClick={() => setFill(!fill)}
          title={fill ? "Fit entire painting" : "Fill screen"}
        >
          {fill ? "Fit" : "Fill"}
        </button>
      </div>
    </dialog>
  );
}
