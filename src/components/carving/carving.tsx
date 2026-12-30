"use client";

import {
  type CSSProperties,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { artClock, rememberArtClock, useArtMotion } from "../landscape/motion";
import { type CarvingName, carvings, preloadCarving } from "./carvings";
import { backingSize, coverRect, createPacer } from "./geometry";
import type { Flame } from "./firelight";
import { chooseSky, currentSky, defaultSky, moonlit, watchSky } from "./sky";
import styles from "./carving.module.css";

// A 30 Hz cap divides evenly into common display refresh rates.
const INTERVAL = 1000 / 30;

/** After the page's own work: the still is already there, so nothing waits. */
function whenIdle(run: () => void) {
  if (typeof requestIdleCallback === "function") {
    const id = requestIdleCallback(run, { timeout: 2500 });
    return () => cancelIdleCallback(id);
  }
  const id = setTimeout(run, 400);
  return () => clearTimeout(id);
}

/** A page's carved landscape, set into the page behind its top. The server
 * sends a lit still; a device that allows motion then lights it live. It sits
 * under everything in the page's root layer, so no wrapper between it and the
 * page may start a stacking context or paint a background. */
export function Carving({ place }: { place: CarvingName }) {
  const playing = useArtMotion();
  const scene = useRef<HTMLDivElement>(null);
  const moon = useRef<HTMLDivElement>(null);
  const skyControl = useRef<HTMLButtonElement>(null);
  const sky = useSyncExternalStore(watchSky, currentSky, defaultSky);
  const [afterDusk, setAfterDusk] = useState(false);
  const home = place === "home";
  const cycling = home && sky === "cycle";
  const night = home && (cycling ? afterDusk : sky === "moonlight");

  // The effects below read the light without restarting the drawing.
  const light = useRef({ cycling, night });
  const still = useRef<() => void>(() => {});
  useEffect(() => {
    light.current = { cycling, night };
    still.current();
  }, [cycling, night]);

  useEffect(() => {
    const box = scene.current;
    if (!box) return;
    const clock = artClock(place, light.current.night ? 1 : 0);
    let flame: Flame | null = null;
    let canvas: HTMLCanvasElement | null = null;
    let state: "still" | "lighting" | "lit" | "given up" = playing ? "still" : "given up";
    let disposed = false;
    let visible = false;
    let frame = 0;
    let previous = 0;
    let next = 0;
    let position = "";
    let cancelIdle = () => {};
    const pacer = createPacer();
    // Where the reader is looking: their mouse, or how far they have scrolled.
    const look: [number, number] = [0, 0];
    let pointer: [number, number] | null = null;
    const point = (event: PointerEvent) => {
      if (event.pointerType === "mouse")
        pointer = [event.clientX / window.innerWidth - 0.5, event.clientY / window.innerHeight - 0.5];
    };

    function shade(dt: number) {
      if (!home) return;
      const { cycling, night } = light.current;
      const dark = cycling ? moonlit(clock.time) : night;
      if (cycling && dark !== night) setAfterDusk(dark);
      const shift = state === "lit" ? dt / (cycling ? 20 : 1.6) : 1;
      clock.light = dark ? Math.min(1, clock.light + shift) : Math.max(0, clock.light - shift);
      if (moon.current) moon.current.style.opacity = String(clock.light);
    }
    still.current = () => {
      if (state !== "lit") shade(0);
    };
    still.current();

    function turn(dt: number) {
      if (!box) return;
      const [x, y] = pointer ?? [
        Math.sin(clock.time * 0.21) * 0.4,
        Math.min(0.5, window.scrollY / (box.clientHeight || 1)) - 0.1 + Math.sin(clock.time * 0.13) * 0.1,
      ];
      const ease = 1 - Math.exp(-dt * 2.4);
      look[0] += (x - look[0]) * ease;
      look[1] += (Math.min(0.5, y) - look[1]) * ease;
    }
    function draw() {
      if (!box || !canvas || !flame) return;
      const width = box.clientWidth;
      const height = box.clientHeight;
      const sharpness = pacer.sharpness;
      if (!width || !height || sharpness === null) return;
      const size = backingSize(width, height, window.devicePixelRatio || 1, sharpness);
      if (canvas.width !== size.width || canvas.height !== size.height) Object.assign(canvas, size);
      const rect = coverRect(width, height, position);
      flame.draw({ time: clock.time, night: clock.light, width, height, rect, look });
    }
    /** Back to the still, which was under the canvas all along. */
    function putOut() {
      state = "given up";
      cancelAnimationFrame(frame);
      canvas?.remove();
      flame?.putOut();
      flame = canvas = null;
      if (!disposed) still.current();
    }
    function tick(stamp: number) {
      if (disposed || state !== "lit") return;
      frame = requestAnimationFrame(tick);
      if (stamp < next - 0.8) return;
      // Carry sub-frame drift forward, without catching up after a stall.
      next = (stamp - next < INTERVAL ? next : stamp) + INTERVAL;
      const gap = previous ? stamp - previous : 0;
      previous = stamp;
      if (gap) pacer.frame(gap);
      if (pacer.sharpness === null) return putOut();
      const dt = Math.min(2 * INTERVAL, gap) / 1000;
      clock.time += dt;
      shade(dt);
      turn(dt);
      draw();
    }
    async function lightUp() {
      if (disposed || state !== "still" || !box) return;
      state = "lighting";
      // Made here, not by React: a WebGL canvas that was put out can't be lit again.
      const surface = document.createElement("canvas");
      surface.addEventListener("webglcontextlost", () => {
        if (state === "lit") putOut();
      });
      const lit = await import("./firelight").then(
        ({ kindle }) => kindle(surface, place),
        () => null, // Offline: keep the still.
      );
      if (disposed || !lit) {
        lit?.putOut();
        state = "given up";
        return;
      }
      flame = lit;
      canvas = surface;
      state = "lit";
      box.append(surface);
      draw();
      // The browser needs one style pass with the canvas clear to fade it in.
      void surface.offsetWidth;
      surface.dataset.lit = "";
      update();
    }
    function update() {
      if (disposed) return;
      cancelAnimationFrame(frame);
      cancelIdle();
      previous = next = 0;
      if (document.hidden) rememberArtClock(place);
      else if (visible) {
        if (state === "lit") frame = requestAnimationFrame(tick);
        else if (state === "still") cancelIdle = whenIdle(() => void lightUp());
      }
    }

    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      update();
    });
    const size = new ResizeObserver(() => {
      // The still's own crop, whichever rule of the page's CSS set it.
      position = getComputedStyle(box).backgroundPosition;
      draw();
    });
    observer.observe(box);
    size.observe(box);
    const remember = () => rememberArtClock(place);
    document.addEventListener("visibilitychange", update);
    window.addEventListener("pagehide", remember);
    window.addEventListener("pointermove", point, { passive: true });
    return () => {
      disposed = true;
      remember();
      cancelIdle();
      putOut();
      observer.disconnect();
      size.disconnect();
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("pagehide", remember);
      window.removeEventListener("pointermove", point);
    };
  }, [home, place, playing]);

  const files = preloadCarving(place);
  const art = carvings[place];
  const lightLabel = night ? "Show sunset" : "Show moonlight";
  return (
    <>
      <div
        aria-hidden="true"
        ref={scene}
        className={styles.scene}
        style={
          {
            "--full": `url("${files.full}")`,
            "--small": `url("${files.small}")`,
            "--at": art.at,
            "--small-at": art.smallAt,
          } as CSSProperties
        }
        data-carving={place}
        data-playing={playing}
      >
        {home && <div className={styles.moon} ref={moon} data-moon="" />}
      </div>
      {home && (
        <div className={styles.controls} role="group" aria-label="Scenery" data-held={cycling ? undefined : ""}>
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
