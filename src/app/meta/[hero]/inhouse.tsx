import { LandscapeHeader } from "@/components/landscape/landscape-header";
import Link from "@/components/app-link";
import { HeroGameList } from "@/components/hero-game-list";
import { HeroSearch } from "@/components/hero-search";
import { GradeChip } from "@/components/inhouse-grade";
import { LocalTime } from "@/components/local-time";
import { StatsNav } from "@/components/stats-nav";
import {
  Badge,
  Card,
  CardHeader,
  EmptyState,
  HeroIcon,
  KDA,
  LinkArrow,
  PlayerLink,
  StatCell,
  StatStrip,
  buttonClasses,
  textLink,
} from "@/components/ui";
import { heroSlug, inhouseHeroPath, type Hero } from "@/lib/heroes";
import { getInhouseHeroGames, getInhouseHeroMeta } from "@/lib/inhouse-stats-pages-service";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { prisma } from "@/lib/prisma";
import { gameClock } from "@/lib/tale-of-the-tape";

const numbers = new Intl.NumberFormat("en-US");
const gamesText = (n: number) => `${n} ${n === 1 ? "game" : "games"}`;

/** /meta/<hero>?games=inhouse: the hero's 5v5 inhouse games. An inhouse box
 *  score carries no items, so there is no builds card. */
export async function InhouseHeroPage({ hero }: { hero: Hero }) {
  const [meta, view] = await Promise.all([getInhouseHeroMeta(), getInhouseHeroGames(hero.id)]);
  const row = meta.rows.find((candidate) => candidate.heroId === hero.id);
  const users = view.players.length === 0 ? [] : await prisma.user.findMany({
    where: { id: { in: view.players.map((player) => player.userId) } },
    select: { id: true, name: true },
    orderBy: [{ name: "asc" }, { id: "asc" }],
  });
  const nameOf = new Map(users.map((user) => [user.id, user.name]));
  return (
    <div className="space-y-6">
      <LandscapeHeader
        scene="heroes"
        title={hero.name}
        subtitle={`Inhouse games, all time · Every inhouse game on ${hero.name}`}
        action={
          <Link href="/meta?games=inhouse" className={buttonClasses("secondary", "sm")}>
            All heroes <LinkArrow />
          </Link>
        }
      />
      <StatsNav active="meta" games={{ path: `/meta/${heroSlug(hero)}`, show: "inhouse" }} />
      <HeroSearch inhouse className="max-w-md" />
      {!row || view.rows.length === 0 ? (
        <EmptyState
          title={`No ${hero.name} inhouse games`}
          description={`Nobody has played ${hero.name} in an inhouse game with a full box score.`}
          action={
            <Link href={`/meta/${heroSlug(hero)}`} className={buttonClasses("secondary", "sm")}>
              See league games <LinkArrow />
            </Link>
          }
        />
      ) : (
        <>
          <StatStrip spread>
            <div className="flex items-center gap-3">
              <span aria-hidden="true" className="flex shrink-0">
                <HeroIcon hero={hero} size={40} className="rounded-lg" />
              </span>
              <StatCell label="Games" value={row.picks} />
            </div>
            <StatCell label="Record" value={`${row.wins}–${row.losses}`} />
            <StatCell label="Win %" value={`${row.winRate}%`} tone={row.winRate >= 50 ? "success" : "default"} />
            <StatCell label="KDA" value={row.kda.toFixed(1)} />
            <StatCell label="Picked in" value={`${row.pickRate}%`} hint={`of ${gamesText(meta.games)}`} />
          </StatStrip>
          <HeroGameList
            key={hero.id}
            players={users}
            builds={[]}
            games={view.rows.map((game) => ({
              id: game.id,
              won: game.won,
              builds: [],
              playerId: game.userId && nameOf.has(game.userId) ? game.userId : null,
              content: (
                <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm">
                  <Badge tone={game.won ? "success" : "danger"} className="shrink-0">{game.won ? "Win" : "Loss"}</Badge>
                  <span className="min-w-0 font-medium [overflow-wrap:anywhere]">
                    {game.userId && nameOf.has(game.userId) ? (
                      <PlayerLink userId={game.userId} className="min-w-6">{nameOf.get(game.userId)}</PlayerLink>
                    ) : game.userId ? "Former player" : (game.name ?? "Unlinked account")}
                  </span>
                  <span className="text-muted">
                    <LocalTime ts={game.at} variant="date" initial={formatLeagueMatchTime(new Date(game.at), "date")} />
                  </span>
                  <span className="flex flex-wrap items-center gap-x-3 text-xs text-muted sm:ml-auto">
                    <KDA kills={game.kills} deaths={game.deaths} assists={game.assists} className="text-sm" />
                    {game.gpm !== null ? <span>{`${numbers.format(Math.round(game.gpm))} GPM`}</span> : null}
                    {game.durationSecs > 0 ? <span>{gameClock(game.durationSecs)}</span> : null}
                    {game.grade ? <GradeChip {...game.grade} early={game.grade.partial} /> : null}
                  </span>
                  <Link
                    href={`/inhouse/history?game=${game.id}#result-${game.id}`}
                    prefetch={false}
                    className={textLink("shrink-0 max-sm:ml-auto")}
                  >
                    Result <LinkArrow />
                  </Link>
                </li>
              ),
            }))}
          />
          {view.players.length > 0 ? (
            <Card id="hero-players" className="scroll-mt-32">
              <CardHeader
                headingLevel={2}
                title={`Who plays ${hero.name}`}
                subtitle="In inhouse games, most games first"
              />
              <ul className="grid grid-cols-1 gap-x-6 gap-y-2 p-4 sm:grid-cols-2 lg:grid-cols-3">
                {view.players.map((player) => (
                  <li key={player.userId} className="flex min-w-0 items-baseline justify-between gap-3 text-sm">
                    {nameOf.has(player.userId) ? (
                      <PlayerLink userId={player.userId} className="min-w-6 truncate font-medium">
                        {nameOf.get(player.userId)}
                      </PlayerLink>
                    ) : <span className="truncate text-muted">Former player</span>}
                    {nameOf.has(player.userId) && users.length > 1 ? (
                      <Link
                        prefetch={false}
                        href={`${inhouseHeroPath(hero)}&${new URLSearchParams({ player: player.userId })}#hero-games`}
                        aria-label={`Show ${nameOf.get(player.userId)}'s ${hero.name} games`}
                        className={textLink("inline-flex min-h-10 shrink-0 items-center gap-1 tabular-nums")}
                      >
                        {`${gamesText(player.games)} · ${player.wins}–${player.games - player.wins}`} <LinkArrow />
                      </Link>
                    ) : (
                      <span className="shrink-0 tabular-nums text-muted">
                        {`${gamesText(player.games)} · ${player.wins}–${player.games - player.wins}`}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </>
      )}
    </div>
  );
}
