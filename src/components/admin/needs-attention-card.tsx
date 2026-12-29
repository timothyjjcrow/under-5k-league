import {
  adminAttention,
  attentionTitle,
  matchAttention,
  outStandins,
  shortTeams,
  standinClashes,
} from "@/lib/admin-attention";
import Link from "@/components/app-link";
import { MATCH_STATUS } from "@/lib/constants";
import { unverifiedCaptainMmrsFor } from "@/lib/captain-mmr";
import { draftSetupOpen } from "@/lib/draft-setup";
import { parseFormatConfig } from "@/lib/season-format";
import {
  leagueDeliveryAttention,
  type LeagueDeliveryHealth,
} from "@/lib/league-delivery";
import { resolveChampionPresentation } from "@/lib/champion-presentation";
import {
  MATCH_ANCHOR,
  adminMatchRowId,
  matchAnchorPath,
} from "@/lib/match-anchors";
import { adminHref } from "@/lib/admin-tabs";
import type { AdminNextStep } from "@/lib/admin-next-step";
import { NextStepBanner } from "@/components/admin/next-step-banner";
import { Card, CardBody, CardHeader, textLink } from "@/components/ui";
import { EnterResult } from "@/components/admin/match-row";
import type { AdminData, Season } from "@/components/admin/season-admin-data";
import {
  draftRostersReady,
  formatBuilderAnchor,
  seasonFormatEditState,
  unlinkedRosterFor,
} from "@/components/admin/season-admin-rules";

/**
 * Every problem the admin can act on, as one list, each line linking to the
 * card that fixes it: season-wide alarms first, then the matches to review.
 * All of it is read from the database; the Discord line is the DB count of
 * unlinked players, and the membership details stream into the Discord reach
 * card. The tab bar counts the same list (admin-context.ts).
 */
export function adminAttentionList({
  season,
  data,
  delivery,
  automation,
  pendingHighlights,
}: {
  season: Season;
  data: AdminData;
  /** League post delivery: a stuck backlog or a paused webhook is a line
   *  here (leagueDeliveryAttention), linking to the Discord card. */
  delivery: LeagueDeliveryHealth | null;
  automation: string[];
  pendingHighlights: number;
}) {
  const names = new Map(data.teams.map((team) => [team.id, team.name]));
  const fixture = (match: AdminData["matches"][number]) =>
    `${names.get(match.homeTeamId ?? "") ?? "TBD"} vs ${names.get(match.awayTeamId ?? "") ?? "TBD"}`;
  const openMatches = data.matches.filter(
    (match) => match.status !== MATCH_STATUS.COMPLETED,
  );
  const openIds = new Set(openMatches.map((match) => match.id));
  const matchById = new Map(data.matches.map((match) => [match.id, match]));
  const standinName = new Map(
    data.assignments.map((booking) => [
      booking.standinUserId,
      booking.standin.name,
    ]),
  );
  // Stalled or dropped league announcements lead the list, pointing at the
  // Discord card whose delivery health says which and why.
  const deliveryItems = (delivery ? leagueDeliveryAttention(delivery) : []).map(
    (text, index) => ({ key: `delivery-${index}`, text, href: "#adm-discord" }),
  );
  // A format a newer release saved: every command that builds from it refuses.
  // While the builder renders, saving a layout replaces the value; once it
  // is locked only the newer version can build from it.
  const formatMode =
    parseFormatConfig(season.formatConfig).kind === "UNREADABLE"
      ? seasonFormatEditState(season, data).mode
      : null;
  const formatItems =
    formatMode === null
      ? []
      : [
          formatMode === "LOCKED"
            ? {
                key: "format-unreadable",
                text: "This season's format was saved by a newer version of the site, so starting playoffs and scheduling tiebreakers are refused until that version is back.",
                href: "#adm-schedule",
              }
            : {
                key: "format-unreadable",
                text: `This season's format was saved by a newer version of the site, which this version can't build from: swapping groups, starting playoffs and scheduling tiebreakers are refused. ${
                  formatMode === "BUILT"
                    ? "Regenerate schedule in the season builder replaces it."
                    : "Saving a layout in the season builder, or generating the schedule from it, replaces it."
                }`,
                // The builder: its own card until the schedule card shows.
                href: formatBuilderAnchor(season, data),
              },
        ];
  const items = [
    ...deliveryItems,
    ...formatItems,
    ...(pendingHighlights ? [{
      key: "pending-highlights",
      href: "#adm-highlights",
      text: `${pendingHighlights} Twitch ${pendingHighlights === 1 ? "clip needs" : "clips need"} review.`,
    }] : []),
    ...adminAttention({
      seasonStatus: season.status,
      draftComplete: draftRostersReady(season, data),
      automation,
      importsNeedingReview: data.importsNeedingReview,
      feedWaitingForReview: data.feedWaiting
        .filter((row) => row.status === "NEEDS_REVIEW")
        .map((row) => row.dotaMatchId),
      shortTeams: shortTeams(data.teams, season.teamSize).map(
        ({ team, missing }) => ({ name: team.name, missing }),
      ),
      standinClashes: standinClashes(data.assignments, data.matches).map(
        (clash) => ({
          standin: standinName.get(clash.standinUserId) ?? "A standin",
          first: fixture(clash.first),
          second: fixture(clash.second),
        }),
      ),
      outStandins: outStandins(data.assignments, data.outRsvps, openIds).map(
        (out) => ({
          standin: standinName.get(out.userId) ?? "A standin",
          fixture: fixture(matchById.get(out.matchId)!),
        }),
      ),
      championIssue: resolveChampionPresentation(season, data.matches).issue,
      unlinkedSignups: data.unlinkedDiscord,
      unlinkedRostered: unlinkedRosterFor(season, data)?.length ?? 0,
    }),
  ];
  const matches = matchAttention(data.matches, data.teams);
  return { items, matches };
}

/**
 * Overview's To-do card: the next step, the missing league ticket, then
 * every line of adminAttentionList and the matches to review. A line links
 * to its card on whichever tab renders it (adminHref); a card this phase
 * doesn't show (`sections` has no entry) leaves the line without a link.
 */
export function AdminAttention({
  season,
  data,
  nextStep,
  attention,
  sections,
  nowMs,
}: {
  season: Season;
  data: AdminData;
  nowMs: number;
  nextStep: AdminNextStep | null;
  attention: ReturnType<typeof adminAttentionList>;
  /** The cards this request renders, by anchor, with their link names. */
  sections: ReadonlyMap<string, string>;
}) {
  const names = new Map(data.teams.map((team) => [team.id, team.name]));
  const fixture = (match: AdminData["matches"][number]) =>
    `${names.get(match.homeTeamId ?? "") ?? "TBD"} vs ${names.get(match.awayTeamId ?? "") ?? "TBD"}`;
  const matchById = new Map(data.matches.map((match) => [match.id, match]));
  const { items, matches } = attention;
  const standinsLabel = sections.get("adm-standins");
  const setup = draftSetupOpen(season.status, data.draft?.status);
  const unverified = setup ? unverifiedCaptainMmrsFor(season, data) : [];
  const finished = data.matches.filter(
    (m) => m.status === MATCH_STATUS.COMPLETED,
  ).length;
  const line = data.draftLine;
  const metrics = setup
    ? ([
        ["Player signups", data.players.length, "adm-signups"],
        ["Captains", data.teams.length, "adm-teams"],
        ...(line
          ? [
              [
                "Roll call",
                `${line.lockedIn}/${data.players.length}`,
                "adm-roll-call",
              ],
            ]
          : []),
        ["MMR to verify", unverified.length, "adm-signups"],
      ] as const)
    : ([
        ["Teams", data.teams.length, "adm-teams"],
        ["Results in", `${finished}/${data.matches.length}`, "adm-schedule"],
        ["To review", matches.length, "adm-schedule"],
        ["Cover requests", data.standinRequests.length, "adm-standins"],
      ] as const);
  return (
    <Card id="adm-attention" className="scroll-mt-40 lg:scroll-mt-56">
      <CardHeader
        headingLevel={2}
        title={attentionTitle(season.name, items.length + matches.length)}
      />
      <CardBody className="space-y-3">
        {nextStep ? <NextStepBanner nextStep={nextStep} /> : null}
        <nav
          aria-label="Season totals"
          className="grid grid-cols-2 gap-1.5 sm:flex"
        >
          {metrics.map(
            ([label, value, id]) =>
              sections.has(String(id)) && (
                <a
                  key={label}
                  href={adminHref(String(id))}
                  className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-2 rounded-lg bg-bg/60 px-3 py-2 hover:bg-surface-2 hover:no-underline"
                >
                  <span className="text-xs font-medium text-muted">
                    {label}
                  </span>
                  <strong className="text-lg tabular-nums text-info">
                    {value}
                  </strong>
                </a>
              ),
          )}
        </nav>
        {unverified.length > 0 && (
          <details className="rounded-lg border border-line-soft px-3 text-sm">
            <summary className="cursor-pointer py-3 text-accent">
              Check captain MMR before setting budgets ({unverified.length})
            </summary>
            <p className="pb-3 text-muted [overflow-wrap:anywhere]">
              {unverified.map((c) => c.name).join(", ")}.{" "}
              <a href={adminHref("adm-signups")} className={textLink()}>
                Edit medal &amp; MMR in Signups →
              </a>
            </p>
          </details>
        )}
        {items.length > 0 ? (
          <ul className="divide-y divide-line-soft rounded-lg border border-line-soft [&_a]:inline-block [&_a]:py-1">
            {items.map((item) => {
              const label = sections.get(item.href.replace(/^#/, ""));
              return (
                <li
                  key={item.key}
                  className="px-3 py-2 text-sm leading-relaxed [overflow-wrap:anywhere]"
                >
                  {item.text}
                  {label ? (
                    <>
                      {" "}
                      <a href={adminHref(item.href)} className={textLink()}>
                        {label} →
                      </a>
                    </>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : null}
        {matches.length > 0 ? (
          <details open={matches.length <= 5}>
            <summary className="min-h-11 cursor-pointer text-sm font-medium">
              {matches.length} match{matches.length === 1 ? "" : "es"} to review
            </summary>
            {/* One ruled list, not a box per match. */}
            <ul className="divide-y divide-line-soft rounded-lg border border-line">
              {matches.map((item) => (
                <li key={item.id} className="px-3 py-2 text-sm">
                  {/* The fixture opens the match page's Admin tools, where
                      it can be fixed; its row in Schedule & results or
                      Playoffs on Matches holds the same controls. */}
                  <span className="flex flex-wrap items-baseline gap-x-3 gap-y-2">
                    <Link
                      href={matchAnchorPath(item.id, MATCH_ANCHOR.admin)}
                      className={textLink()}
                    >
                      {fixture(matchById.get(item.id)!)}
                    </Link>
                    <a
                      href={adminHref(adminMatchRowId(item.id))}
                      className={textLink("text-xs")}
                    >
                      Result controls →
                    </a>
                  </span>
                  <p className="mt-0.5 text-muted">
                    {item.reasons.join(" · ")}
                    {item.uncovered > 0 && standinsLabel ? (
                      <>
                        {" "}
                        <a
                          href={`/admin/matches#adm-match-cover-${item.id}`}
                          className={textLink("underline underline-offset-4")}
                        >
                          {standinsLabel} →
                        </a>
                      </>
                    ) : null}
                  </p>
                  <EnterResult season={season} data={data} m={matchById.get(item.id)!} nowMs={nowMs} />
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </CardBody>
    </Card>
  );
}
