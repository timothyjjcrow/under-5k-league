import Link from "@/components/app-link";
import { Carving } from "@/components/carving/carving";
import carving from "@/components/carving/carving.module.css";
import { ContextBackLink } from "@/components/context-back-link";
import { Avatar, Badge, LinkArrow, RankMedal, textLink } from "@/components/ui";
import { pubTitle, pubToken } from "@/lib/player-pool";
import { pubHasWindow, type PoolPub } from "@/lib/pub-stats";
import { rankMedalTier } from "@/lib/rank";
import { cn } from "@/lib/utils";
import styles from "./profile-header.module.css";

/** Their Steam, Dotabuff and OpenDota pages. */
export function OutboundLinks({
  profileUrl,
  accountId,
}: {
  profileUrl: string | null;
  accountId: number | null;
}) {
  const links = [
    ...(profileUrl ? [["Steam", profileUrl]] : []),
    ...(accountId
      ? [
          ["Dotabuff", `https://www.dotabuff.com/players/${accountId}`],
          ["OpenDota", `https://www.opendota.com/players/${accountId}`],
        ]
      : []),
  ];
  return links.map(([name, href]) => (
    <a key={name} href={href} target="_blank" rel="noreferrer" className={textLink()}>
      {name} ↗
    </a>
  ));
}

/**
 * The header of an account that has joined nothing yet. Someone new in the
 * inhouse queue is exactly who the others look up (Tim, 2027-01-01), so their
 * medal, pub record and outbound links show from the first sign-in; the line
 * under the name still says they haven't joined a season.
 */
export function UnjoinedProfile({
  user,
  isSelf,
  poolListed,
  accountId,
  pubScout,
  checkedLabel,
  nowMs,
  liveMmr,
}: {
  user: {
    name: string;
    avatar: string | null;
    role: string;
    profileUrl: string | null;
    rankTier: number | null;
    fhUnavailable: boolean | null;
  };
  isSelf: boolean;
  /** As ProfileHeader's: no back link to a pool the menus hide. */
  poolListed: boolean;
  accountId: number | null;
  pubScout: PoolPub | null;
  /** How long ago that snapshot was taken ("3d ago"). */
  checkedLabel: string | null;
  nowMs: number;
  liveMmr?: React.ReactNode;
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
              {rankMedalTier(user.rankTier) > 0 ? (
                <RankMedal rankTier={user.rankTier} size={28} showLabel className="mt-2" />
              ) : null}
              {isSelf ? (
                <p className="mt-2.5 text-sm text-muted">
                  Your games show here once you sign up for a season or play an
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
      <div className="space-y-3 rounded-[var(--radius)] border border-line-soft bg-surface px-4 py-3 sm:px-5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-3 text-sm text-muted">
          <OutboundLinks profileUrl={user.profileUrl} accountId={accountId} />
          {pubScout && pubHasWindow(pubScout) ? (
            <span className="tabular-nums" title={pubTitle(pubScout, nowMs)}>
              {pubToken(pubScout, nowMs)}
              {checkedLabel ? `, checked ${checkedLabel}` : null}
            </span>
          ) : null}
        </div>
        {/* === true on purpose: null is unknown, never a negative. */}
        {user.fhUnavailable === true ? (
          <p className="text-xs text-muted">
            {isSelf
              ? "Your Dota match data is private, so Dotabuff and OpenDota show little. "
              : "Their Dota match data is private, so Dotabuff and OpenDota show little."}
            {isSelf ? (
              <Link href="/me#profile-dota" className={textLink()}>
                How to make it public <LinkArrow />
              </Link>
            ) : null}
          </p>
        ) : null}
        {liveMmr}
      </div>
    </div>
  );
}
