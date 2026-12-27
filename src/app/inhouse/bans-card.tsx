import { Avatar, Card, CardBody, PlayerLink } from "@/components/ui";
import { SectionHashReveal } from "@/components/section-nav";
import { LocalTime } from "@/components/local-time";
import { activeInhouseBans, INHOUSE_BANS_ANCHOR } from "@/lib/inhouse-ban";
import { loadActiveInhouseBanRows } from "@/lib/inhouse-ban-service";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { prisma } from "@/lib/prisma";

/**
 * The inhouse bans running now, with their reasons (Tim, 2026-11-02): who
 * can't queue, until when (the viewer's clock) and why. The same list as the
 * Discord queue board's. Folded to one line that says how many: the open list
 * filled a phone's screen between the queue and the ladder. The board's "+N
 * more" link opens it. Nothing renders while nobody is banned. Streamed in its
 * own Suspense on /inhouse, under the room and the plans, so it never holds up
 * or pushes down the queue.
 */
export async function InhouseBansCard() {
  // eslint-disable-next-line react-hooks/purity -- async server component
  const nowMs = Date.now();
  const bans = activeInhouseBans(await loadActiveInhouseBanRows(prisma, nowMs), nowMs);
  if (bans.length === 0) return null;
  return (
    <section
      id={INHOUSE_BANS_ANCHOR}
      className="scroll-mt-28"
      aria-label="Banned from inhouse"
    >
      <SectionHashReveal ids={[INHOUSE_BANS_ANCHOR]} />
      <Card>
        <details className="group">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-[var(--radius)] px-4 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 sm:px-5 [&::-webkit-details-marker]:hidden">
            <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
              <h2 className="font-semibold">Banned from inhouse</h2>
              <span className="text-sm text-muted">
                {bans.length} {bans.length === 1 ? "player" : "players"} · who, why and until when
              </span>
            </span>
            <span
              aria-hidden
              className="text-muted transition-transform group-open:rotate-180 motion-reduce:transition-none"
            >
              ▾
            </span>
          </summary>
          <CardBody>
          <p className="mb-3 text-sm text-muted">
            They can&apos;t join the 5v5 or the 1v1 queue until their ban ends.
          </p>
          <ul className="divide-y divide-line">
            {bans.map((ban) => (
              <li key={ban.id} className="min-w-0 py-3 first:pt-0 last:pb-0">
                <div className="flex min-w-0 items-start gap-3">
                  <Avatar name={ban.name} src={ban.avatar} size={28} />
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <PlayerLink
                        userId={ban.userId}
                        className="min-w-6 max-w-full truncate font-medium"
                      >
                        {ban.name}
                      </PlayerLink>
                      <span className="text-xs text-muted">
                        {ban.endsAtMs === null ? (
                          "Permanent"
                        ) : (
                          <>
                            {"Until "}
                            <LocalTime
                              ts={ban.endsAtMs}
                              variant="full"
                              initial={formatLeagueMatchTime(new Date(ban.endsAtMs), "full")}
                            />
                          </>
                        )}
                      </span>
                    </div>
                    <p className="mt-0.5 text-sm break-words">{ban.reason}</p>
                  </div>
                </div>
              </li>
            ))}
          </ul>
          </CardBody>
        </details>
      </Card>
    </section>
  );
}
