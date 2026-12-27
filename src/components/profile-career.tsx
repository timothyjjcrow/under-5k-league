import Link from "@/components/app-link";
import { InhouseCareerCard } from "@/components/inhouse-career-card";
import { PlayerSeasons } from "@/components/player-seasons";
import { ShowMore } from "@/components/show-more";
import { Card, CardBody, CardHeader, SectionTitle } from "@/components/ui";
import { heroById, heroPortrait } from "@/lib/heroes";
import type { Achievement } from "@/lib/achievements";
import type { ProfileSeasonRow } from "@/lib/profile-seasons";

/** Achievements shown on the profile before "Show all". */
const ACHIEVEMENT_PREVIEW = 4;

/**
 * The profile's career band: achievements, every season they played in, and
 * the inhouse card when it isn't already leading the page. The player card,
 * Rivals and Wrapped are linked once, under the player's name.
 */
export function ProfileCareer({
  badges,
  seasonRows,
  teamLogos,
  inhouseUserId,
}: {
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
      <SectionTitle>Career</SectionTitle>
      <div
        data-profile-cards=""
        data-wide-first={
          badges.length > 0 && seasonRows.length > 0 && inhouseUserId ? true : undefined
        }
      >
        <CareerAchievements badges={badges} preview={ACHIEVEMENT_PREVIEW} />

        <PlayerSeasons rows={seasonRows} teamLogos={teamLogos} />

        {/* Inhouse career — only stream for players with a completed game
            (players with no league games get it at the top instead). */}
        {inhouseUserId ? <InhouseCareerCard userId={inhouseUserId} /> : null}
      </div>
    </section>
  );
}

export function CareerAchievements({ badges, season = false, preview }: {
  badges: Achievement[];
  season?: boolean;
  /** Show this many, the rest behind "Show all". Omitted, all of them show. */
  preview?: number;
}) {
  if (!badges.length) return null;
  const folds = preview != null && badges.length > preview;
  return (
    <Card id="career-achievements" className="scroll-mt-28">
      <CardHeader title="Achievements"
        subtitle={season ? "Earned in this season’s imported games" : "Earned across every season's imported games"} />
      <CardBody>
        <AchievementTiles badges={folds ? badges.slice(0, preview) : badges} season={season} />
      </CardBody>
      {folds ? (
        <ShowMore showLabel={`Show all ${badges.length} achievements`} hideLabel="Show fewer">
          <CardBody className="pt-0">
            <AchievementTiles badges={badges.slice(preview)} season={season} />
          </CardBody>
        </ShowMore>
      ) : null}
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
