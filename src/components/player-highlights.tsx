import Link from "@/components/app-link";
import { LinkArrow } from "@/components/ui";
import type { CareerRow } from "@/lib/career-data";
import type { leagueImpact } from "@/lib/career-stats";
import { heroById, heroPagePath, heroPortrait, type Hero } from "@/lib/heroes";
import { formatPlayTime } from "@/lib/play-time";
import { pubSnapshotDate, type PlayerActivity } from "@/lib/player-activity";
import type { HeroTally } from "@/lib/player-stats";
import { wrappedPath } from "@/lib/wrapped";
import styles from "./player-highlights.module.css";

const number = (n: number) => Math.round(n).toLocaleString("en-US");
const gameCount = (n: number) => number(n) + (n === 1 ? " game" : " games");

function portrait(hero: Hero) {
  return { backgroundImage: 'url("' + heroPortrait(hero) + '")' };
}

/** Every portrait on this link comes from the season the story will open.
 * The figures beside it follow the page scope, which may span more seasons. */
export function LeagueHighlights({ playerId, story, games, impact, career }: {
  playerId: string;
  story: { id: string; name: string };
  games: readonly CareerRow[];
  impact: ReturnType<typeof leagueImpact>;
  career: boolean;
}) {
  const picks = new Set(games.filter(r => r.game.match.seasonId === story.id).map(r => r.stat.heroId));
  const heroes = Array.from(picks).map(heroById).filter(h => h != null).slice(0, 3);
  const stats = [
    ["In game", impact.durationSecs ? formatPlayTime(impact.durationSecs) : null],
    ["Kill participation", impact.killParticipation != null ? impact.killParticipation + "%" : null],
    ["Hero damage", impact.heroDamage],
    ["Hero healing", impact.heroHealing || null],
    ["Tower damage", impact.towerDamage],
    ["Last hits", impact.lastHits],
  ] as const;
  const available = stats.filter(([, value]) => value != null);
  return (
    <div className={styles.recap} data-league-highlights="">
      <Link href={wrappedPath(playerId, story.id)} data-wrapped-entry="" className={styles.story}>
        <span className={styles.deck} aria-hidden>
          {heroes.map(hero => <span key={hero.id} style={portrait(hero)} />)}
        </span>
        <span className="relative min-w-0 max-w-[67%] [overflow-wrap:anywhere]">
          <span className="block text-xs font-medium text-amber-100">{story.name}</span>
          <span className="mt-1 block font-display text-[1.65rem] font-bold leading-tight text-white">Season Wrapped</span>
          <span className="mt-2 flex items-center gap-2 text-sm font-semibold text-accent">
            <svg aria-hidden width="20" height="20" viewBox="0 0 20 20">
              <circle cx="10" cy="10" r="10" fill="currentColor" />
              <path d="M8 5.6 14.5 10 8 14.4Z" fill="#27152c" />
            </svg>
            Play story
          </span>
        </span>
      </Link>
      {available.length > 0 && (
        <div className={styles.impact}>
          <h3 className={styles.kicker}>{career ? "League career" : "League season"} · {gameCount(games.length)}</h3>
          <dl className={styles.figures}>
            {available.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{typeof value === "number" ? number(value) : value}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </div>
  );
}

function HeroRecord({ tally, pubs }: { tally: HeroTally; pubs?: boolean }) {
  const hero = heroById(tally.heroId);
  if (!hero) return null;
  return (
    <div className={styles.pick}>
      <span aria-hidden className="h-10 w-16 shrink-0 rounded-md bg-surface-3 bg-cover bg-center" style={portrait(hero)} />
      <div className="text-xs leading-relaxed text-muted">
        <p>{pubs ? "Most played in pubs · All time" : "Most played"}</p>
        <p><strong className="font-semibold text-fg">{hero.name}</strong> · {tally.wins}W {tally.games - tally.wins}L</p>
      </div>
    </div>
  );
}

function RecordLine({ record }: {
  record: { wins: number; losses: number; winRate: number | null };
}) {
  if (record.winRate == null) return null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
      <svg aria-hidden width="38" height="38" viewBox="0 0 38 38" fill="none" strokeWidth="4.5">
        <circle cx="19" cy="19" r="16" stroke="#ffffff22" />
        <circle cx="19" cy="19" r="16" stroke="var(--tone)" pathLength="100"
          strokeDasharray={record.winRate + " 100"} transform="rotate(-90 19 19)" />
      </svg>
      <p className="font-display text-3xl font-semibold text-white">{record.winRate}%<span className="sr-only"> win rate</span></p>
      <p className="text-sm">{record.wins}W <span className="text-muted">{record.losses}L</span></p>
    </div>
  );
}

/** Public context stays separate from the league totals at every scope. */
export function PlayerActivityBand({ activity, playerId }: { activity: PlayerActivity; playerId: string }) {
  const { pubs, inhouse, duels, favoriteHeroId } = activity;
  const favorite = favoriteHeroId ? heroById(favoriteHeroId) : null;
  if (!pubs && !inhouse && !duels && !favorite) return null;
  const history = "?" + new URLSearchParams({ player: playerId });
  return (
    <section aria-label="Beyond league games" data-player-activity="" className={styles.activity}>
      {pubs && (
        <div data-activity="pubs">
          <h3 className={styles.kicker}>Recent pubs</h3>
          <RecordLine record={pubs} />
          <p className="mt-1.5 text-xs text-muted">
            Last {gameCount(pubs.games || pubs.scoutGames || 0)} · Checked {pubSnapshotDate(pubs.checkedAt)}
          </p>
          {pubs.scoutGames && (pubs.turbo || pubs.ranked || !pubs.games) ? (
            <p className="mt-1 text-xs text-muted">
              {pubs.ranked} ranked · {pubs.turbo} Turbo in {pubs.scoutGames} across all modes
            </p>
          ) : null}
          {pubs.signature && <HeroRecord tally={pubs.signature} pubs />}
        </div>
      )}
      {([["5v5", inhouse, "/inhouse/history"], ["1v1", duels, "/inhouse/history/duels"]] as const).map(
        ([mode, results, url]) => results && (
          <Link key={mode} href={url + history} data-activity={mode}>
            <h3 className={styles.kicker}>Inhouse {mode} · All time <LinkArrow /></h3>
            <RecordLine record={results} />
            <p className="mt-1.5 text-xs text-muted">
              {gameCount(results.games)}
              {results.durationSecs ? " · " + formatPlayTime(results.durationSecs) + " played" : ""}
              {mode === "5v5" && inhouse?.mvps ? " · " + inhouse.mvps + (inhouse.mvps === 1 ? " MVP" : " MVPs") : ""}
            </p>
            {results.signature && <HeroRecord tally={results.signature} />}
          </Link>
        ),
      )}
      {favorite && (
        <Link href={heroPagePath(favorite)} data-activity="favorite" className={styles.favorite}>
          <span className={styles.art} aria-hidden style={portrait(favorite)} />
          <span className="relative">
            <span className={styles.kicker}>Signup favorite</span>
            <span className="mt-1 block font-display text-3xl font-semibold text-white">{favorite.name} <LinkArrow /></span>
          </span>
        </Link>
      )}
    </section>
  );
}
