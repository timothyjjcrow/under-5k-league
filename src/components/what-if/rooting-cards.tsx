import { SiteResult } from "@/components/tv-spoilers";
import Link from "@/components/app-link";
import { WatchLink } from "@/components/watch-link";
import { tvPath } from "@/lib/tv-discovery";
import { LocalTime } from "@/components/local-time";
import { Badge, Card, LinkArrow, TeamCrest, textLink } from "@/components/ui";
import { MATCH_STATUS } from "@/lib/constants";
import { streamKindLabel, type MatchStream } from "@/lib/match-stream";
import { formatLeagueMatchTime } from "@/lib/match-time";
import type { RootingGuide, RootingOption, RootingSeries } from "@/lib/rooting";
import type { SimMatch, SimScore, SimTeam } from "@/lib/simulator";
import { cn } from "@/lib/utils";

type CardsProps = {
  guide: RootingGuide;
  teams: SimTeam[];
  matches: SimMatch[];
  streams: MatchStream[];
  focus: string;
  onScore: (matchId: string, score: SimScore) => void;
};

/** The games that matter most stay open; the rest wait behind one line. */
const SHOWN = 3;

const impactLabels = {
  qualification: "Playoff spot",
  seeding: "Seeding only",
  table: "Current table",
  none: "Qualification and seeding unchanged",
};

function headline({ options, impact }: RootingSeries, home: string, away: string) {
  if (impact === "table") return "How the standings change";
  if (impact === "none") return "Any score works";
  const favorites = options.filter((option) => option.recommended);
  if (!favorites.length) return "Depends on the other results";
  const results = new Set(favorites.map(({ score }) => Math.sign(score.homeScore - score.awayScore)));
  if (results.has(1) && results.has(-1)) return "Root for the highlighted scores";
  if (results.has(0) && results.size === 1) return "Root for a draw";
  const winner = results.has(1) ? home : away;
  if (options.some(({ score, recommended }) => !recommended && results.has(Math.sign(score.homeScore - score.awayScore)))) {
    if (favorites.length > 1) return "Root for the highlighted scores";
    const { homeScore, awayScore } = favorites[0].score;
    return "Root for " + winner + " to win " + Math.max(homeScore, awayScore) + "–" + Math.min(homeScore, awayScore);
  }
  return "Root for " + winner + (results.has(0) ? " or a draw" : "");
}

function explanation(impact: RootingSeries["impact"], recommended: boolean, team: string) {
  if (impact === "table") return "See where " + team + " would sit if only this series finished. Points are the new totals.";
  if (impact === "none") return "This result won’t change qualification or playoff seeding for " + team + ".";
  if (!recommended) return "No single score gives " + team + " the best outcome in every scenario.";
  if (impact === "seeding") return "A better seed is possible for " + team + ". Qualification stays the same.";
  return "In some scenarios the best scores can keep " + team + " in contention or secure a playoff spot.";
}

function Team({ team, side }: { team: SimTeam; side?: string }) {
  return (
    <Link href={"/teams/" + encodeURIComponent(team.id)}
      className={textLink("my-0 flex min-h-11 min-w-0 flex-col items-center gap-1 text-center text-sm font-semibold text-fg")}>
      <TeamCrest name={team.name} seed={team.id} logoUrl={team.logoUrl} size={32} />
      <span className="max-w-full">{team.name}</span>
      {side && <span className="text-xs font-normal text-muted">{side}</span>}
    </Link>
  );
}

function Outcome({ option, groupKey, seedsOnly }: {
  option: RootingOption;
  seedsOnly: boolean;
  groupKey: string | null;
}) {
  const { outlook } = option;
  const { bestRank, worstRank } = outlook ?? option;
  const place = (n: number) => (groupKey ?? "#") + n;
  const range = place(bestRank) + (bestRank === worstRank ? "" : "–" + place(worstRank));
  if (!outlook) return (
    <span>
      <strong className="block font-semibold text-fg">Table position {range}</strong>
      Home {option.homePoints} pts · Away {option.awayPoints} pts
    </span>
  );
  const { total, qualified, qualificationTiebreaker, eliminated, seedingTiebreaker } = outlook;
  // Both ends of a seeding-only series qualify: the seed is the news.
  const result = seedsOnly ? "" : total > 1 ? qualified + " of " + total + " in"
    : qualified ? "Qualified" : eliminated ? "Eliminated" : "Tiebreaker for a spot";
  return (
    <span>
      <strong className="block font-semibold text-fg">{result && result + " · "}Finish {range}</strong>
      {total > 1 && (
        <span className="block">{qualificationTiebreaker} tied for a spot · {eliminated} out</span>
      )}
      {seedingTiebreaker > 0 && <span className="block">
        {total === 1 ? "Seeding tiebreaker" : "Seeding tiebreaker in " + seedingTiebreaker + " of " + qualified + " qualifying finishes"}
      </span>}
    </span>
  );
}

function Fixture({ match, home, away, channels, impact, groupKey }: {
  match: SimMatch;
  home: SimTeam;
  away: SimTeam;
  channels: MatchStream[];
  impact: RootingSeries["impact"];
  groupKey: string | null;
}) {
  const live = match.status === MATCH_STATUS.LIVE;
  return (
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <Badge tone={impact === "qualification" ? "accent" : impact === "seeding" ? "info" : "neutral"}>
          {impactLabels[impact]}
        </Badge>
        <span>{groupKey && "Group " + groupKey + " · "}Week {match.week} · Bo{match.bestOf}</span>
      </div>
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
        <Team team={home} side={impact === "table" ? "Home" : undefined} />
        <div className="text-center text-xs font-medium text-muted">
          {live && <span className="block text-danger-soft">Live</span>}
          <SiteResult fallback="vs">
            {live || match.homeScore > 0 || match.awayScore > 0
              ? <strong className="font-display text-xl tabular-nums text-fg">{match.homeScore}–{match.awayScore}</strong>
              : "vs"}
          </SiteResult>
        </div>
        <Team team={away} side={impact === "table" ? "Away" : undefined} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-2 border-b border-line-soft text-xs text-muted">
        {match.scheduledAt
          ? <LocalTime ts={match.scheduledAt.getTime()} variant="full" initial={formatLeagueMatchTime(match.scheduledAt, "full")} />
          : "Time TBD"}
        <Link href={"/matches/" + encodeURIComponent(match.id)}
          className={textLink("my-0 inline-flex min-h-11 items-center gap-1")}>
          Match details<span className="sr-only"> for {home.name} vs {away.name}</span> <LinkArrow />
        </Link>
      </div>
      {channels.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {channels.map((stream) => (
            <WatchLink key={stream.login} data-rooting-watch href={tvPath(match.id, stream.login)}
              className={textLink("my-0 inline-flex min-h-11 max-w-full items-center gap-2 rounded-lg bg-danger/10 px-3 text-sm text-danger-soft")}>
              <span className="size-2 shrink-0 rounded-full bg-danger-soft" aria-hidden />
              <span>Watch {stream.name} · {streamKindLabel(stream.kind)}</span>
            </WatchLink>
          ))}
        </div>
      )}
    </div>
  );
}

export function RootingCards({ guide, teams, matches, streams, focus, onScore }: CardsProps) {
  const byTeam = new Map(teams.map((team) => [team.id, team]));
  const byMatch = new Map(matches.map((match) => [match.id, match]));
  const followed = byTeam.get(focus);
  if (!followed || guide.focus !== focus || !guide.series.length) return null;
  const teamName = followed.name;
  const watchable = new Set(streams.map((stream) => stream.match.id));
  const priority = ({ match, impact }: RootingSeries) =>
    watchable.has(match.id) ? 3 : match.status === MATCH_STATUS.LIVE ? 2 : impact === "qualification" ? 1 : 0;
  const active = guide.series.filter((series) => series.impact !== "none").sort((a, b) => priority(b) - priority(a));
  const neutral = guide.series.filter((series) => series.impact === "none");

  function cards(items: RootingSeries[]) {
    return (
      <div className={cn("grid min-w-0 items-start gap-4", items.length > 1 && "md:grid-cols-2", items.length > 2 && "xl:grid-cols-3")}>
        {items.map((series) => {
          const { impact, options } = series;
          const match = byMatch.get(series.match.id) ?? series.match;
          const home = byTeam.get(match.homeTeamId);
          const away = byTeam.get(match.awayTeamId);
          if (!home || !away) return null;
          const recommended = options.some((option) => option.recommended);
          const channels = streams.filter((stream) => stream.match.id === match.id);
          return (
            <Card key={match.id} data-rooting-match={match.id} role="group" aria-label={home.name + " vs " + away.name}
              tone={impact === "none" ? "quiet" : "default"}
              className="@container min-w-0 p-4 [overflow-wrap:anywhere]">
              <div className="grid min-w-0 items-center gap-4 @2xl:grid-cols-2">
                <Fixture match={match} home={home} away={away} channels={channels} impact={impact} groupKey={guide.groupKey} />
                <div className="min-w-0 space-y-3">
                  <div className="space-y-1">
                    <h3 className={cn("font-display text-lg font-semibold", recommended && "text-accent")}>
                      {headline(series, home.name, away.name)}
                    </h3>
                    <p className="text-sm text-muted">{explanation(impact, recommended, teamName)}</p>
                  </div>
                  <div className="space-y-1.5">
                    <p className="text-xs font-medium text-muted">Pick a score to try it</p>
                    {options.toReversed().map((option) => {
                      const { score, recommended } = option;
                      const code = score.homeScore + "-" + score.awayScore;
                      return (
                        <button type="button" key={code} data-rooting-score={code} onClick={() => onScore(match.id, score)}
                          className={cn("grid min-h-11 w-full text-left grid-cols-[3rem_1fr_auto] items-center gap-2 rounded-lg border px-2 py-2 text-xs tabular-nums text-muted transition-colors hover:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                            recommended ? "border-accent/60 bg-accent/5" : "border-line-soft bg-surface-2/50")}>
                          <span className="text-center">
                            <span className="sr-only">Simulate {home.name} vs {away.name} at </span>
                            <strong className="block font-display text-lg leading-tight text-fg">{score.homeScore}–{score.awayScore}</strong>
                            {recommended && <span className="font-bold text-accent">Best</span>}
                          </span>
                          <span className="sr-only">Impact on {teamName}</span>
                          <Outcome option={option} groupKey={guide.groupKey} seedsOnly={series.impact === "seeding"} />
                          <span aria-hidden className="text-info">+</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </Card>
          );
        })}
      </div>
    );
  }

  return (
    <div className="min-w-0 space-y-4">
      {active.length > 0 ? cards(active.slice(0, SHOWN)) : (
        <p className="text-sm text-muted [overflow-wrap:anywhere]">
          None of the other series can change qualification or playoff seeding for {followed.name}.
        </p>
      )}
      {active.length > SHOWN && (
        <details data-rooting-more className="rounded-lg border border-line-soft px-3 open:pb-3">
          <summary className="min-h-11 cursor-pointer rounded py-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-accent">
            {active.length - SHOWN} more {active.length - SHOWN === 1 ? "game" : "games"} that could matter
          </summary>
          {cards(active.slice(SHOWN))}
        </details>
      )}
      {neutral.length > 0 && (
        <details data-rooting-neutral className="rounded-lg border border-line-soft px-3 open:pb-3">
          <summary className="min-h-11 cursor-pointer rounded py-3 text-sm font-medium [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-accent">
            Series that won’t change qualification or seeding for {teamName} ({neutral.length})
          </summary>
          {cards(neutral)}
        </details>
      )}
    </div>
  );
}
