"use client";

import { useState } from "react";
import { CopyChip } from "@/components/copy-chip";
import {
  inhouseGameOverOpen,
  inhouseScanStatus,
  inhouseVoiceChannel,
} from "@/lib/inhouse";
import { gameOverComingText } from "@/lib/inhouse-room-view";
import type { InhouseState } from "@/lib/inhouse-service";
import { useLiveInhouse } from "@/components/live-game";
import { liveClock } from "@/lib/live-game";
import { ElapsedClock } from "@/components/inhouse/clocks";
import { GameOverControl } from "@/components/inhouse/game-over-control";
import { GameSetupCard } from "@/components/inhouse/game-setup-card";
import { liveGoldLine } from "@/components/inhouse/live-score";
import { MatchupGrid } from "@/components/inhouse/matchup-grid";
import {
  ResultControls,
  scanStatusText,
} from "@/components/inhouse/result-controls";
import type { RoomGameOver, RoomLobby } from "@/components/inhouse/shared";

export function InProgressView({
  lobby,
  me,
  offset,
  serverNow,
  pending,
  act,
  gameOver,
}: {
  lobby: RoomLobby;
  me: InhouseState["me"];
  offset: number;
  /** The server clock from the last poll (see inhouseScanStatus). */
  serverNow: number;
  pending: boolean;
  act: (body: Record<string, unknown>) => void;
  gameOver: RoomGameOver;
}) {
  // Poll-driven (not ticking): it flips once, minutes in, and only gates the
  // scan note and the "Check now" button. The visible timer ticks in
  // <ElapsedClock>.
  const scan = inhouseScanStatus(lobby.scanOpensAt, serverNow);
  // The Dota match id, once the bot that launched the game reports one (the
  // setup card below keeps reading the bot while folded).
  const [matchId, setMatchId] = useState<string | null>(null);
  const live = useLiveInhouse(lobby.id, true);
  // Until the button is there, say when it will be.
  const gameOverComing = gameOverComingText({
    canFinish: me.canFinish,
    open: inhouseGameOverOpen(lobby.status, lobby.scanOpensAt, serverNow),
    scan,
  });

  return (
    <div className="space-y-2 lg:space-y-3">
      {/* One card: the game, its clock and who started it, the way out of it
          ("Game over") on the right, and the result's checks in one row. */}
      <section
        id={`stage-${lobby.id}`}
        tabIndex={-1}
        aria-label="Game in progress"
        className="scroll-mt-36 rounded-xl border border-info/40 bg-info/10 p-3 sm:p-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1.5">
          <div className="min-w-0">
            <h2 className="flex flex-wrap items-center gap-x-3 gap-y-1 font-display text-xl font-semibold sm:text-2xl">
              <span className="relative flex h-2.5 w-2.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-info/70 motion-reduce:animate-none" />
                <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-info" />
              </span>
              Game in progress
              {/* Dota's own clock once it is known: time since Start counts the
                  loading and the draft too. */}
              {live ? (
                <span data-live-inhouse className="font-mono text-base font-semibold tabular-nums text-info">
                  {liveClock(live)}
                </span>
              ) : lobby.startedAt != null ? (
                <ElapsedClock startedAtMs={lobby.startedAt} offsetMs={offset} />
              ) : null}
            </h2>
            {/* Whoever pressed Start, which is not necessarily who hosts the
                Dota lobby. */}
            {lobby.startedByName ? (
              <p className="mt-1 text-xs text-muted">
                Started by {lobby.startedByName}
              </p>
            ) : null}
            {/* The live line takes the sentence's place, so the rosters
                below stay where they were on a phone. */}
            <p className="mt-1 text-sm text-muted">
              {live && !live.drafting ? (
                <span className="text-fg">{liveGoldLine(live)}.</span>
              ) : (
                "The result records automatically after the game."
              )}{" "}
              <span className="text-xs">{scanStatusText(scan)}</span>
            </p>
            {gameOverComing ? (
              <p className="mt-1 text-xs text-muted">{gameOverComing}</p>
            ) : null}
          </div>
          {matchId ? (
            <p className="flex items-center gap-2 text-xs text-muted sm:ml-auto">
              Dota match
              <CopyChip value={matchId} label="Dota match ID" />
            </p>
          ) : null}
          <GameOverControl
            lobby={lobby}
            me={me}
            serverNow={serverNow}
            pending={pending}
            gameOver={gameOver}
          />
        </div>
        {me.canRecord ? (
          <ResultControls
            className="mt-2 border-t border-info/20 pt-1.5"
            scan={scan}
            pending={pending}
            act={act}
          />
        ) : null}
      </section>

      {/* Mid-game the rosters matter more than the lobby's details, which
          fold under one line (the bot panel inside keeps reporting). */}
      <MatchupGrid
        lobby={lobby}
        myTeam={me.myTeam}
        viewerId={me.userId}
        needs={false}
        live={live}
        voice={
          me.inLobby || me.isAdmin
            ? (team) => inhouseVoiceChannel(lobby.slot, team)
            : undefined
        }
      />
      {me.inLobby || me.isAdmin ? (
        <GameSetupCard
          lobby={lobby}
          me={me}
          collapsed
          onMatchId={setMatchId}
        />
      ) : null}
    </div>
  );
}
