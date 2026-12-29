import { LandscapeHeader } from "@/components/landscape/landscape-header";
import { cn } from "@/lib/utils";
import { CopyPostLink } from "@/components/copy-post-link";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import Link from "@/components/app-link";
import { notFound, redirect } from "next/navigation";
import { listPage } from "@/lib/list-page";
import { singleSearchParam } from "@/lib/search-params";
import { SiteResult, SiteSpoilerToggle } from "@/components/tv-spoilers";
import { NewsHashLink } from "@/components/news-hash-link";
import { WeeklyNewsletter } from "@/components/weekly-newsletter";
import { MATCH_PHASE } from "@/lib/constants";
import { getWeeklyHighlights } from "@/lib/highlights";
import { newsPreview, parseWeeklyNewsId } from "@/lib/news";
import { prisma } from "@/lib/prisma";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { shareMetadata } from "@/lib/share-metadata";
import { weekWrapPath } from "@/lib/week-wrap";
import { LocalTime } from "@/components/local-time";
import {
  Badge,
  Card,
  CardBody,
  EmptyState,
  LinkArrow,
  LinkifiedText,
  buttonClasses,
  textLink,
} from "@/components/ui";

export const metadata = shareMetadata(
  "League news",
  `The weekly newsletter and official announcements from ${LEAGUE_CONFIG.name}.`,
  "/news",
);

/** Posts on one page of the list. */
const PAGE_SIZE = 20;

const postPath = (id: string) => `/news?${new URLSearchParams({ post: id })}#${id}`;

function PinnedBadge() {
  return (
    <Badge tone="accent">
      <svg className="mr-1 size-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        <path d="M16 3 21 8l-5 2-3 8-7-7 8-3Zm-6 11-7 7" strokeLinejoin="round" />
      </svg>
      Pinned
    </Badge>
  );
}

/**
 * League news is a list of headlines, and each opens its own page. A regular
 * week's newsletter opens that week's page, which holds the story beside the
 * results, the awards and the clips (2026-12-28); an announcement and a
 * playoff issue open here, at ?post=<id>.
 */
export default async function NewsPage({ searchParams }: { searchParams: Promise<{ page?: string | string[]; post?: string | string[]; q?: string | string[] }> }) {
  const query = await searchParams;
  const post = singleSearchParam(query.post);
  if (post === null) notFound();
  if (post) return <NewsPostPage id={post} />;

  const page = listPage(query.page);
  const term = singleSearchParam(query.q)?.slice(0, 80);
  const search = term ? {
    contains: term,
    ...(/^postgres(ql)?:/.test(process.env.DATABASE_URL ?? "") && { mode: "insensitive" as const }),
  } : null;
  function pageLink(number: number) {
    const params = new URLSearchParams({ page: String(number) });
    if (term) params.set("q", term);
    return "/news?" + params.toString();
  }
  const results = await prisma.newsPost.findMany({
    where: search ? { OR: [{ title: search }, { body: search }] } : {},
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE + 1,
    select: { id: true, title: true, body: true, pinned: true, createdAt: true },
    orderBy: [{ pinned: "desc" }, { createdAt: "desc" }, { id: "desc" }],
  });
  const posts = results.slice(0, PAGE_SIZE);
  const older = results.length > PAGE_SIZE;

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <NewsHashLink />
      <LandscapeHeader
        scene="beacon"
        compact
        title="League news"
        subtitle="The weekly newsletter and admin announcements"
      />
      {posts.length > 0 || term || page > 1 ? (
        <form id="news-search" role="search" aria-label="League news" action="/news" className="flex flex-wrap items-center gap-2">
          <input type="search" key={term ?? ""} name="q" defaultValue={term}
            aria-label="Search all announcements" placeholder="Search news" maxLength={80}
            className="h-11 min-w-0 flex-1 basis-36 rounded-lg border border-line bg-surface-2 px-3 text-base placeholder:text-muted sm:text-sm" />
          <button type="submit" className={buttonClasses("secondary", "md", "min-h-11")}>Search</button>
          {term && <Link href="/news" className={textLink("inline-flex min-h-11 items-center px-2 text-sm")}>Clear search</Link>}
        </form>
      ) : null}
      {posts.length === 0 ? (
        <EmptyState
          title={term ? "No announcements found" : "No announcements yet"}
          description={term ? "Try fewer words or check the spelling." : "The weekly newsletter and league announcements will appear here."}
          action={<Link href="/" className={textLink("inline-flex min-h-11 items-center")}>Back to home</Link>}
        />
      ) : (
        <Card className="divide-y divide-line-soft overflow-hidden">
          {posts.map((item) => {
            const edition = parseWeeklyNewsId(item.id);
            const title = (
              <Link href={postPath(item.id)} className="after:absolute after:inset-0 hover:text-info focus-visible:outline-none focus-visible:after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-accent/60">
                {item.title}
              </Link>
            );
            return (
              <article
                key={item.id}
                id={item.id}
                data-news-post
                className={cn("relative scroll-mt-24 px-4 py-3 hover:bg-surface-2/60", item.pinned && "bg-accent/5")}
              >
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                  {item.pinned ? <PinnedBadge /> : null}
                  <span className={cn("font-semibold", edition && "text-accent")}>
                    {edition
                      ? edition.phase === MATCH_PHASE.REGULAR ? `Week ${edition.week} newsletter` : "Newsletter"
                      : "Announcement"}
                  </span>
                  <LocalTime ts={item.createdAt.getTime()} variant="short" initial={formatLeagueMatchTime(item.createdAt, "short")} />
                </div>
                <h2 className={cn("mt-1 font-semibold leading-snug [overflow-wrap:anywhere]", edition && "font-display text-lg")}>
                  {edition ? (
                    <SiteResult fallback={
                      <Link href={postPath(item.id)} className="after:absolute after:inset-0 hover:text-info">
                        Week {edition.week} newsletter · Results hidden
                      </Link>
                    }>{title}</SiteResult>
                  ) : title}
                </h2>
                {edition ? (
                  <SiteResult fallback={null}>
                    <p className="mt-0.5 line-clamp-1 text-sm text-muted [overflow-wrap:anywhere]">{newsPreview(item.body)}</p>
                  </SiteResult>
                ) : (
                  <p className="mt-0.5 line-clamp-1 text-sm text-muted [overflow-wrap:anywhere]">{newsPreview(item.body)}</p>
                )}
              </article>
            );
          })}
        </Card>
      )}
      {page > 1 || older ? (
        <nav aria-label="News pages" className="flex flex-wrap gap-3">
          {page > 1 ? <Link href={pageLink(page - 1)} className={buttonClasses("secondary")}>← Newer announcements</Link> : null}
          {older ? <Link href={pageLink(page + 1)} className={buttonClasses("secondary")}>Older announcements →</Link> : null}
        </nav>
      ) : null}
    </div>
  );
}

/** One post on its own page. */
async function NewsPostPage({ id }: { id: string }) {
  const p = await prisma.newsPost.findUnique({
    where: { id },
    include: { author: { select: { name: true } } },
  });
  if (!p) notFound();
  const edition = parseWeeklyNewsId(p.id);
  const regular = edition?.phase === MATCH_PHASE.REGULAR;
  // The week's page tells a regular week's story. A season an admin deleted
  // leaves its issues behind; those stay readable here.
  if (edition && regular && await prisma.match.findFirst({
    where: { seasonId: edition.seasonId, phase: MATCH_PHASE.REGULAR, week: edition.week },
    select: { id: true },
  })) {
    redirect(`${weekWrapPath(edition.seasonId, edition.week)}#${p.id}`);
  }
  const clip = edition ? (await getWeeklyHighlights([edition])).get(p.id) : undefined;
  const content = (
    <Card className={cn(
      p.pinned && "border-accent/40 bg-linear-to-br from-accent/10 via-surface to-surface",
      edition && "border-t-2 border-t-accent",
    )}>
      <CardBody className="mx-auto max-w-[46rem] sm:px-8 sm:py-6">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
          {p.pinned ? <PinnedBadge /> : null}
          {edition ? (
            <span className="font-bold uppercase tracking-widest text-accent [overflow-wrap:anywhere]">{LEAGUE_CONFIG.name} Weekly</span>
          ) : null}
          {edition ? <span className="font-medium text-fg">Written by AI</span> : null}
          <span>
            <LocalTime ts={p.createdAt.getTime()} variant="full" initial={formatLeagueMatchTime(p.createdAt, "full")} />
            {p.author ? ` · ${p.author.name}` : ""}
          </span>
        </div>
        <h1 className="mt-2 font-display text-3xl font-semibold leading-tight text-balance [overflow-wrap:anywhere] sm:text-4xl">
          {p.title}
        </h1>
        {edition ? (
          <WeeklyNewsletter body={p.body} mediaLabel={`Media attached to “${p.title}”`} />
        ) : (
          <LinkifiedText
            text={p.body}
            mediaLabel={`Media attached to “${p.title}”`}
            className="mt-4 block [overflow-wrap:anywhere] whitespace-pre-wrap leading-relaxed text-fg/90"
          />
        )}
        {edition && clip && (
          <Link
            href={`/highlights?${new URLSearchParams({ season: edition.seasonId, clip: clip.id })}`}
            className="mt-5 flex items-center gap-3 rounded-lg border border-line bg-surface-2 px-4 py-3 hover:border-accent"
          >
            <span className="min-w-0 flex-1 space-y-1 [overflow-wrap:anywhere]">
              <span className="block text-xs font-semibold uppercase tracking-wider text-accent">Clip of the week</span>
              <span className="block font-semibold">{clip.title}</span>
              <span className="block text-sm text-muted">
                {clip.broadcaster} · {clip.votes} {clip.votes === 1 ? "vote" : "votes"}
              </span>
            </span>
            <span className="inline-flex items-center gap-1 text-sm font-semibold text-info">Watch <LinkArrow /></span>
          </Link>
        )}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-x-3 border-t border-line-soft">
          {edition && !regular ? (
            <Link href={`/seasons/${encodeURIComponent(edition.seasonId)}`} className={textLink("inline-flex min-h-11 items-center gap-1 text-sm font-medium")}>
              Season results <LinkArrow />
            </Link>
          ) : null}
          <CopyPostLink path={postPath(p.id)} title={p.title} />
        </div>
      </CardBody>
    </Card>
  );
  return (
    <div className="mx-auto max-w-3xl space-y-3">
      <Link href="/news" className={textLink("inline-flex min-h-11 items-center text-sm")}>← All news</Link>
      <article id={p.id} className="scroll-mt-24">
        {edition ? (
          <SiteResult fallback={
            <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
              <h1 className="font-semibold">Week {edition.week} newsletter · Results hidden</h1>
              <SiteSpoilerToggle />
            </Card>
          }>
            {content}
          </SiteResult>
        ) : content}
      </article>
    </div>
  );
}
