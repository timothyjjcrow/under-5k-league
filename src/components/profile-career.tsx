import Link from "@/components/app-link";
import { InhouseCareerCard } from "@/components/inhouse-career-card";
import { PlayerSeasons } from "@/components/player-seasons";
import { Card, CardBody, CardHeader, SectionTitle, buttonClasses } from "@/components/ui";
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
        <ul className="grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(100%,14rem),1fr))]">
          {badges.map(b => (
            <li key={b.key} className="flex min-w-0 items-start gap-2.5 rounded-lg border border-line bg-surface-2/50 px-3 py-2">
              <span aria-hidden className="text-lg leading-6">{b.emoji}</span>
              <span className="min-w-0">
                <span className="block text-sm font-medium">
                  {b.label}
                  {b.count > 1 && <span className="ml-1.5 font-mono text-xs tabular-nums text-muted">×{b.count}</span>}
                </span>
                <span className="block text-xs text-muted">
                  {season && b.key === "centurion" ? "100+ kills this season" : b.desc}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </CardBody>
    </Card>
  );
}
