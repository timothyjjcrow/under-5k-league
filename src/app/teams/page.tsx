import { LandscapeHeader } from "@/components/landscape/landscape-header";
import { MATCH_LIST_ORDER, playoffTotalRounds } from "@/lib/schedule";
import { heroPortrait } from "@/lib/heroes";
import { teamHueVar } from "@/lib/team-hues";
import { teamTint } from "@/lib/team-tint";
import { roleLabels } from "@/lib/roles";
import { rosterHero, rosterMatch } from "./team-directory";
import { TeamSeries } from "./team-series";
import { FollowStar } from "@/components/follow-star";
import { CompareToggle, TeamComparison } from "./team-comparison";
import { weeklyRecords } from "./compare-data";
import { seasonPageMetadata } from "@/lib/link-preview-metadata";
import { practiceTime } from "@/lib/league-lifecycle";
import Link from "@/components/app-link";
import { getActiveSeason } from "@/lib/season";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  projectPlayoffField,
  publicDeadHeatTeamIds,
} from "@/lib/playoff-field";
import { TiedChip } from "@/components/standings-table";
import { draftRecap, draftRecapTitle } from "@/lib/draft-recap";
import { readDraftSales } from "@/lib/draft-history";
import { AuctionHistory } from "@/components/auction-history";
import { DraftRecapCard } from "@/components/draft-recap-card";
import { draftBudgetsForDisplay } from "@/lib/draft-budgets";
import { powerRankings } from "@/lib/power-rankings";
import { formByTeam } from "@/lib/team-matches";
import { RosterDirectory } from "@/components/roster-directory";
import { rosterOrder } from "@/lib/team-roster";
import { rosterAverageMmr } from "@/lib/pool-stats";
import { SeriesRecord } from "@/components/series-record";
import { SiteResult } from "@/components/tv-spoilers";
import {
  MATCH_PHASE,
  REGISTRATION_STATUS,
  REGISTRATION_TYPE,
  SEASON_STATUS,
} from "@/lib/constants";
import {
  orderByPlayoffRun,
  playoffStatuses,
  type TeamPlayoffStatus,
} from "@/lib/playoff-status";
import { seedsFromFirstRound } from "@/lib/bracket-view";
import {
  bracketSeedLabels,
  placeInTable,
  placeLabel,
  placeOrder,
  standingsSections,
} from "@/lib/season-groups";
import { cn } from "@/lib/utils";
import { resolveChampionPresentation } from "@/lib/champion-presentation";
import { getTeamJersey } from "@/lib/team-jerseys";
import { PowerRankingsCard } from "@/components/power-rankings-card";
import { ViewTabList, ViewTabPanel, ViewTabs, type ViewTab } from "@/components/view-tabs";
import {
  Avatar,
  Badge,
  Card,
  CardBody,
  EmptyState,
  FormStrip,
  LinkArrow,
  PlayerLink,
  RankBadge,
  RoleBadges,
  TeamCrest,
  buttonClasses,
  textLink,
} from "@/components/ui";

// The link preview names the page and the season.
export function generateMetadata() {
  return seasonPageMetadata("teams");
}

export default async function TeamsPage({
  searchParams,
}: {
  searchParams: Promise<{ compare?: string | string[] }>;
}) {
  const season = await getActiveSeason();
  if (!season) {
    return (
      <div className="space-y-6">
        <LandscapeHeader scene="harbor" title="Teams" />
        <EmptyState
          title="League offseason"
          description="There are no active rosters right now. Past teams, standings, and champions remain available in Seasons & champions."
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Link
                href="/seasons"
                className={buttonClasses("secondary", "sm")}
              >
                Seasons & champions
              </Link>
              <Link href="/inhouse" className={buttonClasses("accent", "sm")}>
                Play an inhouse →
              </Link>
            </div>
          }
        />
      </div>
    );
  }

  const [teams, matches, draft, viewer, anyLot] = await Promise.all([
    prisma.team.findMany({
      where: { seasonId: season.id },
      orderBy: { draftOrder: "asc" },
      include: {
        captain: { select: { name: true } },
        members: {
          include: { user: { select: { name: true, avatar: true, rankTier: true } } },
          orderBy: { price: "desc" },
        },
      },
    }),
    prisma.match.findMany({
      where: { seasonId: season.id },
      orderBy: MATCH_LIST_ORDER,
    }),
    prisma.draft.findUnique({
      where: { seasonId: season.id },
      select: { status: true, activeRunId: true, activeRun: { select: { provenance: true } } },
    }),
    getSessionUser(),
    // Whether this season's auction left anything for the Draft recap tab.
    prisma.draftLot.findFirst({ where: { run: { seasonId: season.id } }, select: { id: true } }),
  ]);

  if (teams.length === 0) {
    return (
      <div className="space-y-6">
        <LandscapeHeader scene="harbor" title="Teams" subtitle={season.name} />
        <EmptyState
          title="No teams yet"
          action={
            <Link href="/players" className={buttonClasses("secondary", "sm")}>
              Player pool <LinkArrow />
            </Link>
          }
          description={
            season.status === "SIGNUPS"
              ? "Teams appear here as league administrators designate captains during signups."
              : "Teams will appear here once captains are designated and rosters are formed."
          }
        />
      </div>
    );
  }

  const field = projectPlayoffField(teams, matches, season);
  const standings = field.standings;
  // Level teams waiting on a tiebreaker match: the standings table swaps
  // their "Tied" chip for the tiebreaker badge, so these cards drop it too.
  const tiebreakerPending = new Set(publicDeadHeatTeamIds(field, matches));
  // The cards' order: the table's, or in a group season place by place
  // across the groups (A1, B1, A2, B2…). A sort key, never a printed place.
  const rankOf = new Map(placeOrder(field).map((teamId, i) => [teamId, i + 1]));
  const rowOf = new Map(standings.map((s) => [s.teamId, s]));
  const played = matches.some(
    (m) => m.status === "COMPLETED" && m.phase === "REGULAR",
  );
  const isDraft = season.status === "DRAFT";
  // Recent W/L/D per team (matches are already ordered chronologically above).
  const forms = formByTeam(
    teams.map((t) => t.id),
    matches,
  );

  // Captains' signup MMR sets the projected (MMR-weighted) draft budgets, and
  // every member's sets the card's average MMR.
  const registrationUserIds = [
    ...new Set([
      ...teams.map((team) => team.captainId),
      ...teams.flatMap((team) => team.members.map((member) => member.userId)),
    ]),
  ];
  const regs = registrationUserIds.length
    ? await prisma.registration.findMany({
        where: { seasonId: season.id, userId: { in: registrationUserIds } },
        select: {
          userId: true,
          mmr: true,
          status: true,
          type: true,
          roles: true,
          favoriteHeroes: true,
        },
      })
    : [];
  const displayBudgets = draftBudgetsForDisplay({
    seasonIsActive: season.isActive,
    seasonStatus: season.status,
    draftStatus: draft?.status,
    baseBudget: season.draftBudget,
    budgetMmrWeight: season.budgetMmrWeight,
    teamSize: season.teamSize,
    teams,
    captainMmrs: regs.filter(
      (registration) =>
        registration.status === REGISTRATION_STATUS.ACTIVE &&
        registration.type === REGISTRATION_TYPE.PLAYER,
    ),
  });
  // Draft-night superlatives come from the auction's own receipts. A season
  // drafted before receipts were recorded has no card: today's roster prices
  // aren't the auction's (moves and refunds change them), and the full
  // "Draft night" recap returns with the next draft.
  const recap =
    draft?.activeRunId && draft.activeRun?.provenance === "COMMAND"
      ? draftRecap(
          // The receipt keeps the name a team had that night; this page calls
          // every team what it is called now.
          (await readDraftSales(prisma, draft.activeRunId)).map((sale) => ({
            ...sale,
            teamName:
              teams.find((team) => team.id === sale.teamId)?.name ??
              sale.teamName,
          })),
        )
      : null;

  const rolesByPlayer = new Map(regs.map(r => [r.userId, r.roles]));
  const championPresentation = resolveChampionPresentation(season, matches);
  const showBudget = isDraft || displayBudgets.isProjected;
  const rounds = playoffTotalRounds(matches);
  // One snapshot for every card, including both sides of the same fixture.
  // eslint-disable-next-line react-hooks/purity -- async server component
  const nowMs = Date.now();
  // Once the bracket exists, each card says where the team stands in it.
  const postseason =
    season.status === SEASON_STATUS.PLAYOFFS ||
    season.status === SEASON_STATUS.COMPLETE;
  const playoffStatus = postseason
    ? playoffStatuses(
        teams,
        matches,
        championPresentation.championTeamId,
        nowMs,
      )
    : new Map<string, TeamPlayoffStatus>();
  const seedOf = seedsFromFirstRound(
    matches.filter(
      (m) => m.phase === MATCH_PHASE.PLAYOFF || m.phase === MATCH_PHASE.FINAL,
    ),
  );
  // How the bracket names each seed: "A1", "B4" in a group season.
  const seedLabelOf = bracketSeedLabels(seedOf, teams);
  const teamName = new Map(teams.map((t) => [t.id, t.name]));
  // The signed-in player's own card gets a "Your team" tag.
  const viewerTeamId = viewer
    ? teams.find(
        (t) =>
          t.captainId === viewer.id ||
          t.members.some((m) => m.userId === viewer.id),
      )?.id
    : undefined;
  // Playoffs: teams still alive first by seed, then the deepest runs. After
  // matches start, standings order; before that, draft order.
  const teamById = new Map(teams.map((t) => [t.id, t]));
  const ordered =
    playoffStatus.size > 0
      ? orderByPlayoffRun(
          teams.map((t) => t.id),
          playoffStatus,
          seedOf,
          rankOf,
        ).map((id) => teamById.get(id)!)
      : played
        ? [...teams].sort(
            (a, b) => (rankOf.get(a.id) ?? 99) - (rankOf.get(b.id) ?? 99),
          )
        : teams;
  // Elo power rankings: only regular-season series feed the rating, so it
  // stops moving once the regular season is over.
  const power = powerRankings(
    matches.filter((m) => m.phase === "REGULAR"),
    teams.map((t) => t.id),
  );
  const powerTeams = new Map(
    teams.map((t) => [
      t.id,
      { name: t.name, logoUrl: t.logoUrl, withdrawn: t.withdrawn },
    ]),
  );
  const powerFrozen = postseason;
  const hasRecap = !!anyLot || !!recap;
  const tabs: ViewTab[] = [
    { key: "teams", label: "Teams", hash: "team-rosters" },
    ...(power.length ? [{ key: "power", label: "Power rankings", hash: "power-rankings" }] : []),
    ...(hasRecap ? [{ key: "draft", label: "Draft recap", hash: "draft-recap" }] : []),
  ];
  const canCompare = teams.length > 1 && (
    postseason || season.status === SEASON_STATUS.REGULAR_SEASON || (isDraft && draft?.status === "COMPLETE")
  );
  // Only prepare and transmit the week-by-week history on request.
  const compare = canCompare && typeof (await searchParams).compare === "string";
  const records = compare ? weeklyRecords(standingsSections(field), matches) : null;
  const featuredSeries = (team: (typeof teams)[number]) => rosterMatch(
    team.id, matches, nowMs, season.isActive && season.status !== SEASON_STATUS.COMPLETE && !team.withdrawn, rounds,
  );

  return (
    <div className="space-y-5">
      <LandscapeHeader
        scene="harbor"
        title="Teams"
        subtitle={`${season.name} · ${teams.length} teams · ${season.teamSize} players per roster`}
        action={
          <div className="flex flex-wrap items-center gap-3">
            {canCompare && !compare && <CompareToggle active={false} />}
            {practiceTime(season.status) ? (
              <Link href="/draft/practice" data-practice-entry className={textLink("inline-flex min-h-11 items-center text-sm")}>Practice auction →</Link>
            ) : null}
            {season.status === SEASON_STATUS.SIGNUPS ? (
              <Link href="/players" className={textLink("text-sm")}>
                Player pool →
              </Link>
            ) : isDraft ? (
              <Link href="/draft" className={textLink("text-sm")}>
                Draft room →
              </Link>
            ) : (
              <Link href="/schedule#standings" className={textLink("text-sm")}>
                View standings →
              </Link>
            )}
          </div>
        }
      />

      {records && (
        <TeamComparison
          viewerTeamId={viewerTeamId}
          teams={ordered.map(t => {
            const place = placeInTable(field, t.id);
            return {
              id: t.id, name: t.name, logoUrl: t.logoUrl, withdrawn: t.withdrawn,
              opponentId: featuredSeries(t)?.opponentId,
              mmr: rosterAverageMmr(t.members.map(m => m.userId), regs),
              place: !played || !place ? null : rowOf.get(t.id)?.idDecided
                ? place.groupKey ? `Tied · Group ${place.groupKey}` : "Tied"
                : placeLabel(place),
              weeks: records.get(t.id) ?? [],
            };
          })}
        />
      )}
      <ViewTabs page tabs={tabs}>
      {tabs.length > 1 ? <ViewTabList label="Teams views" /> : null}
      <ViewTabPanel tab="teams">
      <section id="team-rosters" aria-label="Team rosters" className="scroll-mt-24 space-y-3">
        <RosterDirectory
          key={season.id}
          seasonId={season.id}
          heading={<h2 className="sr-only">Rosters</h2>}
          orderLabel={playoffStatus.size ? "Playoff run" : played ? "Standings" : "Draft order"}
          className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3"
          rosters={ordered.map((t) => {
            // Its place in its own table: its group's in a group season.
            const place = placeInTable(field, t.id);
            const seed = playoffStatus.size > 0 ? seedOf.get(t.id) : undefined;
            const status = playoffStatus.get(t.id);
            const row = played ? rowOf.get(t.id) : undefined;
            const isChampion = championPresentation.championTeamId === t.id;
            const budget = displayBudgets.byTeam.get(t.id) ?? t.budget;
            const form = forms.get(t.id) ?? [];
            const members = rosterOrder(t.members);
            const ids = members.map((m) => m.userId);
            const avgMmr = rosterAverageMmr(ids, regs);
            const hero = rosterHero(ids, regs);
            const short = members.length < season.teamSize;
            const showCaptain = !members.some((m) => m.isCaptain);
            const captainRoles = showBudget && members.length === 1 && members[0].isCaptain
              ? roleLabels(regs.find((r) => r.userId === t.captainId)?.roles)
              : [];
            const jersey = getTeamJersey({
              id: t.id,
              roster: t.members.map((m) => m.user),
            });
            const wideCaptain = !jersey && members.length % 2 === 1;
            const fixture = status ? null : featuredSeries(t);
            const playing = status?.kind === "playing" ? status : null;
            const card = (
              <Card
                key={t.id}
                className={cn(
                  "flex min-w-0 flex-col overflow-hidden transition-colors focus-within:border-info/60",
                  "group-data-[view=list]/directory:lg:flex-row group-data-[view=list]/directory:lg:flex-wrap",
                  "has-[.team-champion]:border-accent/60 has-[.team-champion]:ring-1 has-[.team-champion]:ring-accent/30",
                  t.id === viewerTeamId && "border-info/60",
                )}
              >
                <div className="relative flex min-w-0 items-center overflow-hidden bg-surface group-data-[view=list]/directory:lg:flex-1">
                  <span aria-hidden className="pointer-events-none absolute inset-0" {...teamTint(t.id)} />
                  <span
                    aria-hidden
                    data-team-hue={t.id}
                    className="pointer-events-none absolute inset-x-0 top-0 h-0.5"
                    style={{ backgroundColor: `hsl(${teamHueVar(t.id)} 62% 54%)` }}
                  />
                  {hero ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      alt=""
                      src={heroPortrait(hero)}
                      loading="lazy"
                      decoding="async"
                      className="profile-hero-bg pointer-events-none absolute inset-y-0 right-0 h-full w-[58%] object-cover opacity-40"
                    />
                  ) : (
                    <span aria-hidden className="hero-grid pointer-events-none absolute inset-0 opacity-50" />
                  )}
                  <Link
                    href={`/teams/${t.id}`}
                    aria-labelledby={`team-title-${t.id}`}
                    data-page-jump={t.name}
                    aria-describedby={`team-place-${t.id}${showBudget || row ? ` team-tally-${t.id}` : ""}`}
                    className="group relative flex min-w-0 flex-1 items-center gap-2.5 py-3 pl-3.5 focus-visible:-outline-offset-2 roster-list:py-2"
                  >
                    <TeamCrest
                      name={t.name}
                      seed={t.id}
                      logoUrl={t.logoUrl}
                      size={48}
                      imageFit="cover"
                      fluid
                      className="size-12 text-xl roster-list:size-10 roster-list:text-base"
                    />
                    <div className="min-w-0 flex-1">
                      <h3
                        id={`team-title-${t.id}`}
                        className="font-display text-[1.375rem] font-semibold leading-tight group-hover:text-info [overflow-wrap:anywhere] roster-list:text-lg"
                      >
                        {t.name}
                        {isChampion ? <SiteResult><span className="team-champion" role="img" aria-label="Champion"> 🏆</span></SiteResult> : null}
                      </h3>
                      <div id={`team-place-${t.id}`} className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium">
                        <SiteResult fallback={place?.groupKey ? <span>Group {place.groupKey}</span> : null}>
                          {seed ? (
                            <span>Seed {seedLabelOf.get(t.id) ?? seed}</span>
                          ) : row && place ? (
                            <span>{place.groupKey ? placeLabel(place) : `Rank ${place.place}`}</span>
                          ) : place?.groupKey ? (
                            <span>Group {place.groupKey}</span>
                          ) : null}
                          {row?.idDecided &&
                          !seed &&
                          !(tiebreakerPending.has(t.id) && !t.withdrawn) ? (
                            <TiedChip className="font-medium" />
                          ) : null}
                        </SiteResult>
                        {!row || short ? (
                          <span className="inline-flex flex-wrap items-center gap-1.5 tabular-nums">
                            <span>{members.length}/{season.teamSize} players</span>
                            {!row && season.teamSize <= 8 ? (
                              <span aria-hidden className="flex gap-0.5">
                                {Array.from({ length: season.teamSize }, (_, i) => (
                                  <span key={i} className={cn("h-1.5 w-2 rounded-sm", i < members.length ? "bg-info" : "bg-muted/35")} />
                                ))}
                              </span>
                            ) : null}
                          </span>
                        ) : null}
                        {t.id === viewerTeamId ? (
                          <span className="rounded bg-surface-3 px-1.5 py-0.5">Your team</span>
                        ) : null}
                        {t.withdrawn ? (
                          <Badge
                            tone="danger"
                            title="Remaining fixtures were forfeited; this team is excluded from playoff seeding"
                          >
                            Withdrawn
                          </Badge>
                        ) : null}
                        {row ? <SiteResult>
                          <span className="font-semibold">
                            {seed ? <span className="font-normal text-muted">Regular season </span> : null}
                            <SeriesRecord record={row} />
                          </span>
                        </SiteResult> : null}
                        {form.length ? <SiteResult>
                          <span className="inline-flex items-center" title="Recent series, newest first">
                            <FormStrip form={form} size={4} />
                          </span>
                        </SiteResult> : null}
                        {avgMmr > 0 ? (
                          <span className="font-normal text-muted">
                            <span className="font-semibold tabular-nums text-fg">{avgMmr}</span> avg MMR
                          </span>
                        ) : null}
                        {captainRoles.length ? (
                          <span className="font-normal text-muted">
                            Captain plays <span className="text-fg">{captainRoles.join(", ")}</span>
                          </span>
                        ) : null}
                      </div>
                    </div>
                    {showBudget || row ? (
                      <div
                        id={`team-tally-${t.id}`}
                        className="shrink-0 text-right"
                        title={showBudget ? (displayBudgets.isProjected
                          ? "Projected starting budget, finalized when the auction starts"
                          : "Remaining auction budget") : "Regular season points"}
                      >
                        <span className="font-display text-2xl font-semibold leading-none tabular-nums text-accent">
                          {showBudget ? `$${budget}` : <SiteResult>{row?.points}</SiteResult>}
                        </span>
                        <span className="mt-0.5 block text-xs font-medium">
                          {showBudget
                            ? displayBudgets.isProjected ? "projected" : "left"
                            : <SiteResult>{row?.points === 1 ? "pt" : "pts"}</SiteResult>}
                        </span>
                      </div>
                    ) : null}
                  </Link>
                  {!t.withdrawn && <FollowStar kind="teams" id={t.id} name={t.name} />}
                </div>
                {/* The list shows no player links, so it names the five. */}
                {members.length ? (
                  <p className="hidden px-3.5 pb-2.5 pt-1.5 text-xs leading-relaxed text-muted [overflow-wrap:anywhere] roster-bare:block group-data-[view=list]/directory:lg:order-last group-data-[view=list]/directory:lg:w-full">
                    {members.map((m) => m.user.name).join(" · ")}
                  </p>
                ) : null}
                <CardBody className="p-3 roster-bare:hidden group-data-[view=list]/directory:lg:order-last group-data-[view=list]/directory:lg:w-full">
                  {/* Custom padding must reset PlayerLink's TAP_SAFE outdent so
                      wrapped roster links never overlap another tap target. */}
                  {showCaptain ? (
                    <p className="mb-2 text-sm text-muted [overflow-wrap:anywhere]">
                      Captain{" "}
                      <PlayerLink userId={t.captainId}>{t.captain.name}</PlayerLink>
                    </p>
                  ) : null}
                  {t.members.length === 0 ? (
                    <p className="text-sm text-muted">No players yet.</p>
                  ) : null}
                  <div className="flex flex-wrap gap-1.5">
                    {members.map((m) => (
                      <PlayerLink
                        key={m.id}
                        userId={m.userId}
                        className={cn(
                          "my-0 flex min-h-9 max-w-full min-w-6 grow items-center gap-1.5 rounded-lg border border-line-soft bg-surface-2/40 py-1 pl-1 pr-2 text-[13px] leading-tight hover:border-muted/60 hover:no-underline",
                          // Keep room for names beside the avatar, captain badge and medal.
                          "max-[28rem]:basis-full max-[28rem]:min-h-11 max-[28rem]:flex-wrap",
                          "group-data-[view=roles]/directory:basis-full group-data-[view=roles]/directory:min-h-11",
                          // Preserve long Steam names without a five-line chip.
                          (wideCaptain && m.isCaptain) || m.user.name.length > 20
                            ? "basis-full"
                            : "basis-[calc(50%_-_0.25rem)]",
                        )}
                      >
                        <Avatar
                          name={m.user.name}
                          src={m.user.avatar}
                          size={24}
                        />
                        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                          {m.user.name}
                        </span>
                        {m.isCaptain ? (
                          <Badge
                            tone="accent"
                            className="px-1.5 py-0"
                            title="Captain"
                          >
                            <span aria-hidden className="group-data-[view=roles]/directory:hidden">{wideCaptain ? "Captain" : "C"}</span>
                            <span aria-hidden className="hidden group-data-[view=roles]/directory:inline">C</span>
                            <span className="sr-only">Captain</span>
                          </Badge>
                        ) : null}
                        <RankBadge rankTier={m.user.rankTier} className="group-data-[view=roles]/directory:hidden" />
                        <span className="hidden w-28 shrink-0 group-data-[view=roles]/directory:block max-[28rem]:order-last max-[28rem]:w-full">
                          {rolesByPlayer.get(m.userId) ? (
                            <RoleBadges columns labelled roles={rolesByPlayer.get(m.userId)} className="grid grid-cols-5 gap-1" pillClassName="min-w-0 px-0" />
                          ) : (
                            <span className="text-xs text-muted">No roles listed</span>
                          )}
                        </span>
                        {isDraft && !m.isCaptain ? (
                          <span className="tabular-nums text-muted">
                            ${m.price}
                          </span>
                        ) : null}
                      </PlayerLink>
                    ))}
                    {jersey ? (
                      <Link
                        href={`/teams/${t.id}#team-jersey`}
                        className={textLink("my-0 inline-flex min-h-9 grow basis-[calc(50%_-_0.25rem)] items-center justify-center gap-1.5 rounded-lg bg-info/5 py-0 text-xs")}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={jersey.frontImage} alt="" width={28} height={28} loading="lazy" decoding="async" />
                        Team jerseys
                        <span className="sr-only"> for {t.name}</span>
                        <LinkArrow />
                      </Link>
                    ) : null}
                  </div>
                </CardBody>
                <TeamSeries status={status} names={teamName} fixture={fixture} teams={teamById} />
              </Card>
            );
            return {
              teamId: t.id,
              hasRoles: ids.some(id => !!rolesByPlayer.get(id)),
              group: place?.groupKey,
              mmr: avgMmr,
              budget: showBudget ? budget : undefined,
              live: playing?.when === "live" || fixture?.state === "Live now",
              kickoff: (playing?.when === "upcoming" ? playing.scheduledAt : fixture?.kickoff)?.getTime(),
              names: [
                t.name,
                ...(showCaptain ? [t.captain.name] : []),
                ...t.members.map((m) => m.user.name),
              ],
              card,
            };
          })}
        />
      </section>
      </ViewTabPanel>

      {power.length ? (
        <ViewTabPanel tab="power">
          <PowerRankingsCard rows={power} teams={powerTeams} frozen={powerFrozen} />
        </ViewTabPanel>
      ) : null}

      {hasRecap ? (
        <ViewTabPanel tab="draft" className="space-y-5">
          {/* The finished draft room renders the same card. */}
          {recap ? (
            <DraftRecapCard
              recap={recap}
              title={draftRecapTitle(draft?.status)}
            />
          ) : null}
          <AuctionHistory seasonId={season.id} />
        </ViewTabPanel>
      ) : null}
      </ViewTabs>
    </div>
  );
}
