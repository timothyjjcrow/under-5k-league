import type { ReactNode } from "react";
import Link from "@/components/app-link";
import { LocalTime } from "@/components/local-time";
import { Badge, Card, CardBody, CardHeader, HeroIcon, KDA, LinkArrow, textLink } from "@/components/ui";
import { canCheckReplay } from "@/lib/coach-replay";
import type { CoachGame, CoachReplay } from "@/lib/coach-types";
import { heroById } from "@/lib/heroes";
import { ITEMS } from "@/lib/item-catalogue";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { DOTA_ROLES } from "@/lib/roles";
import { gameClock } from "@/lib/tale-of-the-tape";
import { LEAGUE_LOCALE } from "@/lib/zoned-time";

type Props = {
  games: CoachGame[];
  refresh: (game: CoachGame) => ReactNode;
};
type Fact = [label: string, value: number | string | null];

const numbers = new Intl.NumberFormat(LEAGUE_LOCALE, { maximumFractionDigits: 1 });
const positionLabels = { played: "Played", planned: "Lineup", signup: "Signup" };
const link = textLink("inline-flex min-h-11 items-center gap-1 text-sm");

function role(game: CoachGame) {
  const position = DOTA_ROLES.find(r => r.key === String(game.position));
  if (!position || !game.positionSource) return "Position unknown";
  return positionLabels[game.positionSource] + " · " + position.short + " " + position.label;
}

function Facts({ title, facts }: { title: string; facts: Fact[] }) {
  if (facts.every(([, value]) => value == null)) return null;
  return (
    <div>
      <h3 className="mb-1.5 text-sm font-medium">{title}</h3>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-lg border border-line-soft bg-bg/35 p-3 sm:grid-cols-3 lg:grid-cols-4">
        {facts.map(([label, value]) => value == null ? null : (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-muted">{label}</dt>
            <dd className="font-semibold tabular-nums">{typeof value === "number" ? numbers.format(value) : value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Timings({ replay }: { replay: CoachReplay }) {
  const events: { time: number; label: string }[] = [];
  if (replay.firstWard != null) events.push({ time: replay.firstWard, label: "First observer placed" });
  if (replay.firstBoots != null) events.push({ time: replay.firstBoots, label: "Boots of Speed" });
  if (replay.firstUtility) {
    const { key, seconds } = replay.firstUtility;
    const item = ITEMS.find(item => item.img === key);
    events.push({ time: seconds, label: item?.name ?? "Utility item" });
  }
  if (!events.length) return null;
  return (
    <div>
      <h3 className="mb-1.5 text-sm font-medium">Replay timings</h3>
      <ol className="space-y-1 text-sm">
        {events.sort((a, b) => a.time - b.time).map(({ time, label }) => (
          <li key={label} className="flex items-baseline gap-3">
            <span className="w-16 shrink-0 text-right font-mono tabular-nums text-accent">
              {time < 0 ? "−" : ""}{gameClock(Math.abs(time))}
            </span>
            <span className="min-w-0 border-l border-line pl-3">{label}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Replay({ replay }: { replay: CoachReplay }) {
  return (
    <div data-coach-replay="" className="space-y-3">
      <Facts title="First 10 minutes" facts={[
        ["Last hits at 10", replay.lastHits10], ["Gold at 10", replay.gold10],
        ["Lane efficiency", replay.laneEfficiency == null ? null : numbers.format(replay.laneEfficiency) + "%"],
        ["Deaths to enemy heroes before 10", replay.deaths10],
      ]} />
      <Facts title="Across the game" facts={[
        ["Observers placed", replay.observerWards], ["Sentries placed", replay.sentryWards],
        ["Observers destroyed", replay.dewards], ["Camps stacked", replay.stacks],
        ["Stuns applied", replay.stuns == null ? null : numbers.format(replay.stuns) + " s"],
        ["Time dead", replay.deadSeconds == null ? null : gameClock(replay.deadSeconds)],
      ]} />
      <Timings replay={replay} />
      <p className="text-xs text-muted">Only recorded stats and timings are shown. Negative times are before the horn.</p>
    </div>
  );
}

function Game({ game, refresh }: { game: CoachGame; refresh: Props["refresh"] }) {
  const hero = heroById(game.heroId);
  // Inhouse replays are fetched on their own; the button checks league games.
  const checkable = !game.href && canCheckReplay(game.dotaMatchId, game.durationSecs);
  const started = new Date(game.startTime * 1000);
  const involved = game.kills + game.assists;
  const participation = game.teamKills && game.teamKills >= involved
    ? numbers.format(100 * involved / game.teamKills) + "%" : null;
  const matchId = /^[1-9]\d{0,19}$/.test(game.dotaMatchId) ? game.dotaMatchId : null;
  return (
    <li>
      <details data-coach-game={game.id} className="group/game">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg px-3 py-3 text-sm hover:bg-surface-2 sm:gap-3 sm:px-4 [&::-webkit-details-marker]:hidden">
          {hero && <span aria-hidden><HeroIcon hero={hero} size={32} /></span>}
          <span className="grid min-w-0 flex-1 gap-x-3 gap-y-1 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
            <span className="flex min-w-0 flex-wrap items-center gap-2">
              <strong>{hero?.name ?? "Hero " + game.heroId}</strong>
              <Badge tone={game.won ? "success" : "danger"}>{game.won ? "Win" : "Loss"}</Badge>
            </span>
            <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted sm:justify-end">
              {game.startTime > 0 && Number.isFinite(started.getTime())
                ? <LocalTime ts={started.getTime()} variant="date" initial={formatLeagueMatchTime(started, "date")} />
                : "Date unknown"}
              {game.durationSecs > 0 && <span className="tabular-nums">{gameClock(game.durationSecs)}</span>}
            </span>
            <span className="text-xs text-muted">{role(game)}</span>
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1 sm:justify-end">
              <span className="sr-only">Kills, deaths, assists</span>
              <KDA kills={game.kills} deaths={game.deaths} assists={game.assists} />
              <span className="text-xs text-muted">{game.replay ? "Replay stats" : "Box score only"}</span>
            </span>
          </span>
          <svg aria-hidden width="16" height="16" viewBox="0 0 16 16" className="shrink-0 text-info group-open/game:rotate-180">
            <path d="M3 6l5 5 5-5" stroke="currentColor" strokeWidth="1.5" fill="none" />
          </svg>
        </summary>
        {/* Native fragment navigation to a descendant opens its details element. */}
        <div id={"coach-game-" + game.id} tabIndex={-1}
          className="scroll-mt-64 space-y-3 px-3 pb-4 sm:px-4 sm:scroll-mt-52">
          <div className="flex flex-wrap items-center gap-x-4 border-y border-line-soft">
            {matchId && <span className="text-xs tabular-nums text-muted">Match {matchId}</span>}
            <Link data-coach-box="" className={link}
              href={game.href ?? "/matches/" + encodeURIComponent(game.matchId) + "#game-" + encodeURIComponent(game.id)}>
              Box score <LinkArrow />
            </Link>
            {matchId && (
              <a data-coach-opendota="" className={link} href={"https://www.opendota.com/matches/" + matchId}
                target="_blank" rel="noopener noreferrer">OpenDota <LinkArrow out /></a>
            )}
          </div>
          <Facts title="Final stats" facts={[
            ["Gold per minute", game.gpm], ["XP per minute", game.xpm], ["Last hits", game.lastHits],
            ["Kill participation", participation], ["Hero damage", game.heroDamage], ["Tower damage", game.towerDamage],
          ]} />
          {game.replay ? <Replay replay={game.replay} /> : (
            <div className="flex flex-wrap items-center gap-3 rounded-lg bg-surface-2 p-3">
              <p className="min-w-0 flex-1 basis-52 text-sm text-muted">
                No replay stats saved for this game. {game.href
                  ? "Inhouse games have them once OpenDota has read the replay."
                  : checkable
                  ? "OpenDota may still be processing it or the replay may be unavailable."
                  : "This scorecard has an invalid match ID or duration. OpenDota cannot be checked."}
              </p>
              {checkable && refresh(game)}
            </div>
          )}
        </div>
      </details>
    </li>
  );
}

/** Keep complete game records on the server. The native disclosure and links
 * work without a client-side copy of the player's data or comparison cohort. */
export function CoachGames({ games, refresh }: Props) {
  const recent = [...games].sort((a, b) => b.startTime - a.startTime).slice(0, 50);
  const parsed = recent.filter(game => game.replay).length;
  return (
    <Card id="coach-games" className="min-w-0 scroll-mt-28 [overflow-wrap:anywhere]">
      <CardHeader headingLevel={2} title="Game review"
        subtitle={recent.length ? `${parsed} of ${recent.length} with replay stats · Newest first` : undefined} />
      {recent.length ? (
        <ol className="divide-y divide-line-soft">
          {recent.map(game => <Game key={game.id} game={game} refresh={refresh} />)}
        </ol>
      ) : <CardBody className="text-sm text-muted">No games in this selection.</CardBody>}
    </Card>
  );
}
