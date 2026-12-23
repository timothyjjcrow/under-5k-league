"use client";

import { useState } from "react";
import { submitHighlight } from "@/app/actions/highlights";
import { ActionForm, SubmitButton } from "@/components/action-form";
import Link from "@/components/app-link";
import { ClipPlayer } from "@/components/clip-player";
import { textLink } from "@/components/ui";
import type { SubmissionOption } from "@/lib/highlight-eligibility";
import type { HighlightItem } from "@/lib/highlights";
import { formatGameClock, twitchClipId } from "@/lib/twitch-clip";

const INPUT =
  "mt-1 block h-11 w-full min-w-0 rounded-lg border border-line bg-surface-2 px-3 text-base text-fg focus-visible:outline-accent sm:h-10 sm:text-sm";

export function HighlightForm({
  matchId,
  options,
  angle,
}: {
  matchId: string;
  options: SubmissionOption[];
  angle: Pick<HighlightItem, "id" | "title" | "gameNumber" | "clockSeconds"> | null;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [selected, setSelected] = useState(angle?.gameNumber ?? options[0].gameNumber);
  const game = options.find((option) => option.gameNumber === selected) ?? options[0];
  return (
    <div onReset={() => setDraft(null)}>
      <ActionForm
        action={submitHighlight}
        hidden={angle ? { matchId, angleOf: angle.id } : { matchId }}
        className="space-y-3"
      >
        {angle && (
          <div className="rounded-lg border border-accent/30 bg-accent/5 px-3 py-2 [overflow-wrap:anywhere]">
            <p className="font-semibold">Another angle of “{angle.title}”</p>
            Game {angle.gameNumber}{angle.clockSeconds !== null && ` at ${formatGameClock(angle.clockSeconds)}`}
            {" · "}<Link className={textLink()} href={`/matches/${matchId}#highlights`}>Submit a different play</Link>
          </div>
        )}
        <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-12">
          <label className="min-w-0 sm:col-span-2 lg:col-span-5">
            Twitch clip URL
            <input className={INPUT} name="url" type="url" required maxLength={2048}
              placeholder="https://clips.twitch.tv/…" autoComplete="off"
              onChange={(event) => setDraft(twitchClipId(event.target.value))} />
          </label>
          {!angle && (
            <>
              <label className="min-w-0 lg:col-span-2">
                Game
                <select name="gameNumber" value={game.gameNumber} className={INPUT}
                  onChange={(event) => setSelected(Number(event.target.value))}>
                  {options.map(({ gameNumber }) => (
                    <option key={gameNumber} value={gameNumber}>Game {gameNumber}</option>
                  ))}
                </select>
              </label>
              <label className="min-w-0 lg:col-span-2">
                Game clock
                <input key={game.gameNumber} name="clock" className={INPUT} type="text" maxLength={6}
                  placeholder="mm:ss" pattern="[0-9]{1,3}:[0-5][0-9]" title="In-game time in minutes and seconds, e.g. 23:45" />
              </label>
            </>
          )}
          {game.players.length > 0 && (
            <label className={angle ? "min-w-0 lg:col-span-4" : "min-w-0 sm:col-span-2 lg:col-span-3"}>
              Featured player
              <select name="playerId" className={INPUT} defaultValue="" key={game.gameNumber}>
                <option value="">No player tagged</option>
                {game.players.map((player) => (
                  <option key={player.id} value={player.id}>{player.name}</option>
                ))}
              </select>
            </label>
          )}
        </div>
        {draft && (
          <div className="max-w-2xl rounded-lg border border-line-soft bg-surface-2/40 p-3">
            <p className="mb-1 font-medium">Preview before submitting</p>
            <ClipPlayer key={draft} clipId={draft} title="Your clip preview" />
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <SubmitButton>{angle ? "Submit angle" : "Submit clip"}</SubmitButton>
          <p className="min-w-0 flex-1 basis-48 text-xs text-muted">
            {!angle && (game.durationSecs
              ? `Optional game clock runs from 0:00 to ${formatGameClock(game.durationSecs)}. `
              : "Game clock is optional. ")}
            Clips appear after an admin reviews them.
          </p>
        </div>
      </ActionForm>
    </div>
  );
}
