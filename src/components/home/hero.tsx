import Link from "@/components/app-link";
import type { ReactNode } from "react";
import { SectionNav } from "@/components/section-nav";
import { Carving } from "@/components/carving/carving";
import styles from "./hero.module.css";
import { Badge, LinkArrow, TeamCrest, textLink } from "@/components/ui";
import type { SessionUser } from "@/lib/auth";
import type { SlateMatch } from "@/lib/schedule";
import { GAME_SERVER_REGION } from "@/lib/constants";
import type { DefendingChampion } from "@/lib/official-champion";
import {
  leagueEligibilityLine,
  leaguePitch,
  seasonPhaseLabel,
  seasonPhaseTone,
} from "@/lib/season-copy";
import { cn } from "@/lib/utils";

/**
 * Home's shared hero: the season marquee every phase renders, its step rail,
 * and the lines that sit with it. Each season phase fills the hero's slots
 * through a builder in its own view file (signups-view, draft-view,
 * season-view, complete-view), and src/app/page.tsx loads the data, picks the
 * phase and draws the one <Hero>. With no active season, offseason-view draws
 * its own.
 */

/** What a phase puts in the hero: its CTA buttons, its counts, its panel. */
export type HeroParts = {
  action?: ReactNode;
  meta?: ReactNode;
  aside?: ReactNode;
  /** The viewer's own second card: where their team stands. */
  second?: ReactNode;
};

/** The viewer as the phase builders need them, worked out once by Home. */
export type HomeViewer = {
  user: SessionUser | null;
  /** An ACTIVE signup this season, player or standin. */
  isActiveReg: boolean;
  /** A signup an admin removed. */
  isRemovedReg: boolean;
  /** A designated captain this season. */
  captaining: boolean;
  /** From the draft through the playoffs, with no team and no signup: the
   *  late standin signup is on offer. */
  standinRegistrationOpen: boolean;
};

const PHASE_ORDER = [
  "SIGNUPS",
  "DRAFT",
  "REGULAR_SEASON",
  "PLAYOFFS",
  "COMPLETE",
] as const;

export const PHASE_STEP: Record<string, string> = {
  SIGNUPS: "Signups",
  DRAFT: "Draft",
  REGULAR_SEASON: "Season",
  PLAYOFFS: "Playoffs",
  COMPLETE: "Champion",
};

/** One hero figure: a big number and a muted label ("12 players signed up"). */
export function HeroStat({
  value,
  label,
  tone,
}: {
  value: number;
  label: string;
  tone?: "accent";
}) {
  return (
    <span className="flex items-baseline gap-1.5">
      <span
        className={cn(
          "font-display text-2xl font-bold tabular-nums sm:text-3xl",
          tone === "accent" ? "text-accent" : "text-fg",
        )}
      >
        {value}
      </span>
      <span className="text-sm text-muted">{label}</span>
    </span>
  );
}

/** For a visitor: the painting, what the league is and how to join. For a
 * signed-in player (`slim`): a strip of it with the season's name, then what
 * is theirs (their next match, what waits on them, where their team stands),
 * then the league's own numbers. An aside must always render something, even
 * on a bye. */
export function Hero({
  phase,
  phaseLabel,
  active,
  title,
  subtitle,
  pitch,
  action,
  meta,
  aside,
  second,
  rail,
  slim = false,
}: {
  phase: string | null;
  phaseLabel?: string;
  active?: boolean;
  title: string;
  /** The phase in one sentence; "" renders nothing. */
  subtitle: string;
  /** What the league is, for a signed-out visitor (see LeaguePitch). */
  pitch?: ReactNode;
  action?: ReactNode;
  meta?: ReactNode;
  aside?: ReactNode;
  second?: ReactNode;
  rail?: ReactNode;
  slim?: boolean;
}) {
  const live = active ?? (!!phase && phase !== "COMPLETE");
  const control =
    aside ??
    (action ? (
      <HeroActions>{action}</HeroActions>
    ) : null);
  const league = meta ? (
    <div
      className={cn(
        styles.stats,
        "flex flex-wrap items-center gap-x-4 gap-y-1.5",
        !slim && "mt-3 sm:mt-5",
      )}
    >
      {meta}
    </div>
  ) : null;
  const panel = control ? (
    <div className={cn(styles.panel, !aside && styles.actions)}>{control}</div>
  ) : null;
  return (
    <section
      id={phase === "REGULAR_SEASON" ? "season-overview" : undefined}
      className={cn(styles.hero, "scroll-mt-32")}
      data-phase={phase}
      data-slim={slim || undefined}
    >
      <div className={styles.banner}>
        <Carving place="home" />
        <div className={styles.copy}>
          <div
            className={cn(
              styles.eyebrow,
              "flex flex-wrap items-center gap-x-3 gap-y-1.5",
            )}
          >
            {phase ? (
              <Badge
                tone={seasonPhaseTone(phase)}
                className="gap-1.5 px-2.5 py-1 font-semibold"
              >
                {live ? (
                  <span
                    aria-hidden
                    className="h-1.5 w-1.5 rounded-full bg-current"
                  />
                ) : null}
                {phaseLabel ?? seasonPhaseLabel(phase)}
              </Badge>
            ) : null}
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-fg max-md:rounded-full max-md:bg-bg/80 max-md:px-2 max-md:py-1">
              <svg
                aria-hidden
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
              >
                <circle cx="12" cy="12" r="10" />
                <ellipse cx="12" cy="12" rx="4.5" ry="10" />
                <path d="M2 12h20" />
              </svg>
              <span className="sr-only">Game servers: </span>
              {GAME_SERVER_REGION}
            </span>
          </div>
          <h1
            className={cn(
              styles.title,
              "font-display font-bold text-white [overflow-wrap:anywhere]",
            )}
          >
            {title}
          </h1>
          {phase !== "REGULAR_SEASON" && subtitle && !slim ? (
            <p className="mt-2 text-sm leading-relaxed text-fg">{subtitle}</p>
          ) : null}
          {pitch}
          {slim ? null : league}
        </div>
        {slim ? null : panel}
      </div>
      {slim ? (
        <div className={styles.mine}>
          {phase !== "REGULAR_SEASON" && subtitle ? (
            <p className="col-span-full text-sm leading-relaxed text-fg">{subtitle}</p>
          ) : null}
          {panel}
          {second ? <div className="min-w-0">{second}</div> : null}
          {league ? <div className="col-span-full">{league}</div> : null}
        </div>
      ) : null}
      {rail ? (
        <div
          className={cn(styles.rail, "max-lg:has-[[data-shortcuts]]:hidden")}
        >
          {rail}
        </div>
      ) : null}
    </section>
  );
}

/** The phase's buttons side by side, each as wide as its words. On a phone
 * they share the row. Lines of text under them take their own. */
function HeroActions({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm [&>:not(a)]:basis-full [&>a]:h-11 [&>a]:flex-auto [&>a]:px-3 [&>a]:text-sm [&>a]:font-semibold [&>a]:shadow-sm sm:[&>a]:flex-none sm:[&>a]:px-5 [&>a>span[aria-hidden]]:hidden">
      {children}
    </div>
  );
}

/** Keep a short route between the long sections on narrow screens. Outside
 * the hero so the bar can follow the page as the match list scrolls away. */
export function DashboardNav({ matches }: { matches: SlateMatch[] }) {
  const items = [
    { id: "season-overview", label: "Season" },
    ...(matches.length ? [{ id: "this-week", label: "Matches" }] : []),
    { id: "standings", label: "Standings" },
  ];
  return (
    <div
      className={cn(
        styles.mobileNav,
        "z-20 -mt-3 bg-bg/95 backdrop-blur-lg lg:hidden [@media(min-height:640px)]:sticky [@media(min-height:640px)]:top-16 [&_li]:grow [&_a]:w-full [&_a]:justify-center [&_a]:px-1 max-[370px]:[&_a]:text-[13px]",
      )}
    >
      <SectionNav
        items={items}
        openNested="marked"
        label="Dashboard sections"
      />
    </div>
  );
}

/** One short row. On a phone the phase badge already supplies the current
 * step, so the rail emphasizes what's next. */
export function SeasonTimeline({
  phase,
  matches,
}: {
  phase: string;
  matches: SlateMatch[];
}) {
  // With the rail stacked below the fixtures, it can take many swipes to
  // find the table. Offer direct jumps only to available sections.
  const shortcuts = phase === "REGULAR_SEASON" && matches.length > 0;
  const current = PHASE_ORDER.findIndex((p) => p === phase);
  const next = PHASE_ORDER[current + 1];
  return (
    <>
      {shortcuts ? null : (
        <div
          aria-hidden
          className="flex items-center justify-between gap-2 text-xs sm:hidden"
        >
          <div className="flex gap-1">
            {PHASE_ORDER.map((p, i) => (
              <span
                key={p}
                className={cn(
                  "h-1 w-4 rounded-full",
                  i <= current ? "bg-accent" : "bg-line",
                )}
              />
            ))}
          </div>
          <span className="text-muted">
            {next ? (
              <>
                Next up{" "}
                <strong className="ml-1 font-semibold text-fg">
                  {PHASE_STEP[next]}
                </strong>
              </>
            ) : (
              "Season complete"
            )}
          </span>
        </div>
      )}
      <ol
        aria-label="Season progress"
        data-shortcuts={shortcuts ? "" : undefined}
        className={cn(
          "flex items-center",
          shortcuts ? "max-lg:sr-only" : "max-sm:sr-only",
        )}
      >
        {PHASE_ORDER.map((p, i) => {
          const done = i < current;
          const isCurrent = i === current;
          return (
            <li
              key={p}
              aria-current={isCurrent ? "step" : undefined}
              className={cn(
                "flex items-center gap-2 text-xs font-medium",
                i > 0 && "flex-1",
                isCurrent ? "text-accent" : "text-muted",
              )}
            >
              {i > 0 ? (
                <span
                  aria-hidden
                  className={cn(
                    "mx-2 h-px flex-1",
                    i <= current ? "bg-accent/50" : "bg-line",
                  )}
                />
              ) : null}
              <span
                aria-hidden
                className={cn(
                  "grid size-5 place-items-center rounded-full border font-semibold",
                  isCurrent
                    ? "border-accent bg-accent text-bg"
                    : done
                      ? "border-accent/40 text-accent"
                      : "border-line",
                )}
              >
                {done ? "✓" : i + 1}
              </span>
              {PHASE_STEP[p]}
              {done && <span className="sr-only"> (done)</span>}
            </li>
          );
        })}
      </ol>
    </>
  );
}

/**
 * "Defending champions: Radiant Raccoons (Season 9) →", one line under the
 * hero from the offseason until the next season crowns someone. The link goes
 * to that season's page, where the final and the rosters are.
 */
export function DefendingChampionLine({
  champion,
  className,
}: {
  champion: DefendingChampion;
  className?: string;
}) {
  return (
    <p
      className={cn(
        "flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted",
        className,
      )}
    >
      <TeamCrest
        name={champion.teamName}
        seed={champion.teamId}
        logoUrl={champion.logoUrl}
        size={20}
        className="rounded"
      />
      <span>Defending champions:</span>
      <Link
        href={`/seasons/${champion.seasonId}`}
        className={cn(
          textLink(),
          "min-w-0 font-medium [overflow-wrap:anywhere]",
        )}
      >
        {champion.teamName} ({champion.seasonName}) <LinkArrow />
      </Link>
    </p>
  );
}

/**
 * The league in one sentence plus who can join and when games are, for a
 * signed-out visitor on Home (signups and the offseason). Nothing else above
 * the fold said what the league is. No step strip: the hero's season
 * timeline already shows the steps.
 */
export function LeaguePitch({
  matchNight,
  pollOpen = false,
}: {
  matchNight: string | null;
  /** A match-night poll is open, so the night isn't settled yet. */
  pollOpen?: boolean;
}) {
  return (
    <>
      <p className="mt-2 text-sm leading-relaxed text-fg">{leaguePitch()}</p>
      <p className="mt-1.5 text-sm text-muted">
        {leagueEligibilityLine(matchNight, pollOpen)}
      </p>
    </>
  );
}
