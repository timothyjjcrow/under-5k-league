import { notFound, redirect } from "next/navigation";
import Link from "@/components/app-link";
import { AccountHeader } from "@/components/account-tabs";
import { Button, Card, textLink } from "@/components/ui";
import { CoachGames } from "@/components/coach-games";
import { getSessionUser } from "@/lib/auth";
import { signInHref } from "@/lib/sign-in";
import { singleSearchParam } from "@/lib/search-params";
import { DOTA_ROLES } from "@/lib/roles";
import { heroById } from "@/lib/heroes";
import { analyzeCoach, type CoachMetric } from "@/lib/coach-analysis";
import type { CoachGame } from "@/lib/coach-types";
import { loadCoach } from "@/lib/coach-data";
import { INHOUSE_COACH } from "@/lib/coach-inhouse";
import { ReplayCheck } from "./check";

export const metadata = {
  title: "My coach",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};

type Filters = { season: string; role: string; hero: string; games: number };
const limits = [5, 10, 20, 50];
const select = "mt-1 h-11 w-full min-w-0 rounded-lg border border-line bg-surface-2 px-2 text-base text-fg";
const link = textLink("inline-flex min-h-11 items-center text-sm");

function format(metric: CoachMetric, value: number) {
  if (metric.unit === "time") {
    const s = Math.round(Math.abs(value));
    return (value < 0 ? "−" : "") + Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  }
  return value.toFixed(metric.precision) + metric.unit;
}
function FiltersForm({ value, seasons, heroes }: {
  value: Filters; seasons: { id: string; name: string }[]; heroes: { id: number; name: string }[];
}) {
  return (
    <Card className="p-4">
      <form method="get" action="/me/coach" data-coach-filters
        className="grid grid-cols-2 items-end gap-3 text-sm text-muted md:grid-cols-4 lg:grid-cols-[1fr_1fr_1fr_1fr_auto]">
        <label className="min-w-0">Games from
          <select name="season" defaultValue={value.season} className={select}>
            {seasons.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <label className="min-w-0">Position
          <select name="role" defaultValue={value.role} className={select}>
            <option value="all">All positions</option>
            {DOTA_ROLES.map(r => <option key={r.key} value={r.key}>{r.key} · {r.label}</option>)}
            <option value="unknown">Unassigned</option>
          </select>
        </label>
        <label className="min-w-0">Hero
          <select name="hero" defaultValue={value.hero} className={select}>
            <option value="all">All heroes</option>
            {value.hero !== "all" && !heroes.some(h => String(h.id) === value.hero) && (
              <option value={value.hero}>{heroById(Number(value.hero))?.name ?? "Hero " + value.hero} · no games</option>
            )}
            {heroes.map(h => <option key={h.id} value={h.id}>{h.name}</option>)}
          </select>
        </label>
        <label className="min-w-0">How many
          <select name="games" defaultValue={value.games} className={select}>
            {limits.map(n => <option value={n} key={n}>Last {n}</option>)}
          </select>
        </label>
        <Button type="submit" className="col-span-2 min-h-11 md:col-span-4 lg:col-span-1">Apply filters</Button>
      </form>
    </Card>
  );
}

function EmptySelection({ filters, games }: { filters: Filters; games: CoachGame[] }) {
  const where = filters.season === INHOUSE_COACH.id ? "in an inhouse game" : "this season";
  const { hero, role, season } = filters;
  const byHero = games.filter(g => hero === "all" || Number(hero) === g.heroId);
  const byRole = games.filter(g => role === "all" || role === String(g.position ?? "unknown"));
  const reset = (field: "hero" | "role") => "/me/coach?" + new URLSearchParams({
    season, hero, role, games: String(filters.games), [field]: "all",
  });
  return (
    <Card className="space-y-2 p-4" data-coach-empty>
      <h3 className="font-semibold">No games match these filters</h3>
      <p className="text-sm text-muted">
        {!byHero.length ? `You haven’t played this hero ${where}.`
          : !byRole.length ? `You haven’t played this position ${where}.`
            : `You haven’t played this hero in this position ${where}.`}
      </p>
      <div className="flex flex-wrap gap-x-4">
        {role !== "all" && byHero.length > 0 && (
          <Link className={link} href={reset("role")}>All positions · {Math.min(byHero.length, filters.games)} {byHero.length === 1 ? "game" : "games"} →</Link>
        )}
        {hero !== "all" && byRole.length > 0 && (
          <Link className={link} href={reset("hero")}>All heroes · {Math.min(byRole.length, filters.games)} {byRole.length === 1 ? "game" : "games"} →</Link>
        )}
      </div>
    </Card>
  );
}

function Examples({ metric, games }: { metric: CoachMetric; games: CoachGame[] }) {
  return (
    <div className="grid">
      {metric.examples.map(({ index, value }, i) => {
        const game = games[index];
        return (
          <a key={index} data-coach-example={i} className={link}
            href={"#coach-game-" + encodeURIComponent(game.id)}>
            {i ? "Compare" : "Latest"} · {heroById(game.heroId)?.name ?? "Hero " + game.heroId} · {format(metric, value)} ↓
          </a>
        );
      })}
    </div>
  );
}

function Metric({ metric: m, games }: { metric: CoachMetric; games: CoachGame[] }) {
  const trend = m.recent !== null && m.previous !== null;
  return (
    <Card id={"measure-" + m.key} data-coach-metric={m.key} className="flex min-w-0 scroll-mt-28 flex-col gap-3 p-3 has-[details[open]]:col-span-full sm:p-4">
      <h3 className="font-semibold leading-snug">{m.label}</h3>
      <dl className="flex flex-wrap gap-x-6 gap-y-2 tabular-nums">
        <div>
          <dt className="text-xs text-muted">You · {m.count} {m.count === 1 ? "game" : "games"}</dt>
          <dd className="text-2xl font-semibold">{format(m, m.value)}</dd>
        </div>
        {m.baseline !== null && (
          <div>
            <dt className="text-xs text-muted">Peer average</dt>
            <dd className="text-2xl font-semibold text-muted">{format(m, m.baseline)}</dd>
          </div>
        )}
      </dl>
      {m.baseline !== null && (
        <p className="text-xs text-muted" data-coach-baseline>
          Position {m.position} · ±{m.spread} MMR · {m.sample} appearances by {m.players} other players
        </p>
      )}
      {trend && (
        <div className="flex flex-wrap items-center gap-x-2 rounded-lg bg-surface-2 px-3 py-2 text-xs text-muted tabular-nums">
          <span>Earlier {m.previousCount} · {format(m, m.previous!)}</span>
          <span aria-hidden>→</span>
          <span className="text-fg">Latest {m.recentCount} · {format(m, m.recent!)}</span>
        </div>
      )}
      <details className="mt-auto border-t border-line-soft text-sm">
        <summary className="min-h-11 cursor-pointer pt-3 font-medium text-info">What to review</summary>
        <p className="text-xs leading-relaxed text-muted">{m.definition}</p>
        <p className="py-2 leading-relaxed">{m.drill}</p>
        <Examples metric={m} games={games} />
      </details>
    </Card>
  );
}

function Focus({ metric, strength }: { metric: CoachMetric; strength?: boolean }) {
  return (
    <div className="min-w-0 space-y-1">
      <p className="text-xs font-medium text-muted">{strength ? "Keep doing" : "Practice next"}</p>
      <h3 className="text-xl font-semibold">{metric.label}</h3>
      <p className="text-sm tabular-nums">
        You {format(metric, metric.value)} · Peers {format(metric, metric.baseline!)}
      </p>
      <p className="text-sm leading-relaxed text-muted">{metric.drill}</p>
      <a href={"#measure-" + metric.key} className={link}>See comparison ↓</a>
    </div>
  );
}

export default async function CoachPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [user, query] = await Promise.all([getSessionUser(), searchParams]);
  const season = singleSearchParam(query.season);
  const role = singleSearchParam(query.role);
  const hero = singleSearchParam(query.hero);
  const games = singleSearchParam(query.games);
  if (season === null || (season && !/^[A-Za-z0-9_-]{1,128}$/.test(season)) ||
    role === null || (role && !/^(all|unknown|[1-5])$/.test(role)) ||
    hero === null || (hero && !/^(all|[1-9]\d{0,4})$/.test(hero)) ||
    games === null || (games && !limits.map(String).includes(games))) notFound();
  if (!user) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries({ season, role, hero, games })) if (value) params.set(key, value);
    redirect(signInHref("/me/coach" + (params.size ? "?" + params : "")));
  }
  const data = await loadCoach(user.id, season);
  if (!data && season) notFound();
  const masthead = (
    <AccountHeader active="coach" title="My coach"
      subtitle="Review your league or inhouse games and find something to practice. Only you see this." />
  );
  if (!data) return (
    <div className="space-y-5">{masthead}
      <Card className="space-y-2 p-5">
        <h2 className="font-semibold">Waiting for your first game</h2>
        <p className="text-sm text-muted">Your review starts when a complete scorecard includes your player account.</p>
        <Link href="/me#profile-dota" className={link}>Check my Dota account →</Link>
      </Card>
    </div>
  );
  const heroes = [...new Set(data.mine.map(g => g.heroId))].map(id => ({
    id, name: heroById(id)?.name ?? "Hero " + id,
  })).sort((a, b) => a.name.localeCompare(b.name));
  const filters: Filters = { season: data.selected.id, role: role ?? "all", games: Number(games ?? 20),
    hero: hero ?? "all" };
  const selected = data.mine.filter(g =>
    (filters.role === "all" || filters.role === String(g.position ?? "unknown")) &&
    (filters.hero === "all" || Number(filters.hero) === g.heroId)).slice(0, filters.games);
  const report = analyzeCoach(selected, data.peers);
  const comparison = report.metrics.some(m => m.baseline !== null);
  const roleCount = new Set(selected.map(g => g.position)).size;
  const wins = selected.filter(g => g.won).length;
  return (
    <div className="space-y-5 [overflow-wrap:anywhere]" data-coach-report>
      {masthead}
      <FiltersForm key={JSON.stringify(filters)} value={filters} seasons={data.seasons} heroes={heroes} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{data.selected.name}{!!selected.length && <> · {wins}W {selected.length - wins}L</>}</h2>
        <div className="flex flex-wrap gap-4">
          <Link href={"/me/coach?season=" + encodeURIComponent(data.selected.id)} className={link}>Clear filters</Link>
          {!!selected.length && <a href="#coach-games" className={link}>Game review ↓</a>}
        </div>
      </div>
      {selected.length > 0 && (
        <>
          <Card className="space-y-4 p-4 sm:p-5">
            {!!(report.focus.length || report.strengths.length) && (
              <div className="grid gap-4 sm:grid-cols-2">
                {report.focus[0] && <Focus metric={report.focus[0]} />}
                {report.strengths[0] && <Focus metric={report.strengths[0]} strength />}
              </div>
            )}
            {!comparison && <p data-coach-thin className="text-sm leading-relaxed">
              {roleCount > 1 ? "Choose a single position to compare with other players." :
                selected[0].position == null ? "These games have no single recorded position. Your own stats are still available." :
                selected.length < 3 ? "Peer comparisons need three of your games in this position. Try a wider hero or game filter."
                  : !selected.some(g => g.mmr) ? "Your selected games have no recorded MMR for comparison."
                    : "There aren’t enough comparable readings in this position yet."}
              {" "}Open any stat for a practice idea.
            </p>}
            {roleCount > 1 && <nav aria-label="Review a single position" className="flex flex-wrap gap-x-4">
              {DOTA_ROLES.map(r => {
                const count = data.mine.filter(g => String(g.position) === r.key &&
                  (filters.hero === "all" || Number(filters.hero) === g.heroId)).length;
                if (!count) return null;
                const params = new URLSearchParams({ season: data.selected.id, role: r.key, hero: filters.hero,
                  games: String(filters.games) });
                return <Link className={link} key={r.key} href={"/me/coach?" + params}>
                  {r.short} · {Math.min(count, filters.games)} {count === 1 ? "game" : "games"}
                </Link>;
              })}
            </nav>}
            <details className="text-sm text-muted">
              <summary className="w-fit cursor-pointer py-1 font-medium text-info">How comparisons work</summary>
              <div className="mt-2 max-w-prose space-y-2 leading-relaxed">
                {data.selected === INHOUSE_COACH
                  ? <p>Inhouse games don’t record positions, so we work yours out from your lane and farm once OpenDota has read the replay. Ratings are the MMR you queued with. Only inhouse games are compared.</p>
                  : <p>We use your recorded position, then the confirmed lineup at game time, then a single signup role. Ratings come from the game, lineup or that season’s registration.</p>}
                <p>Each average needs three of your readings plus 20 appearances from at least five other players in that position{data.selected === INHOUSE_COACH ? "" : " this season"}. Both teams can contribute readings in a game. We look within 400 MMR of your median, then 800 if needed. Hero and game filters apply to your games only.</p>
                <p>Open a stat to review your latest game with that reading. Compare jumps to the game where it differed most, when available.</p>
                <p>Trends compare equal halves with at least three readings each. An odd middle game drops out of the trend. Missing stats never count as zero. Use the prompts to review decisions in context.</p>
              </div>
            </details>
          </Card>
          <section aria-label="Performance metrics" className="grid grid-cols-2 gap-2 sm:gap-3 xl:grid-cols-3">
            {report.metrics.map(metric => <Metric key={metric.key} metric={metric} games={selected} />)}
          </section>
        </>
      )}
      {selected.length ? <CoachGames games={selected} refresh={g => <ReplayCheck gameId={g.id} />} />
        : <EmptySelection filters={filters} games={data.mine} />}
    </div>
  );
}
