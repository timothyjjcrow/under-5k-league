import { notFound } from "next/navigation";
import Link from "@/components/app-link";
import { CareerCard, careerCardPath } from "@/components/career-card";
import { CareerTimeline } from "@/components/career-timeline";
import { HighlightPreview } from "@/components/highlight-preview";
import { LandscapeHeader } from "@/components/landscape/landscape-header";
import { CareerAchievements } from "@/components/profile-career";
import { Avatar, Card, CardBody, CardHeader, HeroIcon, LinkArrow, buttonClasses, textLink } from "@/components/ui";
import { careerPath, careerSeasons, careerView, loadCareer, playedSeasons, type CareerView } from "@/lib/career-data";
import { careerProfilePath } from "@/lib/career-links";
import { getRecordWatchBook } from "@/lib/cached-queries";
import { heroById, heroPagePath } from "@/lib/heroes";
import { getHighlights } from "@/lib/highlights";
import { prisma } from "@/lib/prisma";
import { wrappedPath } from "@/lib/wrapped";
import { rivalPath } from "@/lib/rivalries";
import { formatRecordMark } from "@/lib/records";
import { matchRoundLabel } from "@/lib/schedule";
import { singleSearchParam } from "@/lib/search-params";
import { shareMetadata } from "@/lib/share-metadata";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ season?: string | string[] }> };

async function readCareer({ params, searchParams }: Props) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const season = singleSearchParam(query.season);
  if (season === null || (season && season.length > 128)) notFound();
  const data = await loadCareer(id);
  if (!data) notFound();
  const view = careerView(data, season);
  if (!view) notFound();
  return { data, view, id, season };
}

export async function generateMetadata(props: Props) {
  const { view, id, season } = await readCareer(props);
  const title = view.player.name + " · " + view.label;
  const image = careerCardPath(id, season);
  const { wins, losses, mvps, games } = view.stats;
  const description = games ? [wins + "W " + losses + "L", mvps + (mvps === 1 ? " MVP" : " MVPs"),
    "Personal records and player card"].join(" · ") : "League teams and season history";
  return {
    ...shareMetadata(title, description, careerPath(id, season),
      { image: { openGraph: image, twitter: image, alt: title } }),
    robots: { index: false, follow: true },
  };
}

export default async function CareerPage(props: Props) {
  const { data, view, id, season } = await readCareer(props);
  const { stats, player, seasonId } = view;
  const seasons = careerSeasons(data);
  const story = playedSeasons(view.games)[0];
  const profile = careerProfilePath(id, seasonId);
  const [clips, book] = await Promise.all([
    getHighlights({ playerId: id, seasonId: season, limit: 3 }),
    view.bests.length ? getRecordWatchBook() : null,
  ]);
  const filters = new URLSearchParams({ player: id });
  if (season) filters.set("season", season);
  const holds = new Set(book?.records.filter(r => r.userId === id).map(r => r.key + "." + r.gameId));
  const byGame = new Map(view.games.map(row => [row.game.id, row]));
  return (
    <div className="min-w-0 space-y-5 [overflow-wrap:anywhere]" data-career-view={season ?? "all"}>
      <LandscapeHeader scene="grove" compact title={player.name} subtitle={season ? view.label : "League career"}
        action={<Link href={profile} className={buttonClasses("secondary", "sm")}>← Player profile</Link>} />
      <div className="flex flex-wrap items-center gap-x-4">
        <nav aria-label="Career scope" className="flex max-h-36 min-w-0 flex-1 basis-80 flex-wrap items-center gap-2 overflow-y-auto py-1">
          {[{ id: null, name: "All seasons" }, ...seasons].map(s => (
            <Link key={s.id ?? ""} href={careerPath(id, s.id)} aria-current={s.id === seasonId ? "page" : undefined}
              className={buttonClasses(s.id === seasonId ? "primary" : "secondary", "sm",
                "min-h-11 max-w-full whitespace-normal")}>
              {s.name}
            </Link>
          ))}
        </nav>
        {!!stats.games && <Link href={rivalPath(id, season)} data-rival-entry
          className={textLink("inline-flex min-h-11 items-center gap-1 text-sm sm:ml-auto")}>
          Teammates and rivals <LinkArrow />
        </Link>}
      </div>
      {story && (
        <Link href={wrappedPath(id, story.id)} data-wrapped-entry
          className="group flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-xl border border-accent/30 bg-linear-to-r from-accent/10 to-info/10 px-4 py-3 hover:border-accent">
          <span className="min-w-0">
            <span className="block font-display text-lg font-semibold">Season Wrapped</span>
            <span className="text-sm text-muted">{player.name} · {story.name}</span>
          </span>
          <span className="flex items-center gap-2 text-sm font-semibold text-accent">Play story <LinkArrow /></span>
        </Link>
      )}
      <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)]">
        <CareerCard view={view} />
        <Overview view={view} profile={profile} />
      </div>
      <CareerTimeline data={data} selected={seasonId} />
      {!!view.bests.length && (
        <Card data-career-records="">
          <CardHeader title={season ? "Season bests" : "Personal bests"} subtitle="Open a mark to see the original box score."
            action={<Link href="/records" className={textLink("inline-flex min-h-11 items-center text-sm")}>League records →</Link>} />
          <CardBody className="grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(100%,14rem),1fr))]">
            {view.bests.map(r => {
              const hero = heroById(r.heroId);
              const row = r.gameId ? byGame.get(r.gameId) : undefined;
              const match = row?.game.match;
              const opponent = match && (row?.stat.teamId === match.homeTeam.id ? "vs " + match.awayTeam.name
                : row?.stat.teamId === match.awayTeam.id ? "vs " + match.homeTeam.name
                : match.homeTeam.name + " vs " + match.awayTeam.name);
              return (
                <Link key={r.key} data-career-best={r.key}
                  href={"/matches/" + encodeURIComponent(r.matchId) + (r.gameId ? "#game-" + encodeURIComponent(r.gameId) : "")}
                  className="flex min-w-0 items-center gap-2 rounded-lg border border-line-soft bg-surface-2/50 p-3 text-sm hover:border-accent">
                  {hero && <HeroIcon hero={hero} size={32} />}
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold tabular-nums">{formatRecordMark(r.key, r.value)}</p>
                    <p className="text-xs text-muted">{hero?.name ?? "Unknown hero"} · {r.won ? "Win" : "Loss"}</p>
                    {match && <p data-career-context className="mt-1 text-xs text-muted">
                      {!season && match.season.name + " · "}{matchRoundLabel(match, 0)} · {opponent}
                    </p>}
                    {holds.has(r.key + "." + r.gameId) && <p className="text-xs font-medium text-accent">League record</p>}
                  </div>
                  <LinkArrow />
                </Link>
              );
            })}
          </CardBody>
        </Card>
      )}
      <CareerAchievements badges={view.badges} season={!!season} />
      {!!stats.games && <Peers view={view} />}
      <HighlightPreview clips={clips} href={"/highlights?" + filters} id="career-highlights"
        title="Top clips" action="All player clips" />
    </div>
  );
}

function Overview({ view, profile }: { view: CareerView; profile: string }) {
  const { stats, titles, seasonId } = view;
  const { signature } = stats;
  const hero = signature && heroById(signature.heroId);
  const rows: [string, string | number | null | undefined, number?][] = [
    ["Game record", stats.wins + "W " + stats.losses + "L"],
    ["Win rate", stats.winRate + "%"], ["KDA", stats.kda?.toFixed(1)],
    ["Gold / min", stats.gpm, stats.gpmGames], ["XP / min", stats.xpm, stats.xpmGames], ["Heroes", stats.heroes],
    ["Match MVPs", stats.mvps], ["Longest win streak", stats.longestWinStreak], ["Titles", titles],
  ];
  const history = profile + "#player-matches";
  return (
    <Card className="min-w-0">
      <CardHeader title={seasonId ? "Season totals" : "Career totals"}
        subtitle={stats.games ? stats.games + (stats.games === 1 ? " league game" : " league games") : undefined}
        action={stats.games ? <Link href={history} className={textLink("inline-flex min-h-11 items-center text-sm")}>Game history →</Link> : undefined} />
      <CardBody className="space-y-3">
        {stats.games ? <>
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {rows.map(([label, mark, samples]) => (
              <div key={label} className="rounded-lg bg-surface-2/70 px-3 py-2">
                <dt className="text-xs text-muted">{label}</dt>
                <dd className="font-display text-lg font-semibold tabular-nums">{mark ?? "—"}</dd>
                {samples != null && samples < stats.games &&
                  <dd className="text-xs text-muted">Recorded in {samples} of {stats.games} games</dd>}
                {label === "Longest win streak" && mark == null && <dd className="text-xs text-muted">Missing game dates</dd>}
              </div>
            ))}
          </dl>
          <p className="text-sm tabular-nums text-muted">{stats.kills} kills · {stats.deaths} deaths · {stats.assists} assists</p>
          {hero && signature && (
            <Link href={heroPagePath(hero, seasonId ?? undefined)}
              className="flex min-h-11 flex-wrap items-center gap-2 border-t border-line-soft pt-3 text-sm hover:text-info">
              <HeroIcon hero={hero} size={30} />
              <span>Most played · <strong>{hero.name}</strong></span>
              <span className="text-muted">{signature.wins}W {signature.games - signature.wins}L</span>
              <LinkArrow />
            </Link>
          )}
        </> : <>
          <p className="text-sm text-muted">No imported games in this period. Roster and stand-in history appears below.</p>
          {seasonId && <Link href={careerPath(view.player.id)} className={textLink("inline-flex min-h-11 items-center text-sm")}>
            See all seasons →
          </Link>}
        </>}
      </CardBody>
    </Card>
  );
}

async function Peers({ view }: { view: CareerView }) {
  const groups = [
    { label: "Most frequent teammates", rows: view.stats.teammates.slice(0, 3), side: "with", other: view.stats.opponents },
    { label: "Most frequent opponents", rows: view.stats.opponents.slice(0, 3), side: "against", other: view.stats.teammates },
  ] as const;
  const ids = [...new Set(groups.flatMap(group => group.rows.map(row => row.userId)))];
  if (!ids.length) return null;
  const users = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, avatar: true } });
  const people = new Map(users.map(u => [u.id, u]));
  return (
    <section className="grid gap-4 md:grid-cols-2" data-career-peers="">
      {groups.map(({ label, rows, side, other }) => rows.some(r => people.has(r.userId)) && (
        <Card key={label} className="min-w-0">
          <CardHeader title={label} subtitle={"Game record from " + view.player.name + "’s side"} />
          <CardBody className="divide-y divide-line-soft">
            {rows.map(row => {
              const user = people.get(row.userId);
              return user && (
                <Link key={row.userId}
                  href={rivalPath(view.player.id, view.seasonId, user.id, other.some(p => p.userId === user.id) ? side : undefined) + "#meetings"}
                  className="flex min-h-12 items-center gap-2 py-1.5 text-sm hover:text-info">
                  <Avatar name={user.name} src={user.avatar} size={30} />
                  <span className="min-w-0 flex-1 font-medium">{user.name}</span>
                  <span className="shrink-0 tabular-nums text-muted">{row.wins}W {row.games - row.wins}L</span>
                  <LinkArrow />
                </Link>
              );
            })}
          </CardBody>
        </Card>
      ))}
    </section>
  );
}
