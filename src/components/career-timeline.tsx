import Link from "@/components/app-link";
import { CareerProgression, type ProgressRow } from "@/components/career-progression";
import { Badge, Card, CardHeader, HeroIcon, TeamCrest, textLink } from "@/components/ui";
import { careerPath, careerSeasons, type CareerData } from "@/lib/career-data";
import { careerStats } from "@/lib/career-stats";
import { heroById, heroPagePath } from "@/lib/heroes";
import { profileSeasonRecord, type ProfileSeasonRow } from "@/lib/profile-seasons";

function TeamHistory({ team, prices, logo }: {
  team: ProfileSeasonRow;
  prices: number[];
  logo?: string | null;
}) {
  const record = profileSeasonRecord(team);
  const note = [
    team.role?.kind === "captain" && "Captain",
    ...prices.map(price => "Drafted for $" + price),
    team.role?.kind === "free-agent" && "Free agent",
    team.stoodIn > 0 && "Stood in for " + team.stoodIn + (team.stoodIn === 1 ? " match" : " matches"),
  ].filter(Boolean).join(" · ");
  return (
    <li className="flex min-w-0 items-center gap-3 text-sm">
      <TeamCrest seed={team.teamId ?? team.teamName} name={team.teamName} logoUrl={logo} size={32} className="rounded-lg" />
      <div className="min-w-0 space-y-0.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {team.teamId
            ? <Link href={"/teams/" + encodeURIComponent(team.teamId)} className={textLink("font-medium")}>{team.teamName}</Link>
            : <span className="font-medium">{team.teamName}</span>}
          {team.champion && <Badge tone="accent">Champion</Badge>}
        </div>
        {note && <p className="text-xs text-fg">{note}</p>}
        {record && <p className="text-xs tabular-nums text-muted">{record}</p>}
      </div>
    </li>
  );
}

/** Preserve the order of the public season history. Count games across all
 * appearances once, including older games without a team mapping. Only
 * aggregate marks and rendered public details go to the metric selector. */
export function CareerTimeline({ data, selected }: { data: CareerData; selected: string | null }) {
  const seasons = careerSeasons(data);
  if (!seasons.length) return null;
  const gamesBySeason = Map.groupBy(data.games, row => row.game.match.seasonId);
  const teamsBySeason = Map.groupBy(data.seasonRows, team => team.seasonId);
  const salesBySeason = Map.groupBy(data.draftSales, sale => sale.seasonId);
  const rows: ProgressRow[] = seasons.map(({ id, name }) => {
    const games = gamesBySeason.get(id) ?? [];
    const teams = teamsBySeason.get(id) ?? [];
    const sales = salesBySeason.get(id) ?? [];
    const { signature, wins, losses, mvps, winRate, kda, gpm, xpm, heroes } = careerStats(games);
    const hero = signature && heroById(signature.heroId);
    return {
      id, name, href: careerPath(data.player.id, id),
      wins, losses, winRate, kda, gpm, xpm,
      gpmGames: games.filter(r => r.stat.gpm != null).length,
      xpmGames: games.filter(r => r.stat.xpm != null).length,
      mvps: games.length ? mvps : null,
      heroes: games.length ? heroes : null,
      price: sales.length ? Math.max(...sales.map(s => s.price)) : null,
      favorite: hero && signature && (
        <Link href={heroPagePath(hero, id)}
          className={textLink("inline-flex max-w-full items-center gap-2 text-xs")}>
          <span aria-hidden><HeroIcon hero={hero} size={22} /></span>
          <span>
            <span className="sr-only">Most played hero, </span>
            {hero.name} · {signature.games} {signature.games === 1 ? "game" : "games"}
          </span>
        </Link>
      ),
      teams: teams.length > 0 && (
        <ul aria-label={name + " teams"} className="space-y-4">
          {teams.map(team => (
            <TeamHistory key={team.key} team={team} logo={team.teamId ? data.teamLogos.get(team.teamId) : null}
              prices={sales.filter(s => s.teamId === team.teamId).map(s => s.price)} />
          ))}
        </ul>
      ),
    };
  });
  const titles = new Set(data.seasonRows.filter(t => t.champion).map(t => t.seasonId)).size;
  const subtitle = [
    seasons.length + (seasons.length === 1 ? " season" : " seasons"),
    titles > 0 && titles + (titles === 1 ? " title" : " titles"),
    data.draftSales.length > 0 && "Highest draft price $" + Math.max(...data.draftSales.map(s => s.price)),
  ].filter(Boolean).join(" · ");
  return (
    <Card id="career-timeline" data-career-timeline className="min-w-0 scroll-mt-24">
      <CardHeader title="Season by season" subtitle={subtitle} headingLevel={2}
        action={selected && (
          <Link data-career-all href={careerPath(data.player.id)} className={textLink("flex min-h-11 items-center text-sm")}>
            View entire career
          </Link>
        )} />
      <CareerProgression rows={rows} selected={selected} />
    </Card>
  );
}
