"use client";

import {
  type CSSProperties,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { hashHue } from "@/lib/team-hues";
import { preloadLandscape, type LandscapeName } from "./paintings";
import styles from "./landscape.module.css";

const reduce = "(prefers-reduced-motion: reduce)";

function initialMotion() {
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
  media.addEventListener("change", refresh);
  return () => media.removeEventListener("change", refresh);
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

// Keep the same point in the scene when the player returns to this page.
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

export function Landscape({ place, teamId }: { place: LandscapeName; teamId?: string }) {
  const playing = useSyncExternalStore(subscribe, initialMotion, still);
  const canvas = useRef<HTMLCanvasElement>(null);
  const twilight = useRef<HTMLDivElement>(null);

  const skyControl = useRef<HTMLButtonElement>(null);
  const sky = useSyncExternalStore(watchSky, currentSky, defaultSky);
  const [afterDusk, setAfterDusk] = useState(false);
  const cycling = place === "home" && sky === "cycle";
  const night = place === "home" && (cycling ? afterDusk : sky === "moonlight");
  useEffect(() => {
    const surface = canvas.current;
    if (!surface) return;
    const pen = playing ? surface.getContext("2d") : null;
    let paintScene: typeof import("./scene").paintScene | undefined;
    let loading = false;
    // Use the same seasonal colour as the crest, including on a team
    // created after the layout's palette was published. Never sample a
    // remote logo or read computed styles on each animation frame.
    const teamHue = pen && teamId
      ? Number(getComputedStyle(surface).getPropertyValue("--team-hue").trim() || hashHue(teamId))
      : undefined;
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
    function updateLight(dt: number, instant = false) {
      if (place !== "home") return;
      const dark = cycling ? moonlit(clock.time) : sky === "moonlight";
      const changed = clock.sky !== sky;
      clock.sky = sky;
      if (dark !== night) setAfterDusk(dark);
      const shift = dt / (cycling ? 20 : 1.6);
      if (instant || (!pen && changed)) clock.light = dark ? 1 : 0;
      else
        clock.light = dark
          ? Math.min(1, clock.light + shift)
          : Math.max(0, clock.light - shift);
      if (tint && tint.style.opacity !== String(clock.light)) {
        tint.style.opacity = String(clock.light);
      }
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

    function draw() {
      if (!surface || !pen || !paintScene) return;
      pen.setTransform(1, 0, 0, 1, 0, 0);
      pen.clearRect(0, 0, surface.width, surface.height);
      pen.setTransform(scale, 0, 0, scale, offsetX, offsetY);
      paintScene(pen, place, clock.time, clock.light, teamHue);
    }

    const resize = ([entry]: ResizeObserverEntry[]) => {
      if (disposed) return;
      // The painted area can be narrower than the full-width band on
      // panoramic headers. The CSS background uses the same content box.
      const { width, height } = entry.contentRect;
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
      if (!pen) return;
      // Mirror CSS background-size: cover, including the mobile focal point.
      scale = Math.max(surface.width / 1800, surface.height / 600);
      const position = getComputedStyle(surface.parentElement!);
      const left = parseFloat(position.backgroundPositionX);
      offsetX = ((surface.width - 1800 * scale) * left) / 100;
      offsetY =
        ((surface.height - 600 * scale) *
          parseFloat(position.backgroundPositionY)) /
        100;
      draw();
    };

    const tick = (stamp: number) => {
      if (disposed) return;
      frame = requestAnimationFrame(tick);
      if (stamp < nextFrame - 0.8) return;
      // Carry sub-frame drift forward, without catching up after a stall.
      nextFrame = (stamp - nextFrame < interval ? nextFrame : stamp) + interval;
      // A stalled main thread should only cost a couple of frames of
      // movement when the next paint finally arrives.
      const dt = previous ? Math.min(2 * interval, stamp - previous) / 1000 : 0;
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
      else if (pen && visible) {
        if (paintScene) frame = requestAnimationFrame(tick);
        else if (!loading) {
          // CSS supplies the complete backdrop. Only fetch motion when the
          // scene is on screen and the device permits animation.
          loading = true;
          void import("./scene").then(
            (scene) => {
              paintScene = scene.paintScene;
              update(); // Recheck visibility and disposal after the download.
            },
            () => {
              // Keep the still painting and manual sky controls usable offline.
              if (!disposed) updateLight(0, true);
              loading = false;
            },
          );
        }
      }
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
      cancelAnimationFrame(frame);
      size.disconnect();
      observer.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, [cycling, night, place, playing, sky, teamId]);

  const artwork = preloadLandscape(place);
  const lightLabel = night ? "Show sunset" : "Show moonlight";
  return (
    <>
      <div
        aria-hidden="true"
        className={styles.scene}
        style={
          {
            "--full-painting": `url("${artwork.full}")`,
            "--small-painting": `url("${artwork.small}")`,
            "--anchor": artwork.position,
          } as CSSProperties
        }
        data-landscape={place}
        data-playing={playing}
      >
        {place === "home" && <div className={styles.twilight} ref={twilight} />}
        <canvas key={playing ? "motion" : "still"} ref={canvas} data-team-hue={teamId} />
      </div>
      {place === "home" && (
        <div className={styles.controls} role="group" aria-label="Scenery">
          {!cycling && (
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
        </div>
      )}
    </>
  );
}
