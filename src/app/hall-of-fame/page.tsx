import { LandscapeHeader } from "@/components/landscape/landscape-header";
import { SeasonBrowseLink } from "@/components/season-scope";
import Link from "@/components/app-link";
import { prisma } from "@/lib/prisma";
import { getCareerFacts } from "@/lib/cached-queries";
import {
  hallOfFameGameBoards,
  rankCounts,
  topPlaces,
  type HofBoardRows,
} from "@/lib/hall-of-fame";
import { careersFromFacts } from "@/lib/appearance-careers";
import { impactPointsRule } from "@/lib/fantasy";
import { PICKEM_RANKING_NOTE, pickemStandings } from "@/lib/pickem";
import { resolveChampionPresentation } from "@/lib/champion-presentation";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { postAuctionWorkOpen } from "@/lib/league-lifecycle";
import { shareMetadata } from "@/lib/share-metadata";
import { GrandFinalLink } from "@/components/grand-final-link";
import { SectionNav } from "@/components/section-nav";
import { cn } from "@/lib/utils";
import {
  Avatar,
  Card,
  CardBody,
  CardHeader,
  EmojiLead,
  EmptyState,
  buttonClasses,
  LinkArrow,
  PlayerLink,
  SectionTitle,
  TeamCrest,
  textLink,
} from "@/components/ui";

export const metadata = shareMetadata(
  "Hall of Fame",
  `The championship teams and career leaders across every ${LEAGUE_CONFIG.name} season.`,
  "/hall-of-fame",
);

type User = { id: string; name: string; avatar: string | null };
type Board = {
  id: string;
  title: string;
  subtitle: string;
  top: HofBoardRows;
  format: (value: number) => string;
  /** A supporting line under the name; null when it would only say "0". */
  detail: (userId: string) => string | null;
};

/** Board values rounded to the one decimal they are shown with. */
const tenths = (value: number) => Math.round(value * 10);

/** "3 series wins with an appearance"; null for zero, which says nothing. */
function countLine(count: number | undefined, one: string, many: string): string | null {
  if (!count) return null;
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * One career board: the site's card header, then one ruled line per place
 * (rank, avatar, name over the detail, figure), the same shape as the
 * Leaders boards. Each place used to be a padded box of its own, about 66px.
 */
function BoardCard({ board, userOf }: { board: Board; userOf: Map<string, User> }) {
  return (
    <Card className="h-full overflow-hidden">
      <CardHeader title={<EmojiLead text={board.title} />} subtitle={board.subtitle} />
      {board.top.rows.length === 0 ? (
        <CardBody>
          <p className="rounded-lg bg-surface-2/50 p-4 text-sm text-muted">Nobody has qualified yet.</p>
        </CardBody>
      ) : (
        <>
          <ol className="divide-y divide-line-soft">
            {board.top.rows.map((row) => {
              const user = userOf.get(row.userId);
              const detail = board.detail(row.userId);
              const first = row.place === 1;
              return (
                <li key={row.userId} className={cn("flex min-w-0 items-center gap-3 px-4 py-2", first && "bg-accent/[0.06]")}>
                  <span className={cn("w-5 shrink-0 text-center font-mono text-sm font-bold tabular-nums", first ? "text-accent" : "text-muted")}>{row.place}</span>
                  <Avatar name={user?.name ?? "Former player"} src={user?.avatar} size={28} />
                  <div className="min-w-0 flex-1">
                    {user ? (
                      <PlayerLink userId={row.userId} className="block text-sm font-semibold [overflow-wrap:anywhere]">{user.name}</PlayerLink>
                    ) : <span className="block truncate text-sm font-semibold text-muted">Former player</span>}
                    {detail ? <p className="text-xs text-muted">{detail}</p> : null}
                  </div>
                  <strong className={cn("shrink-0 font-display text-lg tabular-nums", first && "text-accent")}>{board.format(row.value)}</strong>
                </li>
              );
            })}
          </ol>
          {board.top.moreTied > 0 ? (
            <p className="border-t border-line-soft px-4 py-2 text-xs text-muted">
              +{board.top.moreTied} more tied at {board.format(board.top.rows[board.top.rows.length - 1].value)}
            </p>
          ) : null}
        </>
      )}
    </Card>
  );
}

export default async function HallOfFamePage() {
  const [seasons, matches, activeDraft] = await Promise.all([
    prisma.season.findMany({
      orderBy: { createdAt: "desc" },
      select: {
        id: true, name: true, status: true, championTeamId: true,
        isActive: true,
      },
    }),
    prisma.match.findMany({
      select: {
        id: true, seasonId: true, phase: true, bracketSlot: true,
        status: true, winnerTeamId: true, homeTeamId: true,
        awayTeamId: true, scheduledAt: true,
        homeScore: true, awayScore: true, forfeit: true,
      },
    }),
    prisma.draft.findFirst({
      where: { season: { isActive: true } },
      select: { status: true },
    }),
  ]);
  // The same gate /pickem plays under: between seasons (rest-in-COMPLETE,
  // the offseason) and before the auction finishes, it opens read-only, so
  // the call to action only asks for a pick when one can be made.
  const activeSeason = seasons.find((season) => season.isActive);
  const pickemPlayable =
    !!activeSeason &&
    postAuctionWorkOpen(activeSeason.status, activeDraft?.status);
  const matchesBySeason = new Map<string, typeof matches>();
  for (const match of matches) {
    const seasonMatches = matchesBySeason.get(match.seasonId) ?? [];
    seasonMatches.push(match);
    matchesBySeason.set(match.seasonId, seasonMatches);
  }
  const champions = seasons.flatMap((season) => {
    const series = matchesBySeason.get(season.id) ?? [];
    const presentation = resolveChampionPresentation(season, series);
    const teamId = presentation.championTeamId;
    return teamId ? [{ season, teamId, presentation, series }] : [];
  });

  // A hall of fame starts with a champion. Before one exists every board
  // would be empty or repeat this season's Leaders, so the page is just
  // this one note.
  if (champions.length === 0) {
    return (
      <div>
        <LandscapeHeader
          scene="summit"
          title="Hall of Fame"
          subtitle="The teams that lifted the trophy and the players who built lasting careers."
        />
        <div className="rounded-[var(--radius)] bg-[radial-gradient(ellipse_at_top,var(--color-surface-3),transparent_80%)]">
        <EmptyState
          icon={<Trophy />}
          title="No champion yet"
          description={matches.length
            ? "The first champion will take this spot. Follow the teams in contention or explore the league’s individual performances."
            : "The first season champion will appear here after the grand final."}
          action={matches.length === 0 ? <SeasonBrowseLink /> :
            <div className="grid max-w-full grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:justify-center">
              {activeSeason && (activeSeason.status === "REGULAR_SEASON" || activeSeason.status === "PLAYOFFS") ? (
                <Link href={activeSeason.status === "PLAYOFFS" ? "/schedule#playoff-bracket" : "/schedule#standings"}
                  className={buttonClasses("accent", "sm", "col-span-2 min-h-11")}>
                  {activeSeason.status === "PLAYOFFS" ? "Playoff bracket" : "Standings"} <LinkArrow />
                </Link>
              ) : null}
              <Link href="/leaders" className={buttonClasses("secondary", "sm")}>
                Leaders <LinkArrow />
              </Link>
              <Link href="/records" className={buttonClasses("secondary", "sm")}>
                Record book <LinkArrow />
              </Link>
            </div>
          }
        />
        </div>
      </div>
    );
  }

  // The box scores' part, cached small per result revision (cached-queries.ts),
  // so a view decodes none. Series results and champions stay this render's
  // own reads, folded in here.
  const [careerFacts, predictions] = await Promise.all([
    getCareerFacts(),
    prisma.prediction.findMany({ select: { matchId: true, userId: true, pickedTeamId: true } }),
  ]);
  const championTeamIds = champions.map((row) => row.teamId);
  const careers = careersFromFacts(careerFacts.appearances, matches,
    champions.map(({ season, teamId }) => ({ seasonId: season.id, teamId })));
  const titles = careers.championshipContributions;
  const seriesWins = careers.seriesWins;
  const memberships = careers.rows.filter((row) => row.championshipContribution);
  // With one season of games the career game boards are that season's
  // Leaders again, so they wait for a second season. Impact points: the
  // per-game score behind Player of the Week and match MVPs (fantasy scores
  // the same way, but most readers never play it).
  const { seasonsWithGames, gameCounts, impact } = hallOfFameGameBoards(careerFacts.games);
  const gameWins = new Map([...gameCounts].map(([id, count]) => [id, count.wins]));
  const winRate = [...gameCounts].filter(([, count]) => count.games >= 5)
    .map(([userId, count]) => ({ userId, value: count.wins / count.games * 100, games: count.games }))
    .sort((a, b) => b.value - a.value || b.games - a.games || a.userId.localeCompare(b.userId));
  const impactPerGame = [...impact].flatMap(([userId, points]) => {
    const gameCount = gameCounts.get(userId)?.games ?? 0;
    return gameCount >= 5 ? [{ userId, value: points / gameCount, games: gameCount }] : [];
  }).filter((row) => row.value > 0)
    .sort((a, b) => b.value - a.value || b.games - a.games || a.userId.localeCompare(b.userId));
  // The same ranking as /pickem's oracle board, over every season. Nobody
  // without a correct call makes a Hall of Fame board; they all rank last,
  // so dropping them leaves every other place unchanged.
  const oracle = pickemStandings(predictions, matches)
    .filter((standing) => standing.correct > 0);
  const oracleOf = new Map(oracle.map((standing) => [standing.userId, standing]));
  const number = new Intl.NumberFormat("en-US");
  const pointsNumber = new Intl.NumberFormat("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const careerBoards: Board[] = [
    {
      id: "titles", title: "🏆 Championship contributions", subtitle: "Appeared for a title-winning team during its championship season, including substitutes and former members.",
      top: topPlaces(rankCounts(titles)), format: (value) => `${value}×`,
      detail: (id) => countLine(seriesWins.get(id), "series win with an appearance", "series wins with an appearance"),
    },
    {
      id: "series", title: "⚔️ Series wins", subtitle: "Completed victories with at least one recorded appearance for the winning team. Counted once per series.",
      top: topPlaces(rankCounts(seriesWins)), format: (value) => number.format(value),
      detail: (id) => countLine(titles.get(id), "championship contribution", "championship contributions"),
    },
  ];
  const performanceBoards: Board[] = seasonsWithGames >= 2 ? [
    {
      id: "game-wins", title: "🎮 Game wins", subtitle: "Actual Dota games played and won in trusted box scores.",
      top: topPlaces(rankCounts(gameWins)), format: (value) => number.format(value),
      detail: (id) => `${gameCounts.get(id)?.wins ?? 0}/${gameCounts.get(id)?.games ?? 0} games won`,
    },
    {
      id: "win-rate", title: "📈 Game win rate", subtitle: "At least five imported games to qualify.",
      top: topPlaces(winRate, { placeKey: Math.round }), format: (value) => `${Math.round(value)}%`,
      detail: (id) => `${gameCounts.get(id)?.wins ?? 0}/${gameCounts.get(id)?.games ?? 0} games won`,
    },
    {
      id: "impact-pace", title: "✨ Impact points per game", subtitle: "Career average, with at least five imported games to qualify.",
      top: topPlaces(impactPerGame, { placeKey: tenths }), format: (value) => value.toFixed(1),
      detail: (id) => `${gameCounts.get(id)?.games ?? 0} games played`,
    },
    {
      id: "impact-total", title: "🎯 Career impact points", subtitle: "Every trusted imported game added together.",
      top: topPlaces(rankCounts(impact), { placeKey: tenths }), format: (value) => pointsNumber.format(value),
      detail: (id) => `${gameCounts.get(id)?.games ?? 0} games played`,
    },
  ] : [];
  const oracleBoard: Board = {
    id: "oracle", title: "🔮 Pick'em calls", subtitle: "Correct picks across every season.",
    // Places come from pickemStandings (-place: higher is better), so equal
    // records share one here exactly as they do on /pickem.
    top: topPlaces(oracle.map((standing) => ({ userId: standing.userId, value: standing.correct, rankValue: -standing.place }))),
    format: (value) => number.format(value),
    detail: (id) => {
      const standing = oracleOf.get(id);
      return standing ? `${standing.correct}/${standing.graded} right · ${Math.round(standing.accuracy * 100)}%` : null;
    },
  };
  const hasRows = (list: Board[]) => list.some((board) => board.top.rows.length > 0);
  // Sections with nothing on any board are left out rather than shown empty.
  const showCareer = hasRows(careerBoards);
  const showPerformance = hasRows(performanceBoards);
  const showPickem = hasRows([oracleBoard]);
  const boards = [...careerBoards, ...performanceBoards, oracleBoard];

  const finalistIds = new Set(championTeamIds);
  for (const { presentation, series } of champions) {
    const final = series.find((m) => m.id === presentation.authoritativeFinalId);
    if (final) {
      finalistIds.add(final.homeTeamId);
      finalistIds.add(final.awayTeamId);
    }
  }
  const teams = await prisma.team.findMany({
    where: { id: { in: [...finalistIds] } },
    select: { id: true, name: true, logoUrl: true },
  });
  const teamName = new Map(teams.map((team) => [team.id, team.name]));
  const teamOf = new Map(teams.map((team) => [team.id, team]));
  const championRosterIds = memberships
    .filter((member) => championTeamIds.includes(member.teamId))
    .map((member) => member.userId);
  const everyUserId = [...new Set([
    ...boards.flatMap((board) => board.top.rows.map((row) => row.userId)),
    ...championRosterIds,
  ])];
  const users = everyUserId.length
    ? await prisma.user.findMany({
        where: { id: { in: everyUserId } },
        select: { id: true, name: true, avatar: true },
      })
    : [];
  const userOf = new Map(users.map((user) => [user.id, user]));
  const sections = [
    ["champions", "Champions", true],
    ["career", "Career honors", showCareer],
    ["performance", "Game performance", showPerformance],
    ["prediction", "Pick'em", showPickem],
  ] as const;
  const shownSections = sections.filter(([, , shown]) => shown);

  return (
    <div className="space-y-6">
      <LandscapeHeader
        scene="summit"
        title="Hall of Fame"
        subtitle="The teams that lifted the trophy and the players who built lasting careers."
        action={
          <div className="flex flex-wrap gap-3">
            <Link href="/records" className={textLink("text-sm")}>Single-game records →</Link>
            <Link href="/seasons" className={textLink("text-sm")}>Season history →</Link>
          </div>
        }
      />

      {shownSections.length > 1 ? (
        <SectionNav
          sticky
          label="Hall of Fame sections"
          items={shownSections.map(([id, label]) => ({ id, label }))}
        />
      ) : null}

      <section id="champions" className="scroll-mt-24 space-y-3 lg:scroll-mt-32">
        <SectionTitle aside="Only verified completed-season titles">Champion history</SectionTitle>
        {/* A lone last champion takes the whole row (with one title so
            far, the card sat in the left half of an empty row). */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:[&>:last-child:nth-child(odd)]:col-span-2">
          {champions.map(({ season, teamId, presentation, series }) => {
            const team = teamOf.get(teamId);
            const roster = memberships.filter((member) => member.teamId === teamId);
            return (
              <Card key={season.id} className="min-w-0 border-accent/30">
                <CardBody className="bg-gradient-to-br from-accent/[0.06] to-transparent [overflow-wrap:anywhere]">
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-accent">
                      <Trophy /> {season.name}
                    </p>
                    <Link href={`/seasons/${season.id}`} className={textLink("my-0 inline-flex min-h-9 items-center text-sm")}>
                      View season →
                    </Link>
                  </div>
                  <div className="mt-2 flex items-center gap-3">
                    <TeamCrest name={team?.name ?? "Champion"} seed={teamId} logoUrl={team?.logoUrl} size={48} />
                    <div className="min-w-0">
                      <h3 className="font-display text-2xl font-bold">
                        {team ? (
                          <Link href={`/teams/${teamId}`} className="inline-block min-h-8 hover:text-info">
                            {team.name}
                          </Link>
                        ) : "Archived champion"}
                      </h3>
                      <GrandFinalLink presentation={presentation} matches={series} teamName={teamName} />
                    </div>
                  </div>
                  {roster.length > 0 ? (
                    <div className="mt-4 flex flex-wrap gap-1.5 border-t border-line-soft pt-4">
                      <p className="w-full text-xs text-muted">Recorded contributors during this championship season</p>
                      {roster.map((member) => {
                        const user = userOf.get(member.userId);
                        return user ? (
                          <PlayerLink key={member.userId} userId={member.userId} className="my-0 inline-flex min-h-9 max-w-full items-center rounded-full border border-line bg-surface-2 px-3 py-1 text-sm font-medium">{user.name}</PlayerLink>
                        ) : null;
                      })}
                    </div>
                  ) : <p className="mt-4 text-xs text-muted">The team title is recorded; individual appearances have not been recovered.</p>}
                </CardBody>
              </Card>
            );
          })}
        </div>
      </section>

      {showCareer ? (
        <section id="career" className="scroll-mt-24 space-y-3 lg:scroll-mt-32">
          <SectionTitle aside="Team results across every season">Career honors</SectionTitle>
          <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2">
            {careerBoards.map((board) => <BoardCard key={board.id} board={board} userOf={userOf} />)}
          </div>
        </section>
      ) : null}

      {showPerformance ? (
        <section id="performance" className="scroll-mt-24 space-y-3 lg:scroll-mt-32">
          <SectionTitle aside="Trusted imported box scores only">Game performance</SectionTitle>
          <p className="text-sm leading-relaxed text-muted">
            Impact points are the Player of the Week score: {impactPointsRule()}.
          </p>
          <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2">
            {performanceBoards.map((board) => <BoardCard key={board.id} board={board} userOf={userOf} />)}
          </div>
        </section>
      ) : null}

      {showPickem ? (
        <section id="prediction" className="scroll-mt-24 space-y-3 lg:scroll-mt-32">
          <SectionTitle aside="Correct calls across every season">Pick&apos;em</SectionTitle>
          <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2">
            <BoardCard board={oracleBoard} userOf={userOf} />
            <Card tone="quiet">
              <CardBody>
                <h3 className="font-display text-xl font-bold">How this is ranked</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted">
                  {PICKEM_RANKING_NOTE} It is the same rule as each season&apos;s oracle board on Pick&apos;em, with every season counted together. Draws and unfinished matches aren&apos;t graded.
                </p>
                <Link href="/pickem" className={textLink("mt-4 inline-block text-sm font-semibold")}>{pickemPlayable ? "Make a pick" : "Open Pick'em"} <LinkArrow /></Link>
              </CardBody>
            </Card>
          </div>
        </section>
      ) : null}

      {showCareer || showPerformance ? (
        <details className="border-t border-line-soft pt-2 text-xs leading-relaxed text-muted">
        <summary className="min-h-11 cursor-pointer py-3 font-medium hover:text-fg">Where these numbers come from</summary>
        <p className="pb-2">
          Player contributions use {careers.coverage.trustedGames} trusted game{careers.coverage.trustedGames === 1 ? "" : "s"} of {careers.coverage.importedGames} imported.
          {careers.coverage.unattributedLines > 0 ? ` ${careers.coverage.unattributedLines} player lines lack a verified player/team pairing and cannot receive a team contribution.` : ""}
          {" "}Manual results without box scores still count for teams; they do not invent individual appearances. Historical totals change when a result is corrected.
          {showPerformance ? " Impact points use the current scoring rules for every imported game." : ""}
        </p>
        </details>
      ) : null}
    </div>
  );
}

function Trophy() {
  return (
    <svg aria-hidden="true" viewBox="0 0 40 40" fill="none" className="size-9 shrink-0 text-accent"
      stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round">
      <path d="M10 8H4c0 9 4 13 11 13M30 8h6c0 9-4 13-11 13M20 25v6m-6 1h12l3 4H11z" />
      <path d="M10 4h20c0 13-3 21-10 21S10 17 10 4Z" fill="currentColor" fillOpacity=".16" />
      <path d="m20 9 1.5 3 3.5.5-2.5 2.4.6 3.6-3.1-1.7-3.1 1.7.6-3.6-2.5-2.4 3.5-.5z" stroke="none" fill="currentColor" />
    </svg>
  );
}
