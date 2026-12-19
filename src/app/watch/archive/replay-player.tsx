"use client";

import { useRecording } from "@/components/recording-player";
import { TwitchFrame, usePlayerWidth } from "@/components/stream-player";
import { Button, textLink } from "@/components/ui";

type Marker = { label: string; href: string };

// Only the server supplies the opted-in video and vetted marker URLs. Keep
// chapter links shareable and let modified clicks open Twitch as usual.
export function ReplayPlayer({ videoId, title, href, markers }: {
  videoId: string; title: string; href: string; markers: Marker[];
}) {
  const { ref, fits } = usePlayerWidth();
  const { source, play, close } = useRecording(videoId);
  function jump(url: string) {
    const params = new URLSearchParams({
      video: "v" + videoId, parent: window.location.hostname,
      time: new URL(url).searchParams.get("t") ?? "0h0m0s", autoplay: "true",
    });
    play("https://player.twitch.tv/?" + params);
  }
  const link = textLink("inline-flex min-h-11 items-center tabular-nums");
  return <div ref={ref} className="min-w-0 space-y-2">
    <div className="flex flex-wrap items-center gap-x-4">
      {fits && <Button variant={source ? "secondary" : "primary"} size="sm" className="min-h-11"
        onClick={() => source ? close() : jump(href)}>{source ? "Close replay" : "▶ Watch replay"}</Button>}
      <a target="_blank" rel="noreferrer" href={href} className={link}>Watch on Twitch ↗</a>
    </div>
    {fits && source && <div className="relative aspect-video min-h-[300px] w-full bg-black">
      <TwitchFrame src={source} title={"Twitch replay · " + title} />
    </div>}
    {!!markers.length && <div className="flex flex-wrap gap-x-4">
      {markers.map(marker =>
        <a key={marker.label} href={marker.href} target="_blank" rel="noreferrer" className={link}
          onClick={event => {
            if (!fits || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.button !== 0) return;
            event.preventDefault();
            jump(marker.href);
          }}>
          {marker.label}{!fits && " ↗"}
        </a>)}
    </div>}
  </div>;
}
