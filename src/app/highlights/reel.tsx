"use client";

import { useState } from "react";
import Link from "@/components/app-link";
import { CopyPostLink } from "@/components/copy-post-link";
import { TwitchFrame, usePlayerWidth } from "@/components/stream-player";
import { useTvPlayer } from "@/components/tv-player";
import { useSpoilers } from "@/components/tv-spoilers";
import { Badge, Button, Card, LinkArrow, buttonClasses, textLink } from "@/components/ui";
import { clipEmbed, clipLink, formatGameClock } from "@/lib/twitch-clip";
import type { HighlightItem } from "@/lib/highlights";

type Play = Pick<HighlightItem, "id" | "clipId" | "title" | "votes" | "gameNumber" | "matchLabel" |
  "angleCount" | "momentId" | "broadcaster" | "duration" | "clockSeconds" | "seasonId">;

const jump = textLink("inline-flex min-h-11 items-center text-sm");

export function HighlightReel({ plays, path, gallery, label }: {
  plays: Play[]; path: string; gallery: string; label: string;
}) {
  const { ref, fits } = usePlayerWidth();
  const tv = useTvPlayer();
  const { hidden } = useSpoilers();
  const [choice, choose] = useState<{ id: string; src?: string } | null>(null);
  const position = Math.max(0, plays.findIndex(play => play.id === choice?.id));
  const current = plays[position];
  if (!current) return null;
  const active = fits && choice?.id === current.id && choice.src;
  const clip = "/watch/archive?" + new URLSearchParams({ type: "clips", season: current.seasonId, clip: current.id });
  const title = hidden ? "Clip " + (position + 1) : current.title;
  function select(play: Play, playNow = !!active) {
    if (fits && playNow) {
      tv?.stop();
      choose({ id: play.id, src: clipEmbed(play.clipId, window.location.hostname) });
    } else choose({ id: play.id });
  }
  return (
    <Card id="weekly-reel" className="scroll-mt-24 space-y-3 p-3 text-sm sm:p-5" data-reel-size={plays.length}>
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <h2 className="font-display text-xl font-semibold">{label} · Highlight reel</h2>
        <div className="flex flex-wrap items-center gap-x-4">
          <CopyPostLink path={path} title="Highlight reel" />
          <Link className={jump} href={gallery}>All clips →</Link>
        </div>
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-2 [overflow-wrap:anywhere]">
          <div ref={ref} className="min-w-0">
            {active ? (
              <div className="relative aspect-video min-h-[300px] w-full bg-black">
                <TwitchFrame src={active} title={"Twitch clip · " + title} />
              </div>
            ) : (
              <div className="flex min-h-28 flex-col items-center justify-center gap-3 rounded-lg border border-line-soft bg-gradient-to-br from-surface-2 to-bg p-4 text-center sm:min-h-44">
                <Badge tone="accent">Play {position + 1} of {plays.length}</Badge>
                {fits ? (
                  <Button onClick={() => select(current, true)}>▶ Play highlight</Button>
                ) : (
                  <a target="_blank" rel="noreferrer" className={buttonClasses()} href={clipLink(current.clipId)}>
                    Watch on Twitch <LinkArrow out />
                  </a>
                )}
              </div>
            )}
          </div>
          <div aria-live="polite">
            <h3 className="font-semibold">{position + 1}. {title}</h3>
            <p className="text-muted">{current.matchLabel} · Game {current.gameNumber}
              {current.clockSeconds !== null && " · " + formatGameClock(current.clockSeconds)} · @{current.broadcaster}</p>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {plays.length > 1 && <>
              <Button variant="secondary" disabled={position === 0} onClick={() => select(plays[position - 1])}>Previous</Button>
              <Button variant="secondary" disabled={position + 1 === plays.length} onClick={() => select(plays[position + 1])}>Next</Button>
            </>}
            {active && <button type="button" className={jump} onClick={() => select(current, false)}>Stop</button>}
            {fits && <a target="_blank" rel="noreferrer" className={jump} href={clipLink(current.clipId)}>Twitch ↗</a>}
            <Link className={jump} href={clip}>Clip details →</Link>
            {current.angleCount > 1 && (
              <Link className={jump} href={"/watch/archive?" + new URLSearchParams({ type: "clips", season: current.seasonId, moment: current.momentId })}>
                See {current.angleCount} angles →
              </Link>
            )}
          </div>
        </div>
        <ol aria-label="Highlight reel playlist" className="min-w-0 space-y-1.5">
          {plays.map((play, i) => (
            <li key={play.id}>
              <button type="button" aria-pressed={i === position} onClick={() => select(play, fits)}
                className={"flex min-h-11 w-full items-start gap-2 rounded-lg border p-3 text-left " +
                  (i === position ? "border-accent/60 bg-accent/5" : "border-line-soft hover:bg-surface-2")}>
                <span className="font-display text-lg text-accent tabular-nums">{i + 1}</span>
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <span className="block font-semibold">{hidden ? "Clip " + (i + 1) : play.title}</span>
                  <span className="text-xs text-muted">{Math.ceil(play.duration)}s · {play.votes} {play.votes === 1 ? "vote" : "votes"}</span>
                </span>
              </button>
            </li>
          ))}
        </ol>
      </div>
    </Card>
  );
}
