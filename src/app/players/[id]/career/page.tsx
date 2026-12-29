import { notFound } from "next/navigation";
import Link from "@/components/app-link";
import { CareerCard, careerCardPath } from "@/components/career-card";
import { CareerTimeline } from "@/components/career-timeline";
import { InhouseCareerCard } from "@/components/inhouse-career-card";
import { PlayerPageHeader } from "@/components/player-page-header";
import { CareerAchievements } from "@/components/profile-career";
import { Card, CardBody, CardHeader, HeroIcon, LinkArrow, buttonClasses, textLink } from "@/components/ui";
import { careerPath, careerSeasons, careerView, loadCareer, playedSeasons, type CareerView } from "@/lib/career-data";
import { careerProfilePath, playerGamesPath } from "@/lib/career-links";
import { getRecordWatchBook } from "@/lib/cached-queries";
import { heroById, heroPagePath, heroPortrait } from "@/lib/heroes";
import { pickStandout } from "@/lib/profile-history";
import { formatRecordMark } from "@/lib/records";
import { formatPlayTime } from "@/lib/play-time";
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
  const { player, seasonId } = view;
  const seasons = careerSeasons(data);
  const story = playedSeasons(view.games)[0];
  const profile = careerProfilePath(id, seasonId);
  const book = view.bests.length ? await getRecordWatchBook() : null;
  const holds = new Set(book?.records.filter(r => r.userId === id).map(r => r.key + "." + r.gameId));
  const byGame = new Map(view.games.map(row => [row.game.id, row]));
  return (
    <div className="min-w-0 space-y-5 [overflow-wrap:anywhere]" data-career-view={season ?? "all"}>
      {/* No league games in any season: there are no tabs to sit in, so the
          way back is a button. */}
      <PlayerPageHeader player={{ id, name: player.name }} active="career" seasonId={seasonId}
        subtitle={"Career · " + (season ? view.label : "All seasons")} story={story} tabs={data.games.length > 0}>
        {!data.games.length && <Link href={profile} className={buttonClasses("secondary", "sm")}>← Player profile</Link>}
      </PlayerPageHeader>
        {/* One season reads the same either way, so there is nothing to pick. */}
        {(seasons.length > 1 || seasonId) && <nav aria-label="Career scope" className="flex max-h-36 min-w-0 flex-wrap items-center gap-2 overflow-y-auto py-1">
          {[{ id: null, name: "All seasons" }, ...seasons].map(s => (
            <Link key={s.id ?? ""} href={careerPath(id, s.id)} aria-current={s.id === seasonId ? "page" : undefined}
              className={buttonClasses(s.id === seasonId ? "selected" : "secondary", "sm",
                "min-h-11 max-w-full whitespace-normal")}>
              {s.name}
            </Link>
          ))}
        </nav>}
      <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)]">
        {/* The numbers come first on a phone; the card to share follows. */}
        <Overview view={view} />
        <CareerCard view={view} />
      </div>
      <CareerAchievements badges={view.badges} season={!!season} />
      <CareerTimeline data={data} selected={seasonId} />
      {!!view.bests.length && (
        <Card data-career-records="">
          <CardHeader headingLevel={2} title={season ? "Season bests" : "Personal bests"} subtitle="Open a mark to see the original box score."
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
                  className="flex min-w-0 items-center gap-2.5 rounded-lg border border-line-soft bg-surface-2/50 px-3 py-2 text-sm hover:border-accent">
                  {hero && <HeroIcon hero={hero} size={32} />}
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold tabular-nums">{formatRecordMark(r.key, r.value)}</p>
                    <p className="text-xs leading-relaxed text-muted">
                      {hero?.name ?? "Unknown hero"} · {r.won ? "Win" : "Loss"}
                      {match && <span data-career-context>
                        {" · "}{!season && seasons.length > 1 && match.season.name + " · "}{matchRoundLabel(match, 0)} {opponent}
                      </span>}
                    </p>
                    {holds.has(r.key + "." + r.gameId) && <p className="text-xs font-medium text-accent">League record</p>}
                  </div>
                  <LinkArrow />
                </Link>
              );
            })}
          </CardBody>
        </Card>
      )}
      {/* The ladder counts every season, so it stays out of a season's view. */}
      {!season && view.activity?.inhouse && <InhouseCareerCard userId={id} />}
    </div>
  );
}

function Overview({ view }: { view: CareerView }) {
  const { stats, titles, seasonId } = view;
  const { signature } = stats;
  const hero = signature && heroById(signature.heroId);
  const best = pickStandout(view.games);
  const pick = best && heroById(best.stat.heroId);
  const opponent = best && (best.stat.teamId === best.game.match.homeTeam.id ? best.game.match.awayTeam
    : best.stat.teamId === best.game.match.awayTeam.id ? best.game.match.homeTeam : null);
  const rows: [string, string | number | null | undefined, number?][] = [
    ["Gold / min", stats.gpm, stats.gpmGames], ["XP / min", stats.xpm, stats.xpmGames], ["Heroes", stats.heroes],
    ["Match MVPs", stats.mvps], ["Best win streak", stats.longestWinStreak], ["Titles", titles],
  ];
  // Marks an older import may lack: listed only when there is one.
  const extra: typeof rows = [
    ["In game", stats.durationSecs ? formatPlayTime(stats.durationSecs) : null],
    ["Kill participation", stats.killParticipation != null ? stats.killParticipation + "%" : null],
    ["Hero damage", stats.heroDamage], ["Hero healing", stats.heroHealing || null],
    ["Tower damage", stats.towerDamage], ["Last hits", stats.lastHits],
  ];
  const mark = (value: string | number) => typeof value === "number" ? Math.round(value).toLocaleString("en-US") : value;
  const history = playerGamesPath(view.player.id, seasonId);
  return (
    <Card className="min-w-0">
      <CardHeader headingLevel={2} title={seasonId ? "Season totals" : "Career totals"}
        action={stats.games ? <Link href={history} className={textLink("inline-flex min-h-11 items-center text-sm")}>Game history →</Link> : undefined} />
      <CardBody className="space-y-3">
        {stats.games ? <>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm tabular-nums">
            <p className="font-display text-xl font-semibold">
              {stats.wins}W {stats.losses}L <span className="ml-1 text-emerald-300">{stats.winRate}%</span>
            </p>
            <p>{stats.kills} kills · {stats.deaths} deaths · {stats.assists} assists · {stats.kda?.toFixed(1)} KDA</p>
          </div>
          <dl data-league-highlights="" className="grid grid-cols-3 gap-2">
            {[...rows, ...extra.filter(([, value]) => value != null)].map(([label, value, samples]) => (
              <div key={label} className="min-w-0 rounded-lg bg-surface-2/70 px-2.5 py-2 sm:px-3">
                <dt className="text-xs text-muted">{label}</dt>
                <dd className="font-display text-lg font-semibold tabular-nums">{value == null ? "—" : mark(value)}</dd>
                {samples != null && samples < stats.games &&
                  <dd className="text-xs text-muted">{samples} of {stats.games} games</dd>}
                {label === "Best win streak" && value == null && <dd className="text-xs text-muted">Missing game dates</dd>}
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
