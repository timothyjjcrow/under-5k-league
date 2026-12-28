import { LandscapeHeader } from "@/components/landscape/landscape-header";
import { cn } from "@/lib/utils";
import { CopyPostLink } from "@/components/copy-post-link";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import Link from "@/components/app-link";
import { notFound } from "next/navigation";
import { listPage } from "@/lib/list-page";
import { singleSearchParam } from "@/lib/search-params";
import { SiteResult, SiteSpoilerToggle } from "@/components/tv-spoilers";
import { NewsHashLink } from "@/components/news-hash-link";
import { MATCH_PHASE } from "@/lib/constants";
import { getWeeklyHighlights } from "@/lib/highlights";
import { parseWeeklyNewsId } from "@/lib/news";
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

// The editor stores plain text. Recognize only a subhead at the beginning
// of a paragraph, plus the original labels in older weekly posts.
function newsletterSections(body: string) {
  const sections: { heading?: string; paragraphs: string[] }[] = [];
  for (const block of body.trim().replace(/\r\n?/g, "\n").split(/\n(?:[ \t]*\n)+/)) {
    const label = /^(?:##[ \t]+([^\n]+)|(Results|Inside the games|Standings|Around Discord|Up next))(?:\n|$)/.exec(block);
    const heading = (label?.[1] ?? label?.[2])?.trim();
    if (heading || !sections.length) sections.push({ heading, paragraphs: [] });
    const paragraph = heading && label ? block.slice(label[0].length) : block;
    if (paragraph) sections[sections.length - 1].paragraphs.push(paragraph);
  }
  return sections;
}

function WeeklyNewsletter({ body, mediaLabel, folded }: {
  body: string;
  mediaLabel: string;
  /** Show the lead and keep the rest one tap away: an older issue in the list. */
  folded: boolean;
}) {
  const sections = newsletterSections(body);
  const wrap = "space-y-7 text-base leading-7 text-fg/95 [overflow-wrap:anywhere]";
  if (folded && sections.length > 1) return (
    <div className={cn("mt-5", wrap)}>
      <NewsletterSections sections={sections.slice(0, 1)} first={0} mediaLabel={mediaLabel} />
      <details>
        <summary className="min-h-11 cursor-pointer py-2 text-sm font-medium text-info">Read the full issue</summary>
        <div className={cn("mt-4", wrap)}>
          <NewsletterSections sections={sections.slice(1)} first={1} mediaLabel={mediaLabel} />
        </div>
      </details>
    </div>
  );
  return (
    <div className={cn("mt-5", wrap)}>
      <NewsletterSections sections={sections} first={0} mediaLabel={mediaLabel} />
    </div>
  );
}

function NewsletterSections({ sections, first, mediaLabel }: {
  sections: ReturnType<typeof newsletterSections>;
  /** The first one's place in its issue; the issue's opening line is larger. */
  first: number;
  mediaLabel: string;
}) {
  return (
    <>
      {sections.map(({ heading, paragraphs }, offset) => {
        const index = first + offset;
        const Group = heading ? "section" : "div";
        return (
          <Group key={index} className="space-y-4">
            {heading && (
              <h3 className="font-display text-xl leading-snug font-semibold text-balance text-fg sm:text-2xl">
                {heading}
              </h3>
            )}
            {paragraphs.map((text, i) => (
              <p
                key={i}
                className={cn(
                  "whitespace-pre-wrap",
                  index === 0 && i === 0 && "text-lg leading-relaxed text-fg sm:text-xl",
                )}
              >
                <LinkifiedText text={text} mediaLabel={mediaLabel} />
              </p>
            ))}
          </Group>
        );
      })}
    </>
  );
}

export default async function NewsPage({ searchParams }: { searchParams: Promise<{ page?: string | string[]; post?: string | string[]; q?: string | string[] }> }) {
  const query = await searchParams;
  const page = listPage(query.page);
  const post = singleSearchParam(query.post);
  if (post === null) notFound();
  const term = !post ? singleSearchParam(query.q)?.slice(0, 80) : undefined;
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
    where: post ? { id: post } : search ? { OR: [{ title: search }, { body: search }] } : {},
    skip: post ? 0 : (page - 1) * 20,
    take: post ? 1 : 21,
    include: { author: { select: { name: true } } },
    orderBy: [{ pinned: "desc" }, { createdAt: "desc" }, { id: "desc" }],
  });

  if (post && !results.length) notFound();
  const entries = results.slice(0, 20).map((p) => ({
    ...p,
    edition: parseWeeklyNewsId(p.id),
  }));
  const clips = await getWeeklyHighlights(entries.flatMap((p) => p.edition ? [p.edition] : []));
  const posts = entries.map((p) => ({ ...p, clip: clips.get(p.id) }));
  // The list opens its newest issue; a search or a post's own link opens all.
  const latestIssue = posts.find((p) => p.edition)?.id;
  const browsing = !post && (!!term || page > 1 || posts.length > 1);
  const titles = (
    <ul className="divide-y divide-line-soft text-sm">
      {posts.map(item => (
        <li key={item.id}>
          <a href={`#${item.id}`}
            className="flex min-h-11 items-center gap-2 rounded-md px-2 py-2 hover:bg-surface-2 hover:text-info">
            <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", item.pinned ? "bg-accent" : "bg-info")} />
            <span className="min-w-0">
              <span className="block font-medium [overflow-wrap:anywhere]">
                {item.edition
                  ? <SiteResult fallback={`Week ${item.edition.week} newsletter`}>{item.title}</SiteResult>
                  : item.title}
              </span>
              <span aria-hidden className="text-xs text-muted">
                <LocalTime ts={item.createdAt.getTime()} variant="full" initial={formatLeagueMatchTime(item.createdAt, "full")} />
              </span>
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
  return (
    <div className={cn("mx-auto space-y-5", browsing ? "max-w-6xl" : "max-w-3xl")}>
      <NewsHashLink />
      <LandscapeHeader
        scene="beacon"
        compact
        title="League news"
        subtitle="The weekly newsletter and admin announcements"
        action={post ? <Link href="/news" className={buttonClasses("secondary")}>All announcements</Link> : undefined}
      />
      <div className={cn("grid items-start gap-4 lg:gap-6", browsing && "lg:grid-cols-[19rem_minmax(0,1fr)]")}>
        {browsing && (
          <div id="news-search" className="min-w-0 scroll-mt-20 space-y-3 lg:sticky lg:top-20 lg:flex lg:max-h-[calc(100dvh-6rem)] lg:flex-col lg:rounded-xl lg:border lg:border-line lg:bg-surface lg:p-3">
            <form role="search" aria-label="League news" action="/news" className="flex flex-wrap items-center gap-2">
              <input type="search" key={term ?? ""} name="q" defaultValue={term}
                aria-label="Search all announcements" placeholder="Search news" maxLength={80}
                className="h-11 min-w-0 flex-1 basis-36 rounded-lg border border-line bg-surface-2 px-3 text-base placeholder:text-muted sm:text-sm" />
              <button type="submit" className={buttonClasses("secondary", "md", "min-h-11")}>Search</button>
              {term && <Link href="/news" className={textLink("inline-flex min-h-11 items-center px-2 text-sm")}>Clear search</Link>}
            </form>
            {posts.length > 1 && (
              <>
                <details className="rounded-lg border border-line bg-surface/60 lg:hidden">
                  <summary className="cursor-pointer px-4 py-3 text-sm font-medium">Jump to an announcement ({posts.length})</summary>
                  <div className="px-2">{titles}</div>
                </details>
                <nav aria-label="Announcements on this page" className="hidden overflow-auto lg:block">
                  <p className="mb-1 px-2 text-xs font-semibold uppercase tracking-wider text-muted">
                    {term ? "Search results" : "On this page"} · {posts.length}
                  </p>
                  {titles}
                </nav>
              </>
            )}
          </div>
        )}
        <div className="min-w-0 space-y-4">
          {posts.length === 0 ? (
            <EmptyState
              title={term ? "No announcements found" : "No announcements yet"}
              description={term ? "Try fewer words or check the spelling." : "The weekly newsletter and league announcements will appear here."}
              action={<Link href="/" className={textLink("inline-flex min-h-11 items-center")}>Back to home</Link>}
            />
          ) : (
            <div className="space-y-4">
              {posts.map((p) => {
                const content = (
                  <Card className={cn(
                    p.pinned && "border-accent/40 bg-linear-to-br from-accent/10 via-surface to-surface",
                    p.edition && "border-t-2 border-t-accent",
                  )}>
                    <CardBody className={p.edition ? "mx-auto max-w-[46rem] sm:px-8 sm:py-6" : undefined}>
                      <div className="flex flex-wrap items-center gap-2">
                        {p.edition && (
                          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 text-xs font-bold tracking-widest uppercase">
                            <span className="text-accent [overflow-wrap:anywhere]">{LEAGUE_CONFIG.name} Weekly</span>
                            <span className="text-muted">Week {p.edition.week}</span>
                          </div>
                        )}
                        <h2 className={cn(
                          "min-w-0 font-display font-semibold [overflow-wrap:anywhere]",
                          p.edition
                            ? "order-last basis-full text-3xl leading-tight text-balance sm:text-4xl"
                            : "flex-1 text-lg",
                        )}>
                          {p.title}
                        </h2>
                        {p.pinned && <Badge tone="accent">
                          <svg className="mr-1 size-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                            <path d="M16 3 21 8l-5 2-3 8-7-7 8-3Zm-6 11-7 7" strokeLinejoin="round" />
                          </svg>
                          Pinned
                        </Badge>}
                        <a
                          href={`/news?${new URLSearchParams({ post: p.id })}#${p.id}`}
                          className="-m-1 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-sm text-muted hover:bg-surface-2 hover:text-info focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                          aria-label={`Permalink to “${p.title}”`}
                          title={`Permalink to “${p.title}”`}
                        >
                          <svg aria-hidden width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                            <path d="M10 13a5 5 0 0 0 7 .2l3-3a5 5 0 0 0-7-7L11 5m3 6a5 5 0 0 0-7-.2l-3 3a5 5 0 0 0 7 7l2-2M8 16l8-8" />
                          </svg>
                        </a>
                      </div>
                      <div className={cn(
                        "text-muted",
                        p.edition ? "mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm" : "mt-0.5 text-xs",
                      )}>
                        {p.edition && <span className="font-medium text-fg">Written by AI</span>}
                        <LocalTime
                          ts={p.createdAt.getTime()}
                          variant="full"
                          initial={formatLeagueMatchTime(p.createdAt, "full")}
                        />
                        {p.author ? ` · ${p.author.name}` : ""}
                      </div>
                      {p.edition ? (
                        <WeeklyNewsletter
                          body={p.body}
                          mediaLabel={`Media attached to “${p.title}”`}
                          folded={!post && !term && p.id !== latestIssue}
                        />
                      ) : (
                        <LinkifiedText
                          text={p.body}
                          mediaLabel={`Media attached to “${p.title}”`}
                          className="mt-3 block [overflow-wrap:anywhere] whitespace-pre-wrap text-sm leading-relaxed text-fg/90"
                        />
                      )}
                      {p.edition && p.clip && (
                        <Link
                          href={`/highlights?${new URLSearchParams({ season: p.edition.seasonId, clip: p.clip.id })}`}
                          className="mt-5 flex items-center gap-3 rounded-lg border border-line bg-surface-2 px-4 py-3 hover:border-accent"
                        >
                          <span className="min-w-0 flex-1 space-y-1 [overflow-wrap:anywhere]">
                            <span className="block text-xs font-semibold uppercase tracking-wider text-accent">Clip of the week</span>
                            <span className="block font-semibold">{p.clip.title}</span>
                            <span className="block text-sm text-muted">
                              {p.clip.broadcaster} · {p.clip.votes} {p.clip.votes === 1 ? "vote" : "votes"}
                            </span>
                          </span>
                          <span className="inline-flex items-center gap-1 text-sm font-semibold text-info">Watch <LinkArrow /></span>
                        </Link>
                      )}
                      <div className="mt-4 flex flex-wrap items-center justify-between gap-x-3 border-t border-line-soft">
                        {p.edition && (
                          <Link
                            href={p.edition.phase === MATCH_PHASE.REGULAR
                              ? weekWrapPath(p.edition.seasonId, p.edition.week)
                              : `/seasons/${encodeURIComponent(p.edition.seasonId)}`}
                            className={textLink("inline-flex min-h-11 items-center gap-1 text-sm font-medium")}
                          >
                            {p.edition.phase === MATCH_PHASE.REGULAR ? `Week ${p.edition.week} wrap` : "Season results"} <LinkArrow />
                          </Link>
                        )}
                        <CopyPostLink path={`/news?${new URLSearchParams({ post: p.id })}#${p.id}`} title={p.title} />
                        {posts.length > 2 && (
                          <a href="#news-search" className={textLink("inline-flex min-h-11 items-center text-sm lg:hidden")}>
                            Back to search ↑
                          </a>
                        )}
                      </div>
                    </CardBody>
                  </Card>
                );
                return (
                  <article key={p.id} id={p.id} className="scroll-mt-24 rounded-xl target:ring-2 target:ring-info/60">
                    {p.edition ? (
                      <SiteResult fallback={
                        <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
                          <h2 className="font-semibold">Week {p.edition.week} newsletter · Results hidden</h2>
                          <SiteSpoilerToggle />
                        </Card>
                      }>
                        {content}
                      </SiteResult>
                    ) : content}
                  </article>
                );
              })}
            </div>
          )}
          {!post && (page > 1 || results.length > 20) ? <nav aria-label="News pages" className="flex flex-wrap gap-3">
            {!post && page > 1 ? <Link href={pageLink(page - 1)} className={buttonClasses("secondary")}>← Newer announcements</Link> : null}
            {!post && results.length > 20 ? <Link href={pageLink(page + 1)} className={buttonClasses("secondary")}>Older announcements →</Link> : null}
          </nav> : null}
        </div>
      </div>
    </div>
  );
}
