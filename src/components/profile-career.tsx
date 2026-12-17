import Link from "@/components/app-link";
import { InhouseCareerCard } from "@/components/inhouse-career-card";
import { PlayerSeasons } from "@/components/player-seasons";
import { Card, CardBody, CardHeader, SectionTitle, buttonClasses } from "@/components/ui";
import { heroById, heroPortrait } from "@/lib/heroes";
import type { Achievement } from "@/lib/achievements";
import type { ProfileSeasonRow } from "@/lib/profile-seasons";

/**
 * The profile's career band: achievements, every season they played in, and
 * the inhouse card when it isn't already leading the page.
 */
export function ProfileCareer({
  playerId,
  played,
  badges,
  seasonRows,
  teamLogos,
  inhouseUserId,
}: {
  playerId: string;
  played: boolean;
  badges: Achievement[];
  seasonRows: ProfileSeasonRow[];
  teamLogos: ReadonlyMap<string, string | null>;
  /** Set when the inhouse card belongs here rather than in the overview. */
  inhouseUserId: string | null;
}) {
  return (
    <section
      id="player-career"
      aria-label="Player career"
      className="scroll-mt-40 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionTitle>Career</SectionTitle>
        <div className="flex flex-wrap gap-2">
          {played && <Link href={`/players/${playerId}/wrapped`} className={buttonClasses("accent", "sm", "min-h-11")}>
            Season Wrapped
          </Link>}
          <Link href={`/players/${playerId}/career`} className={buttonClasses("secondary", "sm", "min-h-11")}>
            Career stats &amp; player card →
          </Link>
        </div>
      </div>
      <div
        data-profile-cards=""
        data-wide-first={
          badges.length > 0 && seasonRows.length > 0 && inhouseUserId ? true : undefined
        }
      >
        <CareerAchievements badges={badges} />

        <PlayerSeasons rows={seasonRows} teamLogos={teamLogos} />

        {/* Inhouse career — only stream for players with a completed game
            (players with no league games get it at the top instead). */}
        {inhouseUserId ? <InhouseCareerCard userId={inhouseUserId} /> : null}
      </div>
    </section>
  );
}

export function CareerAchievements({ badges, season = false }: { badges: Achievement[]; season?: boolean }) {
  if (!badges.length) return null;
  return (
    <Card>
      <CardHeader title="Achievements"
        subtitle={season ? "Earned in this season’s imported games" : "Earned across every season's imported games"} />
      <CardBody>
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
      </CardBody>
    </Card>
  );
}
