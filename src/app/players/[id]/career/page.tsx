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
import { heroById, heroPagePath, heroPortrait } from "@/lib/heroes";
import { pickStandout } from "@/lib/profile-history";
import { getHighlights } from "@/lib/highlights";
import { prisma } from "@/lib/prisma";
import { LeagueHighlights, PlayerActivityBand } from "@/components/player-highlights";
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
  const data = await loadCareer(id, "current");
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
      <LandscapeHeader scene="grove" detail title={player.name} subtitle={season ? view.label : "League career"}
        action={<Link href={profile} className={buttonClasses("secondary", "sm")}>← Player profile</Link>} />
      <div className="flex flex-wrap items-center gap-x-4">
        <nav aria-label="Career scope" className="flex max-h-36 min-w-0 flex-1 basis-80 flex-wrap items-center gap-2 overflow-y-auto py-1">
          {[{ id: null, name: "All seasons" }, ...seasons].map(s => (
            <Link key={s.id ?? ""} href={careerPath(id, s.id)} aria-current={s.id === seasonId ? "page" : undefined}
              className={buttonClasses(s.id === seasonId ? "selected" : "secondary", "sm",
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
        <LeagueHighlights playerId={id} story={story} games={view.games} impact={stats} career={!seasonId} />
      )}
      <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)]">
        <CareerCard view={view} />
        <Overview view={view} profile={profile} />
      </div>
      {view.activity && <PlayerActivityBand activity={view.activity} playerId={id} />}
      <CareerAchievements badges={view.badges} season={!!season} />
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
  const best = pickStandout(view.games);
  const pick = best && heroById(best.stat.heroId);
  const opponent = best && (best.stat.teamId === best.game.match.homeTeam.id ? best.game.match.awayTeam
    : best.stat.teamId === best.game.match.awayTeam.id ? best.game.match.homeTeam : null);
  const rows: [string, string | number | null | undefined, number?][] = [
    ["Gold / min", stats.gpm, stats.gpmGames], ["XP / min", stats.xpm, stats.xpmGames], ["Heroes", stats.heroes],
    ["Match MVPs", stats.mvps], ["Longest win streak", stats.longestWinStreak], ["Titles", titles],
  ];
  const history = profile + "#player-matches";
  return (
    <Card className="min-w-0">
      <CardHeader title={seasonId ? "Season totals" : "Career totals"}
        action={stats.games ? <Link href={history} className={textLink("inline-flex min-h-11 items-center text-sm")}>Game history →</Link> : undefined} />
      <CardBody className="space-y-3">
        {stats.games ? <>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm tabular-nums">
            <p className="font-display text-xl font-semibold">
              {stats.wins}W {stats.losses}L <span className="ml-1 text-emerald-300">{stats.winRate}%</span>
            </p>
            <p>{stats.kills} kills · {stats.deaths} deaths · {stats.assists} assists · {stats.kda?.toFixed(1)} KDA</p>
          </div>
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
          {best && (
            <Link href={"/matches/" + encodeURIComponent(best.game.matchId) + "#game-" + encodeURIComponent(best.game.id)}
              data-career-standout=""
              className="flex items-center gap-3 rounded-lg border border-accent/25 bg-linear-to-r from-accent/10 to-transparent p-2 text-sm hover:border-accent">
              {pick && (
                <span aria-hidden className="h-12 w-16 shrink-0 rounded-md bg-cover bg-center sm:w-20"
                  style={{ backgroundImage: 'url("' + heroPortrait(pick) + '")' }} />
              )}
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <span className="block text-xs font-medium text-accent">
                  Standout game{best.mvp && " · Match MVP"}
                </span>
                <span className="font-medium">{pick?.name ?? (best.stat.isRadiant ? "Radiant" : "Dire")}</span>
                {opponent && <span className="text-muted"> vs {opponent.name}</span>}
              </span>
              <span className="text-right">
                <span className="block font-display text-lg font-semibold tabular-nums">
                  {best.stat.kills}/{best.stat.deaths}/{best.stat.assists}
                </span>
                <span className="block text-xs text-muted">{best.won ? "Win" : "Loss"} <LinkArrow /></span>
              </span>
            </Link>
          )}
          {hero && signature && (
            <Link href={heroPagePath(hero, seasonId ?? undefined)}
              className="flex min-h-11 flex-wrap items-center gap-2 text-sm hover:text-info">
              <HeroIcon hero={hero} size={30} />
              <span>{signature.games === 1 && stats.heroes > 1 ? "League pick" : "Most played"} · <strong>{hero.name}</strong></span>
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
