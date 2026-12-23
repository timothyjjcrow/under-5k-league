"use client";

// The inhouse room SHELL: the poll loop, act(), the alerts/title/focus
// effects and the page-level layout. Each stage view (queue, accept, captain
// vote, draft, set up, play) lives in its own file under
// src/components/inhouse/; room-source-guards.test.ts reads the shell and that
// folder together as one room.

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { Badge, buttonClasses } from "@/components/ui";
import { pushToast } from "@/components/toaster";
import { cn } from "@/lib/utils";
import { usePersistedFlag, usePollHealth } from "@/components/room-clock";
import {
  autoJoinAlreadyInToast,
  autoJoinDecision,
  gameMarkedOverToast,
  gameOverWaitStep,
  inhouseAlerts,
  inhouseGameLabel,
  inhouseLobbyCode,
  inhouseTitleFlag,
  liveGameEnded,
  otherGameFlags,
  pollingLobby,
  readyCheckEndedToast,
  resultLandedToast,
  shouldFocusStage,
  showGameLabel,
  startGameOverWait,
  wasInReadyCheck,
  type GameOverWait,
  type InhouseAlertSnapshot,
  type InhouseFocusSnapshot,
} from "@/lib/inhouse";
import {
  inhouseLongPoll,
  inhousePollCadence,
  inhousePollDelay,
  inhouseRefocusResync,
  inhouseUnheldStreak,
  withDeadline,
} from "@/lib/room-poll";
import { INHOUSE_ROOM_STATUS_COPY, roomStatus } from "@/lib/room-status";
import { RoomStatusLine } from "@/components/room-status-line";
import { preloadLandscape } from "@/components/landscape/paintings";
import { ResultCard } from "@/components/inhouse/result-card";
import { nextClockOffset } from "@/lib/countdown";
import {
  ROOM_SEQUENCE_START,
  acceptSequence,
  isColdStart,
  issueSequence,
} from "@/lib/room-sequence";
import {
  INHOUSE,
  INHOUSE_SCAN_ACTIONS,
  INHOUSE_SCAN_ACTION_TIMEOUT_MS,
  ROOM_ACTION_TIMEOUT_MS,
  ROOM_POLL_TIMEOUT_MS,
} from "@/lib/constants";
import {
  armAudioUnlock,
  audioReady,
  playChime,
  subscribeAudioReady,
  unlockAudio,
} from "@/components/chime";
import {
  armDesktopAlertDismiss,
  lookingAtTab,
  showDesktopAlert,
  useDesktopAlerts,
} from "@/components/desktop-alerts";
import {
  autoJoinedToast,
  desktopAlertToShow,
} from "@/lib/inhouse-desktop-alert";
import { soundButtonState, soundToggleNext } from "@/lib/room-sound";
import type { InhouseJoinEligibility } from "@/lib/inhouse-join-eligibility";
import type { InhouseState } from "@/lib/inhouse-service";
import type { RoomLobby, RoomMe } from "@/components/inhouse/shared";
import { RoomStages, roomStageLabel } from "@/components/inhouse/room-stages";
import {
  NextGameQueueCard,
  QueueView,
  type RolesDraft,
} from "@/components/inhouse/queue-view";
import { ReadyCheckView } from "@/components/inhouse/ready-check-view";
import { VoteView } from "@/components/inhouse/vote-view";
import { DraftView } from "@/components/inhouse/draft-view";
import { ReadyView } from "@/components/inhouse/ready-view";
import { InProgressView } from "@/components/inhouse/in-progress-view";
import { PendingResultsView } from "@/components/inhouse/pending-results-view";
import { ConfirmButton } from "@/components/inhouse/confirm-button";
import {
  captainsChosenToast,
  draftedToast,
} from "@/lib/inhouse-room-view";
import { InhouseAdminTools } from "@/components/inhouse/admin-tools";
import { DuelSection } from "@/components/inhouse/duel-section";
import { duelStake } from "@/lib/inhouse-duel";

/**
 * The lobby whose phase sets the poll rate: the viewer's own game, or the
 * other live game on the shortest clock (pollingLobby).
 */
function clockLobby(s: InhouseState | null) {
  return s ? pollingLobby(s.lobby, s.otherLobbies, s.now) : null;
}

/** A recent poll may replay a sample from before a fresh server render. */
function currentEligibility(
  viewerId: string | null | undefined,
  polled: InhouseJoinEligibility | null,
  initial: InhouseJoinEligibility | null,
) {
  if (!initial || initial.userId !== viewerId) {
    return polled?.userId === viewerId ? polled : null;
  }
  return polled?.userId === viewerId && polled.checkedAt > initial.checkedAt
    ? polled
    : initial;
}

export function InhouseRoom({
  pollMs = 1500,
  initialEligibility = null,
  firstGame = false,
  botStatus = null,
  duelBotReady = false,
}: {
  pollMs?: number;
  initialEligibility?: InhouseJoinEligibility | null;
  /**
   * Signed in with no completed inhouse yet: the queue's "game plan" fold
   * starts open, because it is the page's one walkthrough of what a game is.
   */
  firstGame?: boolean;
  /** The lobby bot's status for an admin, shown in the room's admin panel. */
  botStatus?: ReactNode;
  /**
   * The lobby bot can host this league's 1v1s (inhouseLobbyBotConfigured: a
   * connection and the in-house ticket). 1v1s are bot only: without it the
   * 1v1 card offers no Join.
   */
  duelBotReady?: boolean;
}) {
  const router = useRouter();
  const [state, setState] = useState<InhouseState | null>(null);
  const { disconnected, ok: pollOk, fail: pollFail } = usePollHealth();
  const [connectivity, setConnectivity] = useState<
    "online" | "offline" | "resyncing"
  >("online");
  const connectionUnavailable = connectivity !== "online";
  const [reqPending, setPending] = useState(false);
  const [actionReconciling, setActionReconciling] = useState(false);
  // Disconnected = all actions disabled: a pick/vote against stale state
  // would fail (or look accepted) while the real lobby moved on.
  const pending =
    reqPending || actionReconciling || disconnected || connectionUnavailable;
  const [selected, setSelected] = useState<string | null>(null);
  // A "Game over" Dota couldn't confirm yet: asked again on a clock below.
  const [gameOverWait, setGameOverWait] = useState<GameOverWait | null>(null);
  const [liveEligibility, setLiveEligibility] = useState<InhouseJoinEligibility | null>(null);
  const viewerId = state ? state.me.userId : initialEligibility?.userId;
  const eligibility = currentEligibility(viewerId, liveEligibility, initialEligibility);
  const fixedMmr = eligibility?.fixedMmr ?? null;
  const mmrHint = eligibility?.mmrHint ?? null;
  const joinRefusal = eligibility?.joinRefusal ?? null;
  const [mmr, setMmr] = useState<number>(0);
  const initialEligibilityRef = useRef(initialEligibility);
  // An unsaved positions pick, held here (like the typed MMR) because the
  // queue's controls move between cards as games form and end.
  const [rolesDraft, setRolesDraft] = useState<RolesDraft | null>(null);
  const [soundOn, setSoundOn] = usePersistedFlag("inhouseSound");
  // Clock skew as STATE, not a ref read during render. Reading `ref.current`
  // while rendering is unsafe under concurrent React (the value can differ
  // between a render React keeps and one it throws away) and the lint rules
  // flag it. Storing it only when it MOVES keeps the original reason it was a
  // ref: `s.now - Date.now()` jitters by a few ms on every poll, and
  // re-rendering the room + player pool for that would undo the leaf-clock
  // optimisation. A whole second of drift is the smallest change any countdown
  // can show.
  const [offsetMsState, setOffsetMs] = useState(0);
  // Lets an action (join/accept/vote/pick) nudge the adaptive poll loop to
  // re-evaluate its cadence NOW instead of waiting out a stale idle timer —
  // so joining an idle page snaps to fast polling immediately.
  const bumpPollRef = useRef<(() => void) | null>(null);
  // Does the viewer currently have a stake (queued or in a lobby)? Read by the
  // poll loop to decide whether a HIDDEN tab keepalive-polls (hold the spot) or
  // fully pauses. Updated only by accepted snapshots so failed or stale
  // responses cannot forget a spot or slow an active deadline.
  const hasStakeRef = useRef(false);
  // One-tap join from a Discord ping (?join=1). Fires at most ONCE per page
  // load — queue membership has teeth (a filled lobby drags you into a timed
  // ready check whose failure drops you from the queue), so an accidental
  // re-enqueue on a re-render would be a real cost, not a cosmetic one.
  const autoJoinedRef = useRef(false);
  // The live games the last poll showed, so a game ending refreshes the
  // server-rendered ladder and results below the room.
  const prevLiveIds = useRef<string[] | null>(null);
  // What the LAST poll said about this viewer — the one input to both the
  // chime (inhouseAlerts) and the "match cancelled" toast, so the two can
  // never disagree about what just changed. null = nothing seen yet, which is
  // what suppresses alerts for a mid-lobby page load.
  const prevAlertRef = useRef<InhouseAlertSnapshot | null>(null);
  // The viewer's game as the last poll showed it, for the draft's toasts.
  const prevDraftRef = useRef<{
    lobbyId: string | null;
    status: string | null;
    myTeam: number | null;
    vote: RoomLobby["vote"] | null;
  } | null>(null);
  const originalTitleRef = useRef<string | null>(null);
  // The current stage view, and what the last poll said about it, so the
  // room can bring a stage that needs this member to the top of the screen
  // (shouldFocusStage decides when).
  const stageRef = useRef<HTMLDivElement>(null);
  const prevFocusRef = useRef<InhouseFocusSnapshot | null>(null);
  // Result banners the viewer closed — stays dismissed across the polls of
  // the 10-minute lastResult window AND across reloads (localStorage), so a
  // refresh doesn't resurrect a banner they already read.
  const [dismissedResults, setDismissedResults] = useState<Set<string>>(
    () => new Set(),
  );

  useEffect(() => {
    let dismissed: string | null = null;
    try {
      dismissed = localStorage.getItem("inhouseDismissedResult");
    } catch {
      // Optional preferences must never prevent the live room from loading.
    }
    // Deferred a tick: setting state synchronously inside an effect cascades a
    // render, and this only has to beat the first result banner.
    if (dismissed) {
      const t = setTimeout(() => setDismissedResults(new Set([dismissed])), 0);
      return () => clearTimeout(t);
    }
  }, []);

  // Browsers block the AudioContext until a user gesture, and the people who
  // most need the bell never click anything in this room: someone who arrived
  // from a Discord ping auto-joins programmatically (?join=1), and someone who
  // queued on a previous page load and reloaded has touched nothing at all. So
  // the first tap ANYWHERE on the page primes it — otherwise "match found",
  // the alert gating a timed ACCEPT window, is computed correctly and
  // played into a suspended context. The draft room has had this since it
  // shipped; this room did not.
  useEffect(() => {
    // Keeps listening until audio actually runs (armAudioUnlock): a one-time
    // pointerdown never unlocked on phones.
    return armAudioUnlock();
  }, []);

  // Whether the browser lets the bell ring yet. Until a gesture unlocks it,
  // "Sound on" was a promise the room couldn't keep (players tabbed away and
  // missed "match found"), and tapping it muted the bell.
  const audioOn = useSyncExternalStore(subscribeAudioReady, audioReady, () => false);
  const sound = soundButtonState(soundOn, audioOn);
  const toggleSound = useCallback(() => {
    const next = soundToggleNext(soundOn, audioReady());
    setSoundOn(next);
    if (next) playChime(); // confirm + unlock audio on this gesture
  }, [soundOn, setSoundOn]);

  // The browser's own notification for a viewer away from the tab, which,
  // once allowed, needs no click after a load (inhouse-desktop-alert.ts).
  const desktopAlerts = useDesktopAlerts();
  useEffect(() => armDesktopAlertDismiss(), []);
  // Read by the ?join=1 toast after its join lands, without making the
  // join's effect re-run (and cancel its pending join) when these change.
  const alertPrefsRef = useRef({ soundOn, desktopAlertsOn: desktopAlerts.active });
  useEffect(() => {
    alertPrefsRef.current = { soundOn, desktopAlertsOn: desktopAlerts.active };
  }, [soundOn, desktopAlerts.active]);

  // Order poll and action responses by request START (the draft room's guard —
  // this loop needs it just as much). A `state` poll that left BEFORE a pick
  // can land after it: /api/inhouse answers mutations with syncBoard:false, so
  // the mutation returns fast while the poll behind it may still be blocked on
  // the Discord board edit. Applying the older payload put the drafted player
  // back in the pool, flipped `isOnClock` true again — re-firing the chime and
  // the "(!) Your pick" title — and the captain re-clicked into an error toast
  // while their real 60s clock burned. Never key this off `s.now`: it's
  // per-instance wall-clock and can skew between serverless instances.
  const seqRef = useRef(ROOM_SEQUENCE_START);
  // A timeout, 5xx, or unreadable 2xx can happen after the mutation committed.
  // Keep controls locked until a state poll that STARTED after that action is
  // successfully applied; an older in-flight payload is not reconciliation.
  const actionReconcileSeqRef = useRef<number | null>(null);
  // Actions whose response hasn't settled: no state request is held meanwhile
  // (inhouseLongPoll's `urgent`), so the poll that answers for one is prompt.
  const actionsInFlightRef = useRef(0);
  // Only a poll that starts after the latest offline/online transition may
  // make controls live again. Transport-held pre-outage responses are stale.
  const connectivityEpochRef = useRef(0);
  // Unlike React state, this can be read safely inside the long-lived poll
  // effect without resubscribing it. A 429 after a good snapshot is ordinary
  // back-pressure; a cold page receiving only 429s still needs to leave its
  // otherwise-endless Loading state.
  const hasLoadedRef = useRef(false);
  const latestStateRef = useRef<InhouseState | null>(null);

  const apply = useCallback((s: InhouseState, seq: number) => {
    const { accept, next } = acceptSequence(seqRef.current, seq);
    seqRef.current = next;
    if (!accept) return false; // lost the response race — stale
    hasLoadedRef.current = true;
    latestStateRef.current = s;
    // A 1v1 queue row or duel is a stake too (duelStake): a hidden tab
    // keeps heartbeating so a join can still pair with them.
    hasStakeRef.current = s.me.inLobby || s.me.inQueue || duelStake(s.duel.me);
    const receivedAt = Date.now();
    setOffsetMs((prev) => nextClockOffset(prev, s.now, receivedAt));
    setState(s);
    return true;
  }, []);

  // The state loop. It LONG-POLLS: each request sends back the `roomVersion`
  // of the last reply it applied, the server holds it until the room changes
  // (or its next clock, or the hold's end), and the next request leaves from
  // the reply's own continuation, with no timer for a hidden tab to clamp.
  // So a change reaches every open tab in well under a second, at about one
  // request per change (inhouseLongPoll / inhousePollDelay, room-poll.ts).
  //
  // A request that must answer at once (the first, a retry, a resync, one
  // while an action is in flight or awaiting reconciliation) and every reply
  // without a version (an old slot during a release) fall back to the
  // adaptive ladder (self-scheduling setTimeout): FAST for timed
  // ready/vote/draft stages, slower while waiting or playing, IDLE-slow when
  // just spectating. While the tab is HIDDEN: a viewer with a stake (queued
  // or in a lobby) keeps polling so their presence heartbeat holds the spot
  // and a forming ready check's chime/title still reaches them; a hidden
  // spectator doesn't fetch at all (authenticated room traffic and the leased
  // worker advance lobbies meanwhile). Either way it re-syncs the instant
  // it's refocused, unheld after a long hide (inhouseRefocusResync).
  useEffect(() => {
    let alive = true;
    let inFlight = false;
    // An action can finish while a slower state poll is already in flight.
    // Remember the requested reconciliation until that poll settles; merely
    // replacing its timer is insufficient because the timer can fire, see
    // `inFlight`, and disappear without ever starting a post-action request.
    // A refocus after a long hide asks for the same: one poll straight after
    // the request it released.
    let rerunRequested = false;
    let consecutiveFailures = 0;
    // Eligibility can change with no game transition. Refresh it on visible
    // polls, independently of fast draft clocks. A refused player gets a
    // shorter retry so a ban lifting or approval arriving restores Join sooner.
    let nextEligibilityCheck = 0;
    let eligibilityRefused = !!initialEligibilityRef.current?.joinRefusal;
    let timer: ReturnType<typeof setTimeout> | null = null;
    // The `roomVersion` of the last poll reply apply() took; null before the
    // first, and after a reply that carried none (an old slot).
    let roomVersion: string | null = null;
    // An offline/online change waits on a fresh answer, not a held one.
    let resyncPending = false;
    // Back after a long hide: the next request is unheld, once (cleared by
    // the next reply apply() takes).
    let refocusPending = false;
    // When the tab was last seen going hidden (null while visible).
    let hiddenAt: number | null =
      document.visibilityState === "hidden" ? Date.now() : null;
    // Long-poll replies in a row the server answered unheld because the room
    // had already moved on (inhouseUnheldStreak); it lengthens the gap
    // between requests while a version never stops moving.
    let unheldStreak = 0;
    // The request in flight, if any. An action or a connectivity change
    // releases it only when it is held (its reply would be stale, or come too
    // late); the loop's cleanup releases it either way (releaseInFlight).
    let current: {
      controller: AbortController;
      held: boolean;
      released: boolean;
    } | null = null;

    const markFailure = () => {
      consecutiveFailures += 1;
      pollFail();
    };

    const schedule = (ms: number) => {
      if (!alive) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(tick, ms);
    };

    // The long-poll's next request, straight from the settled one: a hidden
    // tab clamps timers, but not this.
    const reissue = () => {
      if (!alive) return;
      if (timer) clearTimeout(timer);
      timer = null;
      void tick();
    };

    const releaseHold = () => {
      if (!current?.held) return;
      current.released = true;
      current.controller.abort();
    };

    // The loop is being cleaned up (an unmount, or React's development double
    // mount, which runs this effect twice): nobody will read its request, held
    // or not. Left running, an unheld one lands beside the next loop's first
    // request; the server can read the two in either order, so request-start
    // ordering could keep the older room (zz4d: an accept count of 1, then 0).
    const releaseInFlight = () => {
      if (!current) return;
      current.released = true;
      current.controller.abort();
    };

    // Something is waiting on an answer now, so the next request must not be
    // held: its controls stay locked until a reply lands, or the tab is back
    // from a long hide and the room it shows may be old.
    const urgent = () =>
      resyncPending ||
      actionsInFlightRef.current > 0 ||
      actionReconcileSeqRef.current !== null ||
      refocusPending;

    const tick = async () => {
      // inFlight also guards a visibilitychange firing mid-request — the active
      // call reschedules when it settles.
      if (!alive || inFlight) return;
      // This tick satisfies any queued action reconciliation. A new action
      // that lands during the await will set the latch again.
      rerunRequested = false;
      // Hidden with nothing at stake: don't fetch (browsers throttle background
      // timers anyway); the visibility listener wakes us on focus. Rules +
      // reasoning in inhousePollCadence, where they're unit-tested.
      const browserOffline = navigator.onLine === false;
      if (browserOffline) setConnectivity("offline");
      const preClock = clockLobby(latestStateRef.current);
      const pre = inhousePollCadence({
        offline: browserOffline,
        hidden: document.visibilityState === "hidden",
        hasStake: hasStakeRef.current,
        lobbyStatus: preClock?.status ?? null,
        scanOpensAt: preClock?.scanOpensAt ?? null,
        serverNow: latestStateRef.current?.now ?? null,
        inLobby: latestStateRef.current?.me.inLobby,
        // Nothing has left yet, so `hasStake` is still the pre-payload `false`
        // for everyone — fetch once rather than skipping forever (a tab that is
        // HIDDEN at load would otherwise never learn it had a stake).
        coldStart: isColdStart(seqRef.current),
        activeMs: pollMs,
      });
      if (pre.skip) {
        schedule(pre.delayMs);
        return;
      }
      // Held by the server, or answered at once (null): rules in
      // inhouseLongPoll, where they're unit-tested.
      const longPoll = inhouseLongPoll({
        version: roomVersion,
        urgent: urgent(),
        failureCount: consecutiveFailures,
        lobbyStatus: preClock?.status ?? null,
        scanOpensAt: preClock?.scanOpensAt ?? null,
        serverNow: latestStateRef.current?.now ?? null,
        inLobby: latestStateRef.current?.me.inLobby,
      });
      inFlight = true;
      // Minted HERE, before the await — ordering is by request START. Move it
      // below the fetch and the gate silently becomes a no-op that rejects
      // nothing (see room-sequence.ts; the source guard is what catches that).
      const { seq, next: seqNext } = issueSequence(seqRef.current);
      seqRef.current = seqNext;
      const pollConnectivityEpoch = connectivityEpochRef.current;
      const startedAt = Date.now();
      const controller = new AbortController();
      const request = { controller, held: longPoll !== null, released: false };
      current = request;
      let next: InhouseState | null = null;
      let rateLimited = false;
      let supersededByConnectivityChange = false;
      try {
        const viewer = latestStateRef.current?.me;
        // A held response can arrive up to 25s later. Ask for fresh facts on
        // that response when Join is blocked instead of waiting another hold.
        const due = Date.now() >= nextEligibilityCheck || (eligibilityRefused && longPoll !== null);
        const checkEligibility = (viewer ? viewer.canJoin : !!initialEligibilityRef.current)
          && document.visibilityState === "visible" && due;
        const res = await fetch("/api/inhouse", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...(checkEligibility ? { checkEligibility: true } : {}),
            ...(longPoll
              ? {
                  action: "state",
                  since: longPoll.since,
                  sinceNow: longPoll.sinceNow,
                  holdMs: longPoll.holdMs,
                }
              : { action: "state" }),
          }),
          // See ROOM_POLL_TIMEOUT_MS — the draft room's loop shares it, and
          // both freeze the same way without it. A held request gets its
          // hold on top (longPoll.timeoutMs); the controller also lets an
          // action, a connectivity change or the loop's cleanup release it.
          signal: withDeadline(
            controller,
            longPoll ? longPoll.timeoutMs : ROOM_POLL_TIMEOUT_MS,
          ),
        });
        // Cleaned up while the reply was on its way: a newer loop owns the
        // room, and this reply must never be applied beside its own.
        if (!alive) return;
        if (pollConnectivityEpoch !== connectivityEpochRef.current) {
          supersededByConnectivityChange = true;
        } else if (res.ok) {
          const payload = (await res.json()) as InhouseState & {
            eligibility?: InhouseJoinEligibility;
            roomVersion?: unknown;
            held?: unknown;
          };
          if (!alive) return;
          if (pollConnectivityEpoch !== connectivityEpochRef.current) {
            supersededByConnectivityChange = true;
          } else {
            next = payload;
            const applied = apply(next, seq);
            if (applied && payload.eligibility) {
              const freshest = currentEligibility(next.me.userId, payload.eligibility, initialEligibilityRef.current);
              setLiveEligibility(freshest);
              eligibilityRefused = !!freshest?.joinRefusal;
              nextEligibilityCheck = Date.now() + (eligibilityRefused ? 5_000 : 30_000);
            } else if (applied && next.me.userId !== viewer?.userId) {
              nextEligibilityCheck = 0;
            }
            if (applied) {
              roomVersion =
                typeof payload.roomVersion === "string"
                  ? payload.roomVersion
                  : null;
              refocusPending = false;
            }
            unheldStreak = inhouseUnheldStreak(unheldStreak, {
              askedHold: longPoll !== null,
              held: payload.held,
            });
            const actionSeq = actionReconcileSeqRef.current;
            if (applied && actionSeq !== null && seq > actionSeq) {
              actionReconcileSeqRef.current = null;
              setActionReconciling(false);
            }
            consecutiveFailures = 0;
            resyncPending = false;
            pollOk();
            setConnectivity(navigator.onLine === false ? "offline" : "online");
          }
        } else if (res.status === 429) {
          // Once a snapshot exists this is deliberately NOT a poll failure: it
          // must slow us down rather than disable a usable room. Cold-start
          // rate limits are different — without a failure signal they leave the
          // page saying Loading forever, so they participate in the same
          // retryable initial-error threshold as other non-success responses.
          rateLimited = true;
          if (!hasLoadedRef.current) markFailure();
        } else {
          markFailure();
        }
      } catch {
        if (pollConnectivityEpoch !== connectivityEpochRef.current) {
          supersededByConnectivityChange = true;
        } else if (request.released) {
          // Released on purpose (an action landed, a connectivity change, or
          // the loop was cleaned up): not a failure. The rerun below polls
          // after the action.
        } else {
          markFailure(); // transient blip (or the abort above); next poll retries
        }
      } finally {
        inFlight = false;
        if (current === request) current = null;
      }
      if (supersededByConnectivityChange) {
        resyncPending = true;
        setConnectivity(navigator.onLine === false ? "offline" : "resyncing");
        schedule(0);
        return;
      }
      if (rerunRequested) {
        // The action response may be unreadable or time out after the server
        // committed. Always start one poll *after* that action, even when the
        // earlier 250ms timer fired harmlessly during this request.
        rerunRequested = false;
        schedule(0);
        return;
      }
      // Recompute visibility HERE (not from the pre-fetch snapshot): if the tab
      // was refocused mid-fetch this reschedules at the active rate instead of
      // the hidden-tab keepalive, so refocus stays snappy. Stake is MEMBERSHIP, not
      // mere existence of a lobby — five people watching a 45min game were each
      // firing 40 req/min because one existed.
      const postClock = clockLobby(latestStateRef.current);
      const nextLongPoll = inhouseLongPoll({
        version: roomVersion,
        urgent: urgent(),
        failureCount: consecutiveFailures,
        lobbyStatus: postClock?.status ?? null,
        scanOpensAt: postClock?.scanOpensAt ?? null,
        serverNow: latestStateRef.current?.now ?? null,
        inLobby: latestStateRef.current?.me.inLobby,
      });
      const delayMs = inhousePollDelay({
        offline: navigator.onLine === false,
        hidden: document.visibilityState === "hidden",
        // Keep the latest ACCEPTED state through a failed or stale poll.
        hasStake: hasStakeRef.current,
        lobbyStatus: postClock?.status ?? null,
        scanOpensAt: postClock?.scanOpensAt ?? null,
        serverNow: latestStateRef.current?.now ?? null,
        inLobby: latestStateRef.current?.me.inLobby,
        rateLimited,
        reached: !!next,
        failureCount: consecutiveFailures,
        activeMs: pollMs,
        longPoll: nextLongPoll !== null,
        startedAgoMs: Date.now() - startedAt,
        unheldStreak,
      });
      if (delayMs === 0 && nextLongPoll !== null) {
        reissue();
        return;
      }
      schedule(delayMs);
    };

    const onVisibility = () => {
      if (document.visibilityState !== "visible") {
        hiddenAt ??= Date.now();
        return;
      }
      const hiddenForMs = hiddenAt === null ? null : Date.now() - hiddenAt;
      hiddenAt = null;
      if (inhouseRefocusResync(hiddenForMs)) {
        // A held request may have died silently with the connection while
        // the device slept: release it, and ask afresh, unheld.
        refocusPending = true;
        rerunRequested = true;
        releaseHold();
      }
      tick();
    };
    const onOffline = () => {
      connectivityEpochRef.current += 1;
      resyncPending = true;
      setConnectivity("offline");
      releaseHold();
    };
    const onOnline = () => {
      // Do not re-enable a stale queue/lobby merely because the interface came
      // back. A successful state payload below is the recovery boundary, and
      // a held request may predate the outage: release it and ask afresh.
      connectivityEpochRef.current += 1;
      resyncPending = true;
      setConnectivity("resyncing");
      releaseHold();
      tick();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    // An action that changes the viewer's state (join/accept/vote/pick) calls
    // this to poll again almost immediately, so the room shows the action's
    // outcome (and the board repaints) instead of waiting out a held request:
    // release it. Request-start ordering drops that request's reply only if
    // the action's reply lands first. A held reply woken by the action's own
    // publish can land first and is applied, which is harmless (it was read
    // after the action committed), and the rerun still polls after it.
    bumpPollRef.current = () => {
      rerunRequested = true;
      schedule(250);
      releaseHold();
    };
    tick();

    return () => {
      alive = false;
      bumpPollRef.current = null;
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
      if (timer) clearTimeout(timer);
      // Held or not, nobody reads this loop's request any more (the server
      // would hold a held one for up to its hold).
      releaseInFlight();
    };
  }, [apply, pollOk, pollFail, pollMs]);

  // The vote/pick countdowns and the elapsed timer tick inside their own leaf
  // components (see <SecondsClock>/<ElapsedClock>), so the per-second update
  // doesn't re-render this room or the drafting pool.

  // When a game ends, refresh the server-rendered leaderboard + recent games
  // sitting below this component. A game marked over moves from the live
  // lists to pendingResultIds (every viewer gets them), which is not news down
  // there yet; its result landing (it leaves pendingResultIds) is.
  const liveIdsKey = state
    ? [
        ...[state.lobby, ...state.otherLobbies].flatMap((l) =>
          l ? [l.id] : [],
        ),
        ...state.pendingResultIds,
      ].join(",")
    : null;
  useEffect(() => {
    if (liveIdsKey === null) return;
    const cur = liveIdsKey ? liveIdsKey.split(",") : [];
    if (liveGameEnded(prevLiveIds.current, cur)) router.refresh();
    prevLiveIds.current = cur;
  }, [liveIdsKey, router]);

  // Ring a bell on the moments that matter to this viewer: their match found
  // (ready check), the captain vote opening, their turn to pick, teams locking
  // in, the result landing. Which of those a poll earned — and the fact that
  // the first payload after mount earns none of them — is decided by the
  // tested `inhouseAlerts`.
  useEffect(() => {
    if (!state) return;
    const snap: InhouseAlertSnapshot = {
      status: state.lobby?.status ?? null,
      inLobby: state.me.inLobby,
      isOnClock: state.me.isOnClock,
      resultId: state.lastResult?.lobbyId ?? null,
      lobbyId: state.lobby?.id ?? null,
      pendingIds: state.pendingResults.map((p) => p.id),
      inQueue: state.me.inQueue,
      duelAcceptId: state.duel.me?.canAccept ? state.duel.me.duelId : null,
    };
    const prev = prevAlertRef.current;

    // Someone in the viewer's game pressed "Game over" (or they did): the
    // room drops them back to the queue, which without a word reads as a
    // crash. And a game marked over can land while they are already in the
    // next one, where the result banner is hidden and the bell would read as
    // "match found" — so its scoreline comes as a toast. Both are tested pure
    // helpers; neither rings.
    const markedOver = gameMarkedOverToast(prev, snap);
    if (markedOver) pushToast("info", markedOver);
    const landed = resultLandedToast(prev, snap, state.lastResult);
    if (landed) pushToast("success", landed);

    // A ready check the viewer was in vanished — a decline, an expiry, or an
    // admin cancel scrapped it. The lobby query drops CANCELLED instantly, so
    // without this the room would silently snap back to the queue with no
    // explanation. Which message (and whether there is one at all) is decided
    // by the tested `readyCheckEndedToast` — both of its wording rules were
    // once wrong in ways that told the player the opposite of the truth. NOT
    // sound-gated: it is information, not an alert.
    const cancelled = readyCheckEndedToast({
      wasInReadyCheck: wasInReadyCheck(prev),
      inLobby: state.me.inLobby,
      inQueue: state.me.inQueue,
    });
    if (cancelled) pushToast("info", cancelled);

    // One ring however many transitions coincided — two playChime() calls in
    // one commit double-strike the same AudioContext.
    const alerts = inhouseAlerts(prev, snap);
    if (soundOn && alerts.length) playChime();
    // And one desktop alert, for a viewer away from the tab who turned them
    // on: the bell can't reach someone who never clicked this page.
    const desktop = desktopAlertToShow({
      enabled: desktopAlerts.enabled,
      permission: desktopAlerts.permission,
      lookingAtTab: lookingAtTab(),
      alerts,
      status: snap.status,
    });
    if (desktop) showDesktopAlert(desktop);
    // ALWAYS advanced, outside the sound gate: a muted viewer who unmutes
    // mid-lobby must not be rung for a lobby they have been watching for five
    // minutes.
    prevAlertRef.current = snap;
  }, [state, soundOn, desktopAlerts.enabled, desktopAlerts.permission]);

  // The moments a poll skips past inside the viewer's own game: the vote's
  // result (the next poll just shows the draft) and their own name landing
  // on a side. Tested pure helpers word both and stay quiet on a first poll;
  // neither rings.
  useEffect(() => {
    if (!state) return;
    const game = state.lobby;
    const prev = prevDraftRef.current;
    const chosen = captainsChosenToast(prev, { inLobby: state.me.inLobby }, game);
    if (chosen) pushToast("info", chosen);
    const drafted = draftedToast(
      prev,
      {
        myTeam: state.me.myTeam,
        isCaptain: state.me.isCaptain,
        userId: state.me.userId,
      },
      game,
    );
    if (drafted) pushToast("success", drafted);
    prevDraftRef.current = {
      lobbyId: game?.id ?? null,
      status: game?.status ?? null,
      myTeam: state.me.myTeam,
      vote: game?.vote ?? null,
    };
  }, [state]);

  // The first room response replaces a short loading message above the
  // boards. Remember a direct section link until that layout change, unless
  // the reader has already moved on. Row links manage their own focus.
  const arrivalSection = useRef<string | null>(null);
  const roomLoaded = state !== null;
  useEffect(() => {
    if (roomLoaded) return;
    const id = window.location.hash.slice(1);
    if (!["inhouse-ladder", "inhouse-1v1", "recent-inhouse", "play-later", "opendota-setup"].includes(id))
      return;
    arrivalSection.current = id;
    const cancel = () => { arrivalSection.current = null; };
    const events = ["pointerdown", "touchstart", "wheel", "keydown", "hashchange", "popstate"];
    for (const event of events) window.addEventListener(event, cancel, { passive: true });
    return () => {
      for (const event of events) window.removeEventListener(event, cancel);
    };
  }, [roomLoaded]);

  // On a phone the page's title, links and the stage strip sit above the
  // room, so a member reaching a stage that needs them (accept, vote, pick,
  // get into the Dota lobby) could see the clock but not the thing to press.
  // Scroll that stage to the top once per stage; never for spectators.
  useEffect(() => {
    if (!state) return;
    const snap: InhouseFocusSnapshot = {
      lobbyId: state.lobby?.id ?? null,
      status: state.lobby?.status ?? null,
      inLobby: state.me.inLobby,
    };
    const focus = shouldFocusStage(prevFocusRef.current, snap);
    prevFocusRef.current = snap;
    const id = arrivalSection.current;
    arrivalSection.current = null;
    if (focus) {
      stageRef.current?.scrollIntoView({
        block: "start",
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "auto"
          : "smooth",
      });
    } else if (id && window.location.hash === `#${id}`) {
      document.getElementById(id)?.scrollIntoView({ block: "start", behavior: "instant" });
    }
  }, [state]);

  // Flip the tab title while something needs this viewer's attention. Unlike
  // the chime this needs no sound toggle or prior-gesture audio unlock, so a
  // backgrounded tab still shows the "(!)" in the tab strip.
  useEffect(() => {
    if (originalTitleRef.current === null) {
      originalTitleRef.current = document.title;
    }
    const original = originalTitleRef.current;
    const flag = inhouseTitleFlag(
      state && {
        status: state.lobby?.status ?? null,
        inLobby: state.me.inLobby,
        isOnClock: state.me.isOnClock,
        hasAccepted: state.me.hasAccepted,
        hasVoted: !!state.me.myVote?.method,
        scanOpensAt: state.lobby?.scanOpensAt ?? null,
        serverNow: state.now,
      },
    );
    document.title = flag ? `${flag} · ${original}` : original;
    return () => {
      document.title = original;
    };
  }, [state]);

  const act = useCallback(
    async (
      body: Record<string, unknown>,
      options: {
        /**
         * Sees a refusal first; true when it handled it, so no error toast
         * ("Game over" waiting on Dota).
         */
        onRefused?: (data: { error?: string; waitingForDota?: boolean } | null) => boolean;
      } = {},
    ): Promise<boolean> => {
      if (connectionUnavailable) {
        pushToast(
          "info",
          connectivity === "offline"
            ? "You're offline. Reconnect before using queue or lobby actions."
            : "We're confirming the current room state before enabling actions.",
        );
        return false;
      }
      unlockAudio(); // this click is a user gesture — prime audio for later
      setPending(true);
      actionsInFlightRef.current += 1;
      const { seq, next: seqNext } = issueSequence(seqRef.current);
      seqRef.current = seqNext;
      const reconcileUnknown = (message: string) => {
        pushToast("info", message);
        actionReconcileSeqRef.current = seq;
        setActionReconciling(true);
        bumpPollRef.current?.();
      };
      try {
        const res = await fetch("/api/inhouse", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          // `pending` is flipped off in the finally below, so a request that
          // never answers left every control in the room disabled until the
          // player reloaded. The abort lands in the catch, which toasts and
          // releases them. Per-action, not one ceiling: `detect`/`record` go
          // to OpenDota and legitimately take ~25s, while ACCEPT must never
          // sit disabled through its own ready check.
          signal: AbortSignal.timeout(
            (INHOUSE_SCAN_ACTIONS as readonly string[]).includes(
              String(body.action),
            )
              ? INHOUSE_SCAN_ACTION_TIMEOUT_MS
              : ROOM_ACTION_TIMEOUT_MS,
          ),
        });
        const data = (await res.json().catch(() => null)) as
          | (InhouseState & { error?: string; waitingForDota?: boolean })
          | null;
        // Toast, not an inline banner — same reasoning as the draft room:
        // pick-race rejections land while the captain is scrolled into the
        // pool, where a top-of-room banner is invisible and went stale.
        if (!res.ok) {
          if (res.status >= 500) {
            reconcileUnknown(
              "The server couldn't confirm the action — checking the current room state",
            );
            return false;
          }
          if (options.onRefused?.(data)) return false;
          pushToast(
            "error",
            data && typeof data.error === "string"
              ? data.error
              : `Action failed (${res.status})`,
          );
          return false;
        }
        // A successful mutation can commit before its response is truncated by
        // a proxy or a dropped connection. Treat an unreadable success exactly
        // like a timeout: never invite a duplicate pick, and let the next
        // authoritative state poll tell the player what happened.
        if (!data || typeof data.now !== "number") {
          reconcileUnknown(
            "The response was incomplete — checking the current room state",
          );
          return false;
        }
        apply(data, seq);
        setSelected(null);
        // A void keeps lobby=null before and after the action, so the lobby
        // transition effect cannot refresh the server-rendered ladder/results.
        if (body.action === "void") router.refresh();
        // Re-lock the poll cadence now — joining an idle page must not keep
        // idle-polling until a stale 10s timer expires.
        bumpPollRef.current?.();
        return true;
      } catch (e) {
        // A timeout is NOT a failed action: the server kept going and may well
        // have committed. Saying "that didn't go through" would send a captain
        // to re-click a pick that already landed. Nudge the poll instead — the
        // next state payload is the honest answer either way.
        reconcileUnknown(
          (e as Error)?.name === "TimeoutError"
            ? "That's taking a while — checking where things got to"
            : "We lost the response — checking the current room state",
        );
        return false;
      } finally {
        actionsInFlightRef.current -= 1;
        setPending(false);
      }
    },
    [apply, connectionUnavailable, connectivity, router],
  );

  // "Game over": a player's press on a game the bot launched asks Dota
  // first. While Dota has no result for it (finishGame's waitingForDota) the
  // room keeps the press and asks again below, so a press made as the game
  // ended lands, queueing the presser, once Dota posts the result. Success or
  // any other refusal ends the wait; an unknown outcome (a timeout, a lost
  // reply) keeps it, and the next ask settles it.
  const pressGameOver = useCallback(
    async (lobbyId: string, requeue: boolean) => {
      let refused = false;
      const done = await act(
        { action: "finish", lobbyId, requeue },
        {
          onRefused: (data) => {
            if (data?.waitingForDota !== true) {
              refused = true;
              return false;
            }
            const message = typeof data.error === "string" ? data.error : "";
            setGameOverWait((prev) =>
              startGameOverWait(prev, { lobbyId, requeue, message }, Date.now()),
            );
            return true;
          },
        },
      );
      if (done || refused) setGameOverWait(null);
      return done;
    },
    [act],
  );
  useEffect(() => {
    if (!gameOverWait) return;
    const timer = setInterval(() => {
      // One request at a time, and none while the room can't act.
      if (actionsInFlightRef.current > 0 || connectionUnavailable) return;
      if (gameOverWaitStep(gameOverWait, Date.now()) === "give-up") {
        setGameOverWait(null);
        if (gameOverWait.message) pushToast("error", gameOverWait.message);
        return;
      }
      void pressGameOver(gameOverWait.lobbyId, gameOverWait.requeue);
    }, INHOUSE.GAME_OVER_RECHECK_SECONDS * 1000);
    return () => clearInterval(timer);
  }, [gameOverWait, pressGameOver, connectionUnavailable]);

  // ?join=1 — the one-tap join a Discord ping links to. Waits for the first
  // state so it can refuse the cases where an auto-join would be wrong, then
  // scrubs the param so a refresh can never re-enqueue you.
  useEffect(() => {
    if (!state || autoJoinedRef.current || connectionUnavailable) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("join") !== "1") return;
    autoJoinedRef.current = true;
    url.searchParams.delete("join");
    window.history.replaceState(null, "", url);

    // Signed out → the page's own CTA takes over; already queued or in the
    // lobby → say so and stop. A live lobby is NOT a reason to refuse (see
    // autoJoinDecision, where the rules are tested).
    const decision = autoJoinDecision(state.me);
    if (decision === "signed-out") return;
    if (decision === "already-in") {
      pushToast("info", autoJoinAlreadyInToast(state.me));
      return;
    }
    // Deferred a tick: act() flips `pending` immediately, and setting state
    // synchronously inside an effect cascades a render.
    const t = setTimeout(() => {
      void act({ action: "join", mmr }).then((ok) => {
        // This player has touched nothing on the page yet, so the bell is
        // held: say what will reach them, or how to let it ring.
        if (!ok) return;
        const prefs = alertPrefsRef.current;
        pushToast(
          "success",
          autoJoinedToast({
            soundLocked: soundButtonState(prefs.soundOn, audioReady()) === "locked",
            desktopAlertsOn: prefs.desktopAlertsOn,
          }),
        );
      });
    }, 0);
    return () => clearTimeout(t);
  }, [state, act, connectionUnavailable, mmr]);

  if (!state) {
    // Guests always see the queue. Start its backdrop alongside the first
    // room poll. Signed-in players may instead be returning to a live lobby.
    if (!viewerId) preloadLandscape("inhouse");
    return disconnected || connectionUnavailable ? (
      <section
        role="alert"
        aria-labelledby="inhouse-load-error-title"
        className="rounded-[var(--radius)] border border-danger/40 bg-danger/10 px-5 py-6 text-center"
      >
        <h2 id="inhouse-load-error-title" className="font-semibold text-danger">
          {connectivity === "offline"
            ? "You're offline"
            : connectivity === "resyncing"
              ? "Back online — checking the room"
              : "We can't load the inhouse room"}
        </h2>
        <p className="mx-auto mt-2 max-w-lg text-sm text-muted">
          {connectivity === "offline"
            ? "Reconnect to load the current queue or lobby. Actions stay unavailable while this page has no current server state."
            : "We're reconnecting automatically. Queue and lobby actions stay unavailable until a current server state arrives."}
        </p>
        <button
          type="button"
          onClick={() => bumpPollRef.current?.()}
          disabled={connectivity === "offline"}
          title={
            connectivity === "offline"
              ? "Reconnect to the internet before retrying."
              : undefined
          }
          className={buttonClasses("secondary", "md", "mt-4")}
        >
          {connectivity === "offline"
            ? "Waiting for connection"
            : "Try again now"}
        </button>
      </section>
    ) : (
      <div
        role="status"
        aria-live="polite"
        aria-busy="true"
        className="py-12 text-center text-muted"
      >
        Loading inhouse…
      </div>
    );
  }

  // `lobby` is the viewer's own game; `otherLobbies` are the other live games,
  // which they watch read-only. Every flag in `state.me` is about `lobby`.
  const { lobby, otherLobbies } = state;
  // The service already authorizes administrators to recover a stuck draft by
  // picking for the captain on the current side. Keep that broader CAPABILITY
  // separate from `isOnClock`, which remains the captain-only attention flag
  // used by the tab title, chime and "Your pick" badge.
  const me: RoomMe = {
    ...state.me,
    canPick:
      lobby?.status === "DRAFTING" && (state.me.isOnClock || state.me.isAdmin),
  };
  const offset = offsetMsState; // serverNow - clientNow, for the pick clock
  // A selection is only meaningful while its player is still in the pool.
  // Derived, not synced through an effect: `selected` is otherwise cleared
  // only on a successful act(), so a captain who tapped the top-MMR player and
  // then let the clock run out — resolveStalledPick auto-drafts that exact
  // player, it sorts the pool the same way — came back on the clock two picks
  // later holding a dead id. The old footer Draft button then rendered
  // ENABLED with no name, and every click was a "Player already drafted"
  // toast while their real 60s clock burned. Nobody is in two pools, so one
  // selection serves every game (an admin picking for a stalled captain).
  const selectedIn = (l: RoomLobby) =>
    selected && l.pool.some((p) => p.userId === selected) ? selected : null;
  // "Game 2" once two games are live (or for a lone game 2).
  const gameLabel = (l: RoomLobby) =>
    showGameLabel(l.slot, state.liveGames) ? inhouseGameLabel(l.slot) : null;
  // A spectator of the one live game sees it as the room's stage, exactly as
  // before two games could run; beside the viewer's own game, or beside the
  // other live game, a pinned clock bar would cover the one that matters.
  const soleWatched = !lobby && otherLobbies.length === 1;
  // "New to inhouse?" opens for a signed-in first-timer, but not right after
  // their first game was marked over: they have just played one.
  const firstGameFold =
    firstGame && !state.pendingResults.some((p) => p.mine);
  // Queued and here with no lobby of their own: the filled queue card shows
  // (the next game's too), and on a phone its place-in-line cell says
  // "You're queued" in the header badge's place.
  const queueCardSaysQueued =
    !lobby &&
    !me.inLobby &&
    me.inQueue &&
    state.queue.some((q) => q.userId === me.userId && !q.away);
  // The header's lobby code: the viewer's own game, or the one they watch.
  const roomCode = lobby
    ? inhouseLobbyCode(lobby.id)
    : soleWatched
      ? inhouseLobbyCode(otherLobbies[0].id)
      : null;

  // One game's stage view. Its actions name the game, so a click is judged
  // against the lobby it was made on even with two live.
  const stageView = (l: RoomLobby, viewer: RoomMe, clockBar: boolean) => {
    const actOn = (body: Record<string, unknown>) =>
      act({ ...body, lobbyId: l.id });
    const gameOver = {
      waiting: gameOverWait?.lobbyId === l.id,
      press: (requeue: boolean) => void pressGameOver(l.id, requeue),
    };
    return l.status === "READY_CHECK" ? (
      <ReadyCheckView
        key={l.id}
        lobby={l}
        me={viewer}
        offset={offset}
        pending={pending}
        act={actOn}
        clockBar={clockBar}
      />
    ) : l.status === "CAPTAIN_VOTE" ? (
      <VoteView
        key={l.id}
        lobby={l}
        me={viewer}
        offset={offset}
        pending={pending}
        act={actOn}
        clockBar={clockBar}
      />
    ) : l.status === "DRAFTING" ? (
      <DraftView
        key={l.id}
        state={state}
        me={viewer}
        lobby={l}
        offset={offset}
        selected={selectedIn(l)}
        setSelected={setSelected}
        pending={pending}
        act={actOn}
        clockBar={clockBar}
      />
    ) : l.status === "READY" ? (
      <ReadyView
        key={l.id}
        lobby={l}
        me={viewer}
        serverNow={state.now}
        pending={pending}
        act={actOn}
        gameOver={gameOver}
      />
    ) : (
      <InProgressView
        key={l.id}
        lobby={l}
        me={viewer}
        offset={offset}
        serverNow={state.now}
        pending={pending}
        act={actOn}
        gameOver={gameOver}
      />
    );
  };

  // An admin scraps one game; its ten requeue. The confirm names the game
  // when two are live, and asks in place (ConfirmButton).
  const cancelButton = (l: RoomLobby) => {
    const label = gameLabel(l);
    return (
      <div className="flex justify-end">
        <ConfirmButton
          label={label ? `Admin: cancel ${label}` : "Admin: cancel this lobby"}
          disabled={pending}
          className={buttonClasses("ghost", "sm", "text-danger-soft")}
          prompt={
            label
              ? `Scrap ${label}? Its ten players go back into the queue.`
              : "Scrap the current inhouse lobby? Everyone goes back into the queue."
          }
          confirmLabel="Scrap it"
          cancelLabel="Keep it"
          danger
          promptClassName="max-w-md"
          onConfirm={async () => {
            // Only claim success once the server agrees — the cancel can
            // legitimately lose to a result landing mid-confirm.
            if (await act({ action: "cancel", lobbyId: l.id })) {
              pushToast("success", "Lobby cancelled — players re-queued");
            }
          }}
        />
      </div>
    );
  };

  // The other live games, read-only: nothing in them is the viewer's to
  // accept, vote on or draft, while an admin keeps their per-game controls.
  const otherGame = (l: RoomLobby) => {
    const viewer: RoomMe = {
      ...state.me,
      ...otherGameFlags(state.me.isAdmin, l.status),
    };
    const label = gameLabel(l);
    const body = (
      <>
        {stageView(l, viewer, soleWatched)}
        {viewer.canCancel ? cancelButton(l) : null}
      </>
    );
    // Beside the viewer's own game it folds away to one line.
    if (lobby) {
      return (
        <details
          key={l.id}
          data-jump-group={label ?? inhouseGameLabel(l.slot)}
          className="rounded-[var(--radius)] border border-line bg-surface/40"
        >
          <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-4 text-sm text-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60">
            <span className="font-medium text-fg">
              {label ?? inhouseGameLabel(l.slot)}
            </span>
            <span>is also live · {roomStageLabel(l.status)}</span>
          </summary>
          <div className="space-y-3 border-t border-line p-4">{body}</div>
        </details>
      );
    }
    return (
      <section
        key={l.id}
        aria-label={label ?? "Live game"}
        data-jump-group={label ?? undefined}
        className="space-y-3"
      >
        {label ? (
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            {label}
            <span className="font-mono text-[11px] font-normal text-muted">
              #{inhouseLobbyCode(l.id)}
            </span>
          </h2>
        ) : null}
        {body}
      </section>
    );
  };

  return (
    // Blocks sit 8px apart on a phone, 12 from sm and 16 from md (it was
    // 20): part of keeping the whole queue on the first screen, a phone's
    // with Safari's toolbars showing too.
    <div className="space-y-2 sm:space-y-3 md:space-y-4">
      {/* The room's header and its stage strip are one row (Tim, 2026-10-10:
          the whole queue on the first screen): the connection dot, the
          lobby's code and badge, the stages, then Sound. On a phone the
          badge takes a line of its own under them and the words beside the
          dot and the bell are for screen readers ("Reconnecting" always
          shows). While the queue card shows (no lobby), a phone's "You're
          queued" is the card's, in its place-in-line cell, so the badge's
          line goes. */}
      <div className="flex flex-wrap items-center gap-x-1 gap-y-2 sm:gap-x-3">
        <span className="flex shrink-0 items-center gap-2 text-xs text-muted">
          <span
            aria-hidden
            className={cn(
              "h-2 w-2 shrink-0 rounded-full",
              disconnected || connectionUnavailable
                ? "bg-danger"
                : "bg-success",
            )}
          />
          {disconnected || connectionUnavailable ? (
            <span>Reconnecting</span>
          ) : (
            <span className="sr-only sm:not-sr-only">Live room</span>
          )}
        </span>
        {roomCode || me.inLobby || me.inQueue ? (
          <span
            className={cn(
              "order-last flex basis-full items-center gap-2 text-xs text-muted md:order-none md:basis-auto",
              queueCardSaysQueued && !roomCode && "max-md:hidden",
            )}
          >
            {roomCode ? (
              <span className="font-mono text-[11px]">#{roomCode}</span>
            ) : null}
            {me.inLobby ? (
              <Badge tone="accent">
                {lobby && gameLabel(lobby)
                  ? `Your lobby · ${gameLabel(lobby)}`
                  : "Your lobby"}
              </Badge>
            ) : me.inQueue ? (
              <Badge tone="success" className={cn(queueCardSaysQueued && "max-md:hidden")}>
                You’re queued
              </Badge>
            ) : null}
          </span>
        ) : null}
        <RoomStages
          lobby={lobby ?? (soleWatched ? otherLobbies[0] : null)}
          className="flex-1 max-[26rem]:gap-0.5 max-[26rem]:font-display max-[26rem]:[&>li]:text-[11px] max-[23rem]:[&>li]:text-[10px]"
        />
        <button
          type="button"
          onClick={toggleSound}
          aria-pressed={sound === "on"}
          title={
            sound === "locked"
              ? "Your browser holds sound until you click or tap this page — click to turn on the bell"
              : sound === "on"
                ? "Notification sound on — click to mute"
                : "Notifications muted — click to enable a bell"
          }
          className={buttonClasses(
            "secondary",
            "sm",
            cn(
              "shrink-0 rounded-full bg-surface-2/40 text-xs text-muted hover:text-fg max-sm:w-10 max-sm:px-0 sm:h-10",
              sound === "on" && "text-fg",
              sound === "locked" && "border-accent/50 text-accent",
            ),
          )}
        >
          <svg
            aria-hidden
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M6 9a6 6 0 1 1 12 0c0 6 2 6 2 8H4c0-2 2-2 2-8ZM10 20q2 2 4 0" />
            {sound === "muted" && <path d="M3 3 21 21" />}
            {sound === "locked" && <path d="M12 8v5M9.5 10.5h5" />}
            {sound === "on" && <path d="M4 3Q2 5 2 9M20 3q2 2 2 6" />}
          </svg>
          <span className="sr-only sm:not-sr-only">
            {sound === "locked"
              ? "Turn on sound"
              : sound === "on"
                ? "Sound on"
                : "Muted"}
          </span>
        </button>
      </div>

      {/* ONE status line, chosen by priority — the draft room's too. */}
      <RoomStatusLine
        status={roomStatus(
          { connectivity, disconnected, actionReconciling },
          INHOUSE_ROOM_STATUS_COPY,
        )}
      />

      {state.lastResult &&
      !lobby &&
      !dismissedResults.has(state.lastResult.lobbyId) ? (
        <ResultCard
          result={state.lastResult}
          viewerId={me.userId}
          queuedUserIds={state.queue.map((q) => q.userId)}
          // Only where a join would be accepted: a refused player (the MMR
          // cap, a ban) gets no one-tap requeue.
          runItBack={
            me.canJoin && !joinRefusal ? () => act({ action: "join", mmr }) : null
          }
          pending={pending}
          onDismiss={() => {
            const id = state.lastResult!.lobbyId;
            setDismissedResults((s) => new Set(s).add(id));
            // The card only ever shows the newest result, so one id is
            // all the persistence a reload needs.
            try {
              localStorage.setItem("inhouseDismissedResult", id);
            } catch {
              // The in-memory dismissal still holds for this page visit.
            }
          }}
        />
      ) : null}

      {/* Games marked over, results on the way: between games and out of the
          queue, the full card with its checks; while queued (a ready check can
          open any second) or in the next game, one folded line. */}
      {!lobby ? (
        <PendingResultsView
          results={state.pendingResults}
          serverNow={state.now}
          pending={pending}
          act={act}
          folded={me.inQueue}
        />
      ) : null}

      {/* A live game does not close the queue. People outside it need a clear
          next-game entry point; once queued, the full view keeps their position
          and Leave control visible for the life of the current game. */}
      {!lobby && otherLobbies.length > 0 ? (
        me.inQueue ? (
          <QueueView
            state={state}
            pending={pending}
            mmr={mmr}
            setMmr={setMmr}
            rolesDraft={rolesDraft}
            setRolesDraft={setRolesDraft}
            mmrHint={mmrHint}
            joinRefusal={joinRefusal}
            fixedMmr={fixedMmr}
            firstGame={firstGameFold}
            act={act}
            nextGame
          />
        ) : (
          <NextGameQueueCard
            state={state}
            pending={pending}
            mmr={mmr}
            setMmr={setMmr}
            rolesDraft={rolesDraft}
            setRolesDraft={setRolesDraft}
            mmrHint={mmrHint}
            joinRefusal={joinRefusal}
            fixedMmr={fixedMmr}
            act={act}
          />
        )
      ) : null}

      {/* scroll-mt clears the 64px sticky header and the room's own header
          row above the stage (see shouldFocusStage): at 96px that row stopped
          half under the header on every stage change. */}
      <div ref={stageRef} className="scroll-mt-32">
        {lobby ? (
          stageView(lobby, me, true)
        ) : otherLobbies.length === 0 ? (
          <QueueView
            state={state}
            pending={pending}
            mmr={mmr}
            setMmr={setMmr}
            rolesDraft={rolesDraft}
            setRolesDraft={setRolesDraft}
            mmrHint={mmrHint}
            joinRefusal={joinRefusal}
            fixedMmr={fixedMmr}
            firstGame={firstGameFold}
            act={act}
          />
        ) : null}
      </div>

      {lobby && me.canCancel ? cancelButton(lobby) : null}

      {lobby ? (
        <PendingResultsView
          folded
          results={state.pendingResults}
          serverNow={state.now}
          pending={pending}
          act={act}
        />
      ) : null}

      {otherLobbies.map(otherGame)}

      {/* The 1v1 mid card: its own section under every 5v5 card (never above
          or inside the 5v5 queue card, whose first-screen fit is pinned). */}
      <DuelSection
        duel={state.duel}
        viewerId={me.userId}
        joinRefusal={joinRefusal}
        botReady={duelBotReady}
        offset={offset}
        pending={pending}
        act={act}
      />

      {/* Every admin control in one panel at the end of the room: taking a
          player out of the queue, voiding the last result between games,
          the players' medal and MMR page, and the lobby bot's status. */}
      {me.isAdmin ? (
        <InhouseAdminTools
          queue={state.queue}
          lastResult={lobby ? null : state.lastResult}
          pending={pending}
          act={act}
          botStatus={botStatus}
        />
      ) : null}
    </div>
  );
}
