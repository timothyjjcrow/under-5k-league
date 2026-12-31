import { cache } from "react";
import { HeroIcon } from "@/components/ui";
import { draftHabits, hasHabits, type DraftHabitGame, type HabitHero } from "@/lib/draft-habits";
import { loadGameStories } from "@/lib/game-story-service";
import { heroById } from "@/lib/heroes";
import { prisma } from "@/lib/prisma";

/**
 * Both teams' games this season with their sides, box scores and stories. The
 * preview's scouting card and the caster sheet read the same rows.
 */
export const loadTeamGames = cache(async function loadTeamGames(seasonId: string, homeTeamId: string, awayTeamId: string) {
  const ids = [homeTeamId, awayTeamId];
  const games = await prisma.game.findMany({
    where: { match: { seasonId }, OR: [{ radiantTeamId: { in: ids } }, { direTeamId: { in: ids } }] },
    select: { matchId: true, dotaMatchId: true, radiantTeamId: true, direTeamId: true, radiantWin: true, players: true },
    orderBy: [{ startTime: "asc" }, { id: "asc" }],
  });
  const stories = await loadGameStories(games.map((g) => g.dotaMatchId));
  return games.map((g) => ({ ...g, story: stories.get(g.dotaMatchId) ?? null }));
});

export type TeamGame = Awaited<ReturnType<typeof loadTeamGames>>[number];

/** What one team bans and picks first, from its own games. Nothing until a
 *  hero shows up twice. */
export function DraftHabits({ teamId, games }: { teamId: string; games: readonly TeamGame[] }) {
  const habits = draftHabits(teamId, games.flatMap((g): DraftHabitGame[] => g.story ? [{ ...g, story: g.story }] : []));
  if (!hasHabits(habits)) return null;
  return (
    <section aria-label="Draft habits" className="space-y-2">
      <h3 className="text-[11px] font-medium uppercase tracking-wider text-muted">
        Draft habits <span className="normal-case tracking-normal">· {habits.games} games this season</span>
      </h3>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2 text-sm">
        <Habit label="Usually bans" verb="banned" heroes={habits.bans} />
        <Habit label="Picks early" verb="picked in their first two" heroes={habits.openers} />
        <Habit label="Banned against them" verb="banned against them" heroes={habits.bannedAgainst} />
      </dl>
    </section>
  );
}

function Habit({ label, verb, heroes }: { label: string; verb: string; heroes: HabitHero[] }) {
  if (!heroes.length) return null;
  return (
    <>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="flex min-w-0 flex-wrap items-center gap-1">
        {heroes.map(({ heroId, times, wins }) => {
          const hero = heroById(heroId);
          const name = hero?.name ?? `Hero ${heroId}`;
          return (
            <span key={heroId} role="img" title={`${name}: ${verb} ${times} times, won ${wins}`}
              aria-label={`${name}: ${verb} ${times} times, won ${wins}`}
              className="inline-flex items-center gap-1 rounded border border-line bg-surface-2/50 px-1 py-px text-[11px]">
              {hero ? <HeroIcon hero={hero} size={20} /> : <span aria-hidden>{name}</span>}
              <span aria-hidden className="tabular-nums text-muted">×{times}</span>
            </span>
          );
        })}
      </dd>
    </>
  );
}

