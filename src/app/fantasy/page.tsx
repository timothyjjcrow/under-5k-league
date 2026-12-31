import { LandscapeHeader } from "@/components/landscape/landscape-header";
import { AutoOpenDetails } from "@/components/auto-open-details";
import { SectionNav, SectionReady } from "@/components/section-nav";
import { ScorePreview } from "./score-preview";
import { FantasyStandings } from "./fantasy-standings";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import Link from "@/components/app-link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getSeasonGameScores } from "@/lib/cached-queries";
import { decodeGamePlayers, trustedGamePlayers } from "@/lib/player-stats";
import { prisma } from "@/lib/prisma";
import {
  loadSeasonChoices,
  resolveSideGameSeason,
  seasonScopeMetadata,
} from "@/lib/season-scope";
import { LastSeasonNote, SideGamesBar } from "@/components/side-games-bar";
import { fantasyScoreLine } from "@/lib/side-game-scores";
import { NoSeasonYet, SeasonBrowseLink, SeasonSwitcher } from "@/components/season-scope";
import { getSessionUser } from "@/lib/auth";
import {
  fantasyCap,
  fantasyPrices,
  fantasyStandings,
  fantasyTotalsByPlayer,
  ownershipByPlayer,
  type FantasyImpact,
} from "@/lib/fantasy";
import { fantasyWindowTiles } from "@/lib/fantasy-tiles";
import { FANTASY } from "@/lib/constants";
import { saveFantasyRoster } from "@/app/actions/fantasy";
import { ActionForm } from "@/components/action-form";
import { FantasyPicker } from "@/components/fantasy-picker";
import { LinkSwitch } from "@/components/link-switch";
import { PLAYOFF_GAME, playoffGamesOpen } from "@/lib/bracket-pickem";
import { loadPlayoffMatches } from "@/lib/playoff-games-service";
import { PlayoffFive } from "./playoff-five";
import { LeaderBoard, type LeaderBoardRow } from "@/components/leader-board";
import {
  Avatar,
  Badge,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  PlayerLink,
  SectionTitle,
  textLink,
} from "@/components/ui";
import { cn } from "@/lib/utils";
import { postAuctionWorkOpen } from "@/lib/league-lifecycle";
import { singleSearchParam } from "@/lib/search-params";
import { parseRoles } from "@/lib/roles";

/** Phases with a bracket to have picked from. */
const PLAYOFF_SEASON = new Set(["PLAYOFFS", "COMPLETE"]);

type FantasySearchParams = { season?: string | string[]; view?: string | string[] };

/** The bonus names the scoring card below uses ("economy" is Farm there). */
const BONUS_NAME: Record<FantasyImpact, string> = {
  economy: "farm",
  playmaking: "playmaking",
  pressure: "pressure",
};

/**
 * Fantasy scores impact points, the per-game score behind match MVPs, Player
 * of the Week and the season MVP (fantasyPoints). Most people who see that
 * name elsewhere never play fantasy, so this card leads with the name and says
 * how a manager's total is built from it.
 */
function ScoringGuide() {
  return (
    <Card id="scoring" className="scroll-mt-24 overflow-hidden">
      <CardHeader
        title="How impact points work"
        subtitle="Fantasy scores impact points, the same per-game score behind match MVPs and Player of the Week. Each of your five earns them in every league game they play, and your fantasy score adds all five together."
        headingLevel={2}
      />
      <CardBody className="py-1">
        <AutoOpenDetails id="scoring-formula" openFor="scoring" sectionJump>
        <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium text-info">See the formula and try a stat line</summary>
        <SectionReady />
        <div className="space-y-3 pb-3">
        <ScorePreview />
        <div className="rounded-lg border border-line bg-surface-2/40 px-4 py-2.5 text-sm">
          <span className="font-semibold">Every game</span>
          <span className="ml-2 text-muted">+{FANTASY.KILL} / kill · +{FANTASY.ASSIST} / assist · {FANTASY.DEATH} / death · +{FANTASY.WIN} / win</span>
        </div>
        {/* The three bonuses as one divided box (rows on phones, columns
            from md): three separate padded boxes took a phone screen. */}
        <div className="grid grid-cols-1 divide-y divide-line rounded-lg border border-line bg-surface/70 md:grid-cols-3 md:divide-x md:divide-y-0">
          <div className="min-w-0 px-4 py-2.5">
            <div className="text-sm font-semibold">Farm</div>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">Gold per minute above {FANTASY.ECONOMY_GPM_FLOOR} × {FANTASY.ECONOMY_GPM}, plus last hits × {FANTASY.ECONOMY_LAST_HIT}.</p>
          </div>
          <div className="min-w-0 px-4 py-2.5">
            <div className="text-sm font-semibold">Playmaking</div>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">Assists × {FANTASY.PLAYMAKING_ASSIST}, plus hero healing × {FANTASY.PLAYMAKING_HEALING}.</p>
          </div>
          <div className="min-w-0 px-4 py-2.5">
            <div className="text-sm font-semibold">Pressure</div>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">Hero damage × {FANTASY.PRESSURE_HERO_DAMAGE}, tower damage × {FANTASY.PRESSURE_TOWER_DAMAGE}, plus denies × {FANTASY.PRESSURE_DENY}.</p>
          </div>
        </div>
        <p className="text-xs leading-relaxed text-muted">Only the highest of these three bonuses is added, up to +{FANTASY.BONUS_CAP} per game, so farm and damage cannot stack. A player scores only in games they play, so a night a standin covers for them earns nothing. Scores use complete imported 5v5 box scores. Preferred positions help browse the draft pool; they do not change scoring.</p>
        </div>
        </AutoOpenDetails>
      </CardBody>
    </Card>
  );
}

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<FantasySearchParams>;
}): Promise<Metadata> {
  return seasonScopeMetadata((await searchParams).season, {
    path: "/fantasy",
    title: "Fantasy",
    description: `Build a salary-capped fantasy five from the drafted league and score from real ${LEAGUE_CONFIG.name} games.`,
    archived: (name) => ({
      title: `${name} fantasy`,
      description: `Final fantasy standings and rosters from ${name}.`,
    }),
  });
}

export default async function FantasyPage({
  searchParams,
}: {
  searchParams: Promise<FantasySearchParams>;
}) {
  const query = await searchParams;
  const seasonParam = singleSearchParam(query.season);
  const viewParam = singleSearchParam(query.view);
  if (seasonParam === null || viewParam === null) notFound();
  // ?season=<id> shows an archived season's fantasy league. FantasyRoster
  // rows outlive archival (they cascade only on season DELETE), so without
  // this every past season's fantasy champion became unreachable the instant
  // season N+1 was created. With no season running the page opens on the
  // most recent one.
  const { season, waiting } = await resolveSideGameSeason(seasonParam, "fantasy");
  if (!season) return <NoSeasonYet title="Fantasy" />;
  // STRUCTURALLY read-only, not merely visually: saveFantasyRoster resolves
  // the ACTIVE season itself, so a picker rendered over an archived season
  // would silently edit the CURRENT season's roster with no error anywhere.
  const readOnly = !season.isActive;

  const viewer = await getSessionUser();
  const [draft, members, regs, games, gameCount, rosters, seasonChoices] = await Promise.all([
    prisma.draft.findUnique({
      where: { seasonId: season.id },
      select: { status: true },
    }),
    prisma.teamMember.findMany({
      where: { seasonId: season.id },
      include: { user: true, team: true },
      orderBy: { price: "desc" },
    }),
    prisma.registration.findMany({
      where: { seasonId: season.id, status: "ACTIVE" },
      select: { userId: true, mmr: true, roles: true },
    }),
    getSeasonGameScores(season.id),
    // Unlike the cached scoring scan above, the competitive lock must be an
    // authoritative read. Immediate invalidation keeps boards fresh, but a
    // cache is still not the right source for enabling a competitive write.
    prisma.game.count({ where: { match: { seasonId: season.id } } }),
    prisma.fantasyRoster.findMany({
      where: { seasonId: season.id },
      include: { user: true, picks: { include: { player: true } } },
    }),
    loadSeasonChoices("fantasy", season.id),
  ]);
  const bar = (score: string) => (
    <>
      <SideGamesBar active="fantasy" score={score} season={season} linked={readOnly}
        viewerId={viewer?.id ?? null} draftStatus={draft?.status}>
        <SeasonSwitcher
          inline
          label="fantasy"
          basePath="/fantasy"
          seasons={waiting ? seasonChoices.filter((choice) => !choice.isActive) : seasonChoices}
          selectedId={season.id}
        />
      </SideGamesBar>
      {waiting ? <LastSeasonNote waiting={waiting} showing={season} opens="fantasy opens after the draft" /> : null}
    </>
  );

  const phaseOpen = postAuctionWorkOpen(season.status, draft?.status);
  const isFinal = readOnly || season.status === "COMPLETE";
  if (members.length === 0) {
    return (
      <div className="space-y-6">
        <LandscapeHeader
          scene="games"
          title="Side games"
          subtitle={`${season.name}${readOnly ? " · archived" : ""}`}
        />
        {bar(isFinal ? "No standings" : "Opens after the draft")}
        <EmptyState
          action={<SeasonBrowseLink seasonId={season.id} />}
          title={
            isFinal
              ? "No fantasy league on record"
              : "Fantasy opens after the draft"
          }
          description={
            isFinal
              ? "This season has no drafted roster pool to build final fantasy standings from."
              : "Once teams are drafted you'll pick a fantasy five from the rosters. Points score from their real games."
          }
        />
      </div>
    );
  }
  // COMPLETE is a read-only final-board phase, not a reason to hide the
  // feature. Only pre-auction active phases stop here; archived and completed
  // seasons continue through the same standings renderer with writes locked.
  if (!readOnly && !phaseOpen && season.status !== "COMPLETE") {
    return (
      <div className="space-y-6">
        <LandscapeHeader scene="games" title="Side games" subtitle={season.name} />
        {bar(isFinal ? "No standings" : "Opens after the draft")}
        <EmptyState
          action={<SeasonBrowseLink seasonId={season.id} />}
          title="Fantasy opens after the draft"
          description="When the auction is complete, build your five before the first league game is imported."
        />
      </div>
    );
  }

  const mmrByUser = new Map(regs.map((r) => [r.userId, r.mmr]));
  const rolesByUser = new Map(regs.map((r) => [r.userId, parseRoles(r.roles)]));
  const priceByUser = fantasyPrices(
    new Map(members.map((m) => [m.userId, mmrByUser.get(m.userId) ?? 0])),
  );
  const candidates = members.map((m) => ({
    userId: m.userId,
    name: m.user.name,
    avatar: m.user.avatar,
    rankTier: m.user.rankTier,
    mmr: priceByUser.get(m.userId) ?? 0,
    mmrEstimated:
      (mmrByUser.get(m.userId) ?? 0) <= 0 &&
      (priceByUser.get(m.userId) ?? 0) > 0,
    teamName: m.team.name,
    isCaptain: m.isCaptain,
    roles: rolesByUser.get(m.userId) ?? [],
    released: false,
  }));
  // The playoffs have a five of their own. It leads while it is open, when
  // the season's game has nothing left to do but be read.
  const playoffMatches = PLAYOFF_SEASON.has(season.status) ? await loadPlayoffMatches(season.id) : [];
  const playoffsOpen = !readOnly && season.status === "PLAYOFFS" && playoffGamesOpen(playoffMatches);
  const hasPlayoffFives = playoffsOpen || (playoffMatches.length > 0 &&
    (await prisma.playoffEntry.count({ where: { seasonId: season.id, game: PLAYOFF_GAME.FIVE } })) > 0);
  const showPlayoffs = hasPlayoffFives && (viewParam ? viewParam === "playoffs" : playoffsOpen);
  const viewHref = (view: string) => `/fantasy?${new URLSearchParams({ ...(readOnly ? { season: season.id } : {}), view })}`;
  const views = hasPlayoffFives ? (
    <LinkSwitch label="Which fantasy" current={showPlayoffs ? "playoffs" : "season"} options={[
      { key: "season", label: "Season", href: viewHref("season") },
      { key: "playoffs", label: "Playoffs", href: viewHref("playoffs") },
    ]} />
  ) : null;
  if (showPlayoffs) {
    const inBracket = new Set(playoffMatches.flatMap((match) => [match.homeTeamId, match.awayTeamId]));
    const pool = members.filter((member) => inBracket.has(member.teamId));
    const prices = fantasyPrices(new Map(pool.map((member) => [member.userId, mmrByUser.get(member.userId) ?? 0])));
    return (
      <div className="space-y-4">
        <LandscapeHeader scene="games" title="Side games"
          subtitle={`${season.name}${readOnly ? " · archived" : ""} · playoff five`}
          action={<Badge tone={playoffsOpen ? "success" : "accent"}>{playoffsOpen ? "Picks open" : readOnly || season.status === "COMPLETE" ? "Final standings" : "Live scoring"}</Badge>} />
        {bar(playoffsOpen ? "Pick your playoff five" : "Playoff standings")}
        {views}
        <PlayoffFive season={season} matches={playoffMatches} viewerId={viewer?.id ?? null} pool={pool.map((member) => ({
          userId: member.userId, name: member.user.name, avatar: member.user.avatar, rankTier: member.user.rankTier,
          mmr: prices.get(member.userId) ?? 0, mmrEstimated: !mmrByUser.get(member.userId) && !!prices.get(member.userId),
          teamName: member.team.name, isCaptain: member.isCaptain, roles: rolesByUser.get(member.userId) ?? [], released: false,
        }))} />
        <ScoringGuide />
      </div>
    );
  }
  const cap = fantasyCap([...priceByUser.values()]);
  // `readOnly` folds into `locked`, which is the ONE branch that decides
  // whether the picker renders. That makes the archived view structurally
  // read-only rather than visually so: there is no path to a FantasyPicker
  // whose submit would edit the CURRENT season (saveFantasyRoster resolves
  // the active season itself and would accept it silently).
  const locked =
    readOnly || !phaseOpen || season.fantasyLockedAt != null || gameCount > 0;

  // A saved pick can reference a since-released player. Pre-lock, that pick
  // must stay visible in the picker (and removable) or the manager is stuck:
  // the phantom id keeps counting toward slots/cap with no checkbox to clear.
  const viewerRoster = viewer
    ? rosters.find((r) => r.userId === viewer.id)
    : undefined;
  if (!locked && viewerRoster) {
    const candidateIds = new Set(candidates.map((c) => c.userId));
    for (const p of viewerRoster.picks) {
      if (candidateIds.has(p.userId)) continue;
      candidates.push({
        userId: p.userId,
        name: `${p.player.name} (released)`,
        avatar: p.player.avatar,
        rankTier: p.player.rankTier,
        mmr: mmrByUser.get(p.userId) ?? 0,
        mmrEstimated: false,
        teamName: "released",
        isCaptain: false,
        roles: [],
        released: true,
      });
    }
  }

  const scoredGames = games.map((g) => ({
    radiantWin: g.radiantWin,
    players: trustedGamePlayers(decodeGamePlayers(g.players)),
  }));
  const scoredGameCount = scoredGames.filter((g) => g.players.length === 10).length;
  const playerTotals = fantasyTotalsByPlayer(scoredGames);
  const playerPoints = new Map(
    [...playerTotals].map(([id, total]) => [id, total.points]),
  );
  const standings = fantasyStandings(
    rosters.map((r) => ({
      managerId: r.userId,
      pickUserIds: r.picks.map((p) => p.userId),
    })),
    playerPoints,
  );
  const managerName = new Map(rosters.map((r) => [r.userId, r.user.name]));
  const managerAvatar = new Map(rosters.map((r) => [r.userId, r.user.avatar]));
  // Picks legally outlive roster membership (locked rosters + releases) —
  // resolve names from the picks' own player relation too, or a released
  // player's chip reads "?" for the rest of the season.
  const playerName = new Map(members.map((m) => [m.userId, m.user.name]));
  for (const r of rosters) {
    for (const p of r.picks) {
      if (!playerName.has(p.userId)) playerName.set(p.userId, p.player.name);
    }
  }

  const missingScorers = [...playerTotals.keys()].filter((id) => !playerName.has(id));
  if (missingScorers.length) {
    const players = await prisma.user.findMany({
      where: { id: { in: missingScorers } },
      select: { id: true, name: true },
    });
    for (const player of players) playerName.set(player.id, player.name);
  }

  const myRoster = viewer ? rosters.find((r) => r.userId === viewer.id) : null;
  // After the lock the page is the standings. Someone without a five learns
  // why they can't pick here, in one line, instead of from a dead-end card.
  const status = isFinal
    ? rosters.length === 0
      ? null
      : readOnly
        ? "Final standings from real league games."
        : "Season complete: these are the final standings."
    : locked
      ? `Rosters locked at the season's first game, and scores update as games are imported.${myRoster ? "" : " New fives open after next season's draft."}`
      : "Build a five from drafted players before the first game.";
  const myPicks = myRoster?.picks.map((p) => p.userId) ?? [];
  const myStanding = viewer
    ? standings.find((standing) => standing.managerId === viewer.id)
    : undefined;

  // Which players are actually producing, and how contested each one was.
  const ownership = ownershipByPlayer(
    rosters.map((r) => ({ pickUserIds: r.picks.map((p) => p.userId) })),
  );
  const memberByUser = new Map(members.map((m) => [m.userId, m]));
  const topScorers: LeaderBoardRow[] = [...playerPoints.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([userId, points]) => {
      const m = memberByUser.get(userId);
      const pct = Math.round((ownership.get(userId) ?? 0) * 100);
      const total = playerTotals.get(userId);
      const impact = total
        ? Object.entries(total.impacts).sort((a, b) => b[1] - a[1])[0]
        : null;
      return {
        id: userId,
        name: playerName.get(userId) ?? "Former player",
        hasProfile: playerName.has(userId),
        avatar: m?.user.avatar ?? null,
        rankTier: m?.user.rankTier ?? null,
        value: points,
        games: total?.games ?? 0,
        bonus: impact && impact[1] > 0 ? BONUS_NAME[impact[0] as FantasyImpact] : null,
        pickedPercentage: rosters.length > 0 ? pct : null,
        myPick: myPicks.includes(userId),
        team: m?.team.name ?? null,
        isViewer: viewer?.id === userId,
      };
    });

  // The pool and cap tiles describe the pick window; after the lock they
  // report the season instead (fantasyWindowTiles).
  const windowTiles = fantasyWindowTiles({
    locked,
    poolSize: members.length,
    cap,
    mine: locked && myStanding ? myStanding : null,
    leader: standings[0]
      ? {
          name: managerName.get(standings[0].managerId) ?? "?",
          points: standings[0].points,
          count: standings.filter((row) => row.rank === 1).length,
        }
      : null,
    topPlayer: topScorers[0]
      ? { name: topScorers[0].name, points: topScorers[0].value }
      : null,
    playersScored: playerPoints.size,
  });

  return (
    <div className="space-y-4">
      <LandscapeHeader
        scene="games"
        title="Side games"
        subtitle={`${season.name}${readOnly ? " · archived" : ""}${status ? `. ${status}` : ""}`}
        action={
          readOnly ? (
            <Badge tone="neutral">Archived</Badge>
          ) : locked ? (
            <Badge tone="accent">{isFinal ? "Final standings" : "Live scoring"}</Badge>
          ) : (
            <Badge tone="success">Picks open</Badge>
          )
        }
      />

      {bar(fantasyScoreLine({ locked, entered: !!myRoster, mine: locked && myStanding ? myStanding : null }))}
      {views}

      <div className="sticky top-16 z-20 bg-bg/95 backdrop-blur max-sm:[&_a]:px-1 max-sm:[&_a]:text-[13px] max-sm:[&_ul:has(>:nth-child(4))]:justify-between max-sm:[&_ul]:gap-x-4">
        <SectionNav label="Fantasy sections" openNested="marked" items={[
          ...(!locked || myRoster ? [{ id: "lineup", label: locked ? "Your five" : "Build your five" }] : []),
          ...(locked && standings.length ? [{ id: "standings", label: "Standings" }] : []),
          ...(locked && topScorers.length ? [{ id: "scorers", label: "Player scores" }] : []),
          { id: "scoring", label: "Scoring" },
        ]} />
      </div>

      <Card className="overflow-hidden">
        <dl className="grid grid-cols-2 gap-px bg-line sm:grid-cols-4">
          {[
            { label: "Entries", value: rosters.length, hint: locked ? "Locked fives" : "Saved fives" },
            { label: "Games scored", value: scoredGameCount, hint: <a href="#scoring" className={textLink("inline-flex min-h-6 items-center")}>How scoring works ↓</a> },
            ...windowTiles,
          ].map((tile, i) => (
            <div key={tile.label} className={cn("min-w-0 bg-surface px-3 py-2.5 sm:px-4", i >= 2 && "bg-linear-to-br from-accent/[0.08] to-transparent")}>
              <dt className="text-xs font-medium text-muted">{tile.label}</dt>
              <dd className={cn("font-display text-2xl font-semibold tabular-nums", i >= 2 && "text-accent")}>{tile.value}</dd>
              <dd className="text-xs text-muted [overflow-wrap:anywhere]">{tile.hint}</dd>
            </div>
          ))}
        </dl>
      </Card>

      {locked && rosters.length === 0 ? (
        <EmptyState
          inline
          title={isFinal ? "Nobody played fantasy this season" : "No fantasy fives this season"}
          description={`Nobody saved a five before rosters locked.${topScorers.length > 0 ? " Player scores below still show who earned the most impact points." : ""}`}
        />
      ) : null}

      {!locked && rosters.length > 0 ? (
        <Card>
          <CardBody className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span>
              <b>{rosters.length}</b> manager
              {rosters.length === 1 ? " has" : "s have"} entered.
            </span>
            <span className="text-muted">
              Everyone else&apos;s five stays private until rosters lock.
            </span>
          </CardBody>
        </Card>
      ) : null}

      {/* Show a manager their own five before the two long rankings. */}
      {!locked || myRoster ? (
        <section id="lineup" className="scroll-mt-24 space-y-4">
          <SectionTitle
            aside={
              readOnly
                ? "Archived: these were the final fives"
                : season.status === "COMPLETE"
                  ? "Season complete: these are the final fives"
                  : locked
                    ? "Locked for the season. Scores update as games are imported"
                    : "Picks lock when the first game is imported"
            }
          >
            {myRoster ? "Your fantasy five" : "Pick your fantasy five"}
          </SectionTitle>

          {/* An archived season falls through to the `locked` branch instead:
              "Sign in to play fantasy" over a closed season promises a game
              that cannot be played — the same class as the SIGNUPS
              dashboard's ask with no control behind it. */}
          {!viewer && !locked ? (
            <EmptyState
              title="Sign in to play fantasy"
              description="Anyone with a Steam login can manage a fantasy five. You don't need to be on a team."
              action={
                <Link href="/login?next=/fantasy" className={textLink()}>
                  Sign in →
                </Link>
              }
            />
          ) : locked ? (
            myRoster ? (
              <Card>
                <CardBody className="grid gap-2 p-2 sm:grid-cols-2 lg:grid-cols-5">
                  {myRoster.picks.map((p) => (
                    <div
                      key={p.id}
                      className="flex min-w-0 items-center gap-2 rounded-lg border border-line bg-surface-2/50 p-2.5 text-sm"
                    >
                      <Avatar
                        name={p.player.name}
                        src={p.player.avatar}
                        size={28}
                      />
                      <span className="min-w-0 flex-1">
                        <PlayerLink userId={p.userId} className="block truncate font-medium">{p.player.name}</PlayerLink>
                        <span className="block text-xs text-muted">{playerTotals.get(p.userId)?.games ?? 0} {playerTotals.get(p.userId)?.games === 1 ? "game" : "games"}</span>
                      </span>
                      <span className="shrink-0 font-mono text-xs font-semibold tabular-nums">{playerPoints.get(p.userId) ?? 0}<span className="block text-[10px] font-normal text-muted">pts</span></span>
                    </div>
                  ))}
                </CardBody>
              </Card>
            ) : null
          ) : (
            <Card tone="feature">
              {/* Tighter on phones so the sticky Save bar keeps to one line. */}
              <CardBody className="p-3 sm:p-5">
                <ActionForm
                  action={saveFantasyRoster}
                  hidden={{ expectedSeasonId: season.id }}
                >
                  <FantasyPicker
                    candidates={candidates}
                    slots={FANTASY.SLOTS}
                    cap={cap}
                    initial={myPicks}
                    saveVerb={myRoster ? "Update" : "Save"}
                  />
                </ActionForm>
              </CardBody>
            </Card>
          )}
        </section>
      ) : null}
      {locked && (
        <div className={cn("grid items-start gap-4", standings.length > 0 && topScorers.length > 0 && "lg:grid-cols-2")}>
          {standings.length > 0 && (
            <Card id="standings" className="min-w-0 scroll-mt-24 overflow-hidden">
              <CardHeader
                title="Fantasy standings"
                subtitle={standings.length > 1 ? "Open a five to compare with another manager." : "Open the lineup to see each player’s contribution."}
                headingLevel={2}
                prominent
              />
              <FantasyStandings
                key={season.id}
                managers={standings.map(row => ({
                  id: row.managerId,
                  name: managerName.get(row.managerId) ?? "?",
                  avatar: managerAvatar.get(row.managerId) ?? null,
                  isViewer: viewer?.id === row.managerId,
                  rank: row.rank,
                  points: row.points,
                  picks: row.breakdown.map(pick => ({
                    ...pick,
                    name: playerName.get(pick.userId) ?? "?",
                    games: playerTotals.get(pick.userId)?.games ?? 0,
                  })),
                }))}
              />
            </Card>
          )}
          {topScorers.length > 0 ? (
            <LeaderBoard
              key={season.id}
              id="scorers"
              title="Player scores"
              rows={topScorers}
              headingLevel={2}
            />
          ) : gameCount > 0 ? (
            <EmptyState title="No linked player scores yet" description="Imported games are present, but fantasy needs complete 5v5 box scores with league players linked before points appear." />
          ) : null}
        </div>
      )}

      <ScoringGuide />
    </div>
  );
}
