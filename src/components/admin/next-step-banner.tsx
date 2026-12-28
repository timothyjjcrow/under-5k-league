import { adminHref } from "@/lib/admin-tabs";
import { capacityInfo } from "@/lib/capacity";
import { MATCH_PHASE, MATCH_STATUS } from "@/lib/constants";
import { formatLeagueTime } from "@/lib/zoned-time";
import { adminNextStep, type AdminNextStep } from "@/lib/admin-next-step";
import { cn } from "@/lib/utils";
import { projectPlayoffField } from "@/lib/playoff-field";
import { resolveChampionPresentation } from "@/lib/champion-presentation";
import { unverifiedCaptainMmrsFor } from "@/lib/captain-mmr";
import { nextRegularKickoff, regularResultsDue } from "@/lib/schedule-status";
import { buttonClasses, textLink } from "@/components/ui";
import {
  draftRosterCounts,
  draftSetupOpen,
  startDraftCheck,
} from "@/lib/draft-setup";
import type { AdminData, Season } from "@/components/admin/season-admin-data";

/**
 * The admin page's "what do I do next?" line, from the pure, tested
 * adminNextStep. Built once per render: the banner under the page title and
 * the phase card both read it.
 */
export function adminNextStepFor(
  season: Season,
  data: AdminData,
  nowMs: number,
): AdminNextStep {
  const cap = capacityInfo(season, data.players.length);
  const nextKickoff = nextRegularKickoff(data.matches, nowMs);
  const regular = data.matches.filter((m) => m.phase === "REGULAR");
  const playoff = data.matches.filter(
    (m) => m.phase === "PLAYOFF" || m.phase === "FINAL",
  );
  const championPresentation = resolveChampionPresentation(
    season,
    data.matches,
  );
  const captainIds = new Set(data.teams.map((team) => team.captainId));
  const counts = draftRosterCounts(data.teams, data.players);
  const line = data.draftLine;
  const check = draftSetupOpen(season.status, data.draft?.status)
    ? startDraftCheck({
        ...counts,
        teamSize: season.teamSize,
        poolCount: line?.poolCount ?? counts.poolCount,
        captainsNotIn: line?.captainsNotIn,
      })
    : null;
  const resultsDue = regularResultsDue(data.matches, nowMs);
  return adminNextStep({
    draftCheck: check
      ? {
          blocker: check.blocker,
          waitingCaptains:
            !counts.boughtCount &&
            counts.captainCount >= 2 &&
            (line?.poolCount ?? 0) > 0
              ? (line?.captainsNotIn ?? [])
              : [],
        }
      : undefined,
    seasonStatus: season.status,
    draftStatus: data.draft?.status ?? null,
    playerCount: data.players.length,
    minPlayers: cap.minPlayers,
    teamCount: data.teams.length,
    // Panel-only: the signup steps say how many teams the pool makes and
    // how many players offered to captain (Home repeats only the title).
    teamSize: season.teamSize,
    captainVolunteers: data.players.filter(
      (player) => player.wantsCaptain && !captainIds.has(player.userId),
    ).length,
    regularMatchCount: regular.length,
    untimedRegularCount: regular.filter(
      (m) =>
        m.status !== MATCH_STATUS.COMPLETED &&
        m.status !== MATCH_STATUS.LIVE &&
        !m.scheduledAt,
    ).length,
    pendingRegularResults: regular.filter((m) => m.status !== "COMPLETED")
      .length,
    outstandingRegularResults: resultsDue.length,
    firstDueMatchId: resultsDue[0]?.id,
    nextKickoff: nextKickoff && {
      week: nextKickoff.week,
      label: formatLeagueTime(nextKickoff.at),
    },
    pendingTiebreakerResults: data.matches.filter(
      (m) => m.phase === "TIEBREAKER" && m.status !== "COMPLETED",
    ).length,
    existingTiebreakerCount: data.matches.filter(
      (match) => match.phase === MATCH_PHASE.TIEBREAKER,
    ).length,
    unresolvedPlayoffTieCount: projectPlayoffField(
      data.teams,
      data.matches,
      season,
    ).seedingDeadHeatTeamIds.length,
    playoffMatchCount: playoff.length,
    unfinishedPlayoffCount: playoff.filter((m) => m.status !== "COMPLETED")
      .length,
    hasChampion: championPresentation.championTeamId != null,
    unlinkedDiscordCount: data.unlinkedDiscord,
    unverifiedCaptainMmrNames: unverifiedCaptainMmrsFor(season, data).map(
      (c) => c.name,
    ),
    hasLeagueTicket: !!season.dotaLeagueId,
  });
}

/**
 * THE ROADMAP, pinned under the page title. Several league transitions are
 * silent and fail quietly: the auction finishing does NOT advance the phase,
 * a schedule with no kickoff times disables auto-sync, reminders and pick'em
 * locks, and nothing else prompts "start the playoffs" or "record the final".
 * This line is the page's answer to "what do I do next?" in EVERY phase. It
 * used to sit inside the phase card, about 7,000px down a phone mid-season.
 */
export function NextStepBanner({ nextStep }: { nextStep: AdminNextStep }) {
  return (
    <section aria-label="Next step" className="space-y-2">
      <div
        className={cn(
          "flex flex-wrap items-center justify-between gap-x-5 gap-y-3 rounded-xl border bg-linear-to-r to-surface px-4 py-4",
          nextStep.tone === "action"
            ? "border-accent/30 from-accent/10"
            : nextStep.tone === "warning"
              ? "border-accent/40 from-accent/10"
              : nextStep.tone === "done"
                ? "border-success/40 from-success/10"
                : "border-info/30 from-info/10",
        )}
      >
        <div className="min-w-0 flex-1 basis-96 [overflow-wrap:anywhere]">
          <h3 className="font-display text-2xl font-semibold leading-tight text-fg">
            {nextStep.title}
          </h3>
          <p className="mt-1 max-w-[82ch] text-sm leading-relaxed text-muted">
            {nextStep.detail}
          </p>
        </div>
        {nextStep.jump ? (
          <a
            href={adminHref(nextStep.jump.href)}
            className={buttonClasses("accent", "sm", "min-h-11 max-sm:w-full")}
          >
            {nextStep.jump.label} →
          </a>
        ) : null}
      </div>
      {/* A standing condition, not this phase's step: Valve needs about 15
          days to issue a ticket, so this shows from the first signup rather
          than surfacing when week 1 is already lost. The link opens the
          collapsed league-id section on Season, which opens on the hash. */}
      {nextStep.ticketWarning ? (
        <p className="rounded-lg border-l-2 border-danger-soft bg-danger/5 px-3 py-2 text-sm text-fg">
          {nextStep.ticketWarning}{" "}
          <a
            href={adminHref("adm-league")}
            className={textLink("underline underline-offset-4")}
          >
            Set the league id →
          </a>
        </p>
      ) : null}
    </section>
  );
}
