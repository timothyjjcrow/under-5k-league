"use client";

import { useCallback, useState } from "react";
import { twitchPlayerUrl } from "@/lib/broadcast";
import { buttonClasses, LinkArrow, textLink } from "./ui";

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
                src: twitchPlayerUrl(login, window.location.hostname),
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
        <div className="bg-black">
          <div className="relative mx-auto aspect-video min-h-[300px] w-full max-w-4xl">
            <iframe
              src={playing.src}
              title={`Twitch stream by ${current.name}: ${matchLabel}`}
              allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
              className="absolute inset-0 h-full w-full border-0"
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
