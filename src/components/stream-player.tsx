"use client";

import { useCallback, useState } from "react";
import { useTvPlayer } from "./tv-player";
import { twitchPlayerUrl } from "@/lib/broadcast";
import Link from "./app-link";
import { WatchLink } from "./watch-link";
import { buttonClasses, LinkArrow, textLink } from "./ui";

// Twitch needs a 400 × 300 player. Measure the actual card, not the viewport.
// Remove the frame on rotation too, so a hidden player can't keep playing.
export function usePlayerWidth(horizontalInset = 0) {
  const [fits, setFits] = useState<boolean>();
  const ref = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      setFits(entry.contentRect.width - horizontalInset >= 400);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [horizontalInset]);
  return { ref, fits: fits === true, measured: fits !== undefined };
}

// One player shared by all the verified channels covering this series. A link
// can put a channel first in the list, but only a button press starts playback.
export function MatchStreamPlayer({
  channels,
  matchLabel,
}: {
  channels: { userId?: string; name: string; login: string; url: string; label: string; tvHref: string }[];
  matchLabel: string;
}) {
  const tv = useTvPlayer();
  const { ref, fits } = usePlayerWidth();
  const [playing, setPlaying] = useState<{ login: string; src: string } | null>(null);
  const current = channels.find(({ login }) => login === playing?.login);
  return (
    <div ref={ref} className="divide-y divide-line-soft">
      {channels.map(({ name, login, url, label, tvHref, userId }) => (
        <div key={login} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2">
          <p className="min-w-0 flex-1 basis-36 text-sm font-semibold [overflow-wrap:anywhere]">
            {userId ? (
              <Link href={"/watch/casters/" + encodeURIComponent(userId)} className={textLink()}>
                {name}<span className="sr-only">’s caster profile</span>
              </Link>
            ) : name}
            <span className="ml-2 text-xs font-normal text-muted">@{login} · {label}</span>
          </p>
          <WatchLink href={tvHref} className={textLink("text-sm")}>
            Open in TV<span className="sr-only"> ({name})</span> <LinkArrow />
          </WatchLink>
          {fits ? current?.login === login ? (
            <button type="button" onClick={() => setPlaying(null)} className={buttonClasses("secondary", "sm")}>
              Close player
            </button>
          ) : (
            <button
              type="button"
              aria-label={`Watch ${name} here`}
              className={buttonClasses("danger", "sm")}
              onClick={() => {
                tv?.stop();
                setPlaying({ login, src: twitchPlayerUrl(login, window.location.hostname) });
              }}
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
            <TwitchFrame src={playing.src} title={`Twitch stream by ${current.name}: ${matchLabel}`} />
          </div>
        </div>
      ) : null}
    </div>
  );
}

// Render only for a viewer-selected, currently verified channel. Chat
// stays inside Twitch, including sign-in and channel moderation.
export function TwitchChat({ login }: { login: string }) {
  const query = new URLSearchParams({ parent: window.location.hostname });
  return <iframe title={"Twitch chat for @" + login}
    src={"https://www.twitch.tv/embed/" + encodeURIComponent(login) + "/chat?" + query + "&darkpopout"}
    className="min-h-[300px] w-full flex-1 border-0"
    referrerPolicy="strict-origin-when-cross-origin" />;
}

// Sources are built from verified Twitch stream or clip IDs. Callers
// measure available width and reserve at least 300px vertically.
export function TwitchFrame({ src, title }: { src: string; title: string }) {
  return (
    <iframe
      src={src}
      title={title}
      allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
      allowFullScreen
      referrerPolicy="strict-origin-when-cross-origin"
      className="absolute inset-0 h-full w-full border-0"
    />
  );
}
