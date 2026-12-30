import { SiteResult } from "@/components/tv-spoilers";
import Link from "@/components/app-link";
import { LiveWatchLink } from "./live-watch-link";
import { Carving } from "@/components/carving/carving";
import carving from "@/components/carving/carving.module.css";
import { ContextBackLink, SourceBackLink } from "@/components/context-back-link";
import { PlayerSeasonCard } from "@/components/player-season-card";
import { ProfileCareerLinks } from "@/components/profile-career-links";
import { playerGamesPath, type ProfileCareerScope } from "@/lib/career-links";
import { ShareButton } from "@/components/share-button";
import { DiscordTag } from "@/components/discord-tag";
import {
  Avatar,
  Badge,
  HeroIcon,
  LinkArrow,
  RoleBadges,
  textLink,
  FoldChevron,
} from "@/components/ui";
import { heroById, heroPagePath, heroPortrait, type Hero } from "@/lib/heroes";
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
import { DOTA_ROLES, parseRoles, rolesAccessibleName } from "@/lib/roles";
import { cn, initials } from "@/lib/utils";
import styles from "./profile-header.module.css";

type RecentGame = {
  matchId: string;
  gameId: string;
  heroId: number;
  opponent: string;
  won: boolean;
  kda: string;
};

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
  hasBroadcast,
  careerScope,
  recentGames = [],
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
  form,
  together,
  signupAbout,
  follow,
  tabs,
}: {
  follow?: React.ReactNode;
  /** The player's pages, straight under the name: on a phone the season
   *  card stacks below them, or they would start a screen down. */
  tabs?: React.ReactNode;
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
  hasBroadcast?: boolean;
  careerScope?: ProfileCareerScope | null;
  /** In the selected match history, newest first. */
  recentGames?: RecentGame[];
  /** Keep a self-reported favorite distinct from recorded game history. */
  signatureHero: { hero: Hero; label: "Most played" | "Favorite" } | null;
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
  /** Their league figures, shown in the card (ProfileForm). */
  form?: React.ReactNode;
  /** The viewer's own record with and against them ("You and them"). */
  together?: React.ReactNode;
  /** What they wrote about themselves on the signup. */
  signupAbout: string | null;
}) {
  const positions = parseRoles(signup?.roles);
  const roles = DOTA_ROLES.filter(({ key }) => positions.includes(key));
  const titles = championTitles(card.titles);
  const hasLinks = Boolean((comparable && !together) || hasBroadcast || user.profileUrl || accountId || canSeeLeagueContact);
  const showPubRecord = pubScout && pubHasWindow(pubScout);
  return (
    <div>
      <div className={cn("landscape-band", styles.cover)}>
        <Carving place="profile" />
        <div className="landscape-tools">
          <SourceBackLink />
          {poolListed ? (
            <ContextBackLink href="/players" className={textLink("inline-flex min-h-11 items-center text-sm max-[340px]:text-xs")}>
              ← All players
            </ContextBackLink>
          ) : null}
          <span>
            {follow}
            <ShareButton path={`/players/${user.id}`} title={user.name} className="min-h-11" />
          </span>
        </div>
        <div
          className={cn(
            "grid",
            playerCardHasContent(card) && styles.withCard,
          )}
        >
          <div className={styles.banner}>
            {/* Not when the card already leads with that hero. */}
            {signatureHero && !card.heroes.some((h) => h.heroId === signatureHero.hero.id) ? (
              <SignatureHero {...signatureHero} />
            ) : null}
            <div className={cn(styles.identity, carving.shade)}>
              <Avatar
                name={user.name}
                src={user.avatar}
                userId={user.id}
                size={72}
                className="rounded-xl bg-surface-2 font-display text-2xl font-bold text-fg shadow-lg ring-2 ring-accent/60 ring-offset-2 ring-offset-bg max-sm:h-14! max-sm:w-14!"
              />
              <div className="min-w-0">
                <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
                  <h1 className={cn(
                    "font-display font-bold leading-[1.12] tracking-tight text-white [overflow-wrap:anywhere]",
                    user.name.length > 20
                      ? "text-2xl sm:text-3xl xl:text-4xl"
                      : "text-4xl sm:text-5xl xl:text-6xl",
                  )}>
                    {user.name}
                  </h1>
                  <LiveWatchLink playerId={user.id} />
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
                      <Link href="/me" className={textLink("underline underline-offset-2")}>
                        Edit your signup <LinkArrow />
                      </Link>
                    ) : null}
                  </div>
                ) : null}
              </div>
              <div className="col-span-full flex min-w-0 flex-wrap items-center gap-2 empty:hidden">
                {isSelf && <Link href="/me/coach" className={textLink("inline-flex min-h-11 items-center text-sm")}>My coach <LinkArrow /></Link>}
                {user.role === "ADMIN" ? (
                  <Badge tone="accent">Admin</Badge>
                ) : null}
                {isCaptain ? <Badge tone="accent">Captain</Badge> : null}
                {isStandin ? <Badge tone="info">Standin</Badge> : null}
                {wantsCaptainNow ? (
                  <Badge tone="neutral">Wants to captain</Badge>
                ) : null}
                {roles.length > 0 ? (
                  <span
                    role="img"
                    aria-label={rolesAccessibleName(signup?.roles) ?? undefined}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm font-medium text-fg"
                  >
                    {roles.map(({ key, label }) => (
                      <span key={key} className="inline-flex items-center gap-1">
                        <RoleBadges roles={key} /> {label}
                      </span>
                    ))}
                  </span>
                ) : null}
                {careerScope && <ProfileCareerLinks playerId={user.id} scope={careerScope} />}
              </div>
              {signupAbout ? <About text={signupAbout} /> : null}
              {recentGames.length > 0 ? (
                <LatestGames games={recentGames} href={playerGamesPath(user.id, careerScope?.selected?.seasonId)} />
              ) : null}
            </div>
          </div>
          {tabs ? <div className={styles.tabs}>{tabs}</div> : null}
          {playerCardHasContent(card) ? (
            <PlayerSeasonCard
              facts={card}
              roleText={profileCardRoleText(card, {
                captain: isCaptain,
                standin: isStandin,
              })}
              form={form}
              className="self-start rounded-xl border-white/15 bg-surface/95 shadow-lg"
            />
          ) : null}
        </div>
      </div>
      {together}
      <div className="mt-3 overflow-hidden rounded-[var(--radius)] border border-line-soft bg-surface empty:hidden">
        {hasLinks || showPubRecord || pubLast?.quiet ? (
          <div className="space-y-3 bg-bg/35 px-4 py-2 sm:px-5">
            <div className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-3 text-sm text-muted">
              {/* Compare lists players with an imported league game (the same
                  trusted lines as gameRows); anyone else, such as a standin who
                  never played, would open onto "Player unavailable". */}
              {comparable && !together ? (
                <Link
                  href={`/players/compare?a=${user.id}`}
                  className={textLink("inline-flex min-h-11 items-center gap-1 text-sm")}
                >
                  Compare <LinkArrow />
                </Link>
              ) : null}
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
              {hasBroadcast && (
                <Link href={"/watch/archive?player=" + encodeURIComponent(user.id)} className={textLink("inline-flex min-h-11 items-center")}>
                  Match broadcasts →
                </Link>
              )}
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
                    <Link href="/me#profile-dota" className={textLink("underline underline-offset-2")}>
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
      </div>
    </div>
  );
}

/** What they wrote about themselves, under their name. A long one shows how it
 * starts and opens in place. */
function About({ text }: { text: string }) {
  const long = text.length > 160 || text.split("\n").length > 3;
  if (!long) {
    return (
      <dl className="col-span-full text-sm">
        <dt className="sr-only">About</dt>
        <dd className="max-w-prose leading-relaxed whitespace-pre-line [overflow-wrap:anywhere]">{text}</dd>
      </dl>
    );
  }
  return (
    <details className="group col-span-full max-w-prose text-sm">
      <summary className="flex min-h-11 cursor-pointer flex-col justify-center rounded-sm leading-relaxed">
        <span className="line-clamp-2 [overflow-wrap:anywhere] group-open:hidden">
          {text.replace(/\s+/g, " ").slice(0, 150)}…
        </span>
        <span className="flex items-center gap-2 text-xs font-medium text-info">
          <span className="group-open:hidden">Read full bio</span>
          <span className="hidden group-open:inline">Close bio</span>
          <FoldChevron className="group-open:rotate-180" />
        </span>
      </summary>
      <p className="pb-2 leading-relaxed whitespace-pre-line [overflow-wrap:anywhere]">{text}</p>
    </details>
  );
}

function SignatureHero({ hero, label }: { hero: Hero; label: string }) {
  return (
    <Link
      href={heroPagePath(hero)}
      className={styles.signature}
      aria-label={`${label} hero, ${hero.name}. View league stats`}
    >
      <span aria-hidden className="relative grid size-8 sm:h-9 sm:w-14 shrink-0 place-items-center overflow-hidden rounded-md bg-surface-2 font-display font-semibold">
        {initials(hero.name)}
        <span
          className="absolute inset-0 bg-cover bg-center"
          style={{ backgroundImage: `url("${heroPortrait(hero)}")` }}
        />
      </span>
      <span className="min-w-0 text-xs sm:text-sm font-semibold leading-tight [overflow-wrap:anywhere]">
        <span className="block text-xs font-normal text-muted">{label}</span>
        {hero.name} <LinkArrow />
      </span>
    </Link>
  );
}

const GAME_ROW = "flex flex-wrap gap-1 min-[371px]:gap-1.5";
const GAME_TILE = "size-9 sm:size-11";

/** Every page starts with results hidden until the browser's spoiler choice is
 * known. The row holds its place meanwhile: the page tabs sit under it, and a
 * row that arrives late moves them out from under a tap. */
function LatestGames({ games, href }: { games: RecentGame[]; href: string }) {
  return (
    <div className={styles.games}>
      <Link
        href={href}
        className={textLink("inline-flex min-h-9 items-center gap-1 text-xs font-medium text-fg")}
      >
        <span>Latest<span className="max-[370px]:sr-only"> games</span></span>
        <LinkArrow />
      </Link>
      <SiteResult fallback={
        <div aria-hidden className={GAME_ROW}>
          {games.map((game) => <span key={game.gameId} className={GAME_TILE} />)}
        </div>
      }>
        <div role="group" aria-label="Recent league games, newest first" className={GAME_ROW}>
          {games.map((game, i) => {
            const hero = heroById(game.heroId);
            const result = game.won ? "Win" : "Loss";
            const label = `${result} as ${hero?.name ?? "unknown hero"} vs ${game.opponent} · ${game.kda}`;
            return (
              <Link
                key={game.gameId}
                href={`/matches/${game.matchId}#game-${game.gameId}`}
                title={label}
                aria-label={`${i === 0 ? "Latest game" : `Recent game ${i + 1}`}, ${label}, open box score`}
                className={cn(
                  GAME_TILE,
                  "relative grid place-items-center rounded-lg border bg-bg/85 transition-colors hover:border-white",
                  game.won ? "border-success/60" : "border-danger/70",
                )}
              >
                {hero ? (
                  <HeroIcon hero={hero} size={26} title={label} className="rounded" />
                ) : (
                  <span aria-hidden className="text-sm font-medium text-muted">?</span>
                )}
                <span aria-hidden className={cn(
                  "absolute -right-0.5 -bottom-0.5 grid size-4 place-items-center rounded border bg-bg text-[11px] font-bold",
                  game.won ? "border-success/60 text-success" : "border-danger/60 text-danger-soft",
                )}>
                  {game.won ? "W" : "L"}
                </span>
              </Link>
            );
          })}
        </div>
      </SiteResult>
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
      <div className={cn("landscape-band", styles.cover)}>
        <Carving place="profile" />
        {poolListed ? (
          <div className="landscape-tools">
            <ContextBackLink href="/players" className={textLink("text-sm")}>
              ← All players
            </ContextBackLink>
          </div>
        ) : null}
        <div className={styles.banner}>
          <div className={cn(styles.identity, carving.shade)}>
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
                    Open Settings <LinkArrow />
                  </Link>
                </p>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
