"use client";

import { type CSSProperties, useEffect, useRef } from "react";
import { artClock, rememberArtClock, useArtMotion } from "./motion";
import { preloadLandscape } from "./paintings";
import styles from "./landscape.module.css";

const place = "inhouse";

/** The moonlit lake behind the inhouse room and its history. Every other page
 * has a carving (carving.tsx). */
export function Landscape() {
  const playing = useArtMotion();
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const surface = canvas.current;
    if (!surface) return;
    const pen = playing ? surface.getContext("2d") : null;
    let paintScene: typeof import("./scene").paintScene | undefined;
    let loading = false;
    const clock = artClock(place);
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
      paintScene(pen, clock.time);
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
      draw();
    };
    const update = () => {
      if (disposed) return;
      cancelAnimationFrame(frame);
      previous = 0;
      nextFrame = 0;
      if (document.hidden) rememberArtClock(place);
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
              // Keep the still painting offline.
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
    const remember = () => rememberArtClock(place);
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
  }, [playing]);

  const artwork = preloadLandscape();
  return (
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
      <canvas key={playing ? "motion" : "still"} ref={canvas} />
    </div>
  );
}
