import { deploymentCookieName } from "./cookie-policy";
import { LEAGUE_CONFIG } from "./league-config";

// Central place for the string-union "enums" (SQLite has no native enums) and
// tunable league defaults. Keeping these here makes the state machine explicit.
// One deliberate exception: the MatchAvailability IN|OUT union lives beside its
// math in src/lib/availability.ts, where its only consumers are.

export const SEASON_STATUS = {
  SIGNUPS: "SIGNUPS",
  DRAFT: "DRAFT",
  REGULAR_SEASON: "REGULAR_SEASON",
  PLAYOFFS: "PLAYOFFS",
  COMPLETE: "COMPLETE",
} as const;
export type SeasonStatus = (typeof SEASON_STATUS)[keyof typeof SEASON_STATUS];

// Ordered progression of a season. Advancing = move to the next entry.
export const SEASON_PHASE_ORDER: SeasonStatus[] = [
  "SIGNUPS",
  "DRAFT",
  "REGULAR_SEASON",
  "PLAYOFFS",
  "COMPLETE",
];

export const REGISTRATION_TYPE = {
  PLAYER: "PLAYER",
  STANDIN: "STANDIN",
} as const;
export type RegistrationType =
  (typeof REGISTRATION_TYPE)[keyof typeof REGISTRATION_TYPE];

export const REGISTRATION_STATUS = {
  ACTIVE: "ACTIVE",
  /** The player withdrew themselves — they may sign up again freely. */
  WITHDRAWN: "WITHDRAWN",
  /** An ADMIN removed the signup. Distinct from WITHDRAWN so re-submitting the
   *  /me form can't silently undo a moderation decision: the upsert there sets
   *  status ACTIVE unconditionally, so before this the player just reloaded
   *  /me and signed up again. Reversible from the admin panel. */
  REMOVED: "REMOVED",
} as const;

/**
 * A player over the league's medal line asking an admin to let them in
 * (`MedalApproval.status`, medal-approval.ts). PENDING until an admin
 * answers; APPROVED lets their signup and inhouse joins past the medal rule
 * at the MMR the admin set; DECLINED stays on the admin's list, where it can
 * still be approved, and the player can't ask again.
 */
export const MEDAL_APPROVAL_STATUS = {
  PENDING: "PENDING",
  APPROVED: "APPROVED",
  DECLINED: "DECLINED",
} as const;

/**
 * Why a player asked an admin to approve them (MedalApproval.reason): a
 * medal over the league's line, or the smurf check (smurf-check.ts). Any
 * approval sets the MMR they play at and clears the smurf check; only a
 * MEDAL one lets a medal over the line in.
 */
export const APPROVAL_REASON = {
  MEDAL: "MEDAL",
  SMURF: "SMURF",
} as const;
export type ApprovalReason = (typeof APPROVAL_REASON)[keyof typeof APPROVAL_REASON];

export const DRAFT_STATUS = {
  NOT_STARTED: "NOT_STARTED",
  IN_PROGRESS: "IN_PROGRESS",
  PAUSED: "PAUSED",
  COMPLETE: "COMPLETE",
} as const;
export type DraftStatus = (typeof DRAFT_STATUS)[keyof typeof DRAFT_STATUS];

export const MATCH_STATUS = {
  SCHEDULED: "SCHEDULED",
  LIVE: "LIVE",
  COMPLETED: "COMPLETED",
} as const;

export const MATCH_PHASE = {
  REGULAR: "REGULAR",
  TIEBREAKER: "TIEBREAKER",
  PLAYOFF: "PLAYOFF",
  FINAL: "FINAL",
} as const;

/** A StandinRequest: a booking waiting for the other captain's OK. */
export const STANDIN_REQUEST_STATUS = {
  PENDING: "PENDING",
  /** Agreed: the same transaction created the StandinAssignment. */
  APPROVED: "APPROVED",
  /** The other captain (or an admin) said no. */
  DECLINED: "DECLINED",
  /**
   * Withdrawn by the asking captain (or an admin), or closed by the league
   * once nobody could agree to it: a release, a signing, a standin leaving,
   * a forfeit ruling or a Reopen (`cancelPendingStandinRequests`).
   */
  CANCELLED: "CANCELLED",
} as const;

export const TEAM_STAFF_ROLE = {
  COACH: "COACH",
} as const;

export const SCRIM_STATUS = {
  OPEN: "OPEN",
  SCHEDULED: "SCHEDULED",
  LIVE: "LIVE",
  COMPLETED: "COMPLETED",
  CANCELLED: "CANCELLED",
} as const;

export const DOTA_MATCH_KIND = {
  LEAGUE: "LEAGUE",
  SCRIM: "SCRIM",
} as const;

export const ROLE = {
  USER: "USER",
  ADMIN: "ADMIN",
  /** Never stored in User.role: getSessionUser makes it from moderatorAt. */
  MODERATOR: "MODERATOR",
} as const;

// League defaults (also stored per-Season so they can be overridden).
export const DEFAULTS = {
  TEAM_SIZE: 5,
  MIN_TEAMS: 4,
  DRAFT_BUDGET: 100,
  // Seconds the auction clock runs for a nominated player; each new bid resets it.
  BID_TIMER_SECONDS: 30,
  // The bid clock instead, when no team other than the high bidder can top the
  // price (full rosters, or not enough money). Late in a draft most lots are
  // like that: nothing is left to decide, so they close quickly.
  UNCONTESTED_BID_TIMER_SECONDS: 5,
  // Seconds the team on the clock has to nominate before the draft auto-picks
  // the top available player for them (keeps a live draft from stalling).
  NOMINATION_TIMER_SECONDS: 90,
  // Minimum opening nomination bid.
  MIN_BID: 1,
} as const;

// The range an admin may set each draft clock in, in seconds (the draft
// settings on /admin, before Start; normalizeDraftClocks in draft.ts). The
// room's poll rates are sized for the shortest bid clock (room-poll.test.ts).
export const DRAFT_CLOCK_LIMITS = {
  bidSeconds: { min: 20, max: 120 },
  uncontestedBidSeconds: { min: 3, max: 30 },
  nominationSeconds: { min: 30, max: 300 },
} as const;

// Draft-room client poll cadence (ms). Mirrors the inhouse room's adaptive
// loop: a fixed 1.2s setInterval meant every open tab — including hidden and
// spectator ones — burned 50 req/min against /api/draft/tick's 300/min per-IP
// limit, so ~6 tabs behind one NAT could saturate it and 429 everyone. The
// room's fast rate stays its `pollMs` prop (default 2000) while the auction is
// actually live.
/**
 * Deadline on a live room's STATE POLL fetch (draft + inhouse share it).
 *
 * Both loops latch `inFlight` and clear it only in the awaited call's
 * `finally`, so a request that connects and never answers — flaky mobile data,
 * a socket resumed from a suspended tab — stops every later tick, including
 * the `visibilitychange` wake-up. Nothing settles, so `pollFail()` never runs
 * and `usePollHealth` never trips: the room sits on stale state with
 * `disconnected` FALSE and every control live. That is precisely the silent
 * freeze the health strip exists to prevent — a captain watching a frozen
 * auction sell their player. The abort throws into each loop's existing
 * `catch`, which fails the poll and reschedules, so the loop heals itself.
 *
 * Well above any healthy response (the routes' own upstream calls cap out
 * lower) and below the point where a stuck room stops being obvious.
 */
export const ROOM_POLL_TIMEOUT_MS = 10_000;

/**
 * Deadline on a room's ACTION (mutation) fetch — the same freeze as the poll,
 * from the other side: both rooms flip `pending` on before the call and off in
 * its `finally`, so a request that never answers leaves EVERY control in the
 * room disabled until the player reloads.
 *
 * Aborting a mutation is not free, though. The server keeps going, so a
 * request we gave up on may well have committed — the client can only ever say
 * "I don't know", never "that didn't go through". So the deadline has to clear
 * the worst LEGITIMATE latency, or we teach players to re-click things that
 * already landed.
 *
 * This is the DB-bound value, used by every draft action and by every inhouse
 * action except the two below. A healthy one of these is well under a second
 * (DB work plus at most a best-effort 5s Discord send).
 */
export const ROOM_ACTION_TIMEOUT_MS = 15_000;

/**
 * …and the deadline for the inhouse actions that are OpenDota-bound BY DESIGN:
 * `detect` first asks the lobby bot for its match id (a 3s status read, then
 * one 12s match fetch when it has one), then fans out ten 8s recent-match
 * lookups and up to six 12s match fetches, and `applyResult` adds a 5s
 * Discord send — ~40s worst case, all bounded (dota.ts never retries).
 * `record` is one 12s fetch plus the same tail.
 *
 * Deliberately NOT applied to every action. Sizing one ceiling to the slowest
 * action would punish the most time-critical one: a hung ACCEPT would sit
 * disabled for half of the ready check. Slow paths get slack;
 * second-sensitive ones get released fast.
 */
export const INHOUSE_SCAN_ACTION_TIMEOUT_MS = 45_000;
/** The inhouse actions that legitimately go to OpenDota (see above). */
export const INHOUSE_SCAN_ACTIONS = ["detect", "record", "duelRecord"] as const;

/**
 * Consecutive failed polls before a room declares itself disconnected (see
 * `pollHealthAfter` / `usePollHealth`). Three, not one: a single blip on mobile
 * data is normal and disabling every control for it would be its own outage —
 * but three in a row at the fast cadence is ~5 seconds of silence, which is
 * long enough that a live auction or ready check has moved without the viewer.
 */
export const ROOM_POLL_FAIL_THRESHOLD = 3;

export const DRAFT_ROOM = {
  // The draft room (/api/draft/tick, src/lib/draft-room-wait.ts) LONG-POLLS
  // over plain HTTP, as the inhouse room does: a tick carries the room
  // version of the last reply it showed, and the server holds it until the
  // room changes (a publish in this process, or the version moving in the
  // database), the room's next clock or the hold's end, then answers from
  // one shared copy of the room per server instance. So a bid reaches a
  // captain's tab in well under a second, and a watcher's within its gap
  // (LONG_POLL_WATCH_GAP_MS, backing off to POLL_WATCH_MS while bids keep
  // coming), at no more than about one request per change plus one per hold.
  // The POLL_* rates below are the FALLBACK ladder: a reply
  // with no room version (an old slot during a release ignores `since`), and
  // the requests that must answer at once (the first, a resync, a retry, the
  // one after an action or a clock at zero), poll on these instead.
  //
  /** Waiting room / finished draft — nothing here is second-sensitive. */
  POLL_IDLE_MS: 3000,
  /** Hidden tab belonging to someone with stake (captain, admin, or a player
   *  who could be nominated at any moment). Slower, but still fast enough for
   *  the "your turn" / "outbid" chime and tab-title flip to reach them. */
  POLL_KEEPALIVE_MS: 5000,
  /** Backoff after a 429. The tick limiter is a fixed 60s window, so easing
   *  off actually lets it drain instead of re-saturating it every 2s. */
  POLL_RATE_LIMITED_MS: 8000,
  /** A viewer who can't act on a live lot (a spectator, a pool player, a
   *  drafted player) during the auction. Only captains and admins act (every
   *  2s, the room's `pollMs`). Each poll is a function call on the Vercel
   *  Hobby plan both leagues share: a two-hour auction with 10 captains and
   *  admins and 25 watchers was ~130,000 calls at the old 1.2s/2.5s, about
   *  40 minutes of the plan's four CPU hours a month. Bids reach watchers this
   *  late, still well inside the 30s bid clock. */
  POLL_WATCH_MS: 5000,
  /** The same viewers in the waiting room or a finished draft. */
  POLL_WATCH_IDLE_MS: 6000,
  /** A HIDDEN tab of a pool player (a stake, but no controls): still well in
   *  time for "you're on the block" on a 30s lot clock. */
  POLL_WATCH_KEEPALIVE_MS: 10000,
  // The longest hold the server grants. It bounds how late a change that
  // published nowhere shows (a renamed team, a refreshed avatar), and stays
  // far under Cloudflare's ~100s wait for a response.
  LONG_POLL_HOLD_MS: 25_000,
  // The hold a captain or an admin asks for while the auction is live or
  // paused. The client gives a held request its hold plus
  // ROOM_POLL_TIMEOUT_MS, so a held request that silently died is given up
  // on, and the fast retries begin, 15s sooner than at the full hold: the
  // room locks bidding ("Connection lost") after three failures in a row.
  LONG_POLL_ACTOR_HOLD_MS: 10_000,
  // A captain's or an admin's held request wakes this long after a lot's
  // bid clock or a nomination clock runs out, so the signed-in request that
  // wakes finds the lot due and settles it under the 2s claim, as their tab's
  // poll at zero always did.
  LONG_POLL_CLOCK_GRACE_MS: 250,
  // Every other signed-in viewer's held request wakes this long after such a
  // clock, and a signed-in request that finds a clock already run out
  // (another request holds the 2s claim) is held at most this long. A
  // captain's or an admin's request settles the lot first and its publish
  // wakes everyone, so these only fire when no captain or admin is in the
  // room: then a pool player's request settles it, as the old 5s poll did,
  // instead of every tab asking at zero.
  LONG_POLL_DUE_RETRY_MS: 2_250,
  // After a publish in this process, held requests wait this long and then
  // re-check the version once (an admin action can publish twice).
  LONG_POLL_COALESCE_MS: 100,
  // Each woken request waits up to this much more, at random, so a full
  // room (15 captains and fifty-odd viewers) waking at once is spread out
  // instead of queueing on the database together.
  LONG_POLL_JITTER_MS: 250,
  // While any request is held, one timer per process re-reads the version
  // this often: it catches the other slot's publishes during a release's 90s
  // overlap, and writes made outside this process.
  LONG_POLL_WATCH_MS: 2_000,
  // The client never starts two state requests closer together than this,
  // so a version that keeps moving can't turn the long-poll into a hot loop.
  LONG_POLL_MIN_GAP_MS: 1_000,
  // …and a viewer who can't act on a lot (a spectator, a player in the pool,
  // a drafted player) never closer than this while the auction is live or
  // paused. In a bidding war every bid wakes every held tab, and fifty-odd
  // watchers asking once a second cost the box more than the auction needs:
  // a bid still reaches them at once when the room was quiet, and within
  // this long in a war (the old poll: POLL_WATCH_MS, 5s). Captains and admins
  // keep LONG_POLL_MIN_GAP_MS.
  LONG_POLL_WATCH_GAP_MS: 3_000,
  // A server instance's room snapshot (draft-room-state.ts) is rebuilt at
  // least this often even when no publish moved the room version: the bound
  // on writers that never publish (a refreshed name or avatar) and on a
  // publish lost between commit and statement. Far under the 90s away
  // cutoff, so a captain's "in the room" judged from a snapshot is never
  // wrong for longer than this.
  ROOM_SNAPSHOT_MAX_AGE_MS: 15_000,
} as const;

// ---------- Fantasy ----------

export const FANTASY = {
  /** Roster slots in a fantasy five. */
  SLOTS: 5,
  /** MMR salary cap = league-average rostered MMR × SLOTS × CAP_SLACK. */
  CAP_SLACK: 1.05,
  // Scoring weights, applied per imported game. Every player earns the same
  // base score plus their strongest of three capped contribution bonuses.
  KILL: 2,
  ASSIST: 2,
  DEATH: -0.75,
  WIN: 8,
  BONUS_CAP: 8,
  ECONOMY_GPM_FLOOR: 300,
  ECONOMY_GPM: 0.02,
  ECONOMY_LAST_HIT: 0.01,
  PLAYMAKING_ASSIST: 0.45,
  PLAYMAKING_HEALING: 0.001,
  PRESSURE_HERO_DAMAGE: 0.0003,
  PRESSURE_TOWER_DAMAGE: 0.0005,
  PRESSURE_DENY: 0.1,
} as const;

// ---------- Inhouse (casual pick-up mode, separate from the league) ----------

export const INHOUSE_STATUS = {
  READY_CHECK: "READY_CHECK",
  CAPTAIN_VOTE: "CAPTAIN_VOTE",
  DRAFTING: "DRAFTING",
  READY: "READY",
  IN_PROGRESS: "IN_PROGRESS",
  // The game is over in Dota (a player or admin pressed "Game over") and the
  // site is still waiting for OpenDota to publish it. Not live: the slot and
  // all ten players are free, so the next game can form at once. The result
  // still lands on it (INHOUSE_RESULT_STATUSES), or it is given up on after
  // ABANDON_AWAITING_RESULT_HOURS.
  AWAITING_RESULT: "AWAITING_RESULT",
  COMPLETED: "COMPLETED",
  CANCELLED: "CANCELLED",
} as const;
export type InhouseStatus =
  (typeof INHOUSE_STATUS)[keyof typeof INHOUSE_STATUS];

// A lobby is "active" (holds one of the live game slots and its ten players)
// until its game is over: a result, a cancel, or "Game over" (AWAITING_RESULT,
// which is deliberately not here). Postgres's partial unique
// InhouseLobby_live_slot_idx spells out these same five.
export const INHOUSE_ACTIVE_STATUSES: InhouseStatus[] = [
  INHOUSE_STATUS.READY_CHECK,
  INHOUSE_STATUS.CAPTAIN_VOTE,
  INHOUSE_STATUS.DRAFTING,
  INHOUSE_STATUS.READY,
  INHOUSE_STATUS.IN_PROGRESS,
];

// A lobby counts as being PLAYED from the moment teams lock (READY), whether or
// not anyone presses the optional Start, until "Game over". These are the
// phases the lobby bot may host and Start or "Game over" may move.
export const INHOUSE_PLAYING_STATUSES: InhouseStatus[] = [
  INHOUSE_STATUS.READY,
  INHOUSE_STATUS.IN_PROGRESS,
];

// Where a result can land: a game being played, or one marked over whose
// result OpenDota hasn't published yet. The automatic scan, "Check now",
// "Record by match ID" and the result claim all accept these three.
export const INHOUSE_RESULT_STATUSES: InhouseStatus[] = [
  INHOUSE_STATUS.READY,
  INHOUSE_STATUS.IN_PROGRESS,
  INHOUSE_STATUS.AWAITING_RESULT,
];

export const INHOUSE = {
  TEAM_SIZE: 5,
  LOBBY_SIZE: 10, // players needed before a lobby forms
  // How many games can be live at once. Each live lobby holds a numbered slot
  // (InhouseLobby.slot), so twenty queued players play two games side by side
  // and anyone past that waits for a slot to free up. The lobby bot sets up
  // one lobby at a time: with early leave on (DOTA_BOT_EARLY_LEAVE) it leaves
  // each game once it is under way and hosts the next, else it stays to that
  // game's postgame and the other game is hosted by hand meanwhile.
  MAX_LIVE_GAMES: 2,
  // The Discord voice channels each game's teams talk in, one pair per game
  // slot (team 1, team 2). Match the channel names in the Discord server
  // exactly — change here if they're ever renamed.
  VOICE_CHANNELS: [
    ["inhouse team 1", "inhouse team 2"],
    ["inhouse 2 team 1", "inhouse 2 team 2"],
  ],
  // Fixed custom-lobby details. The league ticket is operationally required:
  // without it Valve does not publish the private game to OpenDota, so the
  // existing player-account result scan has nothing to discover.
  LOBBY_NAME: `${LEAGUE_CONFIG.name} Inhouse`,
  LOBBY_PASSWORD: "ggd2l",
  LOBBY_TICKET: LEAGUE_CONFIG.inhouseLeagueName,
  LOBBY_TICKET_CONFIGURED: LEAGUE_CONFIG.inhouseLeagueConfigured,
  // How the room hears about changes (src/lib/room-poll.ts, the route's
  // `state` action, src/lib/inhouse-room-wait.ts). It LONG-POLLS over plain
  // HTTP: a state request carries the room version of the last reply it
  // showed, and the server holds it until the room changes (a publish in this
  // process, or the version moving in the database), the room's next clock
  // or the hold's end, then answers through the ordinary poll. Every request
  // is CPU on the one box both leagues share with Postgres and the lobby bot
  // (about 15-25 ms of box CPU each across Node, Postgres, Caddy and the
  // tunnel, measured 2026-10-18), so a viewer makes about one request per
  // change, plus one per hold while nothing changes.
  //
  // The longest hold the server grants. It bounds how late a change that
  // published nowhere shows (an admin's display edit), and stays far under
  // Cloudflare's ~100s wait for a response; the box's Caddy and tunnel set
  // no response timeout.
  LONG_POLL_HOLD_MS: 25_000,
  // The hold a member asks for in their own game's timed stages (ready check,
  // vote, draft). The client gives a held request its hold plus
  // ROOM_POLL_TIMEOUT_MS, so where a clock runs a held request that silently
  // died is given up on, and the fast retries begin, 15s sooner than at the
  // full hold. The room still says "Connection lost" only after three
  // failures in a row: about 43s after a connection dies here, 58s
  // elsewhere (inhouseLongPoll, room-poll.test.ts).
  LONG_POLL_TIMED_HOLD_MS: 10_000,
  // A held request wakes this long after a room clock runs out (an accept,
  // vote or pick deadline, the result window opening, an abandon floor, a
  // queue idle or away transition), so a signed-in request that wakes finds
  // the work due and resolves it under the 2s claim, as a fast poll did.
  LONG_POLL_CLOCK_GRACE_MS: 250,
  // A signed-in request that finds work already due (another poll holds the
  // 2s maintenance claim and will publish) is held at most this long: past
  // that claim, so work nobody finished is retried at a fast poll's pace.
  LONG_POLL_DUE_RETRY_MS: 2_250,
  // After a publish in this process, held requests wait this long and then
  // re-check the version once, so a mutation's two publishes (after its
  // dispatch, and after its follow-up read) wake each viewer once.
  LONG_POLL_COALESCE_MS: 100,
  // Each woken request waits up to this much more, at random, so a room of
  // viewers waking together doesn't queue on Prisma's four connections.
  LONG_POLL_JITTER_MS: 150,
  // While any request is held, one timer per process re-reads the version
  // this often: it catches the other slot's publishes during a release's 90s
  // overlap, and writes made outside this process.
  LONG_POLL_WATCH_MS: 2_000,
  // The client never starts two state requests closer together than this,
  // so a version that keeps moving can't turn the long-poll into a hot loop.
  LONG_POLL_MIN_GAP_MS: 1_000,
  // The FALLBACK ladder. A reply with no room version (an old slot during a
  // release ignores `since`), and the requests that must answer at once (the
  // first, a resync after going offline, one while an action is in flight or
  // awaiting reconciliation, a retry) poll on these rates instead. Fast (the
  // room's `pollMs`, 1.5s) only in the clocked stages; the rest are the
  // 2026-10-18 retune of the Vercel Hobby rates (docs/DECISIONS.md).
  // Queued: a forming lobby gives ACCEPT_SECONDS (90s) to accept.
  POLL_QUEUE_MS: 3000,
  // Game setup (READY until the result scan's window opens): ten people
  // getting into one Dota lobby, which takes minutes and has no clock.
  POLL_SETUP_MS: 2500,
  // A game being played, in a visible tab: nothing in it is timed.
  POLL_GAME_MS: 5000,
  // The same game in a hidden tab: the players are in the Dota client.
  POLL_GAME_KEEPALIVE_MS: 30000,
  // Spectating: nothing at stake.
  POLL_IDLE_MS: 10000,
  // After a 429, and the floor of a disconnected room's backoff: never faster
  // than idling.
  POLL_RECOVERY_MS: 10000,
  // Hidden-tab keepalive (ms) in a lobby's timed stages (ready check, vote,
  // draft, setup). A hidden tab with NO stake (not queued, not in a lobby)
  // doesn't fetch at all — signed-in room polls and the one-minute worker
  // advance lobbies, and it re-syncs on refocus. But a hidden tab that's in a lobby
  // keeps a slow keepalive so its chimes and title can reach it, and it must
  // stay shorter than the 25s captain vote, which an accepted player could
  // otherwise sleep through. Membership does not depend on these browser
  // timers.
  POLL_KEEPALIVE_MS: 10000,
  // The same for a hidden tab that is queued with no lobby yet. Only the
  // accept window binds it: a lobby can form just after this player's poll,
  // and the vote can't open until they have seen the ready check and
  // accepted. 10s leaves 80s to notice and act when the browser allows
  // background execution (and the ready check pings Discord too).
  POLL_QUEUE_KEEPALIVE_MS: 10000,
  // Seconds to press ACCEPT once a lobby fills (the Dota-style ready check).
  // The queue holds a spot for hours with the tab closed, so the tenth join
  // can land while the others are in a pub game or away from the desk: they
  // have to see the Discord ping (which carries this deadline), open the site
  // and press Accept. 45s was too tight for that, and a failed check wastes a
  // lobby that took a long time to fill; no-shows are still dropped.
  ACCEPT_SECONDS: 90,
  // Seconds players get to vote on how captains are chosen once everyone accepts.
  VOTE_SECONDS: 25,
  // Seconds a captain has to pick before the draft auto-picks the top player.
  PICK_SECONDS: 60,
  // Team 2 (Dire at formation) drafts first. A coin toss decides which of the
  // two captains sits on team 2 (tossCaptainSeats), so neither the vote's
  // ranking nor a repeat pairing fixes who picks first. A SNAKE draft follows
  // (single, then pairs, closing on a single) so first pick isn't a standing
  // advantage — see nextPickTeam.
  FIRST_PICK_TEAM: 2,
  // Auto result detection (OpenDota): don't scan until a game could plausibly be
  // over, and don't scan more than once per interval per lobby. At most
  // MAX_LIVE_GAMES are live, plus the games marked over and still waiting for
  // OpenDota (each given up on after ABANDON_AWAITING_RESULT_HOURS, and one
  // lookup per scan when the bot hosted it); the worker scans the stalest
  // first. The interval grows with the game's age — an abandoned lobby nobody
  // cancels must not scan every 3 minutes forever — up to the cap. A game
  // marked over restarts that growth from the moment it was marked.
  //
  // Two clocks, one per playing status (inhouseDetectWindow in inhouse.ts):
  // an IN_PROGRESS game is timed from Start (or the bot's launch), a READY one
  // from lobby FORMATION. Teams lock a few minutes after formation and the
  // group still has to host and launch the Dota lobby, so the READY floor is
  // longer: the first scan lands a few minutes after teams lock, not while
  // the draft is still running. A late Start never pushes the scan back: an
  // IN_PROGRESS game keeps the formation window when that opens first.
  DETECT_MIN_MINUTES: 8,
  DETECT_READY_MIN_MINUTES: 15,
  DETECT_INTERVAL_SECONDS: 180,
  // Floor between MANUAL "Check now" presses. Short enough that the
  // button still feels responsive, long enough that ten players spamming it
  // can't drain the shared OpenDota budget the league's result sync needs.
  DETECT_MANUAL_GAP_SECONDS: 20,
  DETECT_INTERVAL_MAX_SECONDS: 1800,
  // When the lobby bot launched the game it knows the Dota match id, so each
  // scan looks up that ONE match instead of ten players' histories. While
  // OpenDota doesn't have it yet the history scan is skipped — for this long
  // after the detect clock starts. Past it, something happened to the bot's
  // game (a crashed launch, a remake hosted by hand), so the history scan
  // runs again as well.
  DETECT_BOT_MATCH_WAIT_MINUTES: 120,
  // Heartbeats describe availability; they never own queue membership. A
  // browser may suspend a hidden tab for minutes or hours without a leave.
  QUEUE_HEARTBEAT_SECONDS: 30,
  // Keep a queued player available across tab switches and browser sleep.
  // Beyond four hours unseen they still retain membership while other queue
  // activity continues, but must return before joining a ready check.
  QUEUE_AWAY_SECONDS: 4 * 60 * 60,
  // Reset the waiting queue when its membership has not changed for this long.
  // Presence heartbeats deliberately do NOT refresh this clock: an open tab
  // can prove a player is still online, but it must not keep one static queue
  // on the fast poll/automation cadence forever. A join, leave, lobby
  // formation, or requeue starts a fresh window for everyone still waiting.
  QUEUE_IDLE_HOURS: 4,
  // A lobby that reaches READY or IN_PROGRESS has no clock — nothing expires
  // it, and no resolver can move it — so an abandoned one holds the single
  // active-lobby slot indefinitely: no new lobby can form, and its own ten
  // players are refused the queue ("You're already in a live inhouse"). Only
  // an admin could recover it. These are the staleness floors for the lazy
  // resolveAbandonedLobby teardown, deliberately far past any legitimate use.
  //
  // Both phases are "being played" now (Start is optional), so both get the
  // same window: the longest imaginable wait for a straggler, plus the game,
  // plus OpenDota's indexing lag. READY is measured from lobby FORMATION and
  // IN_PROGRESS from Start — never from `updatedAt`, which every result scan's
  // `detectedAt` claim bumps, so an updatedAt floor would never fire while the
  // scan keeps looking.
  ABANDON_READY_HOURS: 6,
  ABANDON_IN_PROGRESS_HOURS: 6,
  // A game marked over (AWAITING_RESULT) holds no slot and no players, so
  // waiting costs only scans. Six hours from the "Game over" press rides out
  // an OpenDota outage; past it the game is given up on (CANCELLED, with a
  // reason). It never counted, so nothing else moves.
  ABANDON_AWAITING_RESULT_HOURS: 6,
  // How long after "Game over" a result still on the way keeps the sitewide
  // pingers on their fast `watch` cadence (and the hourly player-data refresh
  // off the shared OpenDota budget). Most results land well inside it; the
  // scan itself keeps going until the give-up floor either way.
  AWAITING_RESULT_WATCH_MINUTES: 60,
  // A player's "Game over" on a game the bot launched asks Dota first, and
  // Dota can post the result a little after the game ends: from 2026-10-30 to
  // 11-01 the bot's once-a-minute check first found it 2 to 96 seconds after
  // the players' own presses. So a press Dota can't confirm yet keeps asking
  // (the room, gameOverWaitStep) this often, for this long from the first press.
  GAME_OVER_RECHECK_SECONDS: 10,
  GAME_OVER_WAIT_SECONDS: 180,
  // The room's post-game banner: a viewer sees the result of the newest game
  // they played that completed within this long (from completedAt).
  LAST_RESULT_WINDOW_MS: 10 * 60_000,
  // Discord "queue is filling" ping: fires when a join crosses this many
  // PRESENT players, at most once per QUEUE_PING_MIN_MINUTES.
  //
  // This was LOBBY_SIZE-2 (eight), which is a threshold the queue can almost
  // never reach on its own: the first person to queue is invisible to anyone
  // not already on the site, so nothing pulls the count upward and the ping
  // that exists to pull people in sits downstream of the problem it solves.
  // It was then four, and Tim moved it to seven on 2026-10-30: three short of
  // a lobby is a game that is really about to happen, so the role is rung for
  // a near-full queue rather than a rally. It must stay below LOBBY_SIZE: the
  // join that forms a lobby never pings. The throttle below is unchanged.
  QUEUE_PING_AT: 7,
  // An hour between queue pings, counted from the last one sent. It was 15
  // minutes, and a queue hovering at the line (3, 4, 3, 4) re-pinged the role
  // every quarter hour all evening; Tim asked for about one an hour.
  QUEUE_PING_MIN_MINUTES: 60,
  // Floor between EDITS of the pinned Discord queue board (inhouse-board.ts).
  // Six edits/minute worst case, and only when the rendered state actually
  // changed — a motionless queue costs zero requests. Short enough that a
  // filling queue still shows every step, long enough to stay clear of
  // Discord's (undocumented, per-webhook) execute limits, which the board
  // shares with real announcements. The board must always be the one that
  // loses a rate-limit race, never a result or a lobby ping.
  BOARD_MIN_SECONDS: 10,
  // A room poll with nothing due still checks the board, but each server
  // instance only when what the board shows has moved since its last check,
  // or this long after it (inhouse-room-state.ts). Edits made where no poll
  // sees them, such as a new result reaching the empty board's stats, show
  // within this window, or sooner through the worker.
  BOARD_RECHECK_MS: 60_000,
  // After another poll won the room's 2s maintenance claim, this instance
  // skips its board checks for this long instead of re-claiming every poll.
  BOARD_CLAIM_BACKOFF_MS: 2_000,
  // A server instance's room snapshot (inhouse-room-cache.ts) is rebuilt at
  // least this often even when no publish moved the room version: the bound
  // on writers that never publish (an admin's display edit, the worker's rank
  // refresh) and on a publish lost between commit and statement. Far under
  // the away cutoff, so a presence judged from a snapshot is never wrong for
  // longer than this.
  ROOM_SNAPSHOT_MAX_AGE_MS: 15_000,
} as const;

// ---------- 1v1 mid inhouse ("duel"; docs/features/inhouse-duels.md) ----------
//
// Its own queue and games (InhouseDuelQueueEntry, InhouseDuel), beside the 5v5.
// Only the lobby bot hosts a duel (Tim, 2026-10-27): PLAYING comes from its
// started read and AWAITING_RESULT from its over read, with a player's "1v1
// over" kept as the fallback for a bot game whose end the bot missed.

export const INHOUSE_DUEL_STATUS = {
  // Paired; each player has ACCEPT_SECONDS to accept before the bot is asked
  // for a lobby. Both accepting makes it READY.
  ACCEPTING: "ACCEPTING",
  // Both accepted; waiting for the bot to host and launch the lobby.
  READY: "READY",
  // The bot saw the game launch.
  PLAYING: "PLAYING",
  // The game is over in Dota; the result is on its way from OpenDota.
  AWAITING_RESULT: "AWAITING_RESULT",
  COMPLETED: "COMPLETED",
  CANCELLED: "CANCELLED",
} as const;
export type InhouseDuelStatus =
  (typeof INHOUSE_DUEL_STATUS)[keyof typeof INHOUSE_DUEL_STATUS];

// A duel holds its two players until its game is over: they can't join the
// 1v1 queue again meanwhile.
export const INHOUSE_DUEL_LIVE_STATUSES: InhouseDuelStatus[] = [
  INHOUSE_DUEL_STATUS.ACCEPTING,
  INHOUSE_DUEL_STATUS.READY,
  INHOUSE_DUEL_STATUS.PLAYING,
];

// Where the lobby bot may hold the duel's lobby or game: the worker reads the
// bot for these, and only these move on the bot's reads. An ACCEPTING duel
// has no lobby yet.
export const INHOUSE_DUEL_BOT_STATUSES: InhouseDuelStatus[] = [
  INHOUSE_DUEL_STATUS.READY,
  INHOUSE_DUEL_STATUS.PLAYING,
];

// Where a result can land, and the only statuses the scan ever looks at.
export const INHOUSE_DUEL_RESULT_STATUSES: InhouseDuelStatus[] = [
  INHOUSE_DUEL_STATUS.READY,
  INHOUSE_DUEL_STATUS.PLAYING,
  INHOUSE_DUEL_STATUS.AWAITING_RESULT,
];

// Not closed yet: the room shows it, an admin can cancel it, and the worker
// has a clock for it.
export const INHOUSE_DUEL_OPEN_STATUSES: InhouseDuelStatus[] = [
  INHOUSE_DUEL_STATUS.ACCEPTING,
  ...INHOUSE_DUEL_RESULT_STATUSES,
];

export const INHOUSE_DUEL = {
  // A waiter counts as present (and can be paired) when their room heartbeat
  // is at most this old.
  PRESENT_SECONDS: 180,
  // The heartbeat writes at most this often (the 5v5 queue's throttle).
  HEARTBEAT_SECONDS: 30,
  // A queue row expires this long after the (latest) join.
  QUEUE_MINUTES: 30,
  // A new pair has this long to accept (ACCEPTING) before the bot is asked
  // for a lobby. Whoever didn't accept leaves the queue; whoever did goes
  // back to its front.
  ACCEPT_SECONDS: 60,
  // A READY duel with no started game this long after it was paired is
  // called off ("never-played"), whether the bot was busy or nobody came.
  SETUP_MINUTES: 30,
  // A PLAYING or AWAITING_RESULT duel with no result this long after it was
  // paired is given up on ("result-never-showed").
  GIVE_UP_HOURS: 3,
  // The worker's OpenDota scan, only for a duel whose game started (a READY
  // duel has none: PLAYING comes only from the bot): first look this long
  // after pairing, then at most once per SCAN_EVERY_SECONDS per duel, an
  // interval that grows with the game's age (1/20 of it, like the 5v5's
  // detectIntervalSeconds) up to SCAN_MAX_SECONDS; at most SCAN_PER_PASS
  // duels per pass, stalest checkedAt first.
  SCAN_AFTER_MINUTES: 5,
  SCAN_EVERY_SECONDS: 180,
  SCAN_MAX_SECONDS: 1800,
  SCAN_PER_PASS: 3,
  // While OpenDota lacks the bot's match id, each scan looks that one match up
  // and skips both players' histories (which can't hold an unpublished game
  // either), for this long after the game started (the 5v5's
  // DETECT_BOT_MATCH_WAIT_MINUTES).
  BOT_MATCH_WAIT_MINUTES: 120,
  // A match may have started this long before the duel was paired (clock
  // skew between Valve and the box) and still be this duel's.
  START_GRACE_SECONDS: 120,
  // How many recent matches per player the scan reads.
  SCAN_RECENT_MATCHES: 10,
  // The viewer's last duel result shows in the 1v1 card for this long.
  LAST_RESULT_WINDOW_MS: 10 * 60_000,
} as const;

// Dota's 1v1 Solo Mid (DOTA_GAMEMODE_1V1MID). The bot creates duel lobbies
// with `id`; a result must be in this mode.
export const DUEL_GAME_MODE = { id: 21, name: "1v1 Solo Mid" } as const;

// Match-night Discord reminder: announced by the leased maintenance worker for
// the next week whose matches kick off inside the window. Sent at most once per
// season+week (atomic Setting-row claim).
export const WEEK_REMINDER = {
  AHEAD_HOURS: 24, // announce once kickoff is within a day
  BEHIND_HOURS: 3, // still worth announcing shortly after kickoff
} as const;

// Draft-night Discord reminder: announced by the same leased worker once the
// scheduled Season.draftAt is inside the window. Sent at most once per draftAt
// REVISION (atomic Setting-row claim keyed on season + draftRevision), so
// moving the draft re-arms it: every old confirmation just went stale and the
// league needs telling again. Unlike the match-night reminder there is NO
// "behind" allowance: the admin presses Start, the draft-started post takes
// over, and a reminder about a time that has already passed is only noise.
export const DRAFT_REMINDER = {
  AHEAD_HOURS: 24, // same lead as the match-night reminder
} as const;

// A player declaring OUT pings their captain. The "was it already OUT?" check
// alone doesn't cover a player flipping OUT→IN→OUT while they decide, and that
// used to be a harmless duplicate channel post — now it's a repeat phone buzz
// for the one person who has to find cover. Long enough to absorb the
// deciding, short enough that a genuine second withdrawal still gets through.
export const RSVP_OUT_PING_THROTTLE_SECONDS = 6 * 60 * 60;

// A captain can ping their own team's unanswered players about one match from
// its page. Once per team per match in this window: enough for a morning nudge
// and a last call before kickoff, never a way to spam the channel.
export const CHECKIN_NUDGE_THROTTLE_SECONDS = 3 * 60 * 60;

// Automatic result sync: league games are pulled from OpenDota without anyone
// pressing a button. The bearer-authenticated maintenance worker owns writes;
// the sitewide <ResultSyncPing> only observes its cursor/watch snapshot. A
// match is scannable from shortly after kickoff (a Dota game can't be over
// sooner) until the window closes (after that it's captain/admin territory —
// no point burning API budget on a fixture nobody played).
export const AUTO_SYNC = {
  MIN_MINUTES_AFTER_KICKOFF: 25,
  WINDOW_HOURS: 48,
  // A configured Valve league id remains the cheap, authoritative first
  // result path. If a whole fixture is still missing three hours after its
  // scheduled time, roster scanning becomes the automatic recovery path for a
  // lobby that used an old/wrong ticket. A LIVE series is eligible immediately
  // so game two of a Bo2 does not wait three hours when only one lobby carried
  // the right ticket.
  LEAGUE_FALLBACK_MINUTES_AFTER_KICKOFF: 180,
  // One roster scan is ~10 recentMatches + up to 12 match fetches, so each
  // match is rescanned at most once per interval, ONE match per sync run —
  // that keeps worst-case OpenDota usage inside the free tier on a full
  // league night while every series still lands within minutes.
  MATCH_INTERVAL_SECONDS: 240,
  // Consecutive EMPTY scans double a match's rescan interval (capped at
  // MATCH_INTERVAL << BACKOFF_DOUBLINGS ≈ 4.3h), so a fixture that never
  // yields games — forfeit, no-show, private match data — costs a handful of
  // scans across its whole 48h window instead of one every 4 minutes. Any
  // imported game resets the counter (a live Bo3 keeps rescanning briskly).
  BACKOFF_DOUBLINGS: 6,
  // …but only once the match has had a fair chance to be played. League nights
  // routinely start late, and empty scans from before anyone queued used to
  // buy hours of silence — a 2h-late start had its first result land 1-4h
  // after the games finished. For this long after the window opens, doublings
  // are capped at BACKOFF_GRACE_DOUBLINGS (240s → at most 16 min between
  // scans), so a late night is still picked up promptly.
  BACKOFF_GRACE_MINUTES: 180,
  BACKOFF_GRACE_DOUBLINGS: 2,
  // Global floor between roster scans (Setting claim): N concurrent pollers
  // can otherwise each claim a DIFFERENT due match in the same instant and
  // burst past OpenDota's per-minute cap on league nights.
  SCAN_GAP_SECONDS: 45,
  // The league-id path (one /leagues/{id}/matchIds call) is cheap; its global
  // throttle can be tighter.
  LEAGUE_INTERVAL_SECONDS: 180,
  // Automated league-id runs fetch at most this many unknown game ids per run
  // (a typo'd league id can list thousands) and remember ids that fetched but
  // didn't import so they're never refetched. The admin's manual sync button
  // bypasses both (rosters/standins may have changed since an id was skipped).
  LEAGUE_MAX_FETCHES_PER_RUN: 25,
  LEAGUE_SKIP_MEMORY: 1000,
  // Client ping cadence: fast while matches are in their detection window or
  // an inhouse game is live (so parked dashboards update themselves), slow
  // otherwise (a near-free keepalive that notices a window opening). The
  // watch rate was a minute on Vercel's Hobby plan; on the box a ping is a
  // small read (2026-10-18, docs/DECISIONS.md).
  WATCH_POLL_SECONDS: 30,
  IDLE_POLL_SECONDS: 300,
} as const;

export const LEGACY_SESSION_COOKIE = "ld2l_session";
export const SESSION_COOKIE = deploymentCookieName(LEGACY_SESSION_COOKIE);

// Community — the league's Discord invite.
export const DISCORD_INVITE_URL = LEAGUE_CONFIG.discordInviteUrl;

// Weekly match slot — surfaced before signup so players know the commitment.
// Set public deployment configuration to adjust it league-wide. Seasons can
// override the displayed label independently from this regional default.
export const MATCH_SCHEDULE = LEAGUE_CONFIG.matchSchedule;

// Dota 2 matchmaking region every league game is hosted on. Surfaced on the
// home page so players know where they'll be playing.
export const GAME_SERVER_REGION = LEAGUE_CONFIG.gameServerRegion;

// The league's game mode. The lobby bot creates season and inhouse lobbies
// with `id` (Dota's DOTA_GAMEMODE_CM), and the match page's "How to host" line
// and the bot panel print `name`, so what captains are told can't drift from
// what the bot actually sets.
export const LEAGUE_GAME_MODE = { id: 2, name: "Captains Mode" } as const;

// MMR policy. 4.5K is a SOFT limit, not a hard cap: players above it can still
// sign up, but they're reviewed before the draft (`Season.maxMmr` is that
// per-season soft/review threshold — default `SOFT_MMR_LIMIT`, 0 = no soft
// limit). `HARD_MMR_CEILING` is the one firm line the site actually enforces —
// nobody over it can join — which keeps out 5K+ players and Immortals.
export const SOFT_MMR_LIMIT = 4500 as const;
export const HARD_MMR_CEILING = 5000 as const;
