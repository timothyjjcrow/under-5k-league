"use client";

// The league stream playing in place, in the streaming site's own player
// (broadcast.ts: streamEmbed, streamEmbedSrc), while a playoff or final
// match's watch window is live. The page ships only our button: pressing it
// creates the iframe, so a visitor who never plays it never contacts Twitch,
// YouTube or Kick. Once playing, it stays until the visitor leaves, past the
// window's end: the window is an estimate, and a long series mustn't lose its
// picture mid-game.

import { useCallback, useState, type ReactNode } from "react";
import {
  streamEmbedSrc,
  type StreamEmbed,
  type StreamPlatform,
  type WatchWindow,
} from "@/lib/broadcast";
import { cn } from "@/lib/utils";
import { buttonClasses, LinkArrow, textLink } from "./ui";
import { useWatchState } from "./watch-link";

// Twitch needs a 400 × 300 player. Measure the actual card, not the viewport.
// Remove the frame on rotation too, so a hidden player can't keep playing.
function usePlayerWidth() {
  const [fits, setFits] = useState(false);
  const ref = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      setFits(entry.contentRect.width >= 400);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return { ref, fits };
}

function PlayerFrame({
  src,
  title,
  twitch,
  children,
  className,
}: {
  src: string | null;
  title: string;
  twitch: boolean;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("bg-black", className)}>
      <div className={cn("relative mx-auto aspect-video w-full max-w-4xl", twitch && "min-h-[300px]")}>
        {src ? (
          <iframe
            src={src}
            title={title}
            allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
            className="absolute inset-0 h-full w-full border-0"
          />
        ) : children}
      </div>
    </div>
  );
}

export function StreamPlayer({
  embed,
  platform,
  watch,
  matchLabel,
  className,
}: {
  /** streamEmbed's result for the league's link. */
  embed: StreamEmbed;
  platform: StreamPlatform;
  /** matchWatchWindow's result for the match. */
  watch: WatchWindow;
  /** Names the match in the player's title, for screen readers. */
  matchLabel: string;
  /** Classes on the block (a card's divider). */
  className?: string;
}) {
  const state = useWatchState(watch);
  const [src, setSrc] = useState<string | null>(null);
  const { ref, fits } = usePlayerWidth();
  if (src === null && state !== "live") return null;
  return (
    <div ref={ref}>
      {embed.kind !== "twitch" || fits ? (
        <PlayerFrame
          src={src}
          title={`${platform} stream: ${matchLabel}`}
          twitch={embed.kind === "twitch"}
          className={className}
        >
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-4 text-center">
            <button
              type="button"
              onClick={() =>
                setSrc(streamEmbedSrc(embed, window.location.hostname))
              }
              className={buttonClasses("danger", "md")}
            >
              <span aria-hidden>▶</span>
              Play the stream here
            </button>
            <p className="text-xs text-muted">
              {platform}&apos;s player loads when you press play.
            </p>
          </div>
        </PlayerFrame>
      ) : null}
    </div>
  );
}

// One player shared by all the verified channels covering this series. A link
// can put a channel first in the list, but only a button press starts playback.
export function MatchStreamPlayer({
  channels,
  matchLabel,
}: {
  channels: { name: string; login: string; url: string }[];
  matchLabel: string;
}) {
  const { ref, fits } = usePlayerWidth();
  const [playing, setPlaying] = useState<{ login: string; src: string } | null>(null);
  const current = channels.find(({ login }) => login === playing?.login);
  return (
    <div ref={ref} className="divide-y divide-line-soft">
      {channels.map(({ name, login, url }) => (
        <div key={login} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2">
          <p className="min-w-0 flex-1 basis-36 text-sm font-semibold [overflow-wrap:anywhere]">
            {name}
            <span className="ml-2 text-xs font-normal text-muted">@{login}</span>
          </p>
          {fits ? current?.login === login ? (
            <button type="button" onClick={() => setPlaying(null)} className={buttonClasses("secondary", "sm")}>
              Close player
            </button>
          ) : (
            <button
              type="button"
              aria-label={`Watch ${name} here`}
              className={buttonClasses("danger", "sm")}
              onClick={() => setPlaying({
                login,
                src: streamEmbedSrc({ kind: "twitch", channel: login }, window.location.hostname),
              })}
            >
              <span aria-hidden>▶</span> Watch here
            </button>
          ) : null}
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className={fits ? textLink("text-sm") : buttonClasses("danger", "sm")}
          >
            {fits ? "Twitch" : "Watch on Twitch"} <LinkArrow out />
            <span className="sr-only"> ({name}, opens in a new tab)</span>
          </a>
        </div>
      ))}
      {fits && current && playing ? (
        <PlayerFrame twitch src={playing.src} title={`Twitch stream by ${current.name}: ${matchLabel}`} />
      ) : null}
    </div>
  );
}
