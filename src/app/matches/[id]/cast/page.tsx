import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import Link from "@/components/app-link";
import { LandscapeHeader } from "@/components/landscape/landscape-header";
import { LocalTime } from "@/components/local-time";
import {
  Card, CardBody, CardHeader, FormStrip, HeroIcon, PlayerLink, RankBadge, TeamCrest, textLink,
} from "@/components/ui";
import { castStorylines, type CastPlayer } from "@/lib/cast-sheet";
import { fetchGamesForScouting } from "@/lib/game-participants";
import { heroById } from "@/lib/heroes";
import { lineupByPosition } from "@/lib/lineup-positions";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { decodeGamePlayers, trustedGamePlayers } from "@/lib/player-stats";
import { prisma } from "@/lib/prisma";
import { parsePubStats } from "@/lib/pub-stats";
import { recordWatchLines } from "@/lib/records";
import { DOTA_ROLES } from "@/lib/roles";
import { groupPlayoffRounds, MATCH_LIST_ORDER, matchRoundLabel } from "@/lib/schedule";
import { comfortPicks, playerHeroPool, type ScoutGame } from "@/lib/scouting";
import { recentForm } from "@/lib/team-matches";
import { rosterOrder } from "@/lib/team-roster";
import { teamStripe } from "@/lib/team-tint";
import { DraftHabits, loadTeamGames } from "../draft-habits";
import { loadMatch, loadPostseason, loadRecordWatchBook, loadRosters } from "../load";
import { matchLineup } from "../matchup-card";
import { RecordWatch } from "../record-watch";
import { StakesBanner } from "../stakes-banner";
import { TaleOfTheTape } from "../tale-of-the-tape";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const match = await loadMatch((await params).id);
  if (!match) notFound();
  return { title: `Caster sheet: ${match.homeTeam.name} vs ${match.awayTeam.name}` };
}

/**
 * One match on one page for whoever casts it: what to talk about, who plays
 * which position on what heroes, how each team drafts, and the two seasons
 * side by side. Everything on it is public elsewhere on the site.
 */
export default async function CasterSheet({ params }: Props) {
  const { id } = await params;
  const match = await loadMatch(id);
  if (!match) notFound();
  // A finished match has its own page to talk about.
  if (match.status === "COMPLETED") redirect(`/matches/${id}`);

  const [members, seasonMatches, seasonTeams, postseason, teamGames, recordBook] = await Promise.all([
    loadRosters(match).then(rosterOrder),
    prisma.match.findMany({ where: { seasonId: match.seasonId }, orderBy: MATCH_LIST_ORDER }),
    prisma.team.findMany({
      where: { seasonId: match.seasonId },
      select: { id: true, name: true, logoUrl: true, withdrawn: true, groupKey: true },
    }),
    loadPostseason(match),
    loadTeamGames(match.seasonId, match.homeTeamId, match.awayTeamId),
    match.season.isActive ? loadRecordWatchBook() : null,
  ]);
  const sides = [match.homeTeam, match.awayTeam].map((team) => ({
    team,
    roster: members.filter((m) => m.teamId === team.id),
    subs: match.standins.filter((s) => s.teamId === team.id),
  }));
  const expected = [...members.map((m) => m.userId), ...match.standins.map((s) => s.standin.id)];
  const [regs, pastSeats, allGames, standinStats] = await Promise.all([
    prisma.registration.findMany({
      where: { seasonId: match.seasonId, userId: { in: expected } },
      select: { userId: true, roles: true, mmr: true },
    }),
    prisma.teamMember.findMany({
      where: { userId: { in: expected }, seasonId: { not: match.seasonId } },
      select: { userId: true, teamId: true, team: { select: { name: true } }, season: { select: { name: true } } },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    }),
    fetchGamesForScouting(expected),
    prisma.user.findMany({
      where: { id: { in: match.standins.map((s) => s.standin.id) } },
      select: { id: true, pubStats: true },
    }),
  ]);
  const regByUser = new Map(regs.map((r) => [r.userId, r]));
  const pubsOf = new Map([
    ...members.map((m) => [m.userId, m.user.pubStats] as const),
    ...standinStats.map((u) => [u.id, u.pubStats] as const),
  ]);
  const scoutGames: ScoutGame[] = allGames.map((g) => ({
    radiantWin: g.radiantWin, durationSecs: g.durationSecs, startTime: g.startTime,
    lines: trustedGamePlayers(decodeGamePlayers(g.players)),
  }));
  const lineups = sides.map((side) => lineupByPosition(matchLineup(side, regByUser)));
  const players = lineups.flatMap((seats, i): CastPlayer[] =>
    seats.flatMap(({ player }) => player ? [{ userId: player.userId, name: player.name, teamId: sides[i].team.id }] : []));

  const lines = castStorylines({
    teams: [match.homeTeam, match.awayTeam],
    players,
    matches: seasonMatches,
    games: teamGames.map((g) => ({ ...g, lines: trustedGamePlayers(decodeGamePlayers(g.players)) })),
    pastSeats: pastSeats.map((s) => ({ userId: s.userId, teamId: s.teamId, teamName: s.team.name, seasonName: s.season.name })),
    heroName: (heroId) => heroById(heroId)?.name ?? `hero ${heroId}`,
  });
  const watch = recordBook ? recordWatchLines(recordBook, players.map((p) => p.userId)) : [];
  const round = matchRoundLabel(match, groupPlayoffRounds(postseason).totalRounds);
  const mmrs = (teamId: string) => members.filter((m) => m.teamId === teamId).map((m) => regByUser.get(m.userId)?.mmr ?? 0);
  // Request time, for the stakes card's "tonight".
  // eslint-disable-next-line react-hooks/purity
  const nowMs = Date.now();

  return (
    <div className="space-y-4">
      <LandscapeHeader scene="match" title={`${match.homeTeam.name} vs ${match.awayTeam.name}`}
        eyebrow={<Link href={`/matches/${id}`} className={textLink("inline-flex min-h-11 items-center text-sm")}>← Match page</Link>}
        subtitle={`Caster sheet · ${round} · Best of ${match.bestOf}`} />
      {match.scheduledAt ? (
        <p className="text-sm text-muted">
          <LocalTime ts={match.scheduledAt.getTime()} variant="full" initial={formatLeagueMatchTime(match.scheduledAt, "full")} />
        </p>
      ) : null}

      <Card>
        <CardHeader title="Talking points" headingLevel={2} />
        <CardBody>
          {lines.length ? (
            <ul className="grid grid-cols-1 gap-x-8 gap-y-2 text-sm md:grid-cols-2">
              {lines.map((line) => <li key={line} className="min-w-0 border-l-2 border-accent/50 pl-3 [overflow-wrap:anywhere]">{line}</li>)}
            </ul>
          ) : <p className="text-sm text-muted">These two teams have no shared history yet. Their key heroes are below.</p>}
        </CardBody>
      </Card>

      <StakesBanner match={match} seasonMatches={seasonMatches} teams={seasonTeams} nowMs={nowMs} />

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        {sides.map(({ team }, i) => {
          const form = recentForm(team.id, seasonMatches.filter((m) => m.homeTeamId === team.id || m.awayTeamId === team.id));
          return (
            <Card key={team.id} className="min-w-0 overflow-hidden" {...teamStripe(team.id)}>
              <CardBody className="space-y-4">
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
                  <h2 className="min-w-0">
                    <Link href={`/teams/${team.id}`} className="flex min-w-0 items-center gap-2 font-display text-lg font-semibold hover:text-info">
                      <TeamCrest name={team.name} seed={team.id} logoUrl={team.logoUrl} size={32} className="rounded-md" />
                      <span className="min-w-0 [overflow-wrap:anywhere]">{team.name}</span>
                    </Link>
                  </h2>
                  <FormStrip form={form} size={5} />
                </div>
                <ul className="divide-y divide-line-soft/60">
                  {lineups[i].map(({ position, player }, seat) => (
                    <li key={seat} className="flex min-w-0 items-center gap-3 py-2.5 text-sm">
                      <span className="w-14 shrink-0 text-[11px] uppercase leading-tight tracking-wide text-muted">
                        {DOTA_ROLES.find((role) => role.key === position)?.label ?? "Extra"}
                      </span>
                      {player ? (
                        <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
                          <div className="min-w-0">
                            <div className="flex min-w-0 items-center gap-2">
                              <PlayerLink userId={player.userId} className="truncate font-medium">{player.name}</PlayerLink>
                              <RankBadge rankTier={player.rankTier} />
                            </div>
                            <p className="text-xs text-muted">{seasonLine(player.userId, scoutGames, player.isCaptain, player.standin?.replaced?.name ?? null, !!player.standin)}</p>
                          </div>
                          <KeyHeroes userId={player.userId} games={scoutGames} pubStats={pubsOf.get(player.userId) ?? null} />
                        </div>
                      ) : <span className="text-muted">Open seat</span>}
                    </li>
                  ))}
                </ul>
                <DraftHabits teamId={team.id} games={teamGames} />
              </CardBody>
            </Card>
          );
        })}
      </div>

      <RecordWatch lines={watch} names={new Map(players.map((p) => [p.userId, p.name]))} />

      <Card className="overflow-hidden">
        <TaleOfTheTape match={match} roundLabel={round} seasonMatches={seasonMatches} teams={seasonTeams}
          mmrs={{ home: mmrs(match.homeTeamId), away: mmrs(match.awayTeamId) }} />
      </Card>
      <p className="text-xs text-muted">Positions come from signups, so teams may swap on the night.</p>
    </div>
  );
}

/** "Captain · 12 league games, 7 won · 3.4 KDA". */
function seasonLine(userId: string, games: ScoutGame[], captain: boolean, covering: string | null, standin: boolean) {
  const mine = games.flatMap((g) => {
    const line = g.lines.find((l) => l.userId === userId);
    return line ? [{ ...line, won: line.isRadiant === g.radiantWin }] : [];
  });
  const sum = (key: "kills" | "deaths" | "assists") => mine.reduce((n, l) => n + l[key], 0);
  return [
    standin ? (covering ? `Standin for ${covering}` : "Standin") : captain ? "Captain" : null,
    mine.length
      ? `${mine.length} league game${mine.length === 1 ? "" : "s"}, ${mine.filter((l) => l.won).length} won`
      : "First league game",
    mine.length ? `${((sum("kills") + sum("assists")) / Math.max(1, sum("deaths"))).toFixed(1)} KDA` : null,
  ].filter(Boolean).join(" · ");
}

function KeyHeroes({ userId, games, pubStats }: { userId: string; games: ScoutGame[]; pubStats: string | null }) {
  const picks = comfortPicks(playerHeroPool(userId, games), parsePubStats(pubStats)?.topHeroes);
  if (!picks) return null;
  const pubs = picks.source === "pubs";
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      {picks.heroes.map((h) => {
        const hero = heroById(h.heroId);
        const label = `${hero?.name ?? `Hero ${h.heroId}`}: ${h.wins} won, ${h.games - h.wins} lost in ${pubs ? "pubs" : "league games"}`;
        return (
          <span key={h.heroId} role="img" aria-label={label} title={label} className="inline-flex flex-col items-center gap-0.5 text-[11px] leading-none text-muted">
            {hero ? <HeroIcon hero={hero} size={28} /> : null}
            <span aria-hidden className="tabular-nums">{h.wins}–{h.games - h.wins}</span>
          </span>
        );
      })}
      {pubs ? <span className="text-xs text-muted">pubs</span> : null}
    </span>
  );
}
