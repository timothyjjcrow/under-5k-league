import Link from "@/components/app-link";
import { Card, CardBody, CardHeader } from "@/components/ui";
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
      <CardHeader title="Achievements"
        subtitle={season ? "Earned in this season’s imported games" : "Earned across every season's imported games"} />
      <CardBody>
        <AchievementTiles badges={badges} season={season} />
      </CardBody>
    </Card>
  );
}

function AchievementTiles({ badges, season }: { badges: Achievement[]; season: boolean }) {
  return (
        <ul className="grid gap-2.5 [grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr))]">
          {badges.map(b => {
            const { source } = b;
            const hero = source && heroById(source.heroId);
            const content = (
              <>
                <span className="flex items-center gap-2">
                  <span aria-hidden className="text-lg">{b.emoji}</span>
                  <span className="font-display text-lg font-semibold">{b.label}</span>
                  {b.count > 1 && <span className="font-semibold tabular-nums text-accent">×{b.count}</span>}
                </span>
                <span className="block text-xs text-muted">
                  {season && b.key === "centurion" ? "100+ kills this season" : b.desc}
                </span>
                {source && (
                  <span className="mt-3 flex items-center gap-2 text-xs font-medium text-info">
                    {hero && (
                      <span aria-hidden className="h-6 w-10 rounded bg-cover bg-center"
                        style={{ backgroundImage: 'url("' + heroPortrait(hero) + '")' }} />
                    )}
                    {hero?.name ?? "Game"} · Open box score →
                  </span>
                )}
              </>
            );
            const tile = "block h-full rounded-lg border border-line bg-linear-to-br from-surface-3 to-surface-2/30 px-3.5 py-3 text-sm";
            return (
              <li key={b.key} className="min-w-0">
                {source ? (
                  <Link data-achievement={b.key}
                    href={"/matches/" + encodeURIComponent(source.matchId) + "#game-" + encodeURIComponent(source.gameId)}
                    className={tile + " hover:border-info"}>
                    {content}
                  </Link>
                ) : <div className={tile}>{content}</div>}
              </li>
            );
          })}
        </ul>
  );
}
