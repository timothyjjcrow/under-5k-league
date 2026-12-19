"use client";

import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { countTvEvent } from "@/lib/tv-events";
import { TwitchFrame } from "./stream-player";

type Player = {
  getMuted(): boolean;
  setMuted(value: boolean): void;
  getVolume?(): number;
  setVolume?(value: number): void;
  addEventListener(name: string, callback: () => void): void;
  removeEventListener?(name: string, callback: () => void): void;
  destroy?(): void;
};
type PlayerConstructor = {
  new (id: string, options: {
    channel: string; parent: string[]; width: string; height: string; autoplay: boolean; muted: boolean;
  }): Player;
  READY: string; PLAYING: string; PLAYBACK_BLOCKED: string; OFFLINE: string;
};

// The guide, match listings and idle pages never load the player SDK.
// A blocked loader still leaves the standard Twitch embed available.
let loading: Promise<PlayerConstructor | undefined> | undefined;
function loadPlayer() {
  const twitch = window as Window & { Twitch?: { Player?: PlayerConstructor } };
  if (twitch.Twitch?.Player) return Promise.resolve(twitch.Twitch.Player);
  return loading ??= new Promise<PlayerConstructor | undefined>(resolve => {
    const script = document.createElement("script");
    const done = () => {
      clearTimeout(timer);
      script.remove();
      resolve(twitch.Twitch?.Player);
    };
    const timer = setTimeout(done, 6000);
    script.onload = script.onerror = done;
    script.referrerPolicy = "no-referrer";
    script.src = "https://player.twitch.tv/js/embed/v1.js";
    document.head.appendChild(script);
  });
}

export function TvVideo({ src, title, login, onMute }: {
  src: string; title: string; login: string; onMute: (muted: boolean) => void;
}) {
  const id = useId();
  const container = useRef<HTMLDivElement>(null);
  const controls = useRef<Player | null>(null);
  const [basic, setBasic] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const muted = new URL(src).searchParams.get("muted") === "true";
  const desiredMute = useEffectEvent(() => muted);
  const manualMute = useEffectEvent(onMute);
  const lastCommand = useRef(0);

  useEffect(() => {
    const node = container.current;
    if (!node || basic) return;
    let disposed = false;
    let player: Player | undefined;
    let started = false;
    let prevented = false;
    let failed = false;
    let checkMute: number | undefined;
    let volume: number | undefined;
    const volumeKey = "league.tv.volume";
    let readyTimeout: number | undefined;
    const listeners: [string, () => void][] = [];
    function listen(event: string, fn: () => void) {
      listeners.push([event, fn]);
      player?.addEventListener(event, fn);
    }
    function fail() {
      if (!failed && !started && !disposed) void countTvEvent("failed");
      failed = true;
    }
    function fallback() {
      if (disposed) return;
      setBasic(true);
      void countTvEvent("fallback");
    }
    void loadPlayer().then(TwitchPlayer => {
      if (disposed) return;
      void countTvEvent("start");
      if (!TwitchPlayer) return fallback();
      player = new TwitchPlayer(id, {
        channel: login, parent: [window.location.hostname], autoplay: true,
        muted: desiredMute(), width: "100%", height: "100%",
      });
      const frame = node.querySelector("iframe");
      if (frame) frame.title = node.getAttribute("aria-label") ?? login;
      readyTimeout = window.setTimeout(() => { fail(); fallback(); }, 12000);
      listen(TwitchPlayer.READY, () => {
        if (disposed || !player || controls.current) return;
        clearTimeout(readyTimeout);
        controls.current = player;
        try {
          const saved = localStorage.getItem(volumeKey);
          if (saved !== null && Number(saved) >= 0 && Number(saved) <= 1) player.setVolume?.(Number(saved));
        } catch { /* Use the player's own default. */ }
        volume = player.getVolume?.();
        if (player.getMuted() !== desiredMute()) player.setMuted(desiredMute());
        lastCommand.current = performance.now();
        // Twitch exposes a synchronous getter but no documented mute-change
        // event. This reads local player state only, never the network.
        checkMute = window.setInterval(() => {
          if (document.hidden || !player || performance.now() - lastCommand.current < 800) return;
          const value = player.getMuted();
          if (typeof value === "boolean" && value !== desiredMute()) manualMute(value);
          const level = player.getVolume?.();
          if (!value && !desiredMute() && level !== undefined && level !== volume && level >= 0 && level <= 1) {
            volume = level;
            try { localStorage.setItem(volumeKey, String(level)); } catch { /* Optional. */ }
          }
        }, 750);
      });
      listen(TwitchPlayer.PLAYING, () => {
        if (disposed) return;
        if (!started) void countTvEvent("playing");
        started = true;
        setBlocked(false);
      });
      listen(TwitchPlayer.PLAYBACK_BLOCKED, () => {
        if (disposed) return;
        if (!prevented && !started) void countTvEvent("blocked");
        prevented = true;
        setBlocked(true);
      });
      listen(TwitchPlayer.OFFLINE, fail);
    }).catch(fallback);
    return () => {
      disposed = true;
      controls.current = null;
      clearInterval(checkMute);
      clearTimeout(readyTimeout);
      for (const [event, fn] of listeners) player?.removeEventListener?.(event, fn);
      player?.destroy?.();
      node.replaceChildren();
    };
  }, [id, login, basic]);

  useEffect(() => {
    const player = controls.current;
    if (!player) return;
    lastCommand.current = performance.now();
    if (player.getMuted() !== muted) player.setMuted(muted);
  }, [muted]);

  return <>
    <div className="relative flex-1 min-h-[300px]">
      {basic ? <TwitchFrame src={src} title={title} /> : (
        <div ref={container} id={id} aria-label={title} className="absolute inset-0 [&_iframe]:block [&_iframe]:border-0" />
      )}
    </div>
    {blocked && !basic && <p role="status" className="px-2 py-1 text-center text-sm">Press play in Twitch to start @{login}.</p>}
  </>;
}
