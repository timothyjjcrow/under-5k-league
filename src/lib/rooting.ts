import { MATCH_PHASE, MATCH_STATUS, SEASON_STATUS } from "./constants";
import { bracketShapeProblem, projectPlayoffField } from "./playoff-field";
import { NORMAL_FORECAST_CAP, standingOutlooks, type ScenarioOutlook } from "./scenario-outlook";
import { parseFormatConfig } from "./season-format";
import { projectedResult, scoreOptions, type SimInput, type SimMatch, type SimScore } from "./simulator";
import { computeStandings, seriesScoreError } from "./standings";

type Counts = Omit<ScenarioOutlook, "qualificationTies">;
export type RootingOption = {
  score: SimScore;
  recommended: boolean;
  /** Counts across finishes of every other series, including the focus team's. */
  outlook: Counts | null;
  /** Points and focus rank if only this one series finished now. */
  homePoints: number;
  awayPoints: number;
  bestRank: number;
  worstRank: number;
};
export type RootingSeries = {
  match: SimMatch;
  impact: "qualification" | "seeding" | "none" | "table";
  options: RootingOption[];
};
export type RootingGuide = {
  mode: "exact" | "table" | "unavailable";
  reason: string | null;
  focus: string;
  cut: number;
  groupKey: string | null;
  total: number | null;
  series: RootingSeries[];
};

function count(into: Counts, leaf: Counts) {
  into.total++;
  into.qualified += leaf.qualified;
  into.qualificationTiebreaker += leaf.qualificationTiebreaker;
  into.eliminated += leaf.eliminated;
  into.seedingTiebreaker += leaf.seedingTiebreaker;
  into.bestRank = Math.min(into.bestRank, leaf.bestRank);
  into.worstRank = Math.max(into.worstRank, leaf.worstRank);
}

/**
 * Each result varies at its own stride. A block of k * stride finishes holds
 * the later results fixed. Taking the same offset in each of its k slices
 * fixes the earlier results too. Compare every score against all alternatives
 * in that exact context. Aggregate counts alone cannot establish a preference.
 */
function compare(series: RootingSeries, stride: number, leaves: Counts[]) {
  const { options } = series;
  const block = stride * options.length;
  for (const option of options) {
    option.recommended = true;
    option.outlook = { total: 0, qualified: 0, qualificationTiebreaker: 0, eliminated: 0,
      seedingTiebreaker: 0, bestRank: Infinity, worstRank: 0 };
  }
  for (let start = 0; start < leaves.length; start += block) {
    for (let offset = start; offset < start + stride; offset++) {
      const paired = options.map((_, i) => leaves[offset + i * stride]);
      for (const [i, leaf] of paired.entries()) {
        const option = options[i];
        count(option.outlook!, leaf);
        for (const other of paired) {
          // Outright spot > tiebreaker for a spot > out. Compare seeding
          // only within the field, and protect both ends of a tied range.
          if (leaf.qualified - leaf.eliminated < other.qualified - other.eliminated) {
            series.impact = "qualification";
            option.recommended = false;
          } else if (leaf.qualified && other.qualified &&
            (leaf.bestRank > other.bestRank || leaf.worstRank > other.worstRank)) {
            if (series.impact === "none") series.impact = "seeding";
            option.recommended = false;
          }
        }
      }
    }
  }
  // With no strict improvement anywhere, every score is equivalent.
  if (series.impact === "none") for (const option of options) option.recommended = false;
}

/** Normal played-out regular series only. Pass projected simulator matches to
 * condition the very same comparison on a fan's selected results. */
function computeGuide(input: SimInput, focus: string): RootingGuide {
  const { teams, matches, season } = input;
  const team = teams.find((t) => t.id === focus);
  const unavailable = (reason: string): RootingGuide => ({
    mode: "unavailable", reason, focus, cut: 0, groupKey: team?.groupKey ?? null, total: null, series: [],
  });
  if (!team || team.withdrawn) return unavailable("Choose a team still eligible for playoffs.");
  if (season.status !== SEASON_STATUS.REGULAR_SEASON) {
    return unavailable("The rooting guide covers the regular season.");
  }

  const format = parseFormatConfig(season.formatConfig);
  const field = projectPlayoffField(teams, matches, season);
  const group = field.groups?.find((g) => g.key === team.groupKey);
  const cut = group?.qualifiers ?? field.bracketSize;
  if (!cut || bracketShapeProblem(field) || format.kind === "UNREADABLE" ||
    (format.kind === "CUSTOM" && format.knobs.groups !== (field.groups?.length ?? 1)) ||
    (!field.groups && teams.some((t) => t.groupKey !== null)) ||
    new Set(teams.map((t) => t.id)).size !== teams.length) {
    return unavailable("The playoff field is not settled for this format.");
  }

  const table = group ?? field;
  const ids = table.standings.map((row) => row.teamId);
  const members = new Set(ids);
  const eligible = new Set(table.eligibleStandings.map((row) => row.teamId));
  const own = group ? matches.filter((m) => members.has(m.homeTeamId) || members.has(m.awayTeamId)) : matches;
  if (table.tiebreakers.error || own.some((m) => m.phase === MATCH_PHASE.TIEBREAKER)) {
    return unavailable("Regular-season projections stop when tiebreaker fixtures are set.");
  }
  const regular = own.filter((m) => m.phase === MATCH_PHASE.REGULAR);
  const invalid = "The remaining fixtures or recorded scores need review.";
  if (new Set(regular.map((m) => m.id)).size !== regular.length || regular.some((m) =>
    m.homeTeamId === m.awayTeamId || !members.has(m.homeTeamId) || !members.has(m.awayTeamId) ||
    !Number.isInteger(m.bestOf) || m.bestOf < 1 ||
    !Number.isInteger(m.homeScore) || !Number.isInteger(m.awayScore) ||
    m.homeScore < 0 || m.awayScore < 0 || seriesScoreError(m.bestOf, m.homeScore, m.awayScore) ||
    (m.winnerTeamId !== null && m.winnerTeamId !== m.homeTeamId && m.winnerTeamId !== m.awayTeamId) ||
    (m.status === MATCH_STATUS.COMPLETED && !m.forfeit &&
      m.winnerTeamId !== (m.homeScore > m.awayScore ? m.homeTeamId : m.awayScore > m.homeScore ? m.awayTeamId : null))
  )) return unavailable(invalid);

  const completed = regular.filter((m) => m.status === MATCH_STATUS.COMPLETED);
  let total = 1;
  const remaining = [];
  for (const match of regular) {
    if (match.status === MATCH_STATUS.COMPLETED) continue;
    if ((match.status !== MATCH_STATUS.SCHEDULED && match.status !== MATCH_STATUS.LIVE) ||
      !eligible.has(match.homeTeamId) || !eligible.has(match.awayTeamId)) return unavailable(invalid);
    const scores = scoreOptions(match);
    if (!scores.length) return unavailable(invalid);
    remaining.push({ match, scores, results: scores.map((s) => projectedResult(match, s)), stride: total });
    if (total <= NORMAL_FORECAST_CAP) total *= scores.length;
  }
  const rivals = remaining.filter(({ match }) => match.homeTeamId !== focus && match.awayTeamId !== focus);
  if (!rivals.length) return unavailable("No other regular-season series remain in this table.");

  // Count every official result before removing ineligible rows. In
  // particular, a withdrawal does not erase the other teams' wins or losses.
  function finish(results: SimMatch[]) {
    const rows = computeStandings(ids, [...completed, ...results]).filter((row) => eligible.has(row.teamId));
    return { rows, leaf: standingOutlooks(rows, cut).get(focus)! };
  }

  const exact = total <= NORMAL_FORECAST_CAP;
  const leaves: Counts[] = [];
  if (exact && remaining.length > 1) {
    for (let i = 0; i < total; i++) {
      const results = remaining.map(({ results, stride }) => results[Math.floor(i / stride) % results.length]);
      leaves.push(finish(results).leaf);
    }
  }
  const series = rivals.map(({ match, scores, results, stride }) => {
    const options = scores.map((score, i) => {
      const { rows, leaf } = finish([results[i]]);
      if (exact && remaining.length === 1) leaves.push(leaf);
      return {
        score, recommended: false, outlook: null,
        homePoints: rows.find((row) => row.teamId === match.homeTeamId)!.points,
        awayPoints: rows.find((row) => row.teamId === match.awayTeamId)!.points,
        bestRank: leaf.bestRank, worstRank: leaf.worstRank,
      };
    });
    const item: RootingSeries = { match, options, impact: exact ? "none" : "table" };
    if (exact) compare(item, stride, leaves);
    return item;
  });
  return {
    mode: exact ? "exact" : "table", reason: exact ? null :
      "More than " + NORMAL_FORECAST_CAP.toLocaleString("en-US") +
      " possible finishes remain. Pick scores in the simulator to narrow the field.",
    focus, cut, groupKey: group?.key ?? null, total: exact ? total : null, series,
  };
}

// The simulator preview and full guide compare the same finishes. Cache
// only their public inputs and results, never a season row or viewer. Bind
// entries to the actual scores and fixture order so corrections apply at
// once. Keep the cache small even when every visitor picks a different draw.
const recent = new Map<string, RootingGuide>();
export function rootingGuide({ season, teams, matches }: SimInput, focus: string): RootingGuide {
  const { id, name, status, formatConfig, playoffBestOf, finalBestOf } = season;
  const input = { season: { id, name, status, formatConfig, playoffBestOf, finalBestOf }, teams, matches };
  const key = JSON.stringify([focus, input]);
  const hit = recent.get(key);
  if (hit) return structuredClone(hit);
  const guide = computeGuide(input, focus);
  if (guide.mode === "exact" && key.length <= 64_000) {
    if (recent.size >= 8) recent.delete(recent.keys().next().value!);
    recent.set(key, structuredClone(guide));
  }
  return guide;
}
