import { LandscapeHeader } from "@/components/landscape/landscape-header";
import { seasonPageMetadata } from "@/lib/link-preview-metadata";
import { SteamSignInButton, SteamSignInNote } from "@/components/steam-sign-in";
import styles from "./directory.module.css";
import { practiceTime } from "@/lib/league-lifecycle";
import Link from "@/components/app-link";
import { Suspense } from "react";
import { hasText } from "@/lib/utils";
import { getActiveSeason } from "@/lib/season";
import { getSeasonDraftStatus, getViewerRegistration } from "@/lib/queries";
import { getSessionUser } from "@/lib/auth";
import { getPublicLeagueContent } from "@/lib/public-navigation";
import { getCompareDirectory } from "@/lib/cached-queries";
import { prisma } from "@/lib/prisma";
import { loadEliminatedTeamIds } from "@/lib/standin-elimination";
import { effectiveDotaAccountId } from "@/lib/dota-account";
import { PlayerPool, type PoolDraftInfo } from "@/components/player-pool";
import { averageMmr } from "@/lib/pool-stats";
import { loadInhouseLadder } from "@/lib/inhouse-ladder";
import { loadPoolLastSeasons } from "@/lib/pool-history";
import {
  buildPoolInhouseInfo,
  type PoolScout,
  type PoolScoutInfo,
} from "@/lib/player-pool";
import { poolPubRecord } from "@/lib/pub-stats";
import { REGISTRATION_STATUS } from "@/lib/constants";
import {
  playerDirectoryPresentation,
  poolSubtitle,
} from "@/lib/player-directory-lifecycle";
import {
  canViewLeagueContact,
  canViewLeagueDirectoryContact,
} from "@/lib/visibility";
import {
  EmptyState,
  LinkArrow,
  Skeleton,
  buttonClasses,
  textLink,
} from "@/components/ui";

// The link preview names the page and the season.
export function generateMetadata() {
  return seasonPageMetadata("players");
}

export default async function PlayersPage() {
  // Compare players fills from imported games; before the league's first one
  // it would only open onto "No player careers yet".
  const [season, { hasGames }, viewer] = await Promise.all([
    getActiveSeason(),
    getPublicLeagueContent(null),
    getSessionUser(),
  ]);
  if (!season) {
    return (
      <div className="space-y-6">
        <LandscapeHeader scene="ridge" compact title="Players" />
        <EmptyState
          title="League offseason"
          description="There is no active player pool right now. Browse past rosters and careers, compare league players, or join an inhouse while the next season is organized."
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Link href="/seasons" className={buttonClasses("secondary", "sm")}>
                Seasons & champions
              </Link>
              {hasGames ? (
                <Link
                  href="/players/compare"
                  className={buttonClasses("secondary", "sm")}
                >
                  Compare players
                </Link>
              ) : null}
              <Link href="/inhouse" className={buttonClasses("accent", "sm")}>
                Play an inhouse <LinkArrow />
              </Link>
            </div>
          }
        />
      </div>
    );
  }

  const [registrations, teams, viewerReg, draftStatus, ladder, careers, eliminated] =
    await Promise.all([
      prisma.registration.findMany({
        where: { seasonId: season.id, status: "ACTIVE" },
        select: {
          type: true, userId: true, mmr: true, roles: true, createdAt: true,
          wantsCaptain: true, favoriteHeroes: true, captainNote: true, statement: true,
          user: {
            select: {
              name: true, avatar: true, rankTier: true,
              steamId: true, legacyDotaAccountId: true, dotaAccountIdV2: true,
              discordName: true, discordId: true, pubStats: true, pubStatsAt: true,
            },
          },
        },
        orderBy: { mmr: "desc" },
      }),
      prisma.team.findMany({
        where: { seasonId: season.id },
        orderBy: { draftOrder: "asc" },
        select: {
          id: true,
          name: true,
          logoUrl: true,
          captain: { select: { name: true } },
          members: {
            select: { userId: true, price: true, isCaptain: true, playoffStandin: true },
          },
        },
      }),
      viewer ? getViewerRegistration(season.id, viewer.id) : null,
      season.status === "DRAFT" || season.status === "SIGNUPS"
        ? getSeasonDraftStatus(season.id)
        : null,
      // Full-history inhouse ladder — memoised in-process (60s TTL), so this is
      // one indexed scan per cold minute, not per view.
      loadInhouseLadder(),
      // Use the exact same public, attributed careers as the comparison picker.
      hasGames ? getCompareDirectory() : null,
      loadEliminatedTeamIds(prisma, season),
    ]);

  const players = registrations.filter((r) => r.type === "PLAYER");
  const standins = registrations.filter((r) => r.type === "STANDIN");
  const directory = playerDirectoryPresentation(
    season.status,
    draftStatus,
    standins.length > 0,
  );
  const draftedUserIds = new Set(
    teams.flatMap((t) => t.members.map((m) => m.userId)),
  );
  // Who drafted each rostered player, so the pool list can chip the team
  // (captains have no draft price → null suppresses the "$0").
  const draftInfo: PoolDraftInfo = {};
  const playoffOptIns = new Map<string, boolean>();
  for (const t of teams) {
    for (const m of t.members) {
      if (eliminated.has(t.id)) playoffOptIns.set(m.userId, m.playoffStandin);
      draftInfo[m.userId] = {
        teamId: t.id,
        teamName: t.name,
        teamLogoUrl: t.logoUrl,
        price: m.isCaptain ? null : m.price,
        captain: m.isCaptain,
      };
    }
  }
  // During SIGNUPS this is where shared links land — offer a join affordance
  // unless the viewer already holds an ACTIVE registration (/me covers login).
  const canSignUp =
    season.status === "SIGNUPS" &&
    viewerReg?.status !== REGISTRATION_STATUS.ACTIVE &&
    viewerReg?.status !== REGISTRATION_STATUS.REMOVED;
  const signupRemoved =
    viewerReg?.status === REGISTRATION_STATUS.REMOVED;
  const viewerHasActiveRegistration =
    viewerReg?.status === REGISTRATION_STATUS.ACTIVE;
  const viewerCanViewLeagueDirectory = canViewLeagueDirectoryContact(
    viewer,
    viewerHasActiveRegistration,
  );
  const viewerOptIn = viewerHasActiveRegistration
    ? playoffOptIns.get(viewerReg.userId)
    : undefined;
  // Keep a volunteer's one full-player row, with its team and scouting data.
  const poolRegistrations = [...players, ...standins];
  const standinIds = poolRegistrations
    .filter((p) => p.type === "STANDIN" || playoffOptIns.get(p.userId))
    .map((p) => p.userId);
  const poolPlayers = poolRegistrations.map((p) => ({
    userId: p.userId,
    name: p.user.name,
    avatar: p.user.avatar,
    mmr: p.mmr,
    rankTier: p.user.rankTier,
    roles: p.roles,
    favoriteHeroes: p.favoriteHeroes,
    captainNote: p.captainNote,
    wantsCaptain: p.wantsCaptain,
    drafted: draftedUserIds.has(p.userId),
    accountId: effectiveDotaAccountId(p.user),
    // Contact info is for league members, not the public internet.
    discordName: canViewLeagueContact(
      viewer,
      p.userId,
      viewerHasActiveRegistration,
    )
      ? p.user.discordName
      : "",
    discordVerified:
      canViewLeagueContact(
        viewer,
        p.userId,
        viewerHasActiveRegistration,
      ) && !!p.user.discordId,
  }));
  // For "Sort: Newest signups".
  const signedUpAt = Object.fromEntries(
    poolRegistrations.map((p) => [p.userId, p.createdAt.getTime()]),
  );

  // Scouting extras, one parallel record per pool player (the PoolDraftInfo
  // precedent — PoolPlayer stays frozen). Everything is data-presence gated:
  // an empty league ships an empty map and the pool renders as before.
  // eslint-disable-next-line react-hooks/purity -- async server component
  const nowMs = Date.now();
  const poolUserIds = poolRegistrations.map((p) => p.userId);
  const careerIds = new Set(careers?.participantIds);
  const inhouseInfo = buildPoolInhouseInfo(ladder, poolUserIds);
  // Returning players' last league season (team, series record, price,
  // title). One small query and nothing else until an earlier season exists.
  const lastSeasons = await loadPoolLastSeasons(season, poolUserIds);
  const scout: PoolScoutInfo = {};
  for (const p of poolRegistrations) {
    const entry: PoolScout = {};
    if (lastSeasons[p.userId]) entry.lastSeason = lastSeasons[p.userId];
    if (inhouseInfo[p.userId]) entry.inhouse = inhouseInfo[p.userId];
    const pub = poolPubRecord(p.user.pubStats, p.user.pubStatsAt);
    if (pub) entry.pub = pub;
    // An older signup's goals ride along only when they add something to
    // the captain note the row already carries (payload trimming); the row
    // shows the two joined (about-you.ts).
    if (
      hasText(p.statement) &&
      p.statement.trim() !== p.captainNote.trim()
    ) {
      entry.statement = p.statement;
    }
    if (entry.lastSeason || entry.inhouse || entry.pub || entry.statement) {
      scout[p.userId] = entry;
    }
  }

  const showSteamJoin = !signupRemoved && canSignUp && !viewer;
  return (
    <div className={styles.directory}>
      <LandscapeHeader
        scene="ridge"
        compact
        title="Players"
        subtitle={poolSubtitle({
          seasonName: season.name,
          players: players.length,
          standins: standinIds.length,
          playoffVolunteers: standinIds.length - standins.length,
          averageMmr: averageMmr(players),
        })}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {practiceTime(season.status) ? (
              <Link href="/draft/practice" data-practice-entry className={textLink("inline-flex min-h-11 items-center text-sm")}>Practice auction →</Link>
            ) : null}
            {signupRemoved ? (
              <Link href="/me" className={buttonClasses("secondary", "sm", "h-auto min-h-10 text-center")}>
                Signup removed — see details
              </Link>
            ) : showSteamJoin ? (
              <SteamSignInButton next="/me" size="sm" className="max-sm:text-[13px]">
                Sign in with Steam to join
              </SteamSignInButton>
            ) : canSignUp ? (
              <Link href="/me" className={buttonClasses("primary", "sm")}>
                Join the season <LinkArrow />
              </Link>
            ) : null}
            {viewerOptIn !== undefined ? (
              <Link href="/me#playoff-standins" className={buttonClasses("secondary", "sm", "min-h-10")}>
                {viewerOptIn ? "Manage standin availability" : "Join the standin pool"} <LinkArrow />
              </Link>
            ) : null}
            {hasGames ? (
              <Link href="/players/compare" className={buttonClasses("secondary", "sm", "min-h-10 gap-2")}>
                <svg aria-hidden viewBox="0 0 20 20" className="size-4 text-accent" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 6h14l-4-4M17 14H3l4 4" />
                </svg>
                Compare players
              </Link>
            ) : null}
            {showSteamJoin ? (
              <SteamSignInNote className="basis-full leading-snug" />
            ) : null}
          </div>
        }
      />

      {/* The pool is the page: this page is named Players, and post-draft
          "who is still available" is the question that brings a captain
          here. Rosters are /teams' job — each row already chips its team. */}
      {poolRegistrations.length === 0 ? (
        <EmptyState
          title="No players yet"
          description={directory.emptyDescription}
        />
      ) : (
        // Suspense: PlayerPool seeds its filters from useSearchParams, which
        // Next requires a boundary around.
        <Suspense
          fallback={<Skeleton className="h-96 w-full rounded-[var(--radius)]" />}
        >
          <PlayerPool
            key={season.id}
            seasonId={season.id}
            players={poolPlayers}
            comparableIds={poolUserIds.filter((id) => careerIds.has(id))}
            standinIds={standinIds}
            showDraftStatus={directory.showDraftStatus}
            captainSelectionOpen={directory.captainSelectionOpen}
            draftInfo={draftInfo}
            scout={scout}
            now={nowMs}
            showContact={viewerCanViewLeagueDirectory}
            signedUpAt={signedUpAt}
            listTitle={directory.poolTitle}
          />
        </Suspense>
      )}

      {/* One line instead of a second copy of every roster. During captain
          selection it names who has been picked so far (they also wear the
          Captain badge in the pool). */}
      {teams.length > 0 ? (
        <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm text-muted">
          {directory.captainSelectionOpen ? (
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {teams.length === 1 ? "Captain so far: " : "Captains so far: "}
              <span className="text-fg">
                {teams.map((t) => t.captain.name).join(", ")}
              </span>
            </span>
          ) : null}
          <Link href="/teams" className={textLink()}>
            See team rosters →
          </Link>
        </p>
      ) : null}
    </div>
  );
}
