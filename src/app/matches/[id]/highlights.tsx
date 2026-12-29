import { withdrawHighlight } from "@/app/actions/highlights";
import { ActionForm, SubmitButton } from "@/components/action-form";
import Link from "@/components/app-link";
import { HighlightList } from "@/components/highlight-list";
import { SectionReady } from "@/components/section-nav";
import { Card, CardBody, CardHeader, textLink, FoldChevron } from "@/components/ui";
import { getSubmissionOptions, matchAcceptsHighlights } from "@/lib/highlight-eligibility";
import { getHighlights } from "@/lib/highlights";
import { prisma } from "@/lib/prisma";
import { signInHref } from "@/lib/sign-in";
import { clipLink, formatGameClock } from "@/lib/twitch-clip";
import { HighlightForm } from "./highlight-form";
import type { MatchPageMatch, MatchViewer } from "./load";

const PREVIEW_SIZE = 6;

export async function loadMatchHighlights(
  match: MatchPageMatch,
  viewer: MatchViewer,
  nowMs: number,
  angleId: string | null | undefined,
) {
  const open = matchAcceptsHighlights(match, nowMs);
  const filter = { matchId: match.id, viewerId: viewer?.id };
  const [clips, pending, options] = await Promise.all([
    getHighlights({ ...filter, limit: PREVIEW_SIZE + 1, sort: "recent" }),
    // Keep the viewer's queue separate from the public list. A missing user
    // must never become an undefined (and therefore omitted) Prisma filter.
    viewer ? prisma.highlight.findMany({
      where: { matchId: match.id, status: "PENDING", submittedById: viewer.id },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { id: true, clipId: true, title: true, gameNumber: true, clockSeconds: true },
    }) : [],
    open && viewer ? getSubmissionOptions(match.id, match) : [],
  ]);
  const canSubmit = open && (!viewer || options.length > 0);
  if (!canSubmit && !clips.length && !pending.length) return null;

  // An angle link may point to an older clip outside this match's preview.
  // Use the same approved-only lookup, still scoped to this match.
  const original = canSubmit && angleId && angleId.length <= 128
    ? clips.find((clip) => clip.id === angleId) ??
      (clips.length > PREVIEW_SIZE
        ? (await getHighlights({ ...filter, highlightId: angleId, limit: 1 }))[0]
        : undefined)
    : undefined;
  const angle = original && (!viewer || options.some((game) => game.gameNumber === original.gameNumber))
    ? { id: original.id, gameNumber: original.gameNumber, clockSeconds: original.clockSeconds, title: original.title }
    : null;
  return { canSubmit, options, clips, pending, angle, invalidAngle: angleId !== undefined && !angle };
}

export function MatchHighlights({
  match,
  data,
  signedIn,
}: {
  match: MatchPageMatch;
  data: NonNullable<Awaited<ReturnType<typeof loadMatchHighlights>>>;
  signedIn: boolean;
}) {
  const { canSubmit, options, clips, pending, angle, invalidAngle } = data;
  const matchPath = `/matches/${match.id}`;
  const returnPath = `${matchPath}${angle ? `?angle=${angle.id}` : ""}#highlights`;
  // No clip to show yet: one row to add the first, not a card around a line.
  const bare = canSubmit && !clips.length && !pending.length && !invalidAngle && !angle;
  if (bare) {
    return (
      <section id="highlights" aria-label="Match highlights" className="scroll-mt-24">
        <Card>
          {signedIn ? (
            <details data-section-jump className="group">
              <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 rounded-[var(--radius)] px-4 py-3 text-sm hover:bg-surface-2/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60 [&::-webkit-details-marker]:hidden">
                <h2 className="text-[0.9375rem] font-semibold leading-snug">Match highlights</h2>
                <span className="ml-auto text-info">Submit a clip</span>
                <FoldChevron className="text-muted group-open:rotate-180" />
              </summary>
              <SectionReady />
              <CardBody className="border-t border-line-soft text-sm">
                <HighlightForm key={match.id} matchId={match.id} options={options} angle={null} />
              </CardBody>
            </details>
          ) : (
            <div className="flex min-h-14 flex-wrap items-center justify-between gap-x-3 px-4 py-2 text-sm">
              <h2 className="text-[0.9375rem] font-semibold leading-snug">Match highlights</h2>
              <p className="text-muted">
                <Link className={textLink()} href={signInHref(returnPath)}>Sign in</Link>{" "}
                to submit a Twitch clip from this match.
              </p>
            </div>
          )}
        </Card>
      </section>
    );
  }
  return (
    <section id="highlights" aria-label="Match highlights" className="scroll-mt-24 space-y-3">
      <Card>
        <CardHeader
          headingLevel={2}
          title="Match highlights"
          action={clips.length > PREVIEW_SIZE ? (
            <Link className={textLink("inline-flex min-h-10 items-center text-sm")}
              href={`/highlights?season=${match.seasonId}&match=${match.id}`}>
              All clips from this match →
            </Link>
          ) : null}
        />
        {(canSubmit || pending.length > 0) && (
          <CardBody className="space-y-4 text-sm">
            {canSubmit && (invalidAngle ? (
              <p role="status" className="text-muted">
                That play is unavailable for this match.{" "}
                <Link className={textLink()} href={`${matchPath}#highlights`}>Submit a new play</Link>
              </p>
            ) : signedIn ? (
              // Folded: most readers came for the match. The "Submit clip" jump
              // and an "Add angle" link open it.
              <details data-section-jump open={!!angle}>
                <summary className={textLink("w-fit cursor-pointer py-2 font-medium")}>
                  {angle ? "Add an angle" : "Submit a clip"}
                </summary>
                <SectionReady />
                <div className="pt-2">
                  <HighlightForm key={angle?.id ?? match.id} matchId={match.id} options={options} angle={angle} />
                </div>
              </details>
            ) : (
              <p className="text-muted">
                <Link className={textLink()} href={signInHref(returnPath)}>Sign in</Link>{" "}
                {angle ? "to add another angle of this play." : "to submit a Twitch clip from this match."}
              </p>
            ))}
            {pending.length > 0 && (
              <div className="space-y-2">
                <h3 className="font-semibold">Your clips awaiting review</h3>
                <ul className="divide-y divide-line-soft">
                  {pending.map((clip) => (
                    <li key={clip.id} className="flex flex-wrap items-center justify-between gap-2 py-1">
                      <span className="min-w-0 flex-1 basis-48 text-muted [overflow-wrap:anywhere]">
                        <a id={`pending-${clip.id}`} href={clipLink(clip.clipId)}
                          target="_blank" rel="noreferrer" className={textLink()}>{clip.title}</a>
                        {" · "}Game {clip.gameNumber}
                        {clip.clockSeconds !== null && ` at ${formatGameClock(clip.clockSeconds)}`}
                      </span>
                      <ActionForm action={withdrawHighlight} hidden={{ id: clip.id }}>
                        <SubmitButton size="sm" variant="secondary" aria-describedby={`pending-${clip.id}`}
                          confirm={`Withdraw “${clip.title}” from review?`}>
                          Withdraw
                        </SubmitButton>
                      </ActionForm>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </CardBody>
        )}
      </Card>
      {clips.length > 0 && <HighlightList clips={clips.slice(0, PREVIEW_SIZE)} signedIn={signedIn} />}
    </section>
  );
}
