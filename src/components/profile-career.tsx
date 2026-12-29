import Link from "@/components/app-link";
import { Card, CardBody, CardHeader, LinkArrow } from "@/components/ui";
import { heroById, heroPortrait } from "@/lib/heroes";
import type { Achievement } from "@/lib/achievements";

/** Every achievement they have earned, in one season or all of them. */
export function CareerAchievements({ badges, season = false }: {
  badges: Achievement[];
  season?: boolean;
}) {
  if (!badges.length) return null;
  return (
    <Card id="career-achievements" className="scroll-mt-28">
      <CardHeader headingLevel={2} title="Achievements"
        subtitle={season ? "Earned in this season’s imported games" : "Earned across every season's imported games"} />
      <CardBody>
        <AchievementTiles badges={badges} season={season} />
      </CardBody>
    </Card>
  );
}

function AchievementTiles({ badges, season }: { badges: Achievement[]; season: boolean }) {
  return (
        <ul className="grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr))]">
          {badges.map(b => {
            const { source } = b;
            const hero = source && heroById(source.heroId);
            const content = (
              <>
                <span aria-hidden className="text-xl leading-none">{b.emoji}</span>
                <span className="min-w-0 flex-1">
                  <span className="font-semibold">{b.label}</span>
                  {b.count > 1 && <span className="ml-1.5 font-semibold tabular-nums text-accent">×{b.count}</span>}
                  <span className="block text-xs text-muted">
                    {season && b.key === "centurion" ? "100+ kills this season" : b.desc}
                  </span>
                </span>
                {source && (
                  <span className="flex shrink-0 items-center gap-2 text-xs text-info">
                    {hero && (
                      <span aria-hidden className="h-6 w-10 rounded bg-cover bg-center"
                        style={{ backgroundImage: 'url("' + heroPortrait(hero) + '")' }} />
                    )}
                    <span className="sr-only">{hero?.name ?? "Game"}, open box score</span>
                    <LinkArrow />
                  </span>
                )}
              </>
            );
            const tile = "flex h-full items-center gap-3 rounded-lg border border-line-soft bg-surface-2/50 px-3 py-2 text-sm";
            return (
              <li key={b.key} className="min-w-0">
                {source ? (
                  <Link data-achievement={b.key}
                    href={"/matches/" + encodeURIComponent(source.matchId) + "#game-" + encodeURIComponent(source.gameId)}
                    className={tile + " hover:border-accent"}>
                    {content}
                  </Link>
                ) : <div className={tile}>{content}</div>}
              </li>
            );
          })}
        </ul>
  );
}
