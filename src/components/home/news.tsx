import Link from "@/components/app-link";
import { cache } from "react";
import { LocalTime } from "@/components/local-time";
import { SiteResult } from "@/components/tv-spoilers";
import { NewsMedia } from "@/components/news-media";
import {
  Card,
  CardBody,
  CardHeader,
  LinkArrow,
  LinkifiedText,
  textLink,
} from "@/components/ui";
import { firstMedia } from "@/lib/linkify";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { parseWeeklyNewsId } from "@/lib/news";
import { prisma } from "@/lib/prisma";
import { cn } from "@/lib/utils";

// League news, in two parts: the pinned posts ride the strip under
// the hero, and the League news card lists the latest of the rest, so a pinned
// post is never shown twice. Each part is capped at three; /news has them all.
// News has no season, so the offseason view renders both too.
const NEWEST = [{ createdAt: "desc" as const }, { id: "desc" as const }];
const loadPinned = cache(() =>
  prisma.newsPost.findMany({
    where: { pinned: true },
    orderBy: NEWEST,
    take: 3,
    select: { id: true, title: true },
  }),
);

/** Once a season is playing, its signup and draft-day posts are over:
 * "Signups closing soon" sat on Home into the playoffs. /news keeps them. */
async function loadLatest(playingSeasonId?: string) {
  const draft = playingSeasonId
    ? await prisma.draftRun.findFirst({
        where: { seasonId: playingSeasonId, status: "COMPLETE" },
        orderBy: { runNumber: "desc" },
        select: { endedAt: true },
      })
    : null;
  return prisma.newsPost.findMany({
    where: {
      pinned: false,
      ...(draft?.endedAt ? { createdAt: { gte: draft.endedAt } } : {}),
    },
    orderBy: NEWEST,
    take: 3,
  });
}

export async function PinnedNotices({ className }: { className?: string }) {
  const posts = await loadPinned();
  if (!posts.length) return null;
  return (
    <aside
      aria-label="Pinned announcements"
      className={cn(
        "rounded-lg border border-accent/25 bg-accent/5 px-3 text-sm",
        className,
      )}
    >
      {posts.map((post) => (
        <Link
          key={post.id}
          href={`/news?${new URLSearchParams({ post: post.id })}`}
          className="flex min-h-11 items-center gap-2 py-1 text-fg hover:text-info"
        >
          <svg aria-hidden width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" className="shrink-0 text-accent" fill="none" strokeWidth="1.7" strokeLinejoin="round">
            <path d="M3 10v5h5l11 5V4L8 9H3v1ZM7 15l2 6h3l-2-5M8 9v6M22 10v4" />
          </svg>
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]"><span className="font-semibold text-accent">Pinned notice: </span>
            {parseWeeklyNewsId(post.id) ? <SiteResult fallback="Weekly newsletter">{post.title}</SiteResult> : post.title}
          </span>
          <LinkArrow />
        </Link>
      ))}
    </aside>
  );
}

export async function LeagueNews({ className, playingSeasonId }: {
  className?: string;
  /** The season being played: leaves out posts from before its draft ended. */
  playingSeasonId?: string;
}) {
  const posts = await loadLatest(playingSeasonId);
  if (posts.length === 0) return null;

  return (
    <Card className={className}>
      <CardHeader
        headingLevel={2}
        prominent
        title="League news"
        action={
          <Link href="/news" className={textLink("text-sm")}>
            All news <LinkArrow />
          </Link>
        }
      />
      {/* Posts sit side by side and share the card's width, however many there
          are, so the card is wide and short rather than a tall column. */}
      <CardBody className="grid gap-x-8 gap-y-5 [grid-template-columns:repeat(auto-fit,minmax(min(17rem,100%),1fr))]">
        {posts.map((p) => {
          // Render the GIF below the clamped text, not inside it — a block embed
          // inside a -webkit-line-clamp box breaks the clamp. Capped shorter than
          // /news so three previews stay tidy.
          const media = firstMedia(p.body);
          const weekly = parseWeeklyNewsId(p.id);
          const preview = (
            <div key={p.id} className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                {weekly && (
                  <>
                    <span className="text-xs font-bold tracking-wider text-accent uppercase">Weekly newsletter</span>
                    <span className="text-xs text-muted">Written by AI</span>
                  </>
                )}
                <h3
                  className={cn(
                    "min-w-0 font-semibold",
                    weekly
                      ? "order-last w-full font-display text-xl leading-snug text-balance [overflow-wrap:anywhere]"
                      : "order-last w-full text-base leading-snug [overflow-wrap:anywhere]",
                  )}
                >
                  <Link
                    href={`/news?${new URLSearchParams({ post: p.id })}#${p.id}`}
                    className="hover:text-info"
                  >
                    {p.title}
                  </Link>
                </h3>
                <span className="text-xs text-muted">
                  <LocalTime
                    ts={p.createdAt.getTime()}
                    variant="short"
                    initial={formatLeagueMatchTime(p.createdAt, "short")}
                  />
                </span>
              </div>
              <p className={cn(
                "mt-1 whitespace-pre-wrap text-sm text-muted",
                "line-clamp-3 leading-relaxed",
              )}>
                <LinkifiedText
                  text={weekly ? p.body.replace(/^##[^\n]*\n\s*/, "").split(/\r?\n\r?\n/, 1)[0] : p.body}
                  images="hide"
                />
              </p>
              {media && (
                <NewsMedia
                  src={media.value}
                  kind={media.kind}
                  label={`Media attached to “${p.title}”`}
                  className="mt-2 block max-h-40 max-w-full rounded-lg border border-line"
                />
              )}
            </div>
          );
          if (!weekly) return preview;
          return (
            <SiteResult key={p.id} fallback={
              <Link className={textLink("inline-flex min-h-11 items-center text-sm")}
                href={`/news?${new URLSearchParams({ post: p.id })}#${p.id}`}>
                Week {weekly.week} newsletter · Results hidden <LinkArrow />
              </Link>
            }>
              {preview}
            </SiteResult>
          );
        })}
      </CardBody>
    </Card>
  );
}
