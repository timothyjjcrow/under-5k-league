"use client";

import { clipEmbed, clipLink } from "@/lib/twitch-clip";
import { useRecording } from "./recording-player";
import { TwitchFrame, usePlayerWidth } from "./stream-player";
import { Button, LinkArrow, textLink } from "./ui";

export function ClipPlayer({ clipId, title }: { clipId: string; title: string }) {
  const { ref, fits } = usePlayerWidth();
  const { source, play, close } = useRecording(clipId);
  const open = fits ? source : undefined;
  return (
    <div ref={ref} className="min-w-0">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {fits && (
          <Button type="button" variant={open ? "secondary" : "primary"} size="sm"
            onClick={() => open ? close() : play(clipEmbed(clipId, window.location.hostname))}>
            {open ? "Close clip" : "▶ Play clip"}
          </Button>
        )}
        <a href={clipLink(clipId)} target="_blank" rel="noreferrer"
          className={textLink("inline-flex min-h-10 items-center gap-1 text-sm")}>
          Watch on Twitch <LinkArrow out /><span className="sr-only">{title}</span>
        </a>
      </div>
      {open && (
        <div className="relative mt-2 aspect-video min-h-[300px] w-full bg-black">
          <TwitchFrame src={open} title={`Twitch clip · ${title}`} />
        </div>
      )}
    </div>
  );
}
