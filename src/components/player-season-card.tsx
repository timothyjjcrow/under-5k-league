import Link from "@/components/app-link";
import { RankMedal, TeamCrest } from "@/components/ui";
import { gradeTone } from "@/lib/benchmarks";
import { heroById, heroPagePath, heroPortrait } from "@/lib/heroes";
import { playerCardHonors, type PlayerCardFacts } from "@/lib/player-card";
import { teamTint } from "@/lib/team-tint";
import { cn } from "@/lib/utils";

const GRADE_TEXT = {
  success: "text-success",
  accent: "text-accent",
  default: "text-fg/80",
  muted: "text-muted",
} as const;

/** One figure on the card: a small label over its value. */
export function CardStat({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-w-0 flex-[1_1_5.75rem] rounded-md bg-bg/40 px-2.5 py-2">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-1">{children}</dd>
    </div>
  );
}

/**
 * A player's season card, in their profile header: the season and how they
 * took part, their team that season (the card washed in its colour), medal,
 * MMR, grade, most-played heroes and honors. The grade and heroes cover every
 * season they played, so their labels say "Career" under a season's name.
 * Drawn only from playerCardFacts, the same facts their link picture shows
 * (OgPlayerCard).
 * `form` is their league record, streak, KDA and team place: one summary, so
 * the page under the header never repeats it.
 * `roleText` is profileCardRoleText's: the name row already badges a live
 * Captain or Standin.
 */
export function PlayerSeasonCard({
  facts,
  roleText,
  form,
  className,
}: {
  facts: PlayerCardFacts;
  roleText: string | null;
  /** Their league figures (ProfileForm), leading the same row. */
  form?: React.ReactNode;
  className?: string;
}) {
  const honors = playerCardHonors(facts);
  const hasStats =
    !!form || facts.rankTier != null || facts.mmr != null || facts.grade != null;
  return (
    <div
      data-testid="player-season-card"
      className={cn(
        "relative min-w-0 overflow-hidden rounded-lg border border-line bg-surface",
        className,
      )}
    >
      {facts.team ? (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          {...teamTint(facts.team.id)}
        />
      ) : null}
      <div className="relative flex flex-wrap items-start gap-3 p-4">
        {facts.season ? (
          <div className="min-w-0 basis-full sm:flex sm:flex-wrap sm:items-center sm:justify-between sm:gap-x-4">
            <p className="text-xs font-medium text-muted [overflow-wrap:anywhere]">
              {facts.season.name}
              {roleText ? ` · ${roleText}` : null}
            </p>
            {facts.team ? (
              <Link
                href={`/teams/${facts.team.id}`}
                className="mt-1 flex min-h-11 min-w-0 items-center gap-2.5 rounded font-display text-lg font-semibold leading-tight text-fg hover:text-info sm:mt-0"
              >
                <TeamCrest
                  name={facts.team.name}
                  seed={facts.team.id}
                  logoUrl={facts.team.logoUrl}
                  size={32}
                  imageFit="cover"
                  className="rounded-lg"
                />
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {facts.team.name}
                </span>
              </Link>
            ) : null}
          </div>
        ) : null}
        {hasStats ? (
          // One to seven figures: each row's last ones widen to fill it, and
          // three share a row in a phone-wide card.
          <dl className="flex min-w-0 basis-full flex-wrap gap-2">
            {form}
            {facts.rankTier != null ? (
              <CardStat label="Medal">
                {/* The name under the medal, so a narrow cell never clips it. */}
                <RankMedal
                  rankTier={facts.rankTier}
                  size={32}
                  showLabel
                  className="flex-col items-start gap-1"
                />
              </CardStat>
            ) : null}
            {facts.mmr != null ? (
              <CardStat label="Signup MMR">
                <span className="font-display text-xl font-bold leading-none tabular-nums text-fg">
                  {facts.mmr}
                </span>
              </CardStat>
            ) : null}
            {facts.grade ? (
              <CardStat label="Career grade">
                <span
                  className={cn(
                    "font-display text-xl font-bold leading-none",
                    GRADE_TEXT[gradeTone(facts.grade.overall)],
                  )}
                >
                  {facts.grade.overall}
                </span>
                {facts.grade.strength ? (
                  <span className="mt-1 block text-xs text-muted [overflow-wrap:anywhere]">
                    Strength: {facts.grade.strength}
                  </span>
                ) : null}
              </CardStat>
            ) : null}
          </dl>
        ) : null}
        {facts.heroes.length > 0 ? (
          <div className="min-w-0 flex-[1_1_13rem]">
            <p className="text-xs text-muted">Career heroes</p>
            <ul className="mt-1.5 grid grid-cols-3 gap-2">
              {facts.heroes.map((h) => {
                const hero = heroById(h.heroId);
                return (
                  <li key={h.heroId} className="min-w-0 text-center text-xs [overflow-wrap:anywhere]">
                    {hero ? (
                      <Link
                        href={heroPagePath(hero)}
                        title={`League stats for ${h.name}`}
                        className="flex flex-col items-center gap-1 rounded-md leading-tight hover:bg-bg/40 hover:text-info hover:underline"
                      >
                        <span aria-hidden className="h-10 w-full max-w-22 rounded-md bg-surface-2 bg-cover bg-center ring-1 ring-white/15"
                          style={{ backgroundImage: 'url("' + heroPortrait(hero) + '")' }} />
                        <span>{h.name}</span>
                        {h.leagueRecord && (
                          <span className="text-muted tabular-nums">
                            {h.leagueRecord.wins}W {h.leagueRecord.losses}L
                          </span>
                        )}
                      </Link>
                    ) : (
                      <span>{h.name}</span>
                    )}
                    {h.pubs ? (
                      <span className="text-xs text-muted">pubs</span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
        {honors.length > 0 ? (
          <p className="basis-full text-sm text-muted">{honors.join(" · ")}</p>
        ) : null}
      </div>
    </div>
  );
}
