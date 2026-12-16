import { reviewHighlight } from "@/app/actions/highlights";
import { ActionForm, SubmitButton } from "@/components/action-form";
import Link from "@/components/app-link";
import { ClipPlayer } from "@/components/clip-player";
import { LocalTime } from "@/components/local-time";
import { buttonClasses, CardBody, textLink } from "@/components/ui";
import { adminTab } from "@/lib/admin-tabs";
import { highlightWindow, matchAcceptsHighlights } from "@/lib/highlight-eligibility";
import { formatGameClock } from "@/lib/twitch-clip";
import { listPage } from "@/lib/list-page";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { prisma } from "@/lib/prisma";
import { loadAdminContext } from "./admin-context";
import { AdminSection } from "./admin-section";

export type HighlightQuery = {
  clips?: string | string[];
  clipPage?: string | string[];
};

const PAGE_SIZE = 10;

function queueHref(approved: boolean, page = 1) {
  const query = new URLSearchParams({ clips: approved ? "approved" : "pending" });
  if (page > 1) query.set("clipPage", String(page));
  return `${adminTab("discord").path}?${query}#adm-highlights`;
}

export async function AdminHighlights({
  searchParams,
}: {
  searchParams: Promise<HighlightQuery>;
}) {
  const ctx = await loadAdminContext();
  if (ctx.gate !== "admin") return null;
  const query = await searchParams;
  const approved = query.clips === "approved";
  const page = listPage(query.clipPage);
  const direction = approved ? "desc" : "asc";
  const clips = await prisma.highlight.findMany({
    where: { status: approved ? "APPROVED" : "PENDING" },
    orderBy: [{ createdAt: direction }, { id: direction }],
    skip: PAGE_SIZE * (page - 1),
    take: PAGE_SIZE + 1,
    select: {
      id: true, title: true, clipId: true, broadcaster: true, createdAt: true,
      gameNumber: true, clockSeconds: true, matchId: true,
      submittedBy: { select: { name: true } },
      player: { select: { name: true } },
      match: { select: {
        ...highlightWindow,
        homeTeam: { select: { name: true } },
        awayTeam: { select: { name: true } },
        season: { select: { ...highlightWindow.season.select, name: true } },
      } },
    },
  });

  return (
    <AdminSection
      id="adm-highlights"
      title="Match highlights"
      subtitle={`${ctx.pendingHighlights} pending · Only approved clips appear publicly.`}
      defaultOpen={ctx.pendingHighlights > 0 || !!query.clips}
    >
      <CardBody className="space-y-3 text-sm">
        <nav aria-label="Clip status" className="flex flex-wrap gap-2">
          <Link href={queueHref(false)} aria-current={!approved ? "page" : undefined}
            className={buttonClasses(approved ? "ghost" : "secondary", "sm")}>
            Pending ({ctx.pendingHighlights})
          </Link>
          <Link href={queueHref(true)} aria-current={approved ? "page" : undefined}
            className={buttonClasses(approved ? "secondary" : "ghost", "sm")}>
            Approved
          </Link>
        </nav>
        {!approved && clips.length > 0 && (
          <p className="text-muted">
            Check the teams, game and player before publishing. Listen to the audio and check the title too.
          </p>
        )}
        {clips.length ? (
          <ul className="divide-y divide-line-soft">
            {clips.slice(0, PAGE_SIZE).map((clip) => (
              <li key={clip.id} className="space-y-2 py-3 [overflow-wrap:anywhere]">
                <div>
                  <h4 id={`clip-${clip.id}`} className="font-semibold">{clip.title}</h4>
                  <Link href={`/matches/${clip.matchId}#highlights`} className={textLink()}>
                    {clip.match.homeTeam.name} vs {clip.match.awayTeam.name}
                  </Link>
                  {" · "}{clip.match.season.name} · Game {clip.gameNumber}
                  {clip.clockSeconds !== null && ` at ${formatGameClock(clip.clockSeconds)}`}
                  {clip.player && ` · Featuring ${clip.player.name}`}
                  <p className="mt-1 text-xs text-muted">
                    Streamed by {clip.broadcaster} · Submitted by {clip.submittedBy.name} ·{" "}
                    <LocalTime ts={clip.createdAt.getTime()} variant="short"
                      initial={formatLeagueMatchTime(clip.createdAt, "short")} />
                  </p>
                </div>
                <ClipPlayer clipId={clip.clipId} title={clip.title} />
                <ActionForm action={reviewHighlight}
                  hidden={{ id: clip.id, expectedStatus: approved ? "APPROVED" : "PENDING" }}
                  className="flex flex-wrap gap-2">
                  {!approved && (matchAcceptsHighlights(clip.match, ctx.nowMs) ? (
                    <SubmitButton name="status" value="APPROVED" size="sm"
                      aria-describedby={`clip-${clip.id}`}>
                      Approve
                    </SubmitButton>
                  ) : (
                    <span className="self-center text-muted">Approvals are closed for this match.</span>
                  ))}
                  <SubmitButton name="status" value="REJECTED" variant="secondary" size="sm"
                    aria-describedby={`clip-${clip.id}`}
                    confirm={approved ? `Remove “${clip.title}” from public highlights?` : undefined}>
                    {approved ? "Remove clip" : "Reject"}
                  </SubmitButton>
                </ActionForm>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted">
            {page > 1 ? "No more clips on this page." : approved ? "No approved clips yet." : "No clips waiting for review."}
          </p>
        )}
        {(page > 1 || clips.length > PAGE_SIZE) && (
          <nav aria-label="Clip review pages" className="flex flex-wrap gap-3">
            {page > 1 && <Link className={buttonClasses("secondary", "sm")} href={queueHref(approved, page - 1)}>Previous</Link>}
            {clips.length > PAGE_SIZE && <Link className={buttonClasses("secondary", "sm")} href={queueHref(approved, page + 1)}>Next</Link>}
          </nav>
        )}
      </CardBody>
    </AdminSection>
  );
}
