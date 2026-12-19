import Link from "@/components/app-link";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { ClipPlayer } from "@/components/clip-player";
import { CopyPostLink } from "@/components/copy-post-link";
import { RecordingGroup } from "@/components/recording-player";
import { SpoilerGuard } from "@/components/tv-spoilers";
import { buttonClasses, textLink } from "@/components/ui";
import { voteHighlight, withdrawHighlight } from "@/app/actions/highlights";
import type { HighlightItem } from "@/lib/highlights";
import { signInHref } from "@/lib/sign-in";
import { formatGameClock } from "@/lib/twitch-clip";
import { cn } from "@/lib/utils";

export function HighlightList({
  clips, compact = false, signedIn = false, rankOffset, currentMoment, newest = false,
}: {
  clips: HighlightItem[];
  compact?: boolean;
  signedIn?: boolean;
  rankOffset?: number;
  currentMoment?: string;
  newest?: boolean;
}) {
  if (!clips.length) return null;
  return (
    <RecordingGroup><ol className={compact ? "divide-y divide-line-soft" : "grid gap-4 xl:grid-cols-2"}>
      {clips.map((clip, index) => {
        const path = "/watch/archive?" + new URLSearchParams({ type: "clips", season: clip.seasonId, clip: clip.id });
        const moment = "/watch/archive?" + new URLSearchParams({ type: "clips", season: clip.seasonId, moment: clip.momentId }) +
          (newest ? "&sort=recent" : "");
        const series = "/matches/" + encodeURIComponent(clip.matchId);
        const add = series + "?" + new URLSearchParams({ angle: clip.id }) + "#highlights";
        const titleId = "clip-" + clip.id;
        const rank = rankOffset === undefined ? undefined : rankOffset + index + 1;
        return (
          <li key={clip.id} className={cn("min-w-0 space-y-2 [overflow-wrap:anywhere]",
            compact ? "py-3" : "flex flex-col rounded-xl border border-line bg-surface p-4 sm:p-5",
            rank === 1 && !compact && "border-accent/50 bg-gradient-to-br from-accent/10 to-transparent")}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
              <div className="flex flex-wrap items-baseline gap-x-3">
                {rank && <span className="font-display font-bold tabular-nums text-accent">#{rank}</span>}
                <Link className={textLink()} href={series + "#highlights"}>{clip.matchLabel}</Link>
              </div>
              <span className="font-semibold tabular-nums" aria-live="polite">
                {clip.votes} {clip.votes === 1 ? "vote" : "votes"}
              </span>
            </div>
            <p className={cn("font-display font-semibold leading-snug", !compact && "text-xl")} id={titleId}>
              <SpoilerGuard fallback={"Clip " + (index + 1)}>
                {compact ? <Link className={textLink()} href={path}>{clip.title}</Link> : clip.title}
              </SpoilerGuard>
            </p>
            <p className="text-sm text-muted">
              Game {clip.gameNumber}{clip.clockSeconds !== null && " · " + formatGameClock(clip.clockSeconds)}
              {clip.player && <> · <Link className={textLink()} href={"/players/" + encodeURIComponent(clip.player.id)}>{clip.player.name}</Link></>}
              {" · via "}{clip.broadcaster} · {Math.ceil(clip.duration)}s
              {!compact && <> · Clipped by {clip.creator}</>}
            </p>
            {!compact && <ClipPlayer clipId={clip.clipId} title={clip.matchLabel + " · Clip " + (index + 1)} />}
            <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-1 text-sm",
              !compact && "grow content-end border-t border-line-soft pt-2")}>
              {compact ? (
                <Link href={path} className={textLink("inline-flex min-h-10 items-center")}>
                  {clip.open ? "Watch and vote" : "Watch clip"}
                </Link>
              ) : clip.open && (signedIn ? (
                <ActionForm action={voteHighlight} hidden={{ id: clip.id, on: clip.voted ? "0" : "1" }}>
                  <SubmitButton variant={clip.voted ? "secondary" : "accent"} size="sm"
                    aria-pressed={clip.voted} aria-describedby={titleId}>
                    {clip.voted ? "Undo vote" : "Upvote"}
                  </SubmitButton>
                </ActionForm>
              ) : <Link href={signInHref(path)} className={buttonClasses("secondary", "sm")}>Sign in to vote</Link>)}
              {clip.angleCount > 1 && clip.momentId !== currentMoment && (
                <Link href={moment} className={textLink("inline-flex min-h-10 items-center")}>View {clip.angleCount} angles</Link>
              )}
              {!compact && clip.open && <Link href={signedIn ? add : signInHref(add)} className={textLink("inline-flex min-h-10 items-center")}>Add angle</Link>}
              {!compact && <CopyPostLink path={path} title={clip.matchLabel + " · Clip " + (index + 1)} />}
              {!compact && signedIn && clip.owned && (
                <ActionForm action={withdrawHighlight} hidden={{ id: clip.id }}>
                  <SubmitButton variant="ghost" size="sm" aria-describedby={titleId}
                    confirm="Withdraw this clip from the league site? This cannot be undone.">Withdraw</SubmitButton>
                </ActionForm>
              )}
            </div>
          </li>
        );
      })}
    </ol></RecordingGroup>
  );
}
