"use client";

import { useState } from "react";
import { buttonClasses, textLink } from "@/components/ui";
import { cn } from "@/lib/utils";
import { DISCORD_INVITE_URL } from "@/lib/constants";
import type { DotaLobbyPlayerView } from "@/lib/dota-lobby";
import {
  inhouseReadyInPlay,
  inhouseScanStatus,
  inhouseVoiceChannel,
} from "@/lib/inhouse";
import type { InhouseState } from "@/lib/inhouse-service";
import { GameOverControl } from "@/components/inhouse/game-over-control";
import { GameSetupCard } from "@/components/inhouse/game-setup-card";
import { MatchupGrid } from "@/components/inhouse/matchup-grid";
import {
  ResultControls,
  scanStatusText,
} from "@/components/inhouse/result-controls";
import type { RoomGameOver, RoomLobby } from "@/components/inhouse/shared";

export function ReadyView({
  lobby,
  me,
  serverNow,
  pending,
  act,
  gameOver,
}: {
  lobby: RoomLobby;
  me: InhouseState["me"];
  /** The server clock from the last poll (see inhouseScanStatus). */
  serverNow: number;
  pending: boolean;
  act: (body: Record<string, unknown>) => void;
  gameOver: RoomGameOver;
}) {
  const inPlay = inhouseReadyInPlay(lobby.status, lobby.scanOpensAt, serverNow);
  const setup = me.inLobby || me.isAdmin;
  // Who sits where in the bot's lobby, shown on the rosters' own rows.
  const [seats, setSeats] = useState<readonly DotaLobbyPlayerView[] | null>(null);
  const rosters = (
    <MatchupGrid
      lobby={lobby}
      myTeam={me.myTeam}
      viewerId={me.userId}
      seats={seats}
      voice={
        setup ? (team) => inhouseVoiceChannel(lobby.slot, team) : undefined
      }
    />
  );
  return (
    // The whole set-up on one screen (Tim, 2026-12-30): what to do and the
    // bot on the left, the ten with their seats and voice channels on the
    // right; on a phone one above the other. Everything read once or rarely
    // pressed folds into one row, so nothing is a scroll away.
    <section
      id={`stage-${lobby.id}`}
      tabIndex={-1}
      aria-label="Teams are set"
      className={cn(
        "scroll-mt-36 space-y-2 rounded-xl border border-accent/40 bg-gradient-to-br from-accent/10 via-surface to-surface p-2.5 short:max-sm:space-y-1.5 short:max-sm:p-2 sm:p-4",
        setup &&
          "lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)] lg:items-start lg:gap-4 lg:space-y-0",
      )}
    >
      <div className="min-w-0 space-y-2">
        <div className="flex items-start justify-between gap-3">
          <div className={cn("min-w-0", setup && "flex flex-wrap items-baseline gap-x-2 sm:block")}>
            <h2 className="font-display text-lg font-semibold leading-tight sm:text-xl">
              Teams are set!
            </h2>
            {setup ? (
              <h3 className="text-xs font-normal leading-4 text-muted">
                Get into the Dota lobby
              </h3>
            ) : (
              <p className="text-xs leading-4 text-muted">
                The teams are getting ready in Dota. The result records itself
                from OpenDota.
              </p>
            )}
          </div>
          {setup && DISCORD_INVITE_URL ? (
            <a
              href={DISCORD_INVITE_URL}
              target="_blank"
              rel="noreferrer"
              className={textLink("-my-1 inline-flex min-h-8 shrink-0 items-center text-xs")}
            >
              <span>
                <span className="max-sm:hidden">League </span>Discord ↗
              </span>
            </a>
          ) : null}
        </div>
        {/* A game hosted by hand stays READY for its whole length, so once
            it is plausibly being played the way out of it lives here too. */}
        {inPlay ? (
          <GameOverControl
            lobby={lobby}
            me={me}
            serverNow={serverNow}
            pending={pending}
            gameOver={gameOver}
          />
        ) : null}
        {setup ? (
          <GameSetupCard
            lobby={lobby}
            me={me}
            onSeats={setSeats}
            manualStart={
              me.canStart ? (
                // Optional since results record from here too: it only starts
                // the game clock for the room and the Discord board. No confirm
                // — an early tap costs nothing.
                <button
                  disabled={pending}
                  onClick={() => act({ action: "start" })}
                  className={buttonClasses("secondary", "sm", "min-h-9 whitespace-nowrap px-2 text-xs")}
                >
                  Start the game clock
                </button>
              ) : null
            }
            folds={
              me.canRecord
                ? [
                    {
                      key: "result",
                      label: "Record result",
                      short: "Result",
                      body: (
                        <div className="space-y-2">
                          <p className="text-xs text-muted">
                            Played already and no result yet? The result
                            records itself from OpenDota; this is for one that
                            hasn&apos;t.{" "}
                            {scanStatusText(
                              inhouseScanStatus(lobby.scanOpensAt, serverNow),
                            )}
                          </p>
                          <ResultControls
                            open
                            scan={inhouseScanStatus(lobby.scanOpensAt, serverNow)}
                            pending={pending}
                            act={act}
                          />
                        </div>
                      ),
                    },
                  ]
                : []
            }
          />
        ) : null}
      </div>
      {rosters}
    </section>
  );
}
