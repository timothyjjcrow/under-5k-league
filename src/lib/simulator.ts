import { createHash } from "node:crypto";
import { MATCH_PHASE, MATCH_STATUS } from "./constants";
import { projectPlayoffField } from "./playoff-field";
import { possibleSeriesScores } from "./series-outcomes";
import { simulateBracket } from "./sim-bracket";
import { seasonScenarioReport } from "./stakes";
import type { MatchLike } from "./standings";

export type SimTeam = { id: string; name: string; logoUrl: string | null; withdrawn: boolean; groupKey: string | null };
export type SimMatch = MatchLike & { id: string; week: number; bestOf: number; scheduledAt: Date | null };
export type SimScore = { homeScore: number; awayScore: number };
export type SimSeason = {
  id: string; name: string; status: string; formatConfig: string | null; playoffBestOf: number; finalBestOf: number;
};
export type SimInput = { teams: SimTeam[]; matches: SimMatch[]; season: SimSeason };
export type SimPicks = Map<string, SimScore>;
export type SimState = {
  focus: string | null; results: SimPicks; bracket: SimPicks;
};
export type ScoreOption = { match: SimMatch; scores: SimScore[] };

export function sameScore(a?: SimScore | null, b?: SimScore | null) {
  return !!a && !!b && a.homeScore === b.homeScore && a.awayScore === b.awayScore;
}

export function scoreOptions(match: SimMatch): SimScore[] {
  if (match.status === MATCH_STATUS.COMPLETED || match.forfeit ||
    (match.phase !== MATCH_PHASE.REGULAR && match.phase !== MATCH_PHASE.TIEBREAKER)) return [];
  return (possibleSeriesScores(match, true) ?? []).filter((s) =>
    match.phase === MATCH_PHASE.REGULAR || s.homeScore !== s.awayScore);
}

/** Only use this after checking membership in scoreOptions. No writes. */
export function projectedResult(match: SimMatch, score: SimScore): SimMatch {
  return {
    ...match, ...score, status: MATCH_STATUS.COMPLETED,
    winnerTeamId: score.homeScore > score.awayScore ? match.homeTeamId
      : score.awayScore > score.homeScore ? match.awayTeamId : null,
  };
}

export function withScore(picks: ReadonlyMap<string, SimScore>, id: string, score: SimScore | null) {
  const result = new Map(picks);
  if (score) result.set(id, score);
  else result.delete(id);
  return result;
}

/** Keep a Discord link short even for a full regular season. Match positions
 * are bound to the draw. A change in kickoff order cannot move a prediction
 * to another fixture. New results override picks but preserve other picks. */
function fixtureKeys(input: SimInput) {
  const rows = input.matches.filter((m) => m.phase === MATCH_PHASE.REGULAR || m.phase === MATCH_PHASE.TIEBREAKER)
    .map((m) => [m.id, m.homeTeamId, m.awayTeamId, m.bestOf, m.phase] as const)
    .sort((a, b) => a[0] < b[0] ? -1 : a[0] === b[0] ? 0 : 1);
  const version = createHash("sha256").update(JSON.stringify([input.season.id, rows])).digest("hex").slice(0, 12);
  const keys = new Map(rows.map(([id], i) => [id, i.toString(36)]));
  return { version, keys, ids: rows.map(([id]) => id) };
}

const scoreCode = (s: SimScore) => s.homeScore.toString(16) + s.awayScore.toString(16);

export function simulationCodec(input: SimInput) {
  const { version, keys, ids } = fixtureKeys(input);
  function href({ focus, results, bracket }: SimState, page: "/simulator" | "/rooting" = "/simulator") {
    const query = new URLSearchParams({ season: input.season.id });
    if (focus) query.set("team", focus);
    if (results.size) {
      const codes = Array.from(results, ([id, score]) => keys.get(id)! + scoreCode(score)).sort();
      query.set("p", [version, ...codes].join("."));
    }
    if (bracket.size) {
      query.set("b", Array.from(bracket, ([id, score]) => id + scoreCode(score)).sort().join("."));
    }
    return page + "?" + query;
  }

  function read(p?: string, b?: string) {
    const results: SimPicks = new Map();
    const bracket: SimPicks = new Map();
    let stale = false;
    if (p) {
      const [tag, ...entries] = p.split(".");
      if (tag !== version) stale = true;
      else for (const entry of entries) {
        const key = entry.slice(0, -2);
        const id = ids[parseInt(key, 36)];
        if (!id || keys.get(id) !== key || !/^[a-z0-9]{1,4}[a-f0-9]{2}$/.test(entry) || results.has(id)) {
          stale = true;
          continue;
        }
        results.set(id, { homeScore: parseInt(entry.at(-2)!, 16), awayScore: parseInt(entry.at(-1)!, 16) });
      }
    }
    if (b) {
      for (const entry of b.split(".")) {
        const key = entry.slice(0, 16);
        if (!/^[a-f0-9]{18}$/.test(entry) || bracket.has(key) || bracket.size >= 32) {
          stale = true;
          continue;
        }
        bracket.set(key, { homeScore: parseInt(entry[16], 16), awayScore: parseInt(entry[17], 16) });
      }
    }
    return { results, bracket, stale };
  }
  return { href, read };
}

export function projectScenario(input: SimInput, state: SimState) {
  const { matches, teams, season } = input;
  const options: ScoreOption[] = [];
  const results: SimPicks = new Map();
  const projected = matches.map((match) => {
    const scores = scoreOptions(match);
    if (!scores.length) return match;
    options.push({ match, scores });
    const requested = state.results.get(match.id);
    const score = scores.find((s) => sameScore(s, requested));
    if (!score) return match;
    results.set(match.id, score);
    return projectedResult(match, score);
  });
  const baseline = projectPlayoffField(teams, matches, season);
  const field = results.size ? projectPlayoffField(teams, projected, season) : baseline;
  const report = seasonScenarioReport(field.eligibleStandings, projected, field.eligibleTeamIds.length, field);
  const bracket = simulateBracket({ ...input, matches: projected }, field, state.bracket);
  const picked: SimPicks = new Map();
  for (const row of bracket.rows) if (row.key && row.pick) picked.set(row.key, row.pick);
  return {
    field, baseline, options, matches: projected, report, bracket,
    state: { focus: state.focus, results, bracket: picked },
    dropped: results.size !== state.results.size || picked.size !== state.bracket.size,
  };
}

/** Complete only the selected team's remaining scores. Keep all other
 * series unchanged and respect game wins that have already been recorded. */
export function sweep(options: ScoreOption[], state: SimState, win: boolean) {
  const results = new Map(state.results);
  for (const { match, scores } of options) {
    if (!state.focus || (state.focus !== match.homeTeamId && state.focus !== match.awayTeamId)) continue;
    const homeWins = (state.focus === match.homeTeamId) === win;
    const best = scores.filter((s) => homeWins ? s.homeScore > s.awayScore : s.awayScore > s.homeScore)
      .sort((a, b) => Math.abs(b.homeScore - b.awayScore) - Math.abs(a.homeScore - a.awayScore))[0];
    if (best) results.set(match.id, best);
  }
  return { ...state, results };
}
