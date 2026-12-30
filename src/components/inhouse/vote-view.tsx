"use client";

import { useRef } from "react";
import { Avatar, Badge, RankBadge, RoleBadges } from "@/components/ui";
import { rolesAccessibleName } from "@/lib/roles";
import { cn } from "@/lib/utils";
import { useBannerOffscreen } from "@/components/room-clock";
import { orderCaptains, type CaptainMethod } from "@/lib/inhouse";
import {
  CAPTAIN_METHOD_LABEL,
  projectedCaptains,
  voteProjectionText,
} from "@/lib/inhouse-room-view";
import type { InhouseState } from "@/lib/inhouse-service";
import { SecondsClock } from "@/components/inhouse/clocks";
import { returnToStage, type RoomLobby } from "@/components/inhouse/shared";

type Candidate = NonNullable<RoomLobby["vote"]>["candidates"][number];

export function VoteView({
  lobby,
  me,
  offset,
  pending,
  act,
  clockBar = true,
}: {
  lobby: RoomLobby;
  me: InhouseState["me"];
  offset: number;
  pending: boolean;
  act: (body: Record<string, unknown>) => void;
  /**
   * Pin a compact clock bar under the header when the banner scrolls away.
   * Off for a game the viewer only watches beside their own (or beside the
   * other live game), where a second pinned bar would cover the first.
   */
  clockBar?: boolean;
}) {
  const vote = lobby.vote;
  const candidatesRef = useRef<HTMLDivElement>(null);
  // The 25s vote clock must stay visible while a player scrolls the nominate
  // list — same compact-bar treatment as the draft's pick clock.
  const { ref: clockRef, offscreen } = useBannerOffscreen(clockBar, ".inhouse-title");
  if (!vote) return null;

  const myMethod = me.myVote?.method ?? null;
  const myNominee = me.myVote?.nomineeId ?? null;

  // The SAME ranking the server will install, not a hand-copy of it: these
  // three previews are what the ten players are voting on, and the local sorts
  // they used to run dropped orderCaptains' final earliest-queued tiebreak. On
  // a young ladder ties are the normal case — everyone 0-0, unregistered
  // players at MMR 0 — so the cards routinely named a different second captain
  // than the vote would actually produce.
  const byMmr = orderCaptains("MMR", vote.candidates);
  const byRecord = orderCaptains("RECORD", vote.candidates);
  const byVotes = orderCaptains("VOTE", vote.candidates);
  // RECORD only ranks players with an inhouse win; with none in the lobby it
  // is the MMR order, so the card says so instead of repeating that preview.
  const hasWinners = vote.candidates.some((c) => c.wins > 0);
  const hasNominations = vote.candidates.some((c) => c.nominations > 0);

  // What the vote decides if its clock runs out now: the same tally and
  // ranking resolveCaptainVote uses (projectedCaptains).
  const projection = projectedCaptains(vote);
  const myNomineeName =
    myMethod === "VOTE" && myNominee
      ? (vote.candidates.find((c) => c.userId === myNominee)?.name ?? null)
      : null;
  const myLine = !me.canVote
    ? "spectating"
    : myMethod
      ? `your vote: ${CAPTAIN_METHOD_LABEL[myMethod as CaptainMethod]}${myNomineeName ? ` (${myNomineeName})` : ""}`
      : "you haven’t voted";

  return (
    <div className="space-y-2 lg:space-y-3">
      {/* Compact fixed bar while the vote clock is scrolled away. top-16
          matches the 64px header (see useBannerOffscreen). */}
      {offscreen ? (
        <button
          type="button"
          onClick={() => returnToStage(lobby.id)}
          aria-label="Back to the captain vote"
          data-inhouse-clock-bar="stage"
          className="fixed inset-x-0 top-16 z-20 border-b border-line bg-bg/90 text-left backdrop-blur"
        >
          <div className="mx-auto flex h-11 w-full max-w-7xl items-center justify-between gap-3 px-4 text-sm sm:px-6 lg:px-8">
            <span className="flex min-w-0 items-center gap-2">
              <span aria-hidden>🗳️</span>
              <span className="truncate font-medium">Captain vote</span>
              <span className="shrink-0 text-xs text-muted tabular-nums">
                {vote.votedCount}/{vote.voterCount} voted
              </span>
            </span>
            <SecondsClock
              endsAtMs={lobby.voteEndsAt}
              offsetMs={offset}
              urgentAt={5}
              label={(s) => `${s} seconds left to vote`}
            />
          </div>
        </button>
      ) : null}

      {/* The whole vote on one screen (Tim, 2026-12-30): the question and its
          clock in one short card, then the three methods and all ten names,
          with nothing to scroll to on a phone or in a laptop's window. */}
      <section
        id={`stage-${lobby.id}`}
        tabIndex={-1}
        aria-label="Captain vote"
        className="scroll-mt-36 rounded-xl border border-accent/40 bg-gradient-to-br from-accent/10 to-surface px-3 py-2 sm:px-4 sm:py-3"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display text-lg font-semibold leading-tight sm:text-xl">
              Choose your captains
            </h2>
            <p role="status" className="mt-0.5 truncate text-xs text-muted tabular-nums">
              {vote.votedCount}/{vote.voterCount} voted · {myLine}
            </p>
          </div>
          <SecondsClock
            prominent
            clockRef={clockBar ? clockRef : undefined}
            endsAtMs={lobby.voteEndsAt}
            offsetMs={offset}
            urgentAt={5}
            label={(s) => `${s} seconds left to vote`}
            className="px-2.5 py-1 text-2xl sm:px-3 sm:text-3xl"
          />
        </div>
        <p className="mt-1.5 text-xs text-fg [overflow-wrap:anywhere] sm:text-sm">
          {voteProjectionText(projection)}
        </p>
      </section>

      {/* The three methods beside the nominations from lg, so the whole
          vote fits one screen; three across above them on a phone, so the
          names to tap start on its first screen. */}
      <div className="grid grid-cols-1 gap-2 lg:gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] lg:items-start">
        <div className="grid grid-cols-3 gap-2 lg:grid-cols-1">
          <MethodCard
            label={CAPTAIN_METHOD_LABEL.VOTE}
            hint="Vote for the players you want"
            tally={vote.methodTallies.VOTE}
            total={vote.voterCount}
            selected={myMethod === "VOTE"}
            disabled={!me.canVote || pending}
            onClick={() => {
              candidatesRef.current?.focus({ preventScroll: true });
              candidatesRef.current?.scrollIntoView({
                behavior: window.matchMedia("(prefers-reduced-motion: reduce)")
                  .matches
                  ? "instant"
                  : "smooth",
                block: "start",
              });
            }}
            preview={hasNominations ? byVotes.slice(0, 2) : []}
            previewEmpty="Tap players to nominate"
          />
          <MethodCard
            label={CAPTAIN_METHOD_LABEL.MMR}
            hint="Two highest-MMR players"
            tally={vote.methodTallies.MMR}
            total={vote.voterCount}
            selected={myMethod === "MMR"}
            disabled={!me.canVote || pending}
            onClick={() => act({ action: "vote", method: "MMR" })}
            preview={byMmr.slice(0, 2)}
          />
          <MethodCard
            label={CAPTAIN_METHOD_LABEL.RECORD}
            hint="Most inhouse wins, then MMR"
            tally={vote.methodTallies.RECORD}
            total={vote.voterCount}
            selected={myMethod === "RECORD"}
            disabled={!me.canVote || pending}
            onClick={() => act({ action: "vote", method: "RECORD" })}
            preview={hasWinners ? byRecord.slice(0, 2) : []}
            previewEmpty="No inhouse wins yet, same as MMR"
          />
        </div>

        <div
          ref={candidatesRef}
          role="group"
          tabIndex={-1}
          aria-label="Captain nominations"
          className="min-w-0 scroll-mt-32 rounded-xl border border-line bg-surface/80 outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
        >
          <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-1.5 text-sm">
            <span className="font-semibold">Nominate a captain</span>
            <span className="text-xs text-muted">
              {me.canVote ? "Select a player to vote" : "Spectating"}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1.5 p-2">
            {vote.candidates.map((c) => {
              const picked = myNominee === c.userId && myMethod === "VOTE";
              // The label replaces the button's contents for a screen reader;
              // the positions ride along as its description.
              const rolesText = rolesAccessibleName(c.roles, {
                ranked: c.rolesRanked,
              });
              const rolesId = `vote-roles-${lobby.id}-${c.userId}`;
              return (
                <button
                  key={c.userId}
                  disabled={!me.canVote || pending}
                  aria-pressed={picked}
                  aria-label={`Vote for ${c.name} as captain`}
                  aria-describedby={rolesText ? rolesId : undefined}
                  onClick={() =>
                    act({ action: "vote", method: "VOTE", nomineeId: c.userId })
                  }
                  className={cn(
                    "flex min-h-11 min-w-0 items-center gap-2 rounded-lg border px-2 py-0.5 tall:py-1.5 text-left text-sm transition-colors sm:px-2.5",
                    me.canVote ? "hover:border-accent/50" : "cursor-default",
                    picked
                      ? "border-accent bg-accent/15"
                      : "border-line bg-surface-2/40",
                  )}
                >
                  <Avatar name={c.name} src={c.avatar} size={24} className="max-sm:hidden" />
                  {/* Positions under the name, not beside it: the row is
                      already full at phone width. */}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{c.name}</span>
                    <RoleBadges
                      roles={c.roles}
                      ranked={c.rolesRanked}
                      className="mt-0.5 flex-nowrap gap-0.5"
                      pillClassName="h-4 min-w-4 px-0.5"
                    />
                    {rolesText ? (
                      <span id={rolesId} className="sr-only">
                        {rolesText}
                      </span>
                    ) : null}
                  </span>
                  {/* Beside the name from sm; two short lines on a phone,
                      where two players share a row. */}
                  <span className="flex shrink-0 flex-col items-end gap-0.5 text-xs text-muted tabular-nums sm:flex-row sm:items-center sm:gap-2">
                    {c.nominations > 0 ? (
                      <Badge tone="accent" className="max-sm:px-1.5 max-sm:py-0">
                        {c.nominations} {c.nominations === 1 ? "vote" : "votes"}
                      </Badge>
                    ) : (
                      <span>{c.games > 0 ? `${c.wins}-${c.losses}` : "new"}</span>
                    )}
                    <span className="contents max-sm:hidden">
                      <RankBadge rankTier={c.rankTier} />
                    </span>
                    {c.mmr > 0 ? <span>{c.mmr}</span> : null}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {!me.isLoggedIn ? (
        <p className="text-center text-xs text-muted">
          Sign in to join future inhouses. This one&apos;s already drafting
          soon.
        </p>
      ) : null}
    </div>
  );
}

function MethodCard({
  label,
  hint,
  tally,
  total,
  selected,
  disabled,
  onClick,
  preview,
  previewEmpty,
}: {
  label: string;
  hint: string;
  tally: number;
  total: number;
  selected: boolean;
  disabled?: boolean;
  onClick?: () => void;
  preview: Candidate[];
  previewEmpty?: string;
}) {
  const pct = total > 0 ? Math.round((tally / total) * 100) : 0;
  return (
    <button
      type="button"
      disabled={disabled}
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        "flex min-w-0 flex-col justify-between gap-1.5 rounded-xl border bg-surface/80 px-2.5 py-2 text-left sm:px-3 sm:py-2.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60",
        selected ? "border-accent bg-accent/10" : "border-line",
        !disabled && onClick ? "hover:border-accent/50" : "",
        disabled && !selected ? "opacity-90" : "",
      )}
    >
      <span className="flex min-w-0 justify-between gap-x-2 max-lg:flex-col lg:items-center">
        <span className="text-xs font-semibold leading-tight sm:text-sm">{label}</span>
        <span className="flex shrink-0 flex-wrap items-center gap-x-2">
          <span className="text-xs tabular-nums text-muted">
            {tally}/{total}
          </span>
          {selected ? (
            <span className="text-xs font-medium text-accent">
              <span aria-hidden>✓ </span>your vote
            </span>
          ) : null}
        </span>
      </span>
      <span className="block h-1.5 overflow-hidden rounded-full bg-surface-2">
        <span
          className="block h-full rounded-full bg-accent transition-all"
          style={{ width: `${pct}%` }}
        />
      </span>
      {/* The hint, then who this method would make captains: beside the
          names from lg; narrower screens have three cards in a row, where
          the leading method's captains are in the line above. */}
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs max-lg:sr-only">
        <span className="text-muted">
          {hint}
        </span>
        {preview.length > 0 ? (
          preview.map((c) => (
            <span
              key={c.userId}
              className="flex min-w-0 items-center gap-1 rounded-full border border-line bg-surface-2/50 py-0.5 pl-0.5 pr-2"
            >
              <Avatar name={c.name} src={c.avatar} size={16} />
              <span className="max-w-[7rem] truncate">{c.name}</span>
            </span>
          ))
        ) : previewEmpty ? (
          <span className="text-muted">· {previewEmpty}</span>
        ) : null}
      </span>
    </button>
  );
}
