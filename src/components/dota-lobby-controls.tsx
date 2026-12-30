"use client";

import { FoldChevron } from "@/components/ui";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  createOpen,
  DOTA_SIDE,
  INHOUSE_SEAT_RULE_NOTE,
  inviteResultToast,
  inviteUnknownToast,
  LOBBY_LEFT_NOTE,
  LOBBY_OVER_NOTE,
  LOBBY_RELEASING_NOTE,
  lobbyBusyElsewhere,
  lobbyBusyLabel,
  lobbyBusyNote,
  lobbyDetailsVisible,
  lobbyListVisible,
  lobbyPanelPollMs,
  lobbyPlayerRow,
  lobbySeatColumns,
  lobbySeatSummary,
  lobbyStatusLabel,
  noPopupHelp,
  reinviteMissingOpen,
  releaseOpen,
  selfInviteOpen,
  startButtonVariant,
  startOpen,
  viewerLobbySeat,
  type DotaLobbyPlayerView,
  type DotaLobbyView,
  type LobbyAction,
  type LobbyInviteScope,
  type LobbyKind,
  type LobbySeat,
  type LobbySeatTone,
} from "@/lib/dota-lobby";
import { DUEL_GAME_MODE, LEAGUE_GAME_MODE } from "@/lib/constants";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { requestSignal } from "@/lib/request-signal";
import { cn } from "@/lib/utils";
import { CopyChip } from "./copy-chip";
import { FoldRow, type Fold } from "./fold-row";
import { pushToast } from "./toaster";
import { buttonClasses } from "./ui";

const UNREACHABLE = "Could not reach the lobby bot.";
/** A request the panel sends gives up after this long. */
const REQUEST_TIMEOUT_MS = 20_000;

/**
 * A seat-board row's mark and colours by its tone (lobbyPlayerRow): the mark
 * is decoration, the row's words carry the meaning.
 */
const SEAT_TONE: Record<
  LobbySeatTone,
  { glyph: string; glyphClass: string; textClass: string }
> = {
  seated: { glyph: "✓", glyphClass: "text-success", textClass: "text-success" },
  move: { glyph: "!", glyphClass: "text-accent", textClass: "text-fg" },
  waiting: { glyph: "…", glyphClass: "text-muted", textClass: "text-muted" },
  failed: {
    glyph: "×",
    glyphClass: "text-danger-soft",
    textClass: "text-danger-soft",
  },
};

/** What /api/dota-lobby answers: a view, or an error and its unknown flag. */
type RouteBody =
  | (Partial<DotaLobbyView> & {
      error?: unknown;
      unknown?: unknown;
      /** Create's BUSY self-heal sent a closed game's release: progress. */
      freeing?: unknown;
    })
  | null;

/** The route's own fixed message, never a caught error's text. */
function routeError(body: unknown): string {
  const error = (body as RouteBody)?.error;
  return typeof error === "string" ? error : UNREACHABLE;
}

/**
 * Whether the bot can host this game, for a page that lays itself out around
 * the panel: still asking, not set up at all, answering with a lobby state,
 * set up but failing (its error explains why), or hosting ANOTHER game still
 * being played while this one has no bot lobby ("busy": host it by hand).
 */
export type LobbyBotAvailability =
  | "checking"
  | "off"
  | "on"
  | "unavailable"
  | "busy";

/**
 * Who the panel is for. "host": the people who make the lobby (inhouse
 * players and season captains, beside the manual setup steps), who need to
 * hear that the bot is missing or failing. "player": the season match page's
 * copy for the players, standins and admins who join it. Captain tools, where
 * the manual steps live, is not on their page, and they can't connect the bot
 * or set a ticket, so their panel shows only once the bot answers with a
 * lobby.
 */
export type LobbyPanelAudience = "host" | "player";

/** Whether the panel renders at all for this audience right now. */
export function lobbyPanelVisible(
  audience: LobbyPanelAudience,
  availability: LobbyBotAvailability,
): boolean {
  return audience === "host" || availability === "on" || availability === "busy";
}

export function DotaLobbyControls({
  kind,
  id,
  recoveryOnly = false,
  onAvailability,
  onViewerSeat,
  onMatchId,
  audience = "host",
  onSeats,
  compact,
}: {
  kind: LobbyKind;
  id: string;
  recoveryOnly?: boolean;
  /** Defaults to "host"; see LobbyPanelAudience. */
  audience?: LobbyPanelAudience;
  /** Called whenever the bot's availability changes (see LobbyBotAvailability). */
  onAvailability?: (availability: LobbyBotAvailability) => void;
  /**
   * Called whenever the viewer's own seat in the bot's lobby changes, from
   * the seat list this panel shows (`viewerLobbySeat`), or null while it
   * shows none: the setup card's "your side" line.
   */
  onViewerSeat?: (seat: LobbySeat | null) => void;
  /**
   * Called whenever the Dota match id the bot reports for this game changes
   * (null until the game launches, and from a bot that reports none): the
   * Play card shows it.
   */
  onMatchId?: (matchId: string | null) => void;
  /**
   * Called with the seat list this panel would show, or null while it shows
   * none, for a page that puts each seat on its own row for the player.
   */
  onSeats?: (players: readonly DotaLobbyPlayerView[] | null) => void;
  /**
   * The inhouse set-up screen's version, built to fit one screen: no frame,
   * no seat board (the page's rosters carry the seats, `onSeats`), and the
   * how-to and the rare buttons in one row of folds with the page's own.
   * `show` hides the bot's half where it can't help; `body` (the by-hand
   * steps) and `folds` always show. Unset renders exactly what shipped.
   */
  compact?: {
    show: boolean;
    body?: ReactNode;
    folds: readonly Fold[];
    lead?: ReactNode;
    /** Keep the seat board here, for a card with no rosters of its own. */
    board?: boolean;
  };
}) {
  const [view, setView] = useState<DotaLobbyView | null>(null);
  const [error, setError] = useState("");
  // The ACTION lock: only Create, Start, an invite or Release hold it (and
  // disable the buttons). Background reads never take it, so a poll in
  // flight never disables a button or drops a click.
  const [pending, setPending] = useState(false);
  const [reading, setReading] = useState(false);
  const [confirmRelease, setConfirmRelease] = useState(false);
  const acting = useRef(false);
  /** The read in flight, if any: one at a time, and an action cancels it. */
  const inFlightRead = useRef<AbortController | null>(null);
  /** Bumped by every action, so a read sent before it never lands after it. */
  const actions = useRef(0);
  const listHeading = useId();

  /**
   * One request and its body, bounded by REQUEST_TIMEOUT_MS from the send
   * to the last byte, and cancelled by any of `cancels`.
   */
  const send = useCallback(
    async (
      action: LobbyAction | "status",
      ...cancels: (AbortSignal | undefined)[]
    ): Promise<{ ok: boolean; body: unknown }> => {
      const request = requestSignal(REQUEST_TIMEOUT_MS, ...cancels);
      try {
        const response = await fetch("/api/dota-lobby", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind, id, action }),
          signal: request.signal,
        });
        return { ok: response.ok, body: await response.json() };
      } finally {
        request.done();
      }
    },
    [kind, id],
  );

  /**
   * Read the bot's status: the background polls, the first read and
   * "Refresh bot status". Skipped while an action or another read is in
   * flight (their answer is as new); an action that starts meanwhile cancels
   * it, and its own reply wins.
   */
  const read = useCallback(
    async (signal?: AbortSignal) => {
      if (acting.current || inFlightRead.current) return;
      const controller = new AbortController();
      inFlightRead.current = controller;
      const since = actions.current;
      const stale = () =>
        controller.signal.aborted ||
        signal?.aborted === true ||
        actions.current !== since;
      setReading(true);
      try {
        const { ok, body } = await send("status", controller.signal, signal);
        if (stale()) return;
        // Only the route's own fixed messages reach the viewer, never a
        // caught error's text.
        if (!ok) {
          setError(routeError(body));
          return;
        }
        setView(body as DotaLobbyView);
        setError("");
      } catch {
        if (!stale()) setError(UNREACHABLE);
      } finally {
        if (inFlightRead.current === controller) {
          inFlightRead.current = null;
          setReading(false);
        }
      }
    },
    [send],
  );

  /** Create, Start, an invite or Release: holds the action lock. */
  const act = useCallback(
    async (
      action: LobbyAction,
      /** An invite's button: whose invites it asked for, to word the toast. */
      inviteScope?: LobbyInviteScope,
    ) => {
      if (acting.current) return;
      acting.current = true;
      actions.current += 1;
      // An action wins over a read in flight: its reply is the newer state.
      inFlightRead.current?.abort();
      inFlightRead.current = null;
      setReading(false);
      setPending(true);
      let answered = false;
      try {
        const reply = await send(action);
        const body = reply.body as RouteBody;
        answered = true;
        // An action's failure is toasted, never set inline: the next
        // background read (3s on a playable game) clears the inline line,
        // and with it what the failure asked the presser to do.
        if (!reply.ok) {
          // The bot's leg lost the answer: the invites may have gone out.
          if (inviteScope && body?.unknown === true)
            pushToast("info", inviteUnknownToast(inviteScope));
          // Create freed the bot from a closed game: press it again shortly.
          else if (body?.freeing === true)
            pushToast("info", routeError(body));
          else pushToast("error", routeError(body));
          return;
        }
        setView(body as DotaLobbyView);
        setError("");
        if (inviteScope) {
          const toast = inviteResultToast({
            scope: inviteScope,
            invited: body?.invited,
            players: body?.players,
          });
          pushToast(toast.type, toast.message);
        }
      } catch {
        // No answer (timed out, dropped, unreadable): an invite may still
        // have gone out, so it is unknown, never failed.
        if (inviteScope && !answered)
          pushToast("info", inviteUnknownToast(inviteScope));
        else pushToast("error", UNREACHABLE);
      } finally {
        acting.current = false;
        setPending(false);
      }
    },
    [send],
  );

  useEffect(() => {
    const abort = new AbortController();
    const timer = setTimeout(() => void read(abort.signal), 0);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [read]);
  const state = view?.status?.state;
  const over = view?.status?.over === true;
  const busy = view?.status ? lobbyBusyElsewhere(view) : null;
  // The bot is another game's, still being played: this one is hand-hosted.
  const busyLive = busy !== null && !busy.closed;
  const availability: LobbyBotAvailability =
    view?.enabled === false
      ? "off"
      : view?.enabled && state
        ? busyLive
          ? "busy"
          : "on"
        : error
          ? "unavailable"
          : "checking";
  useEffect(() => {
    onAvailability?.(availability);
  }, [availability, onAvailability]);
  const playable = view?.playable === true;
  // No answer yet, and the last read failed: try again by itself.
  const unanswered = !view && error !== "";
  useEffect(() => {
    // Fast while the bot sets the lobby up, or while a playable game waits
    // for anyone to create it; every 15s once the game runs, or while a
    // failed first read retries; not at all once Dota showed it over
    // (lobbyPanelPollMs says why).
    const every = lobbyPanelPollMs(state, playable, over, unanswered);
    if (every === null) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void read();
    }, every);
    // A tab coming back reads at once instead of waiting out the interval.
    const onVisible = () => {
      if (document.visibilityState === "visible") void read();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [state, playable, over, unanswered, read]);

  // Only a bot that invites reports seats, and only while its lobby is ready
  // or Dota is starting the game: the list shows then, so it is never false
  // under an older bot.
  const players =
    view?.enabled && lobbyListVisible(state) && view.players?.length
      ? view.players
      : null;
  // The setup card's "your side" line follows the same list.
  const mySeat = viewerLobbySeat(players);
  useEffect(() => {
    onViewerSeat?.(mySeat);
  }, [mySeat, onViewerSeat]);

  useEffect(() => {
    onSeats?.(players);
  }, [players, onSeats]);

  const matchId = view?.status?.matchId ?? null;
  useEffect(() => {
    onMatchId?.(matchId);
  }, [matchId, onMatchId]);

  if (!lobbyPanelVisible(audience, availability)) return null;
  // Joiners can't create, start or release the lobby, so their copy says who
  // does. An admin on the players' panel can, and gets the hosts' copy.
  const joiner = audience === "player" && !view?.canRelease;
  const releasing = view?.status?.releasing === true;
  // A running game the bot has left early: the bot is free for the next one.
  const left = view?.status?.left === true;
  const duel = kind === "duel";
  // In-house only: how many sit on their own side, then "All ten seated",
  // which highlights Start for the viewers who have it and tells everyone
  // else a captain starts the game.
  const seatSummary =
    view?.enabled && view.status
      ? lobbySeatSummary({
          kind,
          playable,
          status: view.status,
          players,
          canStart: !recoveryOnly && startOpen(view),
        })
      : null;
  const startHighlighted = seatSummary?.start === true;
  // The count's bar, until everyone is seated (the summary's own box says
  // "All ten seated" then).
  const seatBar = seatSummary && !seatSummary.allSeated ? seatSummary : null;

  const size = compact ? "sm" : "md";
  const tight = compact ? "max-sm:px-2 max-sm:text-[13px]" : undefined;
  const chip = compact
    ? "w-full justify-between px-2.5 py-1 text-xs"
    : undefined;
  // The how-to: read once, so it folds away wherever it shows.
  const howToJoin =
    view && state === "ready" ? (
      <div className="space-y-2">
        {compact ? (
          <p className="text-xs text-muted sm:hidden">
            {duel ? DUEL_GAME_MODE.name : LEAGUE_GAME_MODE.name} ·{" "}
            {LEAGUE_CONFIG.gameServerRegion}
          </p>
        ) : null}
        <p className="text-xs text-muted">
          The bot invites everyone in Dota once the lobby is ready:
          accept the invite (no password needed), then take a slot on
          your side. Anyone whose Dota is closed gets the invite when
          they open it. {noPopupHelp(view.inviteScope)}
        </p>
        {/* In-house games and 1v1s: the bot keeps its sides right
            while the lobby fills (it moves nobody in a season lobby). */}
        {kind !== "season" && state === "ready" && !releasing ? (
          <p className="text-xs text-muted">{INHOUSE_SEAT_RULE_NOTE}</p>
        ) : null}
        <p className="text-xs text-muted">
          Ticket {view.leagueId}. The bot checks the ticket, mode,
          region, and rosters before starting.
        </p>
      </div>
    ) : null;
  const botButtons = (
    <div className="space-y-2">
      {compact && view?.status?.lobbyId ? (
        <p className="break-words text-xs text-muted">
          Dota lobby {view.status.lobbyId}
          {view.status.matchId ? ` · Match ${view.status.matchId}` : ""}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={pending}
          className={buttonClasses("secondary", "sm")}
          onClick={() => void read()}
        >
          Refresh bot status
        </button>
        {view && releaseOpen(view) ? (
          <button
            type="button"
            disabled={pending}
            className={buttonClasses("secondary", "sm")}
            onClick={() => setConfirmRelease(true)}
          >
            Release bot…
          </button>
        ) : null}
      </div>
      {view && confirmRelease && releaseOpen(view) ? (
        <div className="space-y-2 rounded-lg border border-line p-3">
          <p className="text-sm">
            {duel
              ? "The bot will leave this Dota lobby: at once on the lobby screen, or when a running game ends. A 1v1 that hasn't started stays paired, and the bot makes it a fresh lobby on its next check. To end the 1v1 instead, use “Call it off”."
              : "The bot will leave this Dota lobby: at once on the lobby screen, or when a running game ends. The lobby may remain open for its players; check it before creating another."}
          </p>
          <button
            type="button"
            disabled={pending}
            className={buttonClasses("secondary", "sm")}
            onClick={() => {
              setConfirmRelease(false);
              void act("release");
            }}
          >
            Release bot
          </button>{" "}
          <button
            type="button"
            className={buttonClasses("secondary", "sm")}
            onClick={() => setConfirmRelease(false)}
          >
            Keep hosting
          </button>
        </div>
      ) : null}
    </div>
  );

  const panel = (
    <section
      aria-label="Steam lobby bot"
      className={
        compact
          ? "min-w-0 space-y-2"
          : "min-w-0 space-y-3 rounded-xl border border-accent/30 bg-accent/5 p-4"
      }
    >
      <div
        className={cn(
          "flex flex-wrap items-center justify-between gap-2",
          compact && "float-right leading-5 max-sm:hidden",
        )}
      >
        <h3 className={compact ? "sr-only" : "font-semibold"}>Steam lobby bot</h3>
        <span className="text-xs text-muted">
          {duel ? DUEL_GAME_MODE.name : LEAGUE_GAME_MODE.name} · {LEAGUE_CONFIG.gameServerRegion}
        </span>
      </div>
      {view?.enabled === false ? (
        <p className="text-sm text-muted">
          An admin needs to connect the Steam lobby bot. You can still create
          the lobby in Dota using the manual setup instructions.
        </p>
      ) : null}
      <p
        role="status"
        className={cn(
          "text-sm",
          compact && "font-semibold",
          // "All ten seated" says it, and what to press.
          compact && seatSummary?.allSeated && "sr-only",
          // The count only shows for a ready lobby, so on a phone it is
          // enough on its own.
          compact && seatSummary && "max-sm:sr-only",
        )}
      >
        {view?.status && state
          ? busy
            ? lobbyBusyLabel(busy)
            : lobbyStatusLabel(view.status)
          : pending || reading
            ? "Checking bot status…"
            : ""}
      </p>
      {error ? (
        <p
          role="alert"
          className={cn("text-red-400", compact ? "text-xs" : "text-sm")}
        >
          {error}
        </p>
      ) : null}
      {view?.enabled && state ? (
        <>
          {busy ? (
            <p className="text-xs text-muted">
              {lobbyBusyNote(busy, view.canControl, kind)}
            </p>
          ) : null}
          {/* Anyone who can't press Create (a player, not a captain) waits
              for a captain's lobby; the hosts get the Create button. */}
          {!duel && !view.canControl && !busy && ["idle", "released"].includes(state) ? (
            <p className="text-xs text-muted">
              Once a captain creates the lobby, its name and password show
              here.
            </p>
          ) : null}
          {releasing ? (
            <p className="text-xs text-muted">{LOBBY_RELEASING_NOTE}</p>
          ) : over ? (
            <p className="text-xs text-muted">{LOBBY_OVER_NOTE}</p>
          ) : left ? (
            <p className="text-xs text-muted">{LOBBY_LEFT_NOTE}</p>
          ) : null}
          {state === "blocked" ? (
            <p className={cn("text-muted", compact ? "text-xs" : "text-sm")}>
              {joiner
                ? "The bot can't run this lobby right now. Your captains can fix it or host the lobby by hand."
                : "Check that the bot is online and has permission to use this ticket. Refresh before retrying. Release the bot only after checking the existing lobby in Dota."}
            </p>
          ) : null}
          {/* The count as a bar, one segment per player, like the ready
              check's: how close the lobby is to starting, at a glance. */}
          {seatBar ? (
            <div
              aria-hidden
              className={cn("flex gap-1", compact && "short:hidden")}
            >
              {Array.from({ length: seatBar.total }, (_, i) => (
                <span
                  key={i}
                  className={cn(
                    "h-1.5 flex-1 rounded-full transition-colors",
                    i < seatBar.seated ? "bg-success" : "bg-line",
                  )}
                />
              ))}
            </div>
          ) : null}
          {/* Right above Start: how many sit on their side, then the "All
              ten seated" state (lobbySeatSummary). A status, so a screen
              reader hears the count change and "All ten seated". */}
          {seatSummary ? (
            <p
              role="status"
              className={cn(
                "min-w-0 break-words",
                seatSummary.allSeated
                  ? compact
                    ? "text-sm font-semibold text-fg"
                    : "rounded-lg border border-success/40 bg-success/10 px-3 py-2 text-sm font-semibold text-fg"
                  : "text-xs text-muted",
              )}
            >
              {seatSummary.allSeated ? (
                <span aria-hidden className="mr-1.5 text-success">
                  ✓
                </span>
              ) : null}
              {seatSummary.text}
            </p>
          ) : null}
          {/* The controls lead the panel, straight under the status and the
              count: a captain on a phone had to scroll past the whole seat
              list and its help to reach Create and Start. */}
          <div className="flex flex-wrap gap-1.5 empty:hidden sm:gap-2">
            {!recoveryOnly && createOpen(view) ? (
              <button
                type="button"
                disabled={pending}
                className={buttonClasses("primary", size, tight)}
                onClick={() => void act("create")}
              >
                Create Dota lobby
              </button>
            ) : null}
            {!recoveryOnly && startOpen(view) ? (
              <button
                type="button"
                disabled={pending}
                className={buttonClasses(
                  startButtonVariant(seatSummary),
                  size,
                  cn(
                    tight,
                    startHighlighted
                      ? "ring-2 ring-success ring-offset-2 ring-offset-surface"
                      : undefined,
                  ),
                )}
                onClick={() => void act("start")}
              >
                Start game with bot
              </button>
            ) : null}
            {reinviteMissingOpen(view) ? (
              <button
                type="button"
                disabled={pending}
                className={buttonClasses("secondary", size, tight)}
                onClick={() => void act("invite", "missing")}
              >
                Re-invite missing players
              </button>
            ) : null}
            {selfInviteOpen(view) ? (
              <button
                type="button"
                disabled={pending}
                className={buttonClasses(startOpen(view) ? "secondary" : "primary", size, tight)}
                onClick={() => void act("invite", "self")}
              >
                Send me an invite
              </button>
            ) : null}
          </div>
          {/* The seat board: who is where, in two columns by the side each
              player belongs on, so a captain reads "who is missing" and "who
              sits on the wrong side" without comparing it to the rosters. */}
          {players && (!compact || compact.board) ? (
            <div className="min-w-0">
              <h4 id={listHeading} className="mb-1.5 text-xs font-semibold">
                Who&apos;s in the lobby
              </h4>
              <div
                role="group"
                aria-labelledby={listHeading}
                className="grid grid-cols-2 gap-2"
              >
                {lobbySeatColumns(players).map((column) => {
                  const radiant = column.side === "radiant";
                  return (
                    <div
                      key={column.side}
                      className={cn(
                        "min-w-0 overflow-hidden rounded-lg border",
                        radiant ? "border-success/40" : "border-danger/40",
                      )}
                    >
                      <p className="flex min-w-0 items-baseline justify-between gap-2 border-b border-line-soft px-2.5 py-1.5 text-xs">
                        <span
                          className={cn(
                            "min-w-0 truncate font-semibold",
                            radiant ? "text-success" : "text-danger-soft",
                          )}
                        >
                          {DOTA_SIDE[column.side]}
                        </span>
                        <span className="shrink-0 tabular-nums text-muted">
                          {column.seated}/{column.players.length}
                        </span>
                      </p>
                      <ul
                        aria-label={`${DOTA_SIDE[column.side]}: ${radiant ? view.radiantName : view.direName}`}
                        className="divide-y divide-line-soft"
                      >
                        {column.players.map((player, i) => {
                          const row = lobbyPlayerRow(player);
                          return (
                            <li
                              key={i}
                              className={cn(
                                "flex min-w-0 items-start gap-2 px-2.5 py-1.5",
                                row.tone === "move" && "bg-accent/10",
                              )}
                            >
                              <span
                                aria-hidden
                                className={cn(
                                  "mt-0.5 w-3 shrink-0 text-center text-xs font-bold",
                                  SEAT_TONE[row.tone].glyphClass,
                                )}
                              >
                                {SEAT_TONE[row.tone].glyph}
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="flex min-w-0 items-baseline gap-1">
                                  <span className="min-w-0 truncate text-sm font-medium">
                                    {player.name}
                                  </span>
                                  {player.self ? (
                                    <span className="shrink-0 text-[11px] text-muted">
                                      (you)
                                    </span>
                                  ) : null}
                                </span>
                                <span
                                  className={cn(
                                    "block break-words text-[11px] leading-snug",
                                    SEAT_TONE[row.tone].textClass,
                                  )}
                                >
                                  {row.text}
                                </span>
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}
          {/* No bot lobby will exist for a game the bot can't host now, so
              its name and password stay off the card (the by-hand steps
              carry the lobby to join); nor before the bot was asked for one
              (lobbyDetailsVisible). */}
          {busyLive || !lobbyDetailsVisible(state) ? null : (
            <dl
              className={cn(
                "grid gap-2 text-sm",
                compact
                  ? "grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]"
                  : "grid-cols-2",
              )}
            >
              <div className="min-w-0">
                <dt className={cn("text-xs text-muted", compact ? "leading-4" : "mb-1")}>Lobby name</dt>
                <dd>
                  <CopyChip value={view.name} label="lobby name" className={chip} />
                </dd>
              </div>
              <div className="min-w-0">
                <dt className={cn("text-xs text-muted", compact ? "leading-4" : "mb-1")}>Password</dt>
                <dd>
                  <CopyChip value={view.password} label="password" className={chip} />
                </dd>
              </div>
              {/* A season game's team names; the board above names an
                  in-house game's ten. */}
              {kind === "season" || (!players && !compact) ? (
                <>
                  <div className="min-w-0">
                    <dt className="text-xs text-muted">Radiant</dt>
                    <dd className="break-words">{view.radiantName}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-xs text-muted">Dire</dt>
                    <dd className="break-words">{view.direName}</dd>
                  </div>
                </>
              ) : null}
            </dl>
          )}
          {players ? (
            state === "ready" && (releasing || compact) ? null : state === "ready" ? (
              // The how-to folds away: it is read once, and it used to push
              // the seat list and the buttons a screen down a phone.
              <details className="group rounded-lg border border-line">
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-3 py-2 text-xs text-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 [&::-webkit-details-marker]:hidden">
                  <span>
                    <span className="font-medium text-fg">How to join</span>
                    {" · no invite popup?"}
                  </span>
                  <FoldChevron className="group-open:rotate-180" />
                </summary>
                <div className="border-t border-line px-3 py-2.5">{howToJoin}</div>
              </details>
            ) : (
              <p className="text-xs text-muted">
                Dota is starting the game with the players above. Anyone
                still missing can join with this name and password.
              </p>
            )
          ) : over || busyLive || !lobbyDetailsVisible(state) ? null : (
            <p className="text-xs text-muted">
              Ticket {view.leagueId}. Join through Dota → Play → Custom Lobbies.
              The bot checks the ticket, mode, region, and rosters before
              starting.
            </p>
          )}
          {view.status.lobbyId && !compact ? (
            <p className="break-words text-xs text-muted">
              Dota lobby {view.status.lobbyId}
              {view.status.matchId ? ` · Match ${view.status.matchId}` : ""}
            </p>
          ) : null}
          {state === "started" && kind === "season" ? (
            <p className="text-xs text-muted">
              After this result is imported, this page offers the next game in
              the series.
            </p>
          ) : null}
          {state === "started" && duel && !recoveryOnly && !over ? (
            <p className="text-xs text-muted">
              The result records itself from OpenDota after the game, and the
              1v1 is marked over here as soon as Dota shows its end.
            </p>
          ) : null}
          {state === "started" && kind === "inhouse" && !recoveryOnly && !over ? (
            <p className="text-xs text-muted">
              The result records itself from OpenDota after the game, and the
              game is marked over here as soon as Dota shows its end. If it
              isn&apos;t, press “Game over — queue again” once the game ends
              to play the next one straight away.
            </p>
          ) : null}
        </>
      ) : null}
      {/* The buttons nobody needs while a lobby fills: one fold at the end,
          so Start, Re-invite and the invite stand alone up top. */}
      {view?.enabled !== false && !compact ? (
        <details className="group rounded-lg border border-line">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-3 py-2 text-xs font-medium text-fg hover:bg-surface-2/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 [&::-webkit-details-marker]:hidden">
            More bot buttons
            <FoldChevron className="text-muted group-open:rotate-180" />
          </summary>
          <div className="border-t border-line p-3">{botButtons}</div>
        </details>
      ) : null}
    </section>
  );
  if (!compact) return panel;
  const folds: Fold[] = [
    ...(compact.show && howToJoin
      ? [{ key: "how", label: "How to join", body: howToJoin }]
      : []),
    ...compact.folds,
    ...(compact.show && view?.enabled !== false
      ? [{ key: "bot", label: "More bot buttons", short: "Bot", body: botButtons }]
      : []),
  ];
  return (
    <div className="min-w-0 space-y-2">
      {compact.show ? panel : null}
      {compact.body}
      <FoldRow folds={folds} lead={compact.lead} />
    </div>
  );
}
