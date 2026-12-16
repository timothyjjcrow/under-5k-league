"use client";

import { useState } from "react";
import { clipEmbed, clipLink } from "@/lib/twitch-clip";
import { TwitchFrame, usePlayerWidth } from "./stream-player";
import { Button, LinkArrow, textLink } from "./ui";

export function ClipPlayer({ clipId, title }: { clipId: string; title: string }) {
  const { ref, fits } = usePlayerWidth();
  const [selection, setSelection] = useState<{ clipId: string; src: string } | null>(null);
  const open = fits && selection?.clipId === clipId;
  return (
    <div ref={ref} className="min-w-0">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {fits && (
          <Button type="button" variant={open ? "secondary" : "primary"} size="sm"
            onClick={() => setSelection(open ? null : { clipId, src: clipEmbed(clipId, window.location.hostname) })}>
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
          <TwitchFrame src={selection.src} title={`Twitch clip · ${title}`} />
        </div>
      )}
    </div>
  );
}
