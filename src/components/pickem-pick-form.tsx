import Link from "@/components/app-link";
import type { ReactNode } from "react";
import { savePrediction } from "@/app/actions/pickem";
import { ActionForm } from "@/components/action-form";
import { PickemSubmitButton } from "@/components/pickem-submit-button";
import { buttonClasses, FormStrip, TeamCrest } from "@/components/ui";
import type { FormResult } from "@/lib/team-matches";
import type { PickemControl } from "@/lib/pickem";
import { cn } from "@/lib/utils";

export type PickemSide = {
  id: string;
  name: string;
  logoUrl: string | null;
  /** Only /pickem asks for recent results beside each choice. */
  form?: FormResult[];
};

/**
 * The two sides of a fixture: two full-width rows until the form itself is
 * 26rem wide, then side by side. A container query, not a viewport
 * breakpoint: the same form sits in a phone-width card, in /pickem's two-up
 * grid and in the wide match preview, and side by side in anything narrower
 * cut the team names to "Roshan's …", the one thing a picker has to read.
 */
function SidePair({
  home,
  away,
  inline = false,
}: {
  home: ReactNode;
  away: ReactNode;
  /** Always side by side, for a compact fixture row. */
  inline?: boolean;
}) {
  if (inline) {
    return (
      <div className="flex min-w-0 items-stretch gap-1.5">
        <div className="min-w-0 flex-1">{home}</div>
        <div className="min-w-0 flex-1">{away}</div>
      </div>
    );
  }
  return (
    <div className="@container/pick min-w-0">
      <div className="flex flex-col gap-1 @min-[26rem]/pick:flex-row @min-[26rem]/pick:items-stretch @min-[26rem]/pick:gap-2">
        <div className="min-w-0 @min-[26rem]/pick:flex-1">{home}</div>
        <span className="shrink-0 self-center text-[11px] leading-none text-muted @min-[26rem]/pick:text-xs">
          vs
        </span>
        <div className="min-w-0 @min-[26rem]/pick:flex-1">{away}</div>
      </div>
    </div>
  );
}

/**
 * THE pick'em control: both sides of one fixture as a pressed/unpressed pair
 * inside ONE pending form, submitting through savePrediction. /pickem renders
 * it directly and every fixture card renders it through PickemTray below, so
 * the control can't drift between surfaces (and nothing else imports the
 * action; a source guard pins that).
 *
 * Server-safe composition of the two client leaves: ActionForm owns the
 * pending state and the toast, PickemSubmitButton disables itself at the
 * client-clock kickoff. Deciding WHETHER to render it is the caller's job,
 * via pickemControlFor or /pickem's own partition.
 *
 * `signInHref` is for signed-out viewers (only /pickem shows them fixtures):
 * the pair becomes the matchup as text plus ONE sign-in button that comes
 * back here. Two greyed-out team buttons that did nothing on tap read as
 * broken, on the phone a Discord reminder link usually opens.
 *
 * `compact` drops the crests for fixture cards that already show them large
 * right above the buttons, and keeps the two side by side at every width.
 *
 * `inline` is one line for a compact fixture row (Home's This week): the two
 * buttons side by side at every width, each a small crest and the name in
 * smaller type. A name too long for its half wraps onto a second line (and
 * both buttons grow to match) rather than being cut: the name is the one
 * thing a picker has to read.
 */
export function PickemPickForm({
  matchId,
  roundLabel,
  home,
  away,
  pickedTeamId,
  signInHref,
  locksAt,
  compact = false,
  inline = false,
}: {
  matchId: string;
  /** The fixture's name, from matchRoundLabel: "Week 3", "Semifinal". */
  roundLabel: string;
  home: PickemSide;
  away: PickemSide;
  pickedTeamId: string | null;
  /** Set for a signed-out viewer: the sign-in link that returns to this page. */
  signInHref?: string;
  /** Epoch milliseconds; null means time TBD and status controls the lock. */
  locksAt: number | null;
  compact?: boolean;
  inline?: boolean;
}) {
  const crest = (team: PickemSide) =>
    compact && !inline ? null : (
      <TeamCrest
        name={team.name}
        seed={team.id}
        logoUrl={team.logoUrl}
        size={inline ? 16 : 20}
        className="shrink-0 rounded"
      />
    );

  const label = (team: PickemSide) => (
    <span className={cn("flex min-w-0 items-center justify-center gap-2", signInHref && "text-sm font-medium", inline && "gap-1.5")}>
      {crest(team)}
      <span className="min-w-0 leading-tight [overflow-wrap:anywhere]">{team.name}</span>
      {team.form?.length ? (
        <FormStrip form={team.form} size={5} className="shrink-0 rounded-md bg-surface p-1" />
      ) : null}
    </span>
  );
  if (signInHref) {
    return (
      <div className="min-w-0 space-y-2.5">
        <SidePair home={label(home)} away={label(away)} />
        <Link
          href={signInHref}
          className={buttonClasses("secondary", "sm", "mx-auto flex w-fit")}
        >
          Sign in with Steam to pick
          <span className="sr-only">
            : {roundLabel}, {home.name} versus {away.name}
          </span>
        </Link>
      </div>
    );
  }

  const side = (team: PickemSide) => {
    const mine = pickedTeamId === team.id;
    return (
      <PickemSubmitButton
        selected={mine}
        locksAt={locksAt}
        name="pickedTeamId"
        value={team.id}
        // One line holds both sides: less padding leaves the name the room.
        className={inline ? "min-w-0 px-2 text-[13px]" : team.form ? "min-h-11 px-2 sm:min-h-11" : undefined}
      >
        <span
          className={cn(
            "flex min-w-0 items-center",
            inline ? "gap-1.5" : "gap-2",
          )}
        >
          {label(team)}
          {mine ? (
            <>
              <span aria-hidden>✓</span>
              <span className="sr-only">(your pick)</span>
            </>
          ) : null}
        </span>
      </PickemSubmitButton>
    );
  };
  return (
    <ActionForm
      action={savePrediction}
      hidden={{ matchId }}
      className="min-w-0"
    >
      <fieldset className="min-w-0">
        <legend className="sr-only">
          Pick the winner, {roundLabel}: {home.name} versus {away.name}
        </legend>
        <SidePair home={side(home)} away={side(away)} inline={inline || compact} />
      </fieldset>
    </ActionForm>
  );
}

/**
 * The one-tap pick'em strip a FIXTURE CARD carries outside /pickem: the
 * dashboard's This-week cards and the match preview's Matchup card. It renders
 * whatever pickemControlFor decided, so the caller passes a control only when
 * there is one (signed-out viewers never get here).
 *
 * Open: a small label plus the two-button form. Locked: the viewer's own pick
 * as one quiet line, and deliberately nothing else; the community split is
 * /pickem's locked review, not a second copy on every card. Once the match is
 * decided the line says how the pick went ("✓", "✗", void), and a caller that
 * has every pick on the match (the finished match page) adds how many called
 * it.
 */
export function PickemTray({
  control,
  matchId,
  roundLabel,
  home,
  away,
  locksAt,
  called,
  layout = "stacked",
  className,
}: {
  control: PickemControl;
  matchId: string;
  /** Passed through to PickemPickForm's accessible legend. */
  roundLabel: string;
  home: PickemSide;
  away: PickemSide;
  locksAt: number | null;
  /** A decided match: how many of its pickers named the winner. */
  called?: { called: number; total: number } | null;
  /**
   * "inline" is the open control on one line (a short "Pick" label, then the
   * two sides), for a compact fixture row. The locked line is one line in
   * both.
   */
  layout?: "stacked" | "inline";
  className?: string;
}) {
  if (control.kind === "locked") {
    const picked = control.pickedTeamId === home.id ? home : away;
    return (
      <p className={cn("text-xs text-muted", className)}>
        <span aria-hidden>🔮 </span>Your pick:{" "}
        <span className="font-medium text-fg [overflow-wrap:anywhere]">
          {picked.name}
        </span>{" "}
        {control.result === "right" ? (
          <>
            <span aria-hidden className="font-semibold text-success">
              ✓
            </span>
            <span className="sr-only">, right</span>
          </>
        ) : control.result === "wrong" ? (
          <>
            <span aria-hidden className="font-semibold text-danger-soft">
              ✗
            </span>
            <span className="sr-only">, wrong</span>
          </>
        ) : control.result === "void" ? (
          "· void (draw or no-contest)"
        ) : (
          "· locked"
        )}
        {control.result && control.result !== "void" && called
          ? ` (${called.called} of ${called.total} called it)`
          : null}
      </p>
    );
  }
  if (layout === "inline") {
    return (
      <div className={cn("flex min-w-0 items-center gap-2", className)}>
        <span
          className="shrink-0 text-[11px] font-medium uppercase tracking-wider text-muted"
          title={
            control.pickedTeamId
              ? "Pick'em: you can change it until kickoff"
              : "Pick'em: call the winner before kickoff"
          }
        >
          <span aria-hidden>🔮</span>
          {/* The word is for a screen wide enough to spare it; on a phone
              the two names need the line. */}
          <span className="max-sm:sr-only"> Pick</span>
        </span>
        <div className="min-w-0 flex-1">
          <PickemPickForm
            matchId={matchId}
            roundLabel={roundLabel}
            home={home}
            away={away}
            pickedTeamId={control.pickedTeamId}
            locksAt={locksAt}
            inline
          />
        </div>
      </div>
    );
  }
  return (
    // The buttons stop at a readable width beside their label: each used to
    // run half the page.
    <div className={cn("flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-2", className)}>
      <p className="text-xs text-muted">
        <span className="block text-sm font-medium text-fg">
          <span aria-hidden>🔮 </span>Pick&apos;em
        </span>
        {control.pickedTeamId
          ? "You can change it until kickoff"
          : "Call the winner before kickoff"}
      </p>
      <div className="min-w-0 max-w-lg flex-1 basis-[min(27rem,100%)]">
        <PickemPickForm
          matchId={matchId}
          roundLabel={roundLabel}
          home={home}
          away={away}
          pickedTeamId={control.pickedTeamId}
          locksAt={locksAt}
          compact
        />
      </div>
    </div>
  );
}
