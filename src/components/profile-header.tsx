import Link from "@/components/app-link";
import { ContextBackLink } from "@/components/context-back-link";
import { PlayerSeasonCard } from "@/components/player-season-card";
import { ShareButton } from "@/components/share-button";
import { DiscordTag } from "@/components/discord-tag";
import {
  Avatar,
  Badge,
  LinkArrow,
  RoleBadges,
  textLink,
} from "@/components/ui";
import { heroPortrait, type Hero } from "@/lib/heroes";
import {
  championTitles,
  playerCardHasContent,
  profileCardRoleText,
  type PlayerCardFacts,
} from "@/lib/player-card";
import { pubTitle, pubToken } from "@/lib/player-pool";
import {
  pubHasWindow,
  type PoolPub,
  type PubActivity,
} from "@/lib/pub-stats";
import { roleLabels } from "@/lib/roles";
import { cn } from "@/lib/utils";

/**
 * A joined player's profile header: the back link, then the banner with their
 * name, badges and titles, signup and pub facts, outbound links,
 * members-only contact, their season card and their own About text. Every
 * fact arrives precomputed; the page decides what is shown and to whom.
 */
export function ProfileHeader({
  user,
  isSelf,
  poolListed,
  canSeeLeagueContact,
  comparable,
  signatureHero,
  isCaptain,
  isStandin,
  wantsCaptainNow,
  subtitle,
  editSignupLink,
  signup,
  pubScout,
  pubLast,
  nowMs,
  accountId,
  card,
  signupAbout,
}: {
  user: {
    id: string;
    name: string;
    avatar: string | null;
    role: string;
    profileUrl: string | null;
    discordName: string;
    discordId: string | null;
    fhUnavailable: boolean | null;
  };
  isSelf: boolean;
  /** An active season exists, so the menus list /players (site-nav). With
   *  none, the pool is empty and the menus hide it; so does the back link. */
  poolListed: boolean;
  /** The shared league-contact policy (canViewLeagueContact): the Discord
   *  tokens and the private-match-data flag are members-only. */
  canSeeLeagueContact: boolean;
  /** Has an imported league game, so the Compare page can list them. */
  comparable: boolean;
  /** Banner backdrop: their most-played or first favorite hero. */
  signatureHero: Hero | null;
  isCaptain: boolean;
  isStandin: boolean;
  wantsCaptainNow: boolean;
  /** A season line under the name, for when their card names no season. */
  subtitle: string | null;
  /** Their own profile while the current season is theirs to sign up for or
   *  edit: the "Edit your signup" link. Never under a past season. */
  editSignupLink: boolean;
  /** Their ACTIVE signup this season, if any. */
  signup: { roles: string } | null;
  pubScout: PoolPub | null;
  pubLast: PubActivity | null;
  nowMs: number;
  accountId: number | null;
  /** playerCardFacts: their season card, and the titles beside their name. */
  card: PlayerCardFacts;
  /** What they wrote about themselves on the signup. */
  signupAbout: string | null;
}) {
  const roles = roleLabels(signup?.roles);
  const titles = championTitles(card.titles);
  const hasLinks = Boolean(user.profileUrl || accountId || canSeeLeagueContact);
  const showPubRecord = pubScout && pubHasWindow(pubScout);
  const longBio =
    signupAbout &&
    (signupAbout.length > 280 || signupAbout.split("\n").length > 4);
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        {poolListed ? (
          <ContextBackLink href="/players" className={textLink("text-sm")}>
            ← All players
          </ContextBackLink>
        ) : null}
        <span className="ml-auto flex flex-wrap items-center gap-x-4 gap-y-2">
          {/* Compare lists players with an imported league game (the same
              trusted lines as gameRows); anyone else, such as a standin who
              never played, would open onto "Player unavailable". */}
          {comparable ? (
            <Link
              href={`/players/compare?a=${user.id}`}
              className={textLink("text-sm")}
            >
              Compare vs… <LinkArrow />
            </Link>
          ) : null}
          <ShareButton path={`/players/${user.id}`} title={user.name} />
        </span>
      </div>
      <div className="overflow-hidden rounded-[var(--radius)] border border-line bg-surface">
        <div
          className={cn(
            "grid",
            playerCardHasContent(card) &&
              "lg:grid-cols-[minmax(0,1fr)_minmax(18rem,32%)]",
          )}
        >
          <div className="relative isolate flex min-w-0 items-end overflow-hidden bg-linear-to-br from-surface-2 via-surface to-bg">
            <div aria-hidden className="hero-grid pointer-events-none absolute inset-0 opacity-50" />
            {signatureHero ? (
              <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 w-3/4 sm:w-2/3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={heroPortrait(signatureHero)}
                  alt=""
                  className="h-full w-full object-cover object-[center_35%] opacity-85 mask-l-from-25% mask-l-to-100%"
                />
              </div>
            ) : null}
            <div aria-hidden className="pointer-events-none absolute inset-0 bg-linear-to-t from-bg via-bg/45 to-transparent" />
            <div className="relative grid w-full min-w-0 grid-cols-[auto_minmax(0,1fr)] items-end gap-x-3 gap-y-3 px-4 pt-12 pb-5 sm:gap-x-5 sm:px-6 sm:pt-16 sm:pb-6 lg:px-8 lg:pt-20 lg:pb-8">
              <Avatar
                name={user.name}
                src={user.avatar}
                size={72}
                className="rounded-xl bg-surface-2 text-2xl font-display font-bold text-fg shadow-lg ring-1 ring-white/25 max-sm:h-14! max-sm:w-14!"
              />
              <div className="min-w-0">
                <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
                  <h1 className="font-display text-4xl font-bold leading-none tracking-tight text-white [overflow-wrap:anywhere] sm:text-5xl lg:text-6xl">
                    {user.name}
                  </h1>
                  {/* Every title they won, newest first: three, then a count.
                      A long season name wraps inside its badge. */}
                  {titles.shown.map((title, i) => (
                    <Badge
                      // Two seasons may share a name.
                      key={`${i}-${title}`}
                      tone="accent"
                      className="max-w-full [overflow-wrap:anywhere]"
                    >
                      <span aria-hidden>🏆</span> {title}
                    </Badge>
                  ))}
                  {titles.more.length > 0 ? (
                    <Badge tone="accent" title={titles.more.join(", ")}>
                      +{titles.more.length} more
                      <span className="sr-only">
                        {` titles: ${titles.more.join(", ")}`}
                      </span>
                    </Badge>
                  ) : null}
                </div>
                {subtitle || editSignupLink ? (
                  <div className="mt-1 text-sm text-muted">
                    {subtitle}
                    {subtitle && editSignupLink ? " · " : null}
                    {editSignupLink ? (
                      <Link href="/me" className={textLink()}>
                        Edit your signup <LinkArrow />
                      </Link>
                    ) : null}
                  </div>
                ) : null}
              </div>
              <div className="col-span-full flex min-w-0 flex-wrap items-center gap-2 empty:hidden">
                {user.role === "ADMIN" ? (
                  <Badge tone="accent">Admin</Badge>
                ) : null}
                {isCaptain ? <Badge tone="accent">Captain</Badge> : null}
                {isStandin ? <Badge tone="info">Standin</Badge> : null}
                {wantsCaptainNow ? (
                  <Badge tone="neutral">Wants to captain</Badge>
                ) : null}
                {roles.length > 0 ? (
                  <span className="flex items-center gap-2 text-xs font-medium text-fg">
                    Positions <RoleBadges roles={signup?.roles} labelled />
                  </span>
                ) : null}
              </div>
            </div>
          </div>
          {playerCardHasContent(card) ? (
            <PlayerSeasonCard
              facts={card}
              roleText={profileCardRoleText(card, {
                captain: isCaptain,
                standin: isStandin,
              })}
              className="rounded-none border-0 border-t lg:border-t-0 lg:border-l"
            />
          ) : null}
        </div>
        {hasLinks || showPubRecord || pubLast?.quiet ? (
          <div className="space-y-3 border-t border-line-soft bg-bg/35 px-4 py-3 sm:px-6">
            <div className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-3 text-sm text-muted">
              {showPubRecord ? (
                <span
                  className="tabular-nums"
                  title={pubTitle(pubScout, nowMs)}
                >
                  {pubToken(pubScout, nowMs)}
                </span>
              ) : null}
              {pubLast?.quiet ? (
                /* The consequence is part of the text, not a tooltip: a
                   phone never shows a title, and "last played 5mo ago"
                   alone doesn't say why a captain should care. Measured
                   when the snapshot was taken, and only while it is
                   recent (pubLastPlayed). */
                <span title="No visible pub games in over two months when their pub stats were last checked, so the listed MMR may describe who they used to be">
                  last played {pubLast.label} · MMR may be stale
                </span>
              ) : null}
              {user.profileUrl ? (
                <a
                  href={user.profileUrl}
                  target="_blank"
                  rel="noreferrer"
                  className={textLink()}
                >
                  Steam ↗
                </a>
              ) : null}
              {accountId ? (
                <>
                  <a
                    href={`https://www.dotabuff.com/players/${accountId}`}
                    target="_blank"
                    rel="noreferrer"
                    className={textLink()}
                  >
                    Dotabuff ↗
                  </a>
                  <a
                    href={`https://www.opendota.com/players/${accountId}`}
                    target="_blank"
                    rel="noreferrer"
                    className={textLink()}
                  >
                    OpenDota ↗
                  </a>
                </>
              ) : null}
              {canSeeLeagueContact ? (
                <DiscordTag
                  name={user.discordName}
                  verified={!!user.discordId}
                />
              ) : null}
              {canSeeLeagueContact && !user.discordName ? (
                /* Members-only like the tag itself: on draft night the
                   absence IS the information — this player can't be reached
                   where the league lives. The player themself gets the fix,
                   not just the fact. */
                isSelf ? (
                  <Link href="/me#profile-discord" className={textLink()}>
                    Add your Discord →
                  </Link>
                ) : (
                  <span
                    className="text-muted"
                    title="No Discord linked or entered. The league coordinates on Discord, so reaching this player takes extra work"
                  >
                    no Discord
                  </span>
                )
              ) : null}
            </div>
            {canSeeLeagueContact && user.fhUnavailable === true ? (
              /* Members-only operational flag, like the Discord tokens
                 above. === true on purpose: null is UNKNOWN and unknown must
                 never render as a negative. Its own line, because the
                 explanation used to live only in a hover title, and the
                 player it is about needs the fix spelled out. */
              <p className="mt-2 text-xs text-muted">
                <span className="font-medium text-danger">
                  Private match data.
                </span>{" "}
                {isSelf ? (
                  <>
                    Expose Public Match Data is off in your Dota client, so
                    your games can&apos;t auto-import.{" "}
                    <Link href="/me#profile-dota" className={textLink()}>
                      How to turn it on →
                    </Link>
                  </>
                ) : (
                  "Expose Public Match Data is off in their Dota client, so their games can't auto-import and results need a manual report."
                )}
              </p>
            ) : null}
          </div>
        ) : null}
        {signupAbout ? (
          <div className="border-t border-line-soft px-4 sm:px-6">
            {longBio ? (
              <details className="group">
                <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-4 rounded-sm text-sm font-semibold text-fg">
                  About
                  <span className="flex items-center gap-2 text-xs font-medium text-info">
                    <span className="group-open:hidden">Read full bio</span>
                    <span className="hidden group-open:inline">Close bio</span>
                    <span aria-hidden className="group-open:rotate-180">⌄</span>
                  </span>
                </summary>
                <p className="max-w-prose pb-5 text-sm leading-relaxed whitespace-pre-line [overflow-wrap:anywhere]">
                  {signupAbout}
                </p>
              </details>
            ) : (
              <dl className="grid gap-1 py-4 text-sm sm:grid-cols-[4rem_minmax(0,1fr)] sm:gap-4">
                <dt className="font-semibold text-muted">About</dt>
                <dd className="max-w-prose leading-relaxed whitespace-pre-line [overflow-wrap:anywhere]">
                  {signupAbout}
                </dd>
              </dl>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** The whole profile of an account that has joined nothing yet. */
export function UnjoinedProfile({
  user,
  isSelf,
  poolListed,
}: {
  user: { name: string; avatar: string | null; role: string };
  isSelf: boolean;
  /** As ProfileHeader's: no back link to a pool the menus hide. */
  poolListed: boolean;
}) {
  return (
    <div className="space-y-6">
      <div>
        {poolListed ? (
          <div className="mb-3">
            <ContextBackLink href="/players" className={textLink("text-sm")}>
              ← All players
            </ContextBackLink>
          </div>
        ) : null}
        <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-4 rounded-[var(--radius)] border border-line bg-linear-to-br from-surface-2 via-surface to-bg px-4 py-6 sm:gap-5 sm:p-8">
          <Avatar
            name={user.name}
            src={user.avatar}
            size={72}
            className="rounded-xl bg-surface-2 font-display text-2xl font-bold text-fg ring-1 ring-white/25 max-sm:h-14! max-sm:w-14!"
          />
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h1 className="font-display text-3xl font-bold tracking-tight [overflow-wrap:anywhere] sm:text-4xl">
                {user.name}
              </h1>
              {user.role === "ADMIN" ? (
                <Badge tone="accent">Admin</Badge>
              ) : null}
            </div>
            <p className="mt-1 text-sm text-muted">
              Hasn&apos;t joined a season yet
            </p>
            {isSelf ? (
              <p className="mt-2.5 text-sm text-muted">
                Your profile fills in once you sign up for a season or play an
                inhouse.{" "}
                <Link href="/me" className={textLink()}>
                  Go to My account <LinkArrow />
                </Link>
              </p>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
