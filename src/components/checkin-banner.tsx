import Link from "@/components/app-link";
import { setAvailability } from "@/app/actions/availability";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Countdown } from "@/components/countdown";
import { DiscordTag } from "@/components/discord-tag";
import { PageSymbol } from "@/components/page-symbol";
import { LocalTime } from "@/components/local-time";
import { LinkArrow, textLink } from "@/components/ui";
import {
  checkinCountsText,
  checkinPrompt,
  sideNeedsCover,
  standinSeatText,
  type CheckinSideView,
} from "@/lib/checkin-side";
import { standinHubPath } from "@/lib/standin-offer";
import { cn } from "@/lib/utils";

/**
 * The match-night RSVP banner ("Your next match — … ✓ I'm in / ✗ Can't make
 * it"), shared by the dashboard, /schedule, and match pages so a player can
 * check in wherever they land first. With a `side` it also says who the
 * viewer is here (captain, standin or player) and how many of their side have
 * answered; captains and admins get the names behind that count.
 */
export function CheckinBanner({
  matchId,
  scheduleRevision,
  remainingGames = false,
  heading,
  eyebrow,
  when,
  whenTs,
  myRsvp,
  viewerIsCaptain = false,
  side = null,
  detailsHref,
  coverHref,
  variant = "strip",
}: {
  matchId: string;
  scheduleRevision: number;
  remainingGames?: boolean;
  heading: React.ReactNode;
  /**
   * A short kicker above the heading — lets the `panel` variant carry "Your
   * next match" as a label so the heading itself can be just the fixture,
   * instead of one long run of label + fixture + time in a narrow column.
   */
  eyebrow?: string;
  /** Formatted scheduled time, when known. */
  when?: string | null;
  /** Epoch ms of the scheduled time — drives the live countdown chip. */
  whenTs?: number | null;
  myRsvp: string | null;
  /** The viewer captains a side in this match: nobody to "let know" above them. */
  viewerIsCaptain?: boolean;
  /**
   * The viewer's side (lib/checkin-side-service's loadCheckinSide): their
   * role, the side's count, and names only when the loader allowed them.
   * Without it the banner reads as it always has.
   */
  side?: CheckinSideView | null;
  detailsHref?: string;
  /**
   * Where a captain's "Line up cover" goes. The default is the game on the
   * Standins page, where every standin control lives.
   */
  coverHref?: string;
  /**
   * `strip` (the default, and byte-for-byte what /schedule and /matches/[id]
   * already render) is a wide low-profile bar. `panel` is the dashboard
   * hero's and /me's: the match beside its two buttons where there is room,
   * the buttons under it in a phone's column.
   */
  variant?: "strip" | "panel";
}) {
  const panel = variant === "panel";
  const prompt = checkinPrompt({
    myRsvp,
    remainingGames,
    role: side?.role ?? (viewerIsCaptain ? "captain" : "player"),
    teamName: side?.teamName,
    captainName: side?.captainName,
  });
  return (
    <div
      data-checkin
      className={cn(
        panel
          ? "@container/panel rounded-xl border px-3.5 py-3 text-sm sm:px-4"
          : "flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3.5 text-sm sm:px-5",
        "bg-linear-to-br to-surface",
        myRsvp === "IN" ? "border-success/40 from-success/10"
          : myRsvp === "OUT" ? "border-danger-soft/40 from-danger-soft/10"
          : "border-info/40 from-info/10",
      )}
    >
      {panel ? (
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-info">
          <PageSymbol href="/schedule" />
          {eyebrow ?? "Match check-in"}
        </div>
      ) : (
        <span aria-hidden className="hidden size-10 place-items-center rounded-xl bg-info/10 text-info sm:grid">
          <PageSymbol href="/schedule" />
        </span>
      )}
      {/* The panel is one row where it has the width for it, the two answers
          at their own size on the right; in a phone's column they share the
          width under the match. */}
      <div className={panel ? "mt-2 @min-[34rem]/panel:flex @min-[34rem]/panel:items-center @min-[34rem]/panel:gap-5" : "contents"}>
      {/* min-w keeps the copy readable — when space runs out the buttons wrap
          to their own row instead of crushing the text. */}
      <div className={panel ? "@container min-w-0 flex-1" : "@container min-w-[min(14rem,100%)] flex-1"}>
        <div className="font-semibold leading-snug [overflow-wrap:anywhere]">
          {heading}
        </div>
        {when || whenTs || detailsHref ? (
          <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted">
            {/* On narrow panels the initial league time (including its
                zone) and its shorter local replacement each get one row. */}
            {when ? (
              <span className="font-medium text-fg">
                {whenTs ? (
                  <LocalTime ts={whenTs} variant="full" initial={when} />
                ) : (
                  when
                )}
              </span>
            ) : null}
            {/* The timer appears after hydration. Reserve its space so
                the check-in buttons stay under the player's finger. */}
            {whenTs ? (
              <span className="inline-flex min-h-6 items-center [&>span]:ml-0">
                <Countdown targetMs={whenTs} passedLabel="kickoff passed" />
              </span>
            ) : null}
            {detailsHref ? (
              <Link href={detailsHref} className={textLink("inline-flex min-h-8 items-center whitespace-nowrap font-medium")}>
                details →
              </Link>
            ) : null}
          </div>
        ) : null}
        {side?.role === "standin" ? (
          // A standin may not know the side they turn up for: the seat, the
          // team, and who to tell.
          <div
            className={cn(
              "flex flex-wrap items-center gap-x-2 gap-y-1 [overflow-wrap:anywhere]",
              panel ? "mt-1 text-xs" : "mt-0.5",
            )}
          >
            <span>
              {standinSeatText(side.teamName, side.standinFor ?? null)}
              {side.captainName ? ` Captain: ${side.captainName}` : null}
            </span>
            {side.captainContact ? (
              <DiscordTag
                name={side.captainContact.discordName}
                verified={!!side.captainContact.discordId}
              />
            ) : null}
          </div>
        ) : null}
        <div className={cn(panel ? "mt-1 text-xs" : "mt-0.5",
          myRsvp === "IN" ? "text-success" : myRsvp === "OUT" ? "text-danger-soft" : "text-muted")}>
          {prompt}
        </div>
      </div>
      <div
        className={
          panel
            ? // px-2: two columns in a phone's hero leave each button ~137px,
              // and at the default px-4 "✗ Can't make it" broke onto two
              // lines beside a one-line "✓ I'm in".
              "mt-3 grid grid-cols-2 gap-2 [&_button]:w-full [&_button]:px-2 [&_form]:min-w-0 @min-[34rem]/panel:mt-0 @min-[34rem]/panel:flex @min-[34rem]/panel:shrink-0 @min-[34rem]/panel:[&_button]:px-5"
            : cn(
                "grid w-full min-w-0 gap-2 sm:flex sm:w-auto sm:shrink-0 max-sm:[&_button]:h-11 max-sm:[&_button]:w-full max-sm:[&_button]:px-2",
                remainingGames ? "grid-cols-1" : "grid-cols-2",
              )
        }
      >
        <CheckinAnswers
          matchId={matchId}
          scheduleRevision={scheduleRevision}
          myRsvp={myRsvp}
          remainingGames={remainingGames}
          standinTeamName={side?.role === "standin" ? side.teamName : null}
          size={panel ? "md" : "sm"}
        />
      </div>
      </div>
      {side ? (
        <SideSummary
          side={side}
          matchId={matchId}
          remainingGames={remainingGames}
          coverHref={coverHref}
          className={panel ? "mt-3" : "basis-full"}
        />
      ) : null}
    </div>
  );
}

/**
 * The two answers to a check-in, as two forms for the caller's own grid: the
 * banner's, and the check-in row of Home's "Waiting on you" card.
 */
export function CheckinAnswers({
  matchId,
  scheduleRevision,
  myRsvp,
  remainingGames = false,
  standinTeamName = null,
  size = "md",
  inVariant = "accent",
}: {
  matchId: string;
  scheduleRevision: number;
  myRsvp: string | null;
  remainingGames?: boolean;
  /**
   * The team a booked standin plays for. Their "Can't make it" before the
   * night gives the seat back (releaseOwnStandinBooking), so it asks first.
   */
  standinTeamName?: string | null;
  size?: "sm" | "md";
  /** The unanswered "I'm in". */
  inVariant?: "accent" | "primary";
}) {
  const hidden = { matchId, expectedScheduleRevision: String(scheduleRevision) };
  return (
    <>
      <ActionForm action={setAvailability} hidden={{ ...hidden, status: "IN" }}>
        <SubmitButton
          variant={myRsvp ? "secondary" : inVariant}
          className={cn("min-h-11", myRsvp === "IN" && "border-success bg-success/15 text-success hover:border-success hover:bg-success/20")}
          aria-pressed={myRsvp === "IN"}
          size={size}
        >
          {remainingGames ? "✓ Ready for the next game" : "✓ I'm in"}
        </SubmitButton>
      </ActionForm>
      <ActionForm action={setAvailability} hidden={{ ...hidden, status: "OUT" }}>
        <SubmitButton
          aria-pressed={myRsvp === "OUT"}
          variant="secondary"
          className={cn("min-h-11", myRsvp === "OUT" && "border-danger-soft bg-danger-soft/15 text-danger-soft hover:border-danger-soft hover:bg-danger-soft/20")}
          size={size}
          confirm={
            standinTeamName && !remainingGames && myRsvp !== "OUT"
              ? standinGiveUpConfirm(standinTeamName)
              : undefined
          }
        >
          ✗ Can&apos;t make it
        </SubmitButton>
      </ActionForm>
    </>
  );
}

/** What a booked standin is asked before "Can't make it" gives the seat back. */
export function standinGiveUpConfirm(teamName: string): string {
  return `Give up your standin spot on ${teamName}? The captain is told and the seat goes back on the Standins page for someone else.`;
}

/**
 * The viewer's side under the buttons: the count for every participant, and
 * for captains and admins the names behind it. Display only: a captain's
 * cover link goes to the game on the Standins page, where every standin
 * control lives.
 */
function SideSummary({
  side,
  matchId,
  remainingGames,
  coverHref,
  className,
}: {
  side: CheckinSideView;
  matchId: string;
  remainingGames: boolean;
  coverHref?: string;
  className?: string;
}) {
  const { names } = side;
  const rows = names
    ? [
        { label: remainingGames ? "Ready" : "In", tone: "text-success", list: names.in },
        { label: "Out", tone: "text-danger-soft", list: names.out },
        {
          label: "Covered",
          tone: "text-muted",
          list: names.covered.map((c) => `${c.name} by ${c.by}`),
        },
        { label: "No reply", tone: "text-accent", list: names.noReply },
      ].filter((row) => row.list.length > 0)
    : [];
  return (
    <div className={cn("border-t border-info/20 pt-2 text-xs", className)}>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {side.counts.of > 0 && side.counts.of <= 10 && (
          <span aria-hidden className="inline-flex gap-0.5">
            {Array.from({ length: side.counts.of }, (_, seat) => (
              <span key={seat} className={cn("h-2.5 w-2 rounded-xs",
                seat < side.counts.in ? "bg-success"
                  : seat < side.counts.in + side.counts.out ? "bg-danger-soft"
                  : seat < side.counts.of - side.counts.openSeats ? "bg-muted/40"
                  : "border border-dashed border-accent")} />
            ))}
          </span>
        )}
        <span className="[overflow-wrap:anywhere]">
          <span className="font-medium">Your side:</span>{" "}
          <span className="text-muted">
            {checkinCountsText(side.counts, remainingGames)}
          </span>
        </span>
        {side.role === "captain" && sideNeedsCover(side.counts) ? (
          <Link
            href={coverHref ?? standinHubPath(matchId)}
            className={textLink("inline-flex min-h-10 items-center gap-1 whitespace-nowrap rounded-lg bg-accent/10 px-3 font-semibold")}
          >
            Line up cover <LinkArrow />
          </Link>
        ) : side.role === "player" && sideNeedsCover(side.counts) ? (
          // A teammate can't book, but the game on the Standins page has the
          // link they can share (Tim, 2026-11-20).
          <Link
            href={standinHubPath(matchId)}
            className={textLink("whitespace-nowrap")}
          >
            Help find a standin <LinkArrow />
          </Link>
        ) : null}
      </p>
      {rows.length > 0 ? (
        <dl className="mt-2 grid gap-1 rounded-lg border border-line-soft bg-bg/50 p-2 text-sm [grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr))]">
          {rows.map((row) => (
            <div key={row.label} className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-2 px-1 py-1">
              <dt className={cn("font-medium", row.tone)}>{row.label}</dt>
              <dd className="text-fg [overflow-wrap:anywhere]">
                {row.list.join(", ")}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}
