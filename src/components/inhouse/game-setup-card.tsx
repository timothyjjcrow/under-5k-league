"use client";

import { useCallback, useState } from "react";
import { textLink, FoldChevron } from "@/components/ui";
import { CopyChip } from "@/components/copy-chip";
import type { Fold } from "@/components/fold-row";
import { cn } from "@/lib/utils";
import { INHOUSE } from "@/lib/constants";
import type { DotaLobbyPlayerView, LobbySeat } from "@/lib/dota-lobby";
import {
  inhouseHandLobbyName,
  inhouseViewerSideLine,
} from "@/lib/inhouse";
import type { InhouseState } from "@/lib/inhouse-service";
import {
  DotaLobbyControls,
  type LobbyBotAvailability,
} from "@/components/dota-lobby-controls";
import { inhouseSetupPath } from "@/lib/inhouse-room-view";
import { sideMeta, type RoomLobby } from "@/components/inhouse/shared";

/**
 * The first thing after teams lock: how the ten get into one Dota lobby and
 * their team's voice channel. ONE path at a time, because two lobby names and
 * two start buttons on one card is how players end up in different lobbies:
 *
 * - Bot answering: its panel is the path (its lobby name and password, and
 *   "Create Dota lobby" for captains). The by-hand steps, and the manual
 *   `start` control, fold under "Bot not working?"; a bot-launched game starts
 *   the room's clock by itself.
 * - No bot (not set up, failing, or busy with the other game): the by-hand
 *   steps. Players never see a bot panel that can't help them; admins keep
 *   its status line, and a configured bot that is failing stays visible with
 *   the reason.
 * - Still asking (the panel's first read): one "Checking the lobby bot…"
 *   line, never the by-hand steps the bot is about to fold away
 *   (inhouseSetupPath).
 *
 * Only the league's ticket admins can pick the league ticket in Dota, so a
 * lobby made by hand needs one of them as host (docs/DOTA-LOBBY-BOT.md).
 */
export function GameSetupCard({
  lobby,
  me,
  manualStart = null,
  collapsed = false,
  onMatchId,
  onSeats,
  folds = [],
}: {
  lobby: RoomLobby;
  me: InhouseState["me"];
  /** The optional "Start the game clock" control (Set up screen only). */
  manualStart?: React.ReactNode;
  /**
   * Under way (Play): the ten are in the game, so the lobby's details fold
   * under one line. The side line stays out (it only shows while the bot
   * still reports seats), and the bot panel stays mounted, reporting.
   */
  collapsed?: boolean;
  /** The Dota match id the bot reports for this game (the Play card's). */
  onMatchId?: (matchId: string | null) => void;
  /** The bot's seat list, for the rosters beside the card. */
  onSeats?: (seats: readonly DotaLobbyPlayerView[] | null) => void;
  /** The page's own folds, in the card's one row of them. */
  folds?: readonly Fold[];
}) {
  const [bot, setBot] = useState<LobbyBotAvailability>("checking");
  // The bot was hosting another game when this card looked (one bot, one
  // game at a time): this game goes by hand, and stays so for this card even
  // once the bot frees up, so its ten never get a second lobby name midway.
  const [handHosted, setHandHosted] = useState(false);
  const onAvailability = useCallback((next: LobbyBotAvailability) => {
    setBot(next);
    if (next === "busy") setHandHosted(true);
  }, []);
  // The viewer's own seat in the bot's lobby, from the panel's seat list
  // (null while it shows none).
  const [viewerSeat, setViewerSeat] = useState<LobbySeat | null>(null);
  // The first thing a player needs once teams lock: which side to sit on,
  // and, while the bot reports seats, whether they're on it yet.
  const sideLine = inhouseViewerSideLine({
    status: lobby.status,
    myTeam: me.myTeam,
    teams: lobby.teams,
    seat: viewerSeat,
  });
  const botOn = bot === "on";
  // The bot as this game's way in (the by-hand steps fold away under it),
  // the by-hand steps, or a line while the bot's first answer is on the way.
  const path = inhouseSetupPath({ bot, handHosted });
  const showBotPanel =
    me.isAdmin ||
    botOn ||
    bot === "unavailable" ||
    bot === "busy" ||
    handHosted;
  // Each live game has its own voice channels (on the rosters) and
  // hand-hosted lobby name, so two games set up at once never meet.
  const handLobbyName = inhouseHandLobbyName(lobby.slot);

  const note = "text-xs text-muted";
  const label = "text-xs leading-4 text-muted";
  const chip = "w-full justify-between px-2.5 py-1 text-xs";

  const hostNote = (
    <p className={note}>
      The host must be one of the league&apos;s ticket admins: only they can
      pick the league ticket in Dota. Everyone else joins the lobby or asks
      the host for an invite.
    </p>
  );
  // The by-hand lobby: its name and password, and the ticket its host sets.
  const handSteps = (
    <div className="space-y-1.5">
      <dl className="grid grid-cols-2 gap-x-2 gap-y-1.5">
        <div className="min-w-0">
          <dt className={label}>Lobby name</dt>
          <dd>
            <CopyChip value={handLobbyName} label="lobby name" className={chip} />
          </dd>
        </div>
        <div className="min-w-0">
          <dt className={label}>Password</dt>
          <dd>
            <CopyChip value={INHOUSE.LOBBY_PASSWORD} label="password" className={chip} />
          </dd>
        </div>
        <div className="col-span-2 min-w-0">
          <dt className={label}>League ticket</dt>
          <dd>
            {INHOUSE.LOBBY_TICKET_CONFIGURED ? (
              <CopyChip value={INHOUSE.LOBBY_TICKET} label="league ticket" className={chip} />
            ) : (
              <span className={note}>{INHOUSE.LOBBY_TICKET}</span>
            )}
          </dd>
        </div>
      </dl>
      <p className="text-[11px] leading-snug text-muted">
        The host must be one of the league&apos;s ticket admins.{" "}
        {INHOUSE.LOBBY_TICKET_CONFIGURED
          ? "Without this ticket, the game will not appear on OpenDota."
          : "The league administrators will provide the European ticket before tracked inhouse games begin."}
      </p>
    </div>
  );
  const handHelp = (
    <ol className={cn("list-decimal space-y-1 pl-4", note)}>
      <li>
        The host opens Dota 2 → Play → Custom Lobbies and creates the lobby
        with this name and password.
      </li>
      <li>
        The host sets the ticket: Host → Lobby Settings → League. Without it
        the game cannot be recorded on the site.
      </li>
      <li>Everyone joins, takes a slot on their side, and the host starts.</li>
    </ol>
  );
  const dataLink = (
    <a
      href="#opendota-setup"
      className={textLink("inline-flex min-h-8 items-center text-xs")}
    >
      Check your match-data setup →
    </a>
  );
  const clockNote = (
    <p className={note}>
      Start the game clock is optional: once everyone is in the lobby, it shows
      the game as live here and on Discord.
    </p>
  );
  const byHand = path === "hand";
  // One row at the end of the card, whichever path it is: the by-hand steps
  // under the bot's, or how they work once they are the path.
  const cardFolds: Fold[] = [
    ...(path === "checking"
      ? []
      : [
          {
            key: "hand",
            label: byHand ? "How to set it up" : "Set up by hand",
            short: byHand ? "How to" : "By hand",
            body: (
              <div className="space-y-2">
                {byHand ? null : (
                  <>
                    <p className={note}>
                      Bot not working? Make the lobby yourselves.
                    </p>
                    {handSteps}
                  </>
                )}
                {handHelp}
                {byHand ? null : hostNote}
                {dataLink}
                {manualStart ? (
                  <>
                    {clockNote}
                    {byHand ? null : manualStart}
                  </>
                ) : null}
              </div>
            ),
          },
        ]),
    ...folds,
  ];

  return (
    <section
      aria-label="Game setup"
      className={cn(
        "min-w-0",
        collapsed &&
          "overflow-hidden rounded-xl border border-line bg-surface/90",
      )}
    >
      {/* The side to sit on, from the game's teams, and from the bot's seat
          list whether the viewer is on it yet: the first line of the card. */}
      {sideLine ? (
        <div
          role="status"
          aria-label="Your side"
          className={cn(
            "mb-2 flex min-w-0 items-start gap-2 rounded-lg border px-2.5 py-1.5",
            collapsed && "m-2",
            sideLine.tone === "move"
              ? "border-accent/40 bg-accent/10"
              : sideLine.side === "radiant"
                ? "border-success/40 bg-success/10"
                : "border-danger/40 bg-danger/10",
          )}
        >
          {sideLine.tone === "join" ? (
            <span
              aria-hidden
              className={cn(
                "mt-1.5 h-2 w-2 shrink-0 rounded-full",
                sideMeta(sideLine.side === "radiant").dot,
              )}
            />
          ) : (
            <span
              aria-hidden
              className={cn(
                "shrink-0 text-sm font-bold",
                sideLine.tone === "move"
                  ? "text-accent"
                  : sideLine.side === "radiant"
                    ? "text-success"
                    : "text-danger-soft",
              )}
            >
              {sideLine.tone === "move" ? "!" : "✓"}
            </span>
          )}
          <p className="min-w-0 break-words text-sm font-semibold text-fg">
            {sideLine.text}
          </p>
        </div>
      ) : null}
      <SetupDetails collapsed={collapsed}>
        {/* Always mounted, so it keeps reporting whether the bot answers; its
            own half shows when it can help (or to an admin, as a status). */}
        <DotaLobbyControls
          key={lobby.id}
          kind="inhouse"
          id={lobby.id}
          onAvailability={onAvailability}
          onViewerSeat={setViewerSeat}
          onSeats={onSeats}
          onMatchId={onMatchId}
          compact={{
            show: showBotPanel,
            body:
              path === "checking" ? (
                // An admin sees the panel's own "Checking bot status…".
                showBotPanel ? null : (
                  <p
                    role="status"
                    className="flex items-center gap-2 text-sm text-muted"
                  >
                    <span
                      aria-hidden
                      className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-accent motion-reduce:animate-none"
                    />
                    Checking the lobby bot…
                  </p>
                )
              ) : byHand ? (
                handSteps
              ) : null,
            folds: cardFolds,
            lead: byHand ? manualStart : undefined,
          }}
        />
      </SetupDetails>
    </section>
  );
}

/**
 * The card's body, or (`collapsed`) the same body folded under one line. A
 * closed <details> keeps its children mounted, so the bot panel inside keeps
 * reading the bot (and marking the game started or over).
 */
function SetupDetails({
  collapsed,
  children,
}: {
  collapsed: boolean;
  children: React.ReactNode;
}) {
  if (!collapsed) return <>{children}</>;
  return (
    <details className="group">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm hover:bg-surface-2/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 sm:px-5 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          <span className="font-semibold">Lobby and bot</span>
          <span className="text-muted"> · name, password, ticket</span>
        </span>
        <FoldChevron className="text-muted group-open:rotate-180" />
      </summary>
      <div className="border-t border-line p-3">{children}</div>
    </details>
  );
}
