import type { ReactNode } from "react";
import Link from "@/components/app-link";
import { MATCH_STATUS } from "@/lib/constants";
import { matchCorrectionContext, matchResultsOpen } from "@/lib/league-lifecycle";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { matchRoundLabel, playoffTotalRounds } from "@/lib/schedule";
import { adminMatchRowId } from "@/lib/match-anchors";
import { MatchResultRow } from "@/components/admin-match-tools";
import { LocalTime } from "@/components/local-time";
import { Badge, FoldChevron, textLink } from "@/components/ui";
import type { AdminData, Season } from "@/components/admin/season-admin-data";

type AdminMatch = AdminData["matches"][number];
/** A match's standin controls and whether they need the admin (adminCover). */
export type MatchCover = { block: (m: AdminMatch) => ReactNode; problemIds: ReadonlySet<string> };

/** A result can be entered now: from kickoff, or while the series is live. */
export function resultDue(m: AdminMatch, seasonStatus: string, nowMs: number) {
  return m.status !== MATCH_STATUS.COMPLETED && matchResultsOpen(seasonStatus, m.phase) &&
    (m.status === MATCH_STATUS.LIVE || (!!m.scheduledAt && m.scheduledAt.getTime() <= nowMs));
}

type RowProps = { season: Season; data: AdminData; m: AdminMatch; nowMs: number };

/**
 * One match on one line, "Home vs Away · how it stands", with everything an
 * admin can do to it behind the line: its result and imported games, its
 * kickoff and its standins. The row keeps its own id inside, so every link to
 * it (RevealHashTarget) opens the fold.
 *
 * One element whatever the state: a row that swapped wrappers as its result
 * saved would remount its form. `open` is left to the reader for the same
 * reason, so a saved result leaves the row as they had it.
 */
export function AdminMatchRow({ season, data, m, nowMs, label, laterRoundNote, importHelpId, cover, anchorId }: RowProps & {
  /** A second address for this row. Inside the fold like the first, so a link to it opens the row. */
  anchorId?: string;
  label: ReactNode;
  laterRoundNote?: "full" | "short" | "none";
  importHelpId?: string;
  cover?: MatchCover | null;
}) {
  const name = (id: string) => data.teams.find((t) => t.id === id)?.name ?? "?";
  const live = m.status === MATCH_STATUS.LIVE;
  const final = m.status === MATCH_STATUS.COMPLETED;
  const block = cover?.block(m);
  return (
    <details data-admin-match={m.id} className="group/row rounded-lg border border-line">
      <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-2 text-sm hover:bg-surface-2 [&::-webkit-details-marker]:hidden">
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="min-w-0 font-medium [overflow-wrap:anywhere]">
            {`${name(m.homeTeamId)} vs ${name(m.awayTeamId)}`}
          </span>
          {final || live ? (
            <strong className="tabular-nums">{m.homeScore}–{m.awayScore}</strong>
          ) : m.scheduledAt ? (
            <span className="text-xs text-muted">
              <LocalTime ts={m.scheduledAt.getTime()} variant="full" initial={formatLeagueMatchTime(m.scheduledAt, "full")} />
            </span>
          ) : null}
          {final ? <span className="text-xs text-muted">{m.forfeit ? "Final · forfeit" : "Final"}</span>
            : live ? <Badge tone="accent">Live</Badge>
              : !m.scheduledAt ? <Badge tone="accent">No time set</Badge>
                : resultDue(m, season.status, nowMs) ? <Badge tone="accent">Result due</Badge> : null}
          {cover?.problemIds.has(m.id) ? <Badge tone="danger">Cover needed</Badge> : null}
        </span>
        <FoldChevron className="shrink-0 text-muted group-open/row:rotate-180" />
      </summary>
      <div id={anchorId} className="scroll-mt-40 space-y-2 px-2 pb-2 lg:scroll-mt-56">
        <MatchControls season={season} data={data} m={m} nowMs={nowMs} id={adminMatchRowId(m.id)}
          label={label} laterRoundNote={laterRoundNote} importHelpId={importHelpId} />
        {block}
      </div>
    </details>
  );
}

/** The result, import and kickoff controls of one match, from the page's data. */
export function MatchControls({ season, data, m, nowMs, ...rest }: RowProps & {
  id?: string;
  label: ReactNode;
  laterRoundNote?: "full" | "short" | "none";
  importHelpId?: string;
}) {
  return (
    <MatchResultRow
      m={m}
      teams={data.teams}
      expectedActiveSeasonId={season.id}
      seasonStatus={season.status}
      leagueId={season.dotaLeagueId}
      nowMs={nowMs}
      draftStatus={data.draft?.status ?? null}
      championTeamId={season.championTeamId}
      {...matchCorrectionContext(m, data.matches)}
      {...rest}
    />
  );
}

/** Overview's way to enter a missing result without leaving the page. */
export function EnterResult(props: RowProps) {
  const { m, data, season, nowMs } = props;
  if (!resultDue(m, season.status, nowMs)) return null;
  return (
    <details className="group/row">
      <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 text-sm font-medium text-accent [&::-webkit-details-marker]:hidden">
        Enter the result
        <FoldChevron className="group-open/row:rotate-180" />
      </summary>
      <MatchControls {...props} laterRoundNote="full" label={
        <Link href={`/matches/${m.id}`} className={textLink("shrink-0 text-xs")}>
          {matchRoundLabel(m, playoffTotalRounds(data.matches))}
        </Link>
      } />
    </details>
  );
}
