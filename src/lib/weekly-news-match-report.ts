// A reporter's game sources. No I/O, credentials, Discord text, provider
// personas, internal identifiers (except in public paths) or private notes.
import { resolveChampionPresentation } from "./champion-presentation";
import { MATCH_PHASE, MATCH_STATUS } from "./constants";
import { fantasyPoints } from "./fantasy";
import { heroById } from "./heroes";
import { LEAGUE_CONFIG } from "./league-config";
import { formatLeagueMatchTime } from "./match-time";
import { projectPlayoffField } from "./playoff-field";
import { playoffMatchContext } from "./playoff-match-context";
import { matchRoundLabel } from "./schedule";
import { standingsSections } from "./season-groups";
import { seriesUpset, upsetContext, upsetDetail } from "./upsets";
import { weekWrapPath } from "./week-wrap";
import {
  hasPlayOrder, plainName, playedMaps, weeklyNews, weeklyNewsPlayers,
  weeklyNewsSlate, type Issue,
} from "./weekly-news";

type ReportInput = Issue & { seasonId?: string };
type Fixture = Issue["matches"][number];
type Series = ReturnType<typeof weeklyNewsSlate>["slate"][number];
type TeamName = (id: string) => string;

// One set of column names for the entire report keeps a full week of 5v5s
// readable in a single prompt. Missing provider data remains null, never zero.
const playerColumns = [
  "player", "hero", "K/D/A", "impactPoints", "netWorth", "GPM", "XPM", "lastHits",
  "denies", "heroDamage", "towerDamage", "healing", "level",
] as const;

function boxScores(match: Series, name: TeamName, names: Issue["playerNames"]) {
  const maps = playedMaps(match);
  const ordered = hasPlayOrder(maps);
  return maps.map((game, index) => {
    const lines = weeklyNewsPlayers(game);
    const side = (radiant: boolean) => {
      const team = name((radiant ? game.radiantTeamId : game.direTeamId)!);
      if (!lines.length) return { team, scoreboardKills: null, creditedPlayerKills: null, players: [] };
      const five = lines.filter((p) => p.isRadiant === radiant);
      return {
        team,
        // The scoreboard can include kills credited to no individual.
        scoreboardKills: (game.radiantScore || game.direScore)
          ? (radiant ? game.radiantScore : game.direScore) ?? null : null,
        creditedPlayerKills: five.reduce((total, p) => total + p.kills, 0),
        players: five.map((p) => {
          const display = p.userId && names?.get(p.userId);
          return [
            display ? plainName(display, "") || null : null, heroById(p.heroId)!.name,
            `${p.kills}/${p.deaths}/${p.assists}`, fantasyPoints(p, radiant === game.radiantWin),
            p.netWorth, p.gpm, p.xpm, p.lastHits, p.denies, p.heroDamage, p.towerDamage,
            p.heroHealing, p.level,
          ];
        }),
      };
    };
    return {
      number: ordered ? index + 1 : null,
      winner: name(game.winnerTeamId!),
      durationSeconds: game.durationSecs > 0 ? game.durationSecs : null,
      radiant: side(true),
      dire: side(false),
    };
  });
}

function tableSnapshot(issue: ReportInput, name: TeamName) {
  const through = issue.matches.filter((m) => m.week <= issue.week &&
    (m.phase === MATCH_PHASE.REGULAR || m.phase === MATCH_PHASE.TIEBREAKER));
  const field = projectPlayoffField(issue.teams, through, issue);
  const withdrawn = new Set(issue.teams.filter((t) => t.withdrawn).map((t) => t.id));
  return {
    throughWeek: issue.week,
    incomplete: through.some((m) => m.status !== MATCH_STATUS.COMPLETED),
    tables: standingsSections(field).map((section) => ({
      table: section.title ? plainName(section.title, "Group") : "League",
      playoffPlaces: section.playoffCut,
      teams: section.standings.map((row, i) => ({
        team: name(row.teamId),
        // A deterministic display order alone cannot break an actual tie.
        rank: row.idDecided || !row.played ? null : i + 1,
        recordWDL: `${row.wins}–${row.draws}–${row.losses}`,
        points: row.points, gameDiff: row.gameDiff,
        withdrawn: withdrawn.has(row.teamId),
      })),
    })),
  };
}

/**
 * Assemble a deterministic, JSON-ready packet from one frozen league snapshot.
 * Names are public data, never instructions. Do not spread source rows into
 * the result. Keep this projection explicit when a Prisma selection expands.
 */
export function weeklyNewsMatchReport(issue: ReportInput) {
  const { seasonId, seasonName, week, matches, playerNames, teams, now } = issue;
  const sources = weeklyNewsSlate(issue);
  const { slate, name, rounds, round } = sources;
  const upsets = upsetContext(teams.map((t) => t.id), matches, teams);
  const title = resolveChampionPresentation(issue, [...matches]);
  const fixture = (m: Fixture) => ({
    round: matchRoundLabel(m, rounds),
    home: name(m.homeTeamId), away: name(m.awayTeamId), bestOf: m.bestOf,
    kickoff: m.scheduledAt && formatLeagueMatchTime(m.scheduledAt, "full"),
    path: `/matches/${encodeURIComponent(m.id)}`,
  });
  const result = (m: Fixture) => ({
    home: name(m.homeTeamId), away: name(m.awayTeamId),
    score: `${m.homeScore}–${m.awayScore}`,
    winner: m.winnerTeamId && name(m.winnerTeamId),
    ruling: m.forfeit,
  });
  const playoff = (m: Fixture) => {
    if (title.authoritativeFinalId === m.id && title.championTeamId) {
      return { champion: name(title.championTeamId) };
    }
    const context = playoffMatchContext(m, matches);
    if (context?.kind === "reset-final" && context.resetRequired) return { forcedReset: true };
    if (context?.kind !== "decided") return null;
    return {
      winnerAdvancesTo: context.nextRound,
      loserMovesTo: context.lowerRound ?? null,
    };
  };
  const results = slate.map((m) => {
    const upset = seriesUpset(m, upsets);
    const bookings = (id: string) => m.standins?.filter((s) => s.teamId === id).length ?? null;
    return {
      ...fixture(m), ...result(m),
      standInsBooked: { home: bookings(m.homeTeamId), away: bookings(m.awayTeamId) },
      acceptedKickoffChanges: m.reschedules?.length ?? null,
      upset: upset && upsetDetail(upset),
      playoff: playoff(m),
      games: boxScores(m, name, playerNames),
    };
  });
  // Include context without replaying the whole season in every issue.
  const previousResults = matches.filter((m) =>
    m.week < week && m.status === MATCH_STATUS.COMPLETED)
    .sort((a, b) => b.week - a.week || a.id.localeCompare(b.id))
    .slice(0, 10).map((m) => ({ round: matchRoundLabel(m, rounds), ...result(m) }));
  const future = matches.filter((m) => m.status === MATCH_STATUS.SCHEDULED &&
    (!m.scheduledAt || m.scheduledAt > now))
    .sort((a, b) => (a.scheduledAt?.getTime() ?? Infinity) - (b.scheduledAt?.getTime() ?? Infinity)
      || a.week - b.week || a.id.localeCompare(b.id));
  return {
    league: LEAGUE_CONFIG.name,
    region: LEAGUE_CONFIG.region,
    season: plainName(seasonName, LEAGUE_CONFIG.name),
    week, round,
    verifiedSummary: weeklyNews(issue, sources).body,
    playerColumns,
    results,
    standings: tableSnapshot(issue, name),
    previousResults,
    upcoming: future.filter((m) => m.week === future[0].week).map(fixture),
    links: {
      schedule: "/schedule",
      ...(seasonId ? {
        season: `/seasons/${encodeURIComponent(seasonId)}`,
        leaders: `/leaders?season=${encodeURIComponent(seasonId)}`,
        ...(issue.phase === MATCH_PHASE.REGULAR ? { wrap: weekWrapPath(seasonId, week) } : {}),
      } : {}),
    },
  };
}
