import { notFound } from "next/navigation";
import Link from "@/components/app-link";
import { WrappedPlayer } from "@/components/wrapped-player";
import { buttonClasses, EmptyState, textLink } from "@/components/ui";
import { careerPath, wrappedCareer } from "@/lib/career-data";
import { careerProfilePath } from "@/lib/career-links";
import { rivalPath } from "@/lib/rivalries";
import { singleSearchParam } from "@/lib/search-params";
import { shareMetadata } from "@/lib/share-metadata";
import { wrappedPath, wrappedPosterPath } from "@/lib/wrapped";
import { loadWrapped } from "@/lib/wrapped-data";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ season?: string | string[]; slide?: string | string[] }>;
};

async function read({ params, searchParams }: Props) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const season = singleSearchParam(query.season);
  const slug = singleSearchParam(query.slide);
  if (season === null || slug === null || (season && season.length > 128) || (slug && !/^[a-z-]{1,40}$/.test(slug))) notFound();
  const wrapped = await loadWrapped(id, season);
  if (!wrapped) {
    // A rostered season is still a valid destination before its first import.
    const scope = await wrappedCareer(id, season);
    if (!scope || scope.view.games.length) notFound();
    return { id, story: null, seasonId: season, seasons: scope.seasons,
      player: scope.view.player.name, label: season ? scope.view.label : undefined };
  }
  const index = slug ? wrapped.story.slides.findIndex(s => s.slug === slug) : 0;
  // A corrected import can remove a chapter after a link was shared.
  return { ...wrapped, id, initial: Math.max(0, index), stale: index === -1, pinned: !!slug };
}

export async function generateMetadata(props: Props) {
  const result = await read(props);
  if (!result.story) return {
    title: result.player + " · Season Wrapped",
    robots: { index: false, follow: true },
  };
  const { story, seasonId, id, initial, pinned } = result;
  const slide = story.slides[initial];
  const title = [story.player, story.season, "Wrapped"].join(" · ");
  const image = wrappedPosterPath(id, seasonId, slide.slug);
  const caption = [slide.eyebrow, slide.headline, slide.stat + " " + slide.unit].join(" · ");
  return {
    ...shareMetadata(title, caption + ". " + slide.body, wrappedPath(id, seasonId, pinned ? slide.slug : null),
      { image: { openGraph: image, twitter: image, alt: title + " · " + caption } }),
    robots: { index: false, follow: true },
  };
}

const action = textLink("inline-flex min-h-11 items-center gap-1 text-sm");
export default async function WrappedPage(props: Props) {
  const result = await read(props);
  if (!result.story) return (
    <div className="mx-auto max-w-[60rem] space-y-4 [overflow-wrap:anywhere]">
      <h1 className="font-display text-2xl font-semibold">Season Wrapped</h1>
      <EmptyState title={[result.player, result.label].filter(Boolean).join(" · ")}
        description="The story starts when the first league game is imported. You can already see the team history and player card."
        action={<Link href={careerPath(result.id, result.seasonId)} className={buttonClasses("secondary")}>View career</Link>} />
      {!!result.seasons.length && <nav aria-label="Available stories" className="flex flex-wrap items-center gap-x-5">
        <span className="text-sm text-muted">Watch another season</span>
        {result.seasons.map(s => <Link key={s.id} href={wrappedPath(result.id, s.id)} className={action}>{s.name}</Link>)}
      </nav>}
    </div>
  );
  const { id, story, seasonId, seasons, initial, stale, pinned } = result;
  return (
    <div className="mx-auto max-w-[60rem] space-y-4 [overflow-wrap:anywhere]">
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">Season Wrapped</h1>
          <p className="mt-1 text-sm text-muted">
            {story.player} · {story.season}{!story.finished && " · Season so far"}
          </p>
        </div>
        <Link href={careerPath(id, seasonId)} className={buttonClasses("secondary", "sm")}>← Career</Link>
      </header>
      {seasons.length > 1 && (
        <nav aria-label="Wrapped seasons" className="flex max-h-32 flex-wrap gap-2 overflow-y-auto py-1">
          {seasons.map(s => <Link key={s.id} href={wrappedPath(id, s.id)}
            aria-current={seasonId === s.id ? "page" : undefined}
            className={buttonClasses(seasonId === s.id ? "selected" : "secondary", "sm", "min-h-10 max-w-full whitespace-normal")}>
            {s.name}
          </Link>)}
        </nav>
      )}
      {stale && <p role="status" className="text-sm text-accent">
        That slide is no longer available. This is the updated story for the same season.
      </p>}
      <WrappedPlayer key={seasonId + "." + id + "." + initial + "." + pinned} story={story} initial={initial} pinned={pinned}
        seasonId={seasonId} playerId={id} />
      <nav aria-label="More from this season" className="flex flex-wrap items-center gap-x-6 border-t border-line-soft">
        <Link href={careerPath(id, seasonId)} className={action}>Season stats and player card</Link>
        <Link href={rivalPath(id, seasonId)} className={action}>Teammates and rivals</Link>
        <Link href={"/seasons/" + encodeURIComponent(seasonId)} className={action}>League results</Link>
        <Link href={careerProfilePath(id, seasonId)} className={action}>Player profile</Link>
      </nav>
    </div>
  );
}
