import Link from "@/components/app-link";
import { cache } from "react";
import { LiveInhouseText } from "@/components/inhouse/live-score";
import { LinkArrow } from "@/components/ui";
import { loadCurrentInhouseNight } from "@/components/inhouse-night";
import { INHOUSE, INHOUSE_ACTIVE_STATUSES, INHOUSE_STATUS } from "@/lib/constants";
import { queuePresentCutoff } from "@/lib/inhouse";
import { inhouseNightPhase } from "@/lib/inhouse-night";
import { prisma } from "@/lib/prisma";

// The inhouse scene runs year-round but was invisible from the dashboard.
// A slim strip keeps it one click away in every phase. Read-only queries —
// lobby formation/resolution stays lazy on the /inhouse poll.
//
// `tile` is the same live line drawn as one of the dashboard's side-game
// tiles (season-view.tsx), which used to print a static "Inhouse" tile and
// this strip under it.

/**
 * Home's night bar, queue strip and tile share one request-time view of
 * the night and queue. This also decides which line leads the page.
 */
export const loadInhouseQueueLine = cache(async () => {
  const nowMs = Date.now();
  const [queued, lobbies, night] = await Promise.all([
    // Same presence rule as /inhouse: only recently-seen players count.
    prisma.inhouseQueueEntry.count({
      where: { lastSeenAt: { gte: queuePresentCutoff(nowMs) } },
    }),
    // Up to INHOUSE.MAX_LIVE_GAMES games run at once.
    prisma.inhouseLobby.findMany({
      where: { status: { in: INHOUSE_ACTIVE_STATUSES } },
      orderBy: { slot: "asc" },
      select: { id: true, status: true },
    }),
    // The planned inhouse night (src/lib/inhouse-night.ts), until it's over.
    // Home's bar at the top carries it; here it only turns the call to
    // action into "Jump in" while the night is on.
    loadCurrentInhouseNight(nowMs),
  ]);
  const nightOn = !!night && inhouseNightPhase(night, nowMs) === "on";
  const playing = lobbies.filter((l) => l.status === INHOUSE_STATUS.IN_PROGRESS).map((l) => l.id);
  return { queued, liveGames: lobbies.length, playing, nightOn, night, nowMs };
});

export async function InhouseStrip({
  variant = "strip",
}: {
  variant?: "strip" | "tile";
} = {}) {
  const { queued, liveGames, playing, nightOn } = await loadInhouseQueueLine();

  const liveLobby = liveGames > 0;
  const live =
    liveGames > 1 ? `${liveGames} inhouse games are live` : "An inhouse is live";
  const label = liveLobby ? (
    <>
      {live}
      {playing.map((id) => <LiveInhouseText key={id} id={id} />)}
      {queued > 0
        ? ` · ${queued} / ${INHOUSE.LOBBY_SIZE} queued next`
        : ". The next-game queue is open"}
    </>
  ) : queued > 0
    ? `${queued} / ${INHOUSE.LOBBY_SIZE} queued for the next inhouse`
    : "The inhouse queue is open";
  const cta = liveLobby
    ? "Watch or queue"
    : queued > 0 || nightOn
      ? "Jump in"
      : "Start the queue";
  const liveDot = liveLobby ? (
    <span
      aria-hidden
      className="animate-live-pulse inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-success"
    />
  ) : null;

  if (variant === "tile") {
    return (
      <Link
        href="/inhouse"
        className="group flex min-w-0 items-center gap-3 rounded-[var(--radius)] border border-line bg-surface/60 px-4 py-3 transition-colors hover:border-muted/60"
      >
        <span aria-hidden className="text-xl">
          ⚔️
        </span>
        <span className="min-w-0 flex-1">
          {/* The call to action shares the title's line, so the live line
              below it gets the tile's whole width. */}
          <span className="flex items-center gap-1.5 text-sm">
            <span className="font-medium group-hover:text-info">Inhouse</span>
            {liveDot}
            <span className="ml-auto shrink-0 pl-2 text-xs font-medium text-accent group-hover:underline">
              {cta} <LinkArrow />
            </span>
          </span>
          <span className="block text-xs text-muted">{label}</span>
        </span>
      </Link>
    );
  }

  return (
    <Link
      href="/inhouse"
      className="group flex items-center justify-between gap-3 rounded-[var(--radius)] border border-line bg-surface/60 px-4 py-3 text-sm transition-colors hover:border-muted/60"
    >
      <span className="flex min-w-0 items-center gap-2.5">
        <span aria-hidden>⚔️</span>
        {liveDot}
        {/* Two lines on a phone rather than "The inhouse queue i…": the
            sentence is the strip's whole message. */}
        <span className="min-w-0">
          <span className="line-clamp-2 text-muted">{label}</span>
        </span>
      </span>
      <span className="shrink-0 font-medium text-accent group-hover:underline">
        {cta} <LinkArrow />
      </span>
    </Link>
  );
}
