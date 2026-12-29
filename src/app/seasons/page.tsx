import { LandscapeHeader } from "@/components/landscape/landscape-header";
import { WeekLinks, seasonWeeks } from "./week-links";
import { adminHref } from "@/lib/admin-tabs";
import { shareMetadata } from "@/lib/share-metadata";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import Link from "@/components/app-link";
import { prisma } from "@/lib/prisma";
import { REGISTRATION_STATUS, REGISTRATION_TYPE, SEASON_STATUS } from "@/lib/constants";
import { getSessionUser } from "@/lib/auth";
import {
  deleteSeason,
  reactivateSeasonAction,
} from "@/app/actions/admin-season";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { DangerSubmit } from "@/components/danger-submit";
import {
  Badge,
  buttonClasses,
  Card,
  CardBody,
  EmptyState,
  FoldChevron,
  LinkArrow,
  PlayerLink,
  TeamCrest,
  textLink,
} from "@/components/ui";

import {
  HISTORY_PHASE_LABEL as PHASE_LABEL,
  seasonPhaseLabel,
} from "@/lib/season-copy";
import { preseasonAction } from "./preseason";
import { titleContributors } from "./title-contributors";
import { GrandFinalLink } from "@/components/grand-final-link";
import { resolveChampionPresentation } from "@/lib/champion-presentation";
import { productionDeleteBackupRequired } from "@/lib/backup-receipt.mjs";

export const metadata = shareMetadata(
  "Seasons & champions",
  `Every ${LEAGUE_CONFIG.name} season: champions, final standings and results.`,
  "/seasons",
);

export default async function SeasonsPage() {
  const [seasons, viewer, activePlayers, weekCounts] = await Promise.all([
    prisma.season.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        teams: { select: { id: true, name: true, logoUrl: true } },
        matches: {
          where: { phase: { in: ["PLAYOFF", "FINAL"] } },
          select: {
            id: true,
            phase: true,
            bracketSlot: true,
            status: true,
            winnerTeamId: true,
            homeTeamId: true,
            awayTeamId: true,
            homeScore: true,
            awayScore: true,
            forfeit: true,
          },
        },
        draft: { select: { status: true } },
        _count: { select: { registrations: true, matches: true } },
      },
    }),
    getSessionUser(),
    // Players as Home and /players count them: ACTIVE full-player signups.
    // _count.registrations also counts withdrawn, removed and standin rows,
    // so this page said "36 signups" beside Home's "31 players signed up".
    prisma.registration.groupBy({
      by: ["seasonId"],
      where: {
        status: REGISTRATION_STATUS.ACTIVE,
        type: REGISTRATION_TYPE.PLAYER,
      },
      _count: { _all: true },
    }),
    // Group in the database so the season history never fetches every
    // regular match or imports any box scores to build the week links.
    prisma.match.groupBy({
      by: ["seasonId", "week", "status"],
      where: { phase: "REGULAR" },
      _count: { _all: true },
    }),
  ]);
  const playersIn = new Map(
    activePlayers.map((row) => [row.seasonId, row._count._all]),
  );
  const isAdmin = viewer?.role === "ADMIN";
  const activeSeason = seasons.find((season) => season.isActive) ?? null;
  const championOf = new Map(
    seasons.map((season) => [
      season.id,
      resolveChampionPresentation(season, season.matches),
    ]),
  );
  const titles = seasons.flatMap((season) => {
    const teamId = championOf.get(season.id)!.championTeamId;
    return teamId ? [{ seasonId: season.id, teamId }] : [];
  });
  const winners = await titleContributors(titles);
  const leagueYear = new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    timeZone: LEAGUE_CONFIG.timeZone,
  });
  const backupReceiptRequired = productionDeleteBackupRequired(process.env);

  return (
    <div className="space-y-8">
      <LandscapeHeader
        scene="heartwood"
        compact
        title="Seasons & champions"
        subtitle="Every season the league has run, who won it, and who played."
        action={
          titles.length ? (
            <Link href="/hall-of-fame" className={textLink("text-sm")}>
              Career leaders <LinkArrow />
            </Link>
          ) : undefined
        }
      />

      {/* Only when there is an archived season to bring back. */}
      {isAdmin && activeSeason && seasons.some((season) => !season.isActive) ? (
        <Card>
          <CardBody className="space-y-2">
            <p className="font-semibold">
              Reactivation is available from the offseason
            </p>
            <p className="text-sm text-muted">
              {activeSeason.name} is currently active. To avoid silently
              cancelling a live league, first archive it under Season handoff:
              “Archive without opening the next season” once it is complete,
              or “Need to cancel this unfinished season?” if it is not. Then
              return here to resume an archived season.
            </p>
            <Link
              href={adminHref("adm-new-season")}
              className={textLink("text-sm")}
            >
              Review season handoff →
            </Link>
          </CardBody>
        </Card>
      ) : null}

      {seasons.length === 0 ? (
        <EmptyState
          title="No seasons yet"
          action={
            <Link href="/how-it-works" className={buttonClasses("secondary", "sm")}>
              How the league works <LinkArrow />
            </Link>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:[&>:only-child]:col-span-2">
          {seasons.map((s) => {
            const presentation = championOf.get(s.id)!;
            const shortcut = preseasonAction(s, s._count.matches) ??
              (s.isActive && !s.matches.length && s._count.matches > 0
                ? { href: "/schedule", label: "Schedule" }
                : null);
            const { championTeamId } = presentation;
            // A running season has no page of its own (it opens Schedule, or
            // the pool or draft room before its fixtures), so its card links
            // there; the page takes over once the final is in.
            const current = s.isActive && s.status !== SEASON_STATUS.COMPLETE;
            const running = current && s.teams.length > 0 && s._count.matches > 0;
            const page = `/seasons/${s.id}`;
            const href = current ? shortcut?.href ?? "/schedule" : page;
            const roster = winners.get(s.id) ?? [];
            const weeks = seasonWeeks(weekCounts
              .filter(row => row.seasonId === s.id)
              .map(row => ({ week: row.week, status: row.status, count: row._count._all })));
            const latest = weeks.filter(w => w.completed === w.total).at(-1);
            const champion = championTeamId
              ? s.teams.find((team) => team.id === championTeamId)
              : null;
            return (
              <div key={s.id} className="flex h-full min-w-0 flex-col gap-2">
                <Card className="flex flex-1 flex-col overflow-hidden">
                  {s.isActive && <div className="h-1 bg-linear-to-r from-accent via-accent/40 to-transparent" />}
                  <Link
                    href={href}
                    className="group block flex-1 transition-colors hover:bg-surface-2/60 hover:no-underline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
                  >
                    <CardBody className="space-y-3 bg-linear-to-r from-surface to-surface-2/60 [overflow-wrap:anywhere]">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-display text-2xl font-bold group-hover:text-info">
                          {s.name}
                        </span>
                        {s.isActive ? (
                          <Badge tone="success">Current</Badge>
                        ) : (
                          <Badge tone="neutral">
                            {PHASE_LABEL[s.status] ?? s.status}
                          </Badge>
                        )}
                        <span className="ml-auto text-info"><LinkArrow /></span>
                      </div>
                      {champion ? (
                        <div className="flex items-center gap-2 text-sm">
                          <TeamCrest
                            name={champion.name}
                            seed={champion.id}
                            logoUrl={champion.logoUrl}
                            size={26}
                            className="rounded-lg"
                          />
                          <span>
                            🏆 <b>{champion.name}</b>
                          </span>
                        </div>
                      ) : (
                        <div className="text-sm text-muted">
                          {s.status === "COMPLETE"
                            ? "Champion state needs review"
                            : s.isActive
                              ? // Where the season is, in the header chip's
                                // words: "Signups open" is not "in progress".
                                seasonPhaseLabel(s.status, s.draft?.status)
                              : "No champion recorded"}
                        </div>
                      )}
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                        {/* A season still in signups has no teams or
                            matches yet: "0 teams · 0 matches" read as empty. */}
                        {s.teams.length > 0 ? (
                          <span>{s.teams.length} {s.teams.length === 1 ? "team" : "teams"}</span>
                        ) : null}
                        <span>
                          {playersIn.get(s.id) ?? 0} player
                          {(playersIn.get(s.id) ?? 0) === 1 ? "" : "s"}
                        </span>
                        {s._count.matches > 0 ? (
                          <span>{s._count.matches} {s._count.matches === 1 ? "match" : "matches"}</span>
                        ) : null}
                        <span>{leagueYear.format(s.createdAt)}</span>
                      </div>
                    </CardBody>
                  </Link>
                  {/* A finished season's page has its weeks. */}
                  {running && weeks.length > 0 && (
                    <div className="px-3 pb-4 pt-2 sm:px-5">
                      <div className="mb-1 flex flex-wrap items-center justify-between gap-x-2 text-sm">
                        <h2 className="font-semibold">Weekly results</h2>
                        {latest && (
                          <Link className={textLink("inline-flex min-h-11 items-center gap-1 text-xs font-medium")}
                            href={`${page}/weeks/${latest.week}`}>
                            Week {latest.week} wrap <LinkArrow />
                          </Link>
                        )}
                      </div>
                      <WeekLinks seasonId={s.id} weeks={weeks} label={`${s.name} regular season weeks`} />
                    </div>
                  )}
                  {champion && presentation.authoritativeFinalId ? (
                    <div className="px-4 pb-2 sm:px-5">
                      <GrandFinalLink
                        presentation={presentation}
                        matches={s.matches}
                        teamName={new Map(s.teams.map((team) => [team.id, team.name]))}
                      />
                    </div>
                  ) : null}
                  {champion && roster.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 pb-3 text-sm sm:px-5">
                      <p className="w-full text-xs text-muted">Played for the champions that season</p>
                      {roster.map((user) => (
                        <PlayerLink key={user.id} userId={user.id} className="font-medium [overflow-wrap:anywhere]">{user.name}</PlayerLink>
                      ))}
                    </div>
                  ) : null}
                  {s.teams.length || s.matches.length || shortcut ? (
                    <nav
                      aria-label={`${s.name} shortcuts`}
                      className="flex flex-wrap gap-x-5 border-t border-line-soft bg-surface-2/30 px-4 text-sm sm:px-5"
                    >
                      {s.teams.length && s._count.matches ? (
                        <Link href={`${href}#standings`} className={textLink("my-0 inline-flex min-h-11 items-center")}>
                          Standings
                        </Link>
                      ) : null}
                      {s.matches.length ? (
                        <Link href={current ? "/schedule#playoff-bracket" : `${page}#playoffs`} className={textLink("my-0 inline-flex min-h-11 items-center")}>
                          Playoffs
                        </Link>
                      ) : null}
                      {s.teams.length ? (
                        <Link href={current ? "/teams" : `${page}#rosters`} className={textLink("my-0 inline-flex min-h-11 items-center")}>
                          Rosters
                        </Link>
                      ) : null}
                      {shortcut ? (
                        <Link
                          href={shortcut.href}
                          className={textLink("my-0 inline-flex min-h-11 items-center")}
                        >
                          {shortcut.label}
                        </Link>
                      ) : null}
                    </nav>
                  ) : null}
                </Card>
                {isAdmin && !s.isActive ? (
                  // Open between seasons, when bringing one back is the job.
                  <details open={!activeSeason} className="group/admin rounded-lg border border-line-soft">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-3 text-sm font-medium text-muted hover:text-fg [&::-webkit-details-marker]:hidden">
                    Admin tools
                    <FoldChevron className="group-open/admin:rotate-180" />
                  </summary>
                  <div className="flex flex-col gap-2 p-3 pt-0">
                    {activeSeason ? (
                      <button
                        type="button"
                        disabled
                        className={buttonClasses("secondary", "sm")}
                      >
                        ↩ Enter offseason to reactivate
                      </button>
                    ) : (
                      <ActionForm
                        action={reactivateSeasonAction}
                        hidden={{
                          seasonId: s.id,
                          expectedTargetUpdatedAt: s.updatedAt.toISOString(),
                        }}
                      >
                        <SubmitButton
                          variant="secondary"
                          size="sm"
                          confirm={
                            s.status === "COMPLETE"
                              ? `Reactivate completed ${s.name} for corrections? This ends the offseason and makes it the current public season. It remains Complete until you deliberately use a correction or recovery control; no results or history change now.`
                              : `Resume ${s.name}? This ends the offseason and restores ${PHASE_LABEL[s.status] ?? s.status} exactly as saved. The signup, draft, and match tools allowed in that phase become active again. Nothing is deleted.${s.draft?.status === "IN_PROGRESS" || s.draft?.status === "PAUSED" ? " Its auction will remain paused until an admin resumes it." : ""}`
                          }
                        >
                          {s.status === "COMPLETE"
                            ? "↩ Reactivate for corrections"
                            : "↩ Resume season"}
                        </SubmitButton>
                      </ActionForm>
                    )}
                    {/* TYPE-TO-CONFIRM, not window.confirm. This is the only
                        truly unrecoverable action in the app — a hard cascade
                        delete of every match, game, box score, registration,
                        roster, draft price, fantasy roster and pick'em pick in
                        the season, which also silently rewrites the
                        cross-season boards (/records, /hall-of-fame, /meta,
                        career stats) because they scan all Game rows. And it
                        sat 8px from the reactivation control as a same-sized
                        sibling, behind a dialog whose OK button is focused by
                        default. One stray Enter is not an acceptable barrier
                        for that. Its own row, danger styling, and the admin
                        has to type the season's name. */}
                    <p className="rounded-lg border border-line bg-surface-2/50 px-3 py-2 text-xs text-muted">
                      The JSON download is an audit/reference archive only. It
                      cannot restore the database and does not satisfy the
                      production backup requirement.
                    </p>
                    <a
                      href={`/api/admin/season-export?seasonId=${s.id}`}
                      className={buttonClasses("secondary", "sm")}
                      download
                    >
                      ⤓ Download audit archive (JSON)
                    </a>
                    <ActionForm
                      action={deleteSeason}
                      hidden={{
                        seasonId: s.id,
                        expectedSeasonUpdatedAt: s.updatedAt.toISOString(),
                      }}
                    >
                      <DangerSubmit
                        token={s.name}
                        title={`Permanently delete ${s.name}?`}
                        consequences={[
                          `All ${s._count.matches} match(es) and every imported game, box score and MVP in them.`,
                          `All ${s._count.registrations} signup(s), every team and roster, and every draft price paid.`,
                          "Fantasy rosters and pick'em picks for this season.",
                          "Its results disappear from the all-time record book, hall of fame, hero meta and every player's career stats.",
                        ]}
                        recovery="There is no in-app undo. The JSON audit archive above is not a database backup and cannot restore the deleted rows. If you only want the season out of the way, it is already archived; leave it."
                        evidence={
                          backupReceiptRequired
                            ? {
                                name: "backupReceipt",
                                label: "Recent full-database backup receipt",
                                description:
                                  "Create a fresh full backup, verify it with BACKUP_RECEIPT_SECRET configured, and paste the emitted receipt. It expires after 24 hours and must match this production database.",
                                placeholder: "ld2l-backup-v1.…",
                              }
                            : undefined
                        }
                      >
                        🗑 Delete permanently
                      </DangerSubmit>
                    </ActionForm>
                  </div>
                  </details>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
