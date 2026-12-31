import * as React from "react";
import Link from "@/components/app-link";
import { DISCORD_INVITE_URL, MATCH_SCHEDULE } from "@/lib/constants";
import { cn, initials, teamInitials } from "@/lib/utils";
import { teamHueVar, teamInkVar } from "@/lib/team-hues";
import { rankMedalName, rankMedalTier, rankStars } from "@/lib/rank";
import { heroById, parseHeroList } from "@/lib/heroes";
import {
  DOTA_ROLES,
  parseRoleOrder,
  parseRoles,
  rolesAccessibleName,
} from "@/lib/roles";
import type { FormResult } from "@/lib/team-matches";
import { splitLinks } from "@/lib/linkify";
import { splitLeadingEmoji } from "@/lib/leading-emoji";
import { CountUp } from "./count-up";
import { NewsMedia } from "./news-media";
import { TeamLogoImage } from "./team-logo-image";
import { HeroIcon } from "./hero-icon";

// ---------- Button ----------

export type ButtonVariant =
  "primary" | "secondary" | "ghost" | "danger" | "accent" | "selected";
export type ButtonSize = "sm" | "md" | "lg";

const baseBtn =
  "inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg disabled:pointer-events-none disabled:opacity-50";

const variantClasses: Record<ButtonVariant, string> = {
  primary: "bg-brand text-brand-fg hover:bg-brand/90",
  secondary:
    "bg-surface-2 text-fg border border-line hover:border-muted/60 hover:bg-surface-2/70",
  ghost: "text-muted hover:text-fg hover:bg-surface-2/60",
  danger: "bg-danger-strong text-white hover:bg-danger-strong/90",
  accent: "bg-accent text-black hover:bg-accent/90",
  /** The chosen one of a set (a filter, a season, a team). Red is for an
   * action; the tabs and the week buttons already mark a choice in amber. */
  selected: "border border-accent/50 bg-accent/15 text-accent hover:bg-accent/20",
};

/**
 * Mobile-first heights. A button is a STANDALONE control with whitespace round
 * it, so this is the one family where the 44px touch guideline is free — unlike
 * a link inside a dense data row, where growing the hit box would just overlap
 * its neighbour's. Phones get 44 (`h-11`) for md, 40 for sm; `sm:` restores the
 * original desktop heights exactly, where the pointer is a mouse.
 */
const sizeClasses: Record<ButtonSize, string> = {
  sm: "h-10 px-3 text-sm sm:h-8",
  md: "h-11 px-4 text-sm sm:h-10",
  lg: "h-12 px-6 text-base",
};

export function buttonClasses(
  variant: ButtonVariant = "primary",
  size: ButtonSize = "md",
  className?: string,
) {
  return cn(baseBtn, variantClasses[variant], sizeClasses[size], className);
}

export function Button({
  variant = "primary",
  size = "md",
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
}) {
  return (
    <button className={buttonClasses(variant, size, className)} {...props} />
  );
}

// ---------- Card ----------

const cardTones = {
  default: "border-line bg-surface shadow-sm shadow-black/10",
  /**
   * The one card on a page that the viewer is meant to act on. Used sparingly —
   * if two cards on a screen are `feature`, neither is. Its CardHeader rule
   * steps up to `line`: the header's default `line-soft` is all but the same
   * colour as surface-3, so the rule vanished and left an unexplained gap
   * between the subtitle and the body.
   */
  feature: "border-accent/40 bg-surface-3 shadow-sm shadow-black/15 [&>:first-child]:border-line",
  /** Context that should recede: archives, reference copy, empty-ish sections. */
  quiet: "border-line-soft bg-surface/50",
} as const;

export function Card({
  className,
  interactive,
  tone = "default",
  ...props
}: React.HTMLAttributes<HTMLDivElement> & {
  interactive?: boolean;
  tone?: keyof typeof cardTones;
}) {
  return (
    <div
      className={cn(
        // Positioning keeps scrolling table descendants contained without blur.
        "relative rounded-[var(--radius)] border",
        cardTones[tone],
        interactive &&
          "transition-colors duration-150 hover:border-muted/60 hover:bg-surface-2/50 focus-within:border-accent/60 motion-reduce:transition-none",
        className,
      )}
      {...props}
    />
  );
}

export function CardHeader({
  title,
  subtitle,
  action,
  headingLevel = 3,
  focusableHeading = false,
  prominent = false,
  subtitleBelow = false,
  className,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  action?: React.ReactNode;
  /** Dashboard cards are page sections (`h2`); nested cards default to `h3`. */
  headingLevel?: 2 | 3;
  /** Allow a section jump to focus a streamed heading before hydration. */
  focusableHeading?: boolean;
  /** A larger title for a main dashboard section. */
  prominent?: boolean;
  /**
   * On a phone, give the subtitle its own full-width line under the title and
   * action. Beside a button a sentence was squeezed into half the card.
   */
  subtitleBelow?: boolean;
  className?: string;
}) {
  const Heading = headingLevel === 2 ? "h2" : "h3";
  const below = subtitleBelow && action != null;
  return (
    // flex-wrap + a basis on the title: a header whose `action` is a link
    // ("Full schedule →") keeps it inline as before, but one whose action is a
    // whole FORM wraps it to its own line instead of crushing the title. The
    // admin's Schedule & results card carries a label + datetime field + button
    // in that slot, which on a 390px phone squeezed the title into a ~60px
    // column and broke it mid-word: "Schedul / e & / results".
    <div
      className={cn(
        // px-4 py-3: the 2026-09 overhaul's density. Single-variant on
        // purpose, so a caller's own px-/py- still replaces it (twMerge keeps
        // a responsive variant the caller didn't override).
        "flex flex-wrap items-start justify-between gap-x-4 gap-y-2 border-b border-line-soft px-4 py-3",
        prominent && "items-center gap-x-3",
        className,
      )}
    >
      <div className={cn("min-w-0 flex-1", prominent ? "basis-28" : "basis-48", below && "max-sm:contents")}>
        <Heading
          tabIndex={focusableHeading ? -1 : undefined}
          className={cn(
            "font-semibold leading-snug text-fg [overflow-wrap:anywhere]",
            prominent
              ? "text-lg"
              : "text-[0.9375rem]",
            below && "max-sm:min-w-0 max-sm:flex-1 max-sm:basis-32",
          )}
        >
          {title}
        </Heading>
        {subtitle ? (
          <p
            className={cn(
              "mt-0.5 text-[13px] leading-relaxed text-muted [overflow-wrap:anywhere]",
              below && "max-sm:order-last max-sm:mt-0 max-sm:basis-full",
            )}
          >
            {subtitle}
          </p>
        ) : null}
      </div>
      {action}
    </div>
  );
}

export function CardBody({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("p-4", className)} {...props} />;
}

// ---------- Badge ----------

/**
 * Badge text sits on a 15% tint of its own colour at 12px, so each tone's TEXT
 * must clear 4.5:1 on that tint over every card surface. The bright tones
 * (success, accent) do in their own colour; red and blue don't, so brand and
 * danger use `danger-soft` and info uses `info-soft` (all ≥ 4.6:1 on
 * surface-2). Red means a problem — a live alarm, a loss, private data — so
 * good news ("Captain", "Champions", "Current season") uses accent or success.
 */
const badgeTones = {
  neutral: "bg-surface-2 text-muted border-line",
  brand: "bg-brand/15 text-danger-soft border-brand/30",
  accent: "bg-accent/15 text-accent border-accent/30",
  success: "bg-success/15 text-success border-success/30",
  info: "bg-info/15 text-info-soft border-info/30",
  danger: "bg-danger/15 text-danger-soft border-danger/30",
} as const;

export function Badge({
  tone = "neutral",
  className,
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & {
  tone?: keyof typeof badgeTones;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium",
        badgeTones[tone],
        className,
      )}
      {...props}
    />
  );
}

// ---------- Rank medal ----------

/**
 * The actual Dota 2 ranked-medal graphic: the base medallion (`rank_icon_*`)
 * with the star-ring overlay (`rank_star_*`) composited on top, both bundled
 * under `/public/ranks`. Immortal (tier 8) has no stars. Renders nothing when
 * the medal is unknown/unranked. Hover shows the medal name.
 */
export function RankMedal({
  rankTier,
  size = 24,
  showLabel = false,
  label,
  className,
}: {
  rankTier: number | null | undefined;
  size?: number;
  showLabel?: boolean;
  /**
   * What the medal is spoken and hovered as, when it stands for something
   * other than the player's own medal ("Plays at: Ancient 3 games…" on the
   * /players Pubs cell). Unset names the medal, exactly as shipped.
   */
  label?: string;
  className?: string;
}) {
  const tier = rankMedalTier(rankTier);
  if (tier === 0) return null;
  const stars = rankStars(rankTier);
  const name = rankMedalName(rankTier);
  const spoken = label ?? name;
  // 72px copies (public/ranks/72) cover every medal drawn at up to 24px on a
  // 3x phone screen: about a tenth of the 256px masters' bytes (/players
  // downloaded 374KB of medals). Larger medals, and the share pictures
  // (og-assets.ts), keep the masters.
  const dir = size <= 24 ? "/ranks/72" : "/ranks";
  const medal = (
    <span
      className="relative inline-block shrink-0"
      style={{ width: size, height: size }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={`${dir}/rank_icon_${tier}.png`}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        className="absolute inset-0 h-full w-full object-contain"
      />
      {tier < 8 && stars > 0 ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={`${dir}/rank_star_${stars}.png`}
          alt=""
          width={size}
          height={size}
          loading="lazy"
          className="absolute inset-0 h-full w-full object-contain"
        />
      ) : null}
    </span>
  );
  return (
    <span
      className={cn("inline-flex items-center gap-1.5", className)}
      title={spoken}
      role="img"
      aria-label={spoken}
    >
      {medal}
      {showLabel ? (
        <span className="text-xs font-medium text-muted">{name}</span>
      ) : null}
    </span>
  );
}

/**
 * Back-compat wrapper — every existing call site now renders the real medal
 * graphic instead of a text pill.
 */
export function RankBadge({
  rankTier,
  className,
}: {
  rankTier: number | null | undefined;
  className?: string;
}) {
  return <RankMedal rankTier={rankTier} className={className} />;
}

// ---------- Role badges ----------

const ROLE_TONE: Record<string, string> = {
  "1": "bg-rose-500/15 text-rose-300 border-rose-500/30",
  "2": "bg-amber-500/15 text-amber-300 border-amber-500/30",
  "3": "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  "4": "bg-sky-500/15 text-sky-300 border-sky-500/30",
  "5": "bg-violet-500/15 text-violet-300 border-violet-500/30",
};

/** Colored position pills (1–5) parsed from a stored roles string. */
export function RoleBadges({
  roles,
  className,
  labelled = false,
  ranked = false,
  columns = false,
  pillClassName,
}: {
  roles: string | null | undefined;
  className?: string;
  /** Classes for each pill (a smaller pill on a phone). Unset renders exactly what shipped. */
  pillClassName?: string;
  /**
   * Give the pills one accessible name ("Plays Pos 1 Carry, Pos 3 Offlane")
   * instead of bare digits with a hover-only title. Off by default, which
   * renders exactly what shipped.
   */
  labelled?: boolean;
  /**
   * The roles are a preference order (an inhouse choice, most wanted first):
   * keep that order, ring the first choice, and say "first, then" in the
   * name. Off by default, which renders exactly what shipped.
   */
  ranked?: boolean;
  /** Align each position with the same numbered column across roster rows. */
  columns?: boolean;
}) {
  const keys = ranked ? parseRoleOrder(roles) : parseRoles(roles);
  if (keys.length === 0) return null;
  const name = labelled
    ? (rolesAccessibleName(roles, { ranked }) ?? undefined)
    : undefined;
  return (
    <span
      role={labelled ? "img" : undefined}
      aria-label={name}
      className={cn("inline-flex flex-wrap items-center gap-1", className)}
    >
      {keys.map((k, i) => {
        const role = DOTA_ROLES.find((r) => r.key === k);
        const first = ranked && i === 0 && keys.length > 1;
        return (
          <span
            key={k}
            style={columns ? { gridColumn: k } : undefined}
            aria-hidden={labelled ? true : undefined}
            title={
              role
                ? `${role.short} · ${role.label}${first ? " · first choice" : ""}`
                : undefined
            }
            className={cn(
              "inline-flex h-5 min-w-5 items-center justify-center rounded border px-1 text-[11px] font-semibold tabular-nums",
              ROLE_TONE[k],
              first && "ring-1 ring-current",
              pillClassName,
            )}
          >
            {k}
          </span>
        );
      })}
    </span>
  );
}

// ---------- Player link ----------

/**
 * Grows a target's hit box by 4px on each side without moving anything: the
 * padding expands the border box (which is what hit-testing and
 * getBoundingClientRect follow) and the negative margin gives the space back to
 * the layout. On an inline element neither vertical value affects the line box
 * at all, so it is free there too.
 *
 * The reason it exists: a bare text link is exactly its line-height tall — 20px
 * at text-sm, 16px at text-xs — and WCAG 2.5.8 (AA) wants 24. An audit of 533
 * targets found 208 real failures, and 81 of them were `PlayerLink` alone.
 * Sizing the shared primitives beats sizing 200 call sites.
 *
 * THE TWO CLASSES ARE A PAIR AND twMerge WILL SPLIT THEM. Pass your own
 * `py-*` to a component that bakes this in and twMerge drops the CONFLICTING
 * `py-1` while keeping `-my-1` — margin and padding are different property
 * groups, so only one half of the pair loses. The element is then 8px SHORTER
 * in layout than it is on screen, i.e. it under-reserves rather than
 * over-reserves, and in a wrapping rack every row overlaps the one above it.
 * That shipped on three champion/roster chip racks: 26px chips reserving 18px,
 * 7 overlapping pairs on /teams at 375px, each a 2px band ~120px wide where a
 * tap opened the wrong player.
 *
 * So: a caller that sets its own vertical padding must also pass `my-0`, and
 * should check it still clears 24px on its own (the chips do — 26px).
 */
export const TAP_SAFE = "py-1 -my-1";

/**
 * The app's inline navigation link — "Full schedule →", "details →", "All
 * results →". `buttonClasses`' sibling, and it exists for the same reason: the
 * idiom was hand-written as `text-info hover:underline` at 44 call sites, so
 * every one of them was a 16-20px tall target with no focus ring.
 */
export function textLink(className?: string) {
  return cn(
    "rounded text-info hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60",
    TAP_SAFE,
    className,
  );
}

/**
 * The arrow after a link's words: "Full schedule →", or "OpenDota ↗" with
 * `out` (only for a link that leaves the site). Hidden from screen readers,
 * which otherwise read the glyph ("right arrow") as part of the link's name.
 * `textLink()` returns class names only, so the arrow is its own element:
 * keep it on the SAME source line as the words before it, or JSX drops the
 * space between them. A flex link drops that space too, so `globals.css`
 * puts it back on `data-link-arrow` where the link has no gap of its own.
 */
export function LinkArrow({ out = false }: { out?: boolean }) {
  return (
    <span aria-hidden="true" data-link-arrow="" className="font-sans">
      {out ? "↗" : "→"}
    </span>
  );
}

/**
 * The site's one "this opens" arrow, for a `<summary className="list-none">`
 * that lays out its own row. Pass the group's `rotate-180`. A plain summary
 * needs nothing: `globals.css` draws the same arrow after its text, in place
 * of the browser's triangle.
 */
export function FoldChevron({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn(
        "inline-block size-4 shrink-0 align-[-0.2em] transition-transform motion-reduce:transition-none",
        className,
      )}
    >
      <path d="m4 6 4 4 4-4" />
    </svg>
  );
}

/**
 * A label that may open with a decorative emoji ("🏆 Championship
 * contributions"). The emoji stays on screen but is hidden from screen
 * readers, which would otherwise read its name ("trophy") before the words on
 * every heading. Labels without a leading emoji render unchanged.
 */
export function EmojiLead({ text }: { text: string }) {
  const { emoji, rest } = splitLeadingEmoji(text);
  if (!emoji) return <>{text}</>;
  return (
    <>
      <span aria-hidden="true">{emoji}</span> {rest}
    </>
  );
}

/**
 * Wraps a player's name/avatar in a link to their season profile. Server-safe,
 * so it works in both server pages and the client player-pool.
 *
 * Not prefetched by default. Player links come in lists (the pool, rosters,
 * box scores, Home's "Who's in"), and every prefetched profile link runs
 * that profile's link-preview metadata on the server: about eleven queries
 * a link, so scrolling /players cost roughly ten times the page itself. A
 * click fetches the profile as it always did.
 */
export function PlayerLink({
  userId,
  className,
  children,
  prefetch = false,
}: {
  userId: string;
  className?: string;
  children: React.ReactNode;
  /** Prefetch the profile when the link scrolls into view (Next's default). */
  prefetch?: boolean;
}) {
  return (
    <Link
      href={`/players/${userId}`}
      prefetch={prefetch ? null : false}
      // min-w-6 because a Dota name can be ONE character — the live league has
      // a player called "x", whose link was an 8px-wide target. Callers that
      // pass their own min-w (rows that must truncate) still win via cn.
      className={cn(
        "inline-block min-w-6 hover:text-info hover:underline",
        TAP_SAFE,
        className,
      )}
    >
      {children}
    </Link>
  );
}

// ---------- Form strip ----------

const FORM_TONE: Record<FormResult, string> = {
  W: "bg-success/15 text-success border-success/30",
  L: "bg-danger/15 text-danger-soft border-danger/30",
  D: "bg-surface-2 text-muted border-line",
};

/** Row of recent W/L/D chips (most-recent first). Renders nothing when empty. */
export function FormStrip({
  form,
  size = 6,
  className,
}: {
  form: FormResult[];
  size?: number;
  className?: string;
}) {
  if (form.length === 0) return null;
  const spoken = form
    .map((r) => ({ W: "win", L: "loss", D: "draw" })[r])
    .join(", ");
  return (
    <span
      role="img"
      aria-label={`Recent form, newest first: ${spoken}`}
      className={cn("inline-flex items-center gap-1", className)}
    >
      {form.map((r, i) => (
        <span
          key={i}
          aria-hidden
          style={{ width: `${size * 4}px`, height: `${size * 4}px` }}
          className={cn(
            "grid place-items-center rounded border text-[11px] font-semibold",
            FORM_TONE[r],
          )}
        >
          {r}
        </span>
      ))}
    </span>
  );
}

// A kills/deaths/assists line with consistent semantic coloring — green
// kills, red deaths, blue assists — used anywhere a KDA appears (box scores,
// match history, standout games) so the stat reads the same everywhere.
// Deaths are danger-SOFT: plain danger at this small size fell under AA on
// the winners' green-tinted box score (4.4:1) and on surface-2 rows.
export function KDA({
  kills,
  deaths,
  assists,
  className,
}: {
  kills: number;
  deaths: number;
  assists: number;
  className?: string;
}) {
  return (
    <span className={cn("font-mono tabular-nums", className)}>
      <span className="text-success">{kills}</span>
      <span className="text-muted">/</span>
      <span className="text-danger-soft">{deaths}</span>
      <span className="text-muted">/</span>
      <span className="text-info">{assists}</span>
    </span>
  );
}

// ---------- Avatar ----------

export function Avatar({
  userId,
  name,
  src,
  size = 36,
  className,
}: {
  userId?: string;
  name: string;
  src?: string | null;
  size?: number;
  className?: string;
}) {
  const dim = { width: size, height: size };
  if (src) {
    // The 64px Steam rendition covers a 2x directory avatar. Leave larger
    // portraits, other CDNs and custom URLs exactly as supplied.
    const avatar = size <= 32
      ? src.replace(/^(https:\/\/avatars\.steamstatic\.com\/[a-f0-9]{40})_full\.jpg$/, "$1_medium.jpg")
      : src;
    return (
      // Steam avatars are remote user content with arbitrary hosts, so the
      // framework image optimizer cannot safely predeclare their domains.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={avatar}
        data-player-avatar={userId ?? ""}
        alt={name}
        loading="lazy"
        decoding="async"
        style={dim}
        className={cn("rounded-full object-cover", className)}
      />
    );
  }
  // Never wrap the initials: a parent's `[overflow-wrap:anywhere]` (long
  // names) otherwise breaks wide ones like "MO" onto two lines at small sizes.
  return (
    <span
      data-player-avatar={userId ?? ""}
      style={dim}
      className={cn(
        "inline-flex items-center justify-center whitespace-nowrap rounded-full bg-surface-2 text-xs font-semibold text-muted [overflow-wrap:normal]",
        className,
      )}
    >
      {initials(name)}
    </span>
  );
}

// ---------- Team crest ----------

/**
 * A team's configured logo, or a deterministic generated monogram when the
 * team has not configured one. Crests are decorative wherever they appear;
 * the adjacent team name remains the accessible label.
 */
export function TeamCrest({
  name,
  seed,
  logoUrl,
  size = 40,
  imageFit = "contain",
  fluid = false,
  className,
}: {
  name: string;
  seed: string;
  logoUrl?: string | null;
  size?: number;
  imageFit?: "contain" | "cover";
  /**
   * Sized by `className` (width, height and the initials' font size)
   * instead of `size`, so one crest can grow with the screen. `size` still
   * gives the logo its intrinsic width and height.
   */
  fluid?: boolean;
  className?: string;
}) {
  const src = logoUrl?.trim();
  // The season hue from the layout's stylesheet, else the hash hue. The
  // initials' ink comes with it: white, or near-black on the yellows.
  const hue = teamHueVar(seed);
  return (
    <span
      aria-hidden
      data-team-hue={seed}
      className={cn(
        "relative grid shrink-0 place-items-center overflow-hidden rounded-xl font-display font-bold uppercase shadow ring-1 ring-white/15",
        className,
      )}
      style={{
        ...(fluid
          ? {}
          : { width: size, height: size, fontSize: Math.round(size * 0.4) }),
        color: teamInkVar(seed),
        backgroundImage: `linear-gradient(135deg, hsl(${hue} 62% 46%), hsl(${hue} 62% 28%))`,
      }}
    >
      {teamInitials(name)}
      {src ? (
        <TeamLogoImage key={src} src={src} size={size} fit={imageFit} />
      ) : null}
    </span>
  );
}

// ---------- Skeleton ----------

/** A shimmering placeholder block for loading states. */
export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("skeleton rounded-md", className)} />;
}

// A card-shaped placeholder for streaming Suspense fallbacks. `rows` sets the
// body line count; `header` draws a title/subtitle bar. Sized to roughly match
// a populated card so streamed content swaps in with minimal layout shift.
export function CardSkeleton({
  rows = 3,
  header = true,
  className,
}: {
  rows?: number;
  header?: boolean;
  className?: string;
}) {
  return (
    <Card className={className} aria-hidden>
      {header ? (
        <div className="border-b border-line px-4 py-3">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="mt-1.5 h-3 w-24" />
        </div>
      ) : null}
      <CardBody className="space-y-2.5">
        {Array.from({ length: rows }).map((_, i) => (
          <Skeleton
            key={i}
            className={cn("h-3.5", i === rows - 1 ? "w-2/3" : "w-full")}
          />
        ))}
      </CardBody>
    </Card>
  );
}

// ---------- Sparkline ----------

/** A tiny trend line (SVG) with a soft area fill and an end dot. */
export function Sparkline({
  values,
  width = 140,
  height = 36,
  className,
}: {
  values: number[];
  width?: number;
  height?: number;
  className?: string;
}) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const pad = 3;
  const n = values.length;
  const pts = values.map((v, i) => {
    const x = pad + (i / (n - 1)) * (width - pad * 2);
    const y = height - pad - ((v - min) / range) * (height - pad * 2);
    return [x, y] as const;
  });
  const line = pts
    .map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`)
    .join(" ");
  const area = `${line} L${pts[n - 1][0].toFixed(1)},${height} L${pts[0][0].toFixed(1)},${height} Z`;
  const [ex, ey] = pts[n - 1];
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className={className}
      aria-hidden
    >
      <path d={area} fill="var(--color-accent)" opacity={0.12} />
      <path
        d={line}
        fill="none"
        stroke="var(--color-accent)"
        strokeWidth={1.5}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <circle cx={ex} cy={ey} r={2.5} fill="var(--color-accent)" />
    </svg>
  );
}

// ---------- Empty state ----------

function EmptyGlyph() {
  return (
    <svg
      width={24}
      height={24}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5v-9Z" />
      <path d="M3 7.5 12 12l9-4.5M12 12v9" opacity={0.5} />
    </svg>
  );
}

export function EmptyState({
  title,
  description,
  icon,
  action,
  compact,
  inline,
}: {
  title: string;
  description?: string;
  icon?: React.ReactNode;
  action?: React.ReactNode;
  /**
   * Half-height variant for sections that are routinely empty and are NOT the
   * point of the page (a standins list before anyone has signed up as one). The
   * full-size box is a 240px dashed rectangle; stacking two of them makes a
   * populated page read as a broken one.
   */
  compact?: boolean;
  /**
   * One left-aligned line (glyph, title, description, action) for an empty
   * list inside a card that already carries a header: about 56px where the
   * compact box is about 125. Wins over `compact`.
   */
  inline?: boolean;
}) {
  if (inline) {
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-[var(--radius)] border border-line-soft bg-surface/50 px-4 py-3">
        <div className="grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-line bg-surface-2/60 text-muted">
          {icon ?? <EmptyGlyph />}
        </div>
        <div className="min-w-0 flex-1 basis-40">
          <p className="text-sm font-semibold text-fg">{title}</p>
          {description ? (
            <p className="mt-0.5 text-xs text-muted">{description}</p>
          ) : null}
        </div>
        {action}
      </div>
    );
  }
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-3 rounded-[var(--radius)] border border-line-soft bg-surface/50 text-center",
        compact ? "gap-2 px-4 py-5" : "px-5 py-7 sm:px-6 sm:py-10",
      )}
    >
      <div
        className={cn(
          "grid place-items-center rounded-2xl border border-line bg-surface-2/60 text-muted",
          compact ? "h-9 w-9" : "h-11 w-11 sm:h-14 sm:w-14",
        )}
      >
        {icon ?? <EmptyGlyph />}
      </div>
      <div>
        <p
          className={cn(
            "font-semibold text-fg",
            compact ? "text-sm" : "text-base",
          )}
        >
          {title}
        </p>
        {description ? (
          <p
            className={cn(
              "mx-auto mt-1 max-w-sm text-muted",
              compact ? "text-xs" : "text-sm",
            )}
          >
            {description}
          </p>
        ) : null}
      </div>
      {action}
    </div>
  );
}

// ---------- LinkifiedText ----------

/**
 * Free text with bare http(s) URLs rendered as real links, and image/GIF/video
 * URLs (incl. pasted Giphy/Tenor/Klipy links, normalized in `splitLinks`)
 * rendered inline (news bodies). `images="hide"` drops media from the text
 * entirely — for compact previews (the dashboard's clamped news card) that
 * render the GIF separately below via `firstMedia` + `<NewsMedia>`.
 */
export function LinkifiedText({
  text,
  className,
  images = "inline",
  mediaLabel,
}: {
  text: string;
  className?: string;
  images?: "inline" | "hide";
  mediaLabel?: string;
}) {
  return (
    <span className={className}>
      {splitLinks(text).map((t, i) => {
        if (t.type === "link") {
          return (
            <a
              key={i}
              href={t.value}
              target="_blank"
              rel="noreferrer"
              className="break-all text-info hover:underline"
            >
              {t.value}
            </a>
          );
        }
        if (t.type === "image" || t.type === "video") {
          return images === "hide" ? null : (
            <NewsMedia
              key={i}
              src={t.value}
              kind={t.type}
              label={mediaLabel ?? "Media attached to this announcement"}
            />
          );
        }
        return <React.Fragment key={i}>{t.value}</React.Fragment>;
      })}
    </span>
  );
}

// ---------- Stat ----------

export function Stat({
  label,
  value,
  hint,
  size = "lg",
}: {
  label: string;
  value: React.ReactNode;
  hint?: string;
  /**
   * `md` drops the figure from text-3xl to text-xl. Needed wherever a Stat sits
   * in a narrow column: a W–L–D record at text-3xl wraps mid-number in the
   * dashboard's 1/3-width rail, which the caller used to patch with an inline
   * span. One knob here beats a hand-tuned override per call site.
   */
  size?: "md" | "lg";
}) {
  return (
    <div className="rounded-lg border border-line-soft bg-surface-2/30 px-4 py-3">
      <div className="text-xs font-medium text-muted">{label}</div>
      <div
        className={cn(
          "mt-1 font-display font-bold tabular-nums text-fg",
          size === "md" ? "text-xl" : "text-3xl",
        )}
      >
        {typeof value === "number" ? <CountUp value={value} /> : value}
      </div>
      {hint ? <div className="mt-0.5 text-xs text-muted">{hint}</div> : null}
    </div>
  );
}

/**
 * A horizontal band of small label/value pairs — the "here is the shape of this
 * thing in one line" summary that sits under a page title or above a table.
 * Cells wrap as whole units on phones rather than each cell ragged-wrapping its
 * own label away from its figure.
 *
 * Deliberately lighter than a row of `<Stat>` boxes: a Stat is a figure you are
 * meant to stop and read, a StatCell is context you absorb on the way past.
 */
export function StatStrip({
  children,
  spread = false,
  className,
}: {
  children: React.ReactNode;
  /**
   * Even columns across the whole band, two at least on a phone. Without it
   * the cells keep their own width and a wide band leaves its right half
   * empty.
   */
  spread?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "gap-x-6 gap-y-3 rounded-[var(--radius)] border border-line bg-surface/60 px-4 py-3 sm:px-5",
        spread
          ? "grid items-start [grid-template-columns:repeat(auto-fit,minmax(min(8rem,100%),1fr))]"
          : "flex flex-wrap items-center",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function StatCell({
  label,
  value,
  tone = "default",
  hint,
}: {
  label: string;
  value: React.ReactNode;
  tone?: "default" | "accent" | "success" | "muted";
  hint?: string;
}) {
  return (
    <div className="min-w-0">
      <div className="text-xs font-medium text-muted">{label}</div>
      <div
        className={cn(
          "mt-0.5 flex items-baseline gap-1.5 font-display text-lg font-semibold tabular-nums leading-none",
          tone === "accent"
            ? "text-accent"
            : tone === "success"
              ? "text-success"
              : tone === "muted"
                ? "text-muted"
                : "text-fg",
        )}
      >
        {value}
        {hint ? (
          <span className="font-sans text-xs font-normal text-muted">
            {hint}
          </span>
        ) : null}
      </div>
    </div>
  );
}

export function PageTitle({
  title,
  subtitle,
  action,
  compact = false,
  slim = false,
  nav,
  className,
}: {
  className?: string;
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  /**
   * One short row for a page whose first screen is its point (/inhouse: the
   * whole queue above the fold): the title, `nav` from md up and the action,
   * on the title's rule, with no margin of its own (the page spaces it) and
   * no subtitle. Off by default, which renders exactly what shipped.
   */
  compact?: boolean;
  /**
   * compact only: below sm the title is smaller (20px) and the row tighter
   * (32px, not 44), for a page whose first screen must fit a phone with its
   * browser's toolbars showing (/inhouse). Off by default, which renders
   * exactly what shipped; sm and up are the same either way.
   */
  slim?: boolean;
  /** compact only: a bare SectionNav whose tabs sit on the title's rule, from md up. */
  nav?: React.ReactNode;
}) {
  if (compact) {
    return (
      <div className={cn("flex flex-wrap items-end gap-x-6 border-b border-line-soft", className)}>
        <h1
          className={cn(
            "pb-2 font-display text-[1.75rem] font-semibold leading-tight tracking-tight text-fg [overflow-wrap:anywhere] sm:text-4xl",
            slim && "max-sm:pb-1.5 max-sm:text-xl",
          )}
        >
          {title}
        </h1>
        {nav ? <div className="hidden min-w-0 flex-1 md:block">{nav}</div> : null}
        {action ? (
          <div className={cn("ml-auto flex items-center gap-2 pb-2.5", slim && "max-sm:pb-1.5")}>
            {action}
          </div>
        ) : null}
      </div>
    );
  }
  return (
    <div className={cn("page-title mb-5 flex flex-wrap items-start justify-between gap-x-6 gap-y-3 border-b border-line-soft pb-4", className)}>
      <div className="min-w-0 flex-1 basis-64">
        <h1 className="font-display text-[1.75rem] font-semibold leading-tight tracking-tight text-fg [overflow-wrap:anywhere] sm:text-4xl">
          {title}
        </h1>
        {subtitle ? (
          <p className="mt-1 max-w-3xl text-sm leading-relaxed text-muted sm:text-[0.9375rem]">
            {subtitle}
          </p>
        ) : null}
      </div>
      {action ? (
        <div className="flex max-w-full flex-wrap items-center gap-2">
          {action}
        </div>
      ) : null}
    </div>
  );
}

// ---------- Section title ----------

/** The heading of an open section, in the same face and size on every page. */
export function SectionTitle({
  children,
  aside,
  className,
}: {
  children: React.ReactNode;
  /**
   * A short note beside the title. Don't open it with a separator: the title
   * draws its own "·" between the two, and only while they share a line.
   */
  aside?: React.ReactNode;
  className?: string;
}) {
  return (
    <h2
      className={cn(
        "flex flex-wrap items-baseline gap-x-2.5 gap-y-1 font-display text-xl font-semibold leading-snug",
        // Clips the separator when the note wraps (below); horizontal only,
        // so nothing above or below the title is cut off.
        aside ? "overflow-x-clip" : null,
        className,
      )}
    >
      <span>{children}</span>
      {aside ? (
        <span className="relative font-sans text-sm font-normal text-muted">
          {/* The separator sits in the gap before the note. When the note
              wraps to its own line (a phone), the gap is past the heading's
              left edge and the dot is clipped, so no line opens with a stray
              "·". It is decoration, left out of the heading's name. */}
          <span
            aria-hidden
            className="absolute right-full top-0 w-2.5 text-center"
          >
            ·
          </span>
          {aside}
        </span>
      ) : null}
    </h2>
  );
}

// ---------- Hero icons ----------

// The portrait itself lives in hero-icon.tsx: falling back to initials when
// the CDN fails needs client state.
export { HeroIcon };

/**
 * A grid of a player's or team's most-played heroes, each with a win-rate
 * bar colored by performance (green winning / neutral even / red losing).
 * Shared by the player profile and team pages.
 */
export function HeroPool({
  heroes,
  limit = 8,
  minGamesForRate = 0,
  columns = "viewport",
}: {
  /** `kda` is optional and additive: entries without it render byte-identical
   *  to before it existed (team pages and pub heroes pass nothing). */
  heroes: { heroId: number; games: number; wins: number; kda?: number }[];
  limit?: number;
  /**
   * Below this many games a hero shows a plain W–L with no colour and no bar:
   * "1g · 100% W" in green reads as a trend when it is one game. The bar's
   * height is kept (an invisible spacer) so rows stay even, but not its track:
   * an empty track under every tile read as a broken meter. The default 0
   * keeps every existing caller byte-identical.
   */
  minGamesForRate?: number;
  /**
   * "viewport" (the default) steps from two to four across with the screen.
   * "container" steps with the nearest `@container` instead (two, three from
   * 32rem, four from 48rem), for a pool that sits in a side rail on a
   * desktop and full width on a tablet.
   */
  columns?: "viewport" | "container";
}) {
  return (
    <div
      className={cn(
        "grid grid-cols-2 gap-2.5",
        columns === "container"
          ? "@lg:grid-cols-3 @3xl:grid-cols-4"
          : "sm:grid-cols-3 lg:grid-cols-4",
      )}
    >
      {heroes.slice(0, limit).map((h) => {
        const hero = heroById(h.heroId);
        const winPct = Math.round((h.wins / h.games) * 100);
        const judged = h.games >= minGamesForRate;
        // Green when clearly winning, red when clearly losing, neutral around even.
        const tone = winPct >= 60 ? "win" : winPct >= 40 ? "even" : "loss";
        return (
          <div
            key={h.heroId}
            className="rounded-lg border border-line bg-surface-2/40 p-2"
          >
            <div className="flex items-center gap-2">
              {hero ? (
                <HeroIcon hero={hero} size={30} />
              ) : (
                <span className="h-[30px] w-[30px] shrink-0 rounded-md border border-line/70 bg-surface-2" />
              )}
              <div className="min-w-0 text-xs">
                <div className="truncate font-medium">
                  {hero?.name ?? `Hero ${h.heroId}`}
                </div>
                <div className="text-muted">
                  {h.games}g ·{" "}
                  {judged ? (
                    <>
                      <span
                        className={cn(
                          "font-semibold",
                          tone === "win"
                            ? "text-success"
                            : tone === "loss"
                              ? "text-danger"
                              : "text-fg",
                        )}
                      >
                        {winPct}%
                      </span>{" "}
                      W
                    </>
                  ) : (
                    <span className="tabular-nums">
                      {h.wins}–{h.games - h.wins}
                    </span>
                  )}
                  {h.kda != null ? (
                    // One unit when the line wraps in a narrow tile, never a
                    // lone "KDA" on its own line.
                    <span className="whitespace-nowrap tabular-nums"> · {h.kda} KDA</span>
                  ) : null}
                </div>
              </div>
            </div>
            {judged ? (
              <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-surface-2">
                <div
                  className={cn(
                    "bar-fill h-full rounded-full",
                    tone === "win"
                      ? "bg-success/70"
                      : tone === "loss"
                        ? "bg-danger/70"
                        : "bg-muted/60",
                  )}
                  style={{ width: `${winPct}%` }}
                />
              </div>
            ) : (
              <div aria-hidden className="mt-1.5 h-1" />
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Renders a free-text favorite-heroes string as a row of hero icons, falling
 * back to plain text for any tokens we couldn't match to a hero.
 */
export function HeroList({
  value,
  size = 26,
  max = 10,
  className,
}: {
  value: string | null | undefined;
  size?: number;
  max?: number;
  className?: string;
}) {
  const { matched, unmatched } = parseHeroList(value);
  if (matched.length === 0 && unmatched.length === 0) return null;
  const shown = matched.slice(0, max);
  const extra = matched.length - shown.length;
  return (
    <span className={cn("inline-flex flex-wrap items-center gap-1", className)}>
      {shown.map((hero) => (
        <HeroIcon key={hero.id} hero={hero} size={size} />
      ))}
      {extra > 0 ? <span className="text-xs text-muted">+{extra}</span> : null}
      {unmatched.length > 0 ? (
        <span className="text-xs text-muted">{unmatched.join(", ")}</span>
      ) : null}
    </span>
  );
}

// ---------- Discord ----------

function DiscordIcon({
  size = 18,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden
      className={cn("shrink-0", className)}
    >
      <path d="M20.317 4.369a19.79 19.79 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.865-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.291a.077.077 0 0 1-.006.128 12.3 12.3 0 0 1-1.873.891.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03zM8.02 15.331c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" />
    </svg>
  );
}

function CalendarIcon({
  size = 18,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={cn("shrink-0", className)}
    >
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <path d="M16 2v4M8 2v4M3 10h18" />
    </svg>
  );
}

/**
 * Prominent "match night" callout — surfaces the weekly game slot before
 * players commit to signing up. Pass the season's `matchSchedule`; falls back
 * to the app-wide MATCH_SCHEDULE default when unset.
 */
export function ScheduleCallout({
  label,
  description,
  className,
}: {
  label?: string | null;
  /** Phase-aware guidance (may carry a link). Signup copy remains the
   *  default for other callers. */
  description?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex items-center gap-3 rounded-lg border border-info/30 bg-info/10 px-4 py-3",
        className,
      )}
    >
      <span
        aria-hidden
        className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-info/15 text-info"
      >
        <CalendarIcon size={20} />
      </span>
      <div className="min-w-0 text-sm">
        <div className="font-medium">
          Match night:{" "}
          {/* Neutral, not info blue: blue means "you can click this", and
              the time is plain text. */}
          <span className="font-semibold text-fg">
            {label || MATCH_SCHEDULE.label}
          </span>
        </div>
        <div className="text-xs text-muted">
          {description ??
            "Games run weekly. Make sure you can play before you sign up."}
        </div>
      </div>
    </div>
  );
}

/** Blurple "Join our Discord" button linking to the league invite. */
export function DiscordButton({
  label = "Join our Discord",
  size = "md",
  className,
}: {
  label?: string;
  size?: ButtonSize;
  className?: string;
}) {
  if (!DISCORD_INVITE_URL) return null;
  return (
    <a
      href={DISCORD_INVITE_URL}
      target="_blank"
      rel="noreferrer"
      className={cn(
        baseBtn,
        sizeClasses[size],
        "bg-[#5865F2] text-white hover:bg-[#4752c4]",
        className,
      )}
    >
      <DiscordIcon />
      {label}
    </a>
  );
}

export function ShieldCheckIcon({
  size = 18,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={cn("shrink-0", className)}
    >
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  );
}
