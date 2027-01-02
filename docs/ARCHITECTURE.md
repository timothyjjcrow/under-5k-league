# GGD2L Architecture

A structural map of the codebase for developers adding features. This document
describes what exists and where; `CLAUDE.md` holds the working rules and
`docs/features/` the per-area notes and the reasons behind them — read those
too, but this one first. Facts here are anchored to source paths; when this
document and the code disagree, the code wins and this file should be fixed.

---

## 1. What this is

GGD2L is an amateur Dota 2 league site: players sign in with Steam,
register for a season, get bought onto teams in a live auction draft, and play
a weekly round-robin into single-elimination playoffs until a champion is
crowned. It is a Next.js 16 App Router app (React 19, TypeScript, Tailwind v4)
over Prisma 5 — SQLite in dev/test, Postgres in production via a build-time
provider swap. The app has **two independent modes**: the **drafted league
season** (when a drafted league is running, it hangs off the at-most-one
`Season` row where `isActive = true`; its `status` walks
`SIGNUPS → DRAFT → REGULAR_SEASON → PLAYOFFS → COMPLETE` and gates which pages
and nav links exist; zero active rows is the real offseason), and **inhouses** — a
season-independent pick-up mode with its own queue, lobby state machine, Elo
ladder, and pinned Discord queue board, coupled to the league only through the shared
identity and opportunistic reuse of the latest trusted `Registration.mmr`; it
has no `seasonId` or league-phase gate. There is no websocket. Interactive
rooms still use HTTP polling; anonymous polls are side-effect-free, while
authenticated polls elect at most one database-backed maintenance winner per
room every two seconds (the inhouse room only when a resolver is due, and it
serves each poll from a per-instance snapshot checked against a room version;
its client long-polls on that version, so the server holds a request until
the room changes).
Sitewide background work runs once per minute through the bearer-authenticated
`GET /api/cron/automation` boundary. Public page traffic observes automation
state but does not serve as its clock.

## 2. The league lifecycle, end to end

**Discord join → account linking.** The league lives in a Discord server; the
site links accounts via OAuth2 (`/api/auth/discord` →
`src/lib/discord-oauth.ts` for PKCE/state, `src/lib/discord-link-service.ts`
for the callback core). Kickoff stores random state, a PKCE verifier, the
initiating site user id, and an optional safe return path in a ten-minute,
one-shot httpOnly v2 cookie. The callback requires exactly one `state` and
`code`, consumes the cookie, and rejects a replacement site session before any
identity can be linked. Linking stores only `User.discordId` + `discordName`
(tokens discarded) and, when a bot is configured, joins the player to the
guild in the same flow (`joinGuild` in `src/lib/discord-roles.ts`). A verified
`discordId` is what makes a player _pingable_ by every notification below; the
`DiscordSetupPrompt` (`src/components/discord-setup.tsx`) nags registered but
unlinked players on the dashboard until they link.

**Steam login.** Steam OpenID 2.0 is the only real login
(`src/app/api/auth/steam/*`, `src/lib/steam.ts`). Success upserts a `User`
keyed on `steamId` (`src/lib/users.ts` — role from the authoritative
`ADMIN_STEAM_IDS` allowlist; production validation requires at least one valid,
unique administrator before deployment, while the atomic
`bootstrapAdminSteamId` Setting claim is local-development fallback only),
best-effort backfills the OpenDota rank medal (`ensureRankTier`), and mints a stateless
jose HS256 JWT session cookie (`src/lib/auth.ts` over `session-token.ts`,
claims `{uid, ep, at}`, 30 days). A session more than a week old is
re-issued by one call a week, keeping uid, epoch and the sign-in time `at`,
and re-issuing stops 180 days after sign-in, so active players stay signed in
through a season: the root layout mounts `<SessionRefresh>` only when
`getSessionRefreshDue` finds the cookie due, and it calls
`POST /api/auth/refresh` (`refreshSessionCookie`, only for a session that
still counts). It replaced the Next proxy `src/proxy.ts` (removed
2026-10-14), a separate, often-cold Vercel function that ran on every
signed-in page load. Production session and one-shot OAuth cookies use browser-enforced
`__Host-` names (Secure, host-only, `Path=/`), preventing a sibling subdomain
from tossing a competing identity/state cookie. The first hardened deployment
therefore intentionally signs out sessions minted under the legacy name.
Production `getSessionUser` re-evaluates the allowlist on every
authenticated request, so removing an administrator revokes the existing
cookie's authority on the next request instead of waiting for another login.
The refresh never authorizes anything: every page, action, and route calls
`getSessionUser`/`requireUser`/`requireAdmin` itself. Revocation is a global
session epoch in the `Setting` table (`src/lib/session-epoch.ts`), bumped by
the admin "revoke all sessions" action. A dev/mock login exists at
`/api/auth/dev`, double-gated on `ALLOW_DEV_LOGIN` and non-production. A
validated, ten-minute httpOnly return cookie carries same-origin
destinations through Steam. A separate 32-byte one-shot browser-state cookie
is pinned into the signed OpenID `return_to`; duplicate/canonical OpenID
assertions and the exact Steam verification response are checked before login.
Every callback exit consumes both cookies, while failures copy only the safe
path onto the retry URL.

**Signup.** Players register on `/me` (`src/app/me/page.tsx` →
`saveRegistration` in `src/app/actions/registration.ts`). Pure gates live in
`src/lib/registration.ts`: `registrationGate` judges the _raw_ claimed MMR
plus the OpenDota medal — the hard ceiling `HARD_MMR_CEILING` and a
Divine-3+/Immortal medal reject outright; `Season.maxMmr` is a **soft review
threshold that blocks nobody** (a recurring documentation trap — see
`docs/features/players-and-registration.md`). Only gate-approved claims are
then clamped to the medal's plausibility window (`clampMmrToRank`,
`src/lib/rank.ts`). Registrations carry
a questionnaire (roles via `src/lib/roles.ts`, favorite heroes, statement,
captain note) surfaced publicly in the pool/profile and again in the draft
room. `type` is `PLAYER` or
`STANDIN`; `status` is `ACTIVE`/`WITHDRAWN` (self-reversible) /`REMOVED`
(admin, sticky). Full-player admissions and captain volunteering close after
SIGNUPS; existing full players may edit through PLAYOFFS, standins may join and
edit through PLAYOFFS, and COMPLETE freezes all season-specific registration
data. New player signups announce to Discord exactly once even when duplicate
first submissions race. The final registration update/create re-reads the
active Season, Draft version, current rank, signup state, and any roster seat
inside a short Serializable transaction; `startDraft` and a late pool write
therefore cannot both commit. A conflict retries once for an idempotent double
submit, then returns reload guidance if the league lifecycle actually moved.
Signups are
**uncapped** — `minTeams` is a goal, not a gate, and `src/lib/capacity.ts` is
display-only math, never a gate.

**Admin review.** The `/admin` Captains card supports MMR corrections
(`setRegistrationMmr`, never clamped), bulk medal refresh (`refreshPlayerData`,
which flags over-ceiling medals via `medalProvesIneligible` but never
auto-removes), `withdrawSignup`/`reinstateSignup`, and `setMaxMmr`. Review
writes re-check the active season and registration state in Serializable
transactions; they cannot reinsert or alter a full player during a live/paused
auction, and completed-season records are read-only.

**Captains and draft creation.** Captaincy is `Team.captainId` +
`TeamMember.isCaptain` (there is no CAPTAIN registration type). Admin actions
`addCaptain`/`removeCaptain`/`transferCaptaincy`/`randomizeDraftOrder`/
`setDraftNight` (`src/app/actions/admin-captains-draft.ts`) and
`setDraftSettings` (`src/app/actions/admin-season.ts`) configure the field.
`src/lib/draft-setup.ts` is the shared capability policy: setup is
open in SIGNUPS or DRAFT only while the Draft row is missing/NOT_STARTED;
captain handover is allowed after the auction but never live/paused or in a
completed season. Every setup action carries the active-season id rendered by
the form and re-reads the phase, Draft row, registrations, teams, and relevant
orders/roster state inside a Serializable transaction. Handover compare-and-
sets `Team.captainId`, then normalizes the denormalized member flags to exactly
one captain. Designation/handover notify the new captain through Discord when
possible; admin retimes invalidate readiness by revision and explicitly ask
players to reconfirm (a ready-check reschedule carries each player's answer
over as their check-in), while schedule clearing is also announced.

`startDraft` claims the Draft row and moves the season to DRAFT in the same
snapshot used to verify unique order, exactly one active PLAYER captain per
team, a nonempty unrostered player pool, and captain-only pre-auction teams. It
then seeds per-team budgets via `mmrWeightedBudgets` (`src/lib/draft.ts` —
linear interpolation across captain MMRs, scaled by the actual gap, floored so
every team can fill a roster). Before Start, `src/lib/draft-budgets.ts` applies
that same projection to the waiting room and public team pages and labels it
projected; after Start, stored remaining `Team.budget` is authoritative.
Draft-time acknowledgement remains advisory, but it is available throughout
the whole setup capability, including DRAFT/NOT_STARTED.

**Live auction draft.** Pure auction math in `src/lib/draft.ts`
(`maxBid` reserve rule, `canNominate`/`canBid`, the `nextNominatorIndex`
rotation, not a snake); the
transactional engine in `src/lib/draft-service.ts` (`nominatePlayer`,
`placeBid`, `resolveExpiredNomination`, `resolveStalledNomination`,
`getDraftState`, now the resolvers plus `loadDraftRoomRows` and the pure
`buildDraftState`). Every state response is built from one Serializable snapshot containing
the season id/phase, mutable optimistic version token (`draftVersion`, derived
from `Draft.updatedAt`), lot expectation (`nominatedUserId`), bounded
bids/sales, rosters, budgets, and the
viewer's roster membership. Mutations carry those exact expectations through
the parsers in `src/lib/draft-http.ts`; stale tabs, replayed requests, a
replaced season, or a recovered lot fail closed instead of applying to the new
state.

Clocks (the season's `draft*Seconds`, by default 30s bid, 5s uncontested and
90s nomination; `draftClocks` in `src/lib/draft.ts`, set with the draft
settings until Start) are server-authoritative and resolve **lazily**: `getDraftState` runs both
resolvers before every read and the action routes
(`/api/draft/bid|nominate|admin-nominate`) funnel through it; the room's
`/api/draft/tick` long-polls on a draft room version and answers from one
shared copy of the rows per process (`src/lib/draft-room-state.ts`), settling
a clock only when the copy shows one run out, under the 2s claim. The
authenticated maintenance worker also calls the two resolvers after a cheap
due-clock preflight. A visible site tab discovers activity from the read-only
`GET /api/sync` snapshot on its up-to-300s idle poll, then stays on the 30s
watch cadence while an auction clock remains live; those browser reads refresh
the UI but never advance the clock themselves.
The client is `src/components/draft-room.tsx`, a long-poll loop (a 2s/5s ladder
as its fallback) whose cadence,
sequence ordering, expiry observation, outbid latch, feed recovery, and title
flags are extracted into tested pure modules (`src/lib/room-poll.ts`,
`room-sequence.ts`, `draft-feed.ts`, `draft.ts`). Player scouting (the lot
card and the pool's cards, `draft-player-card.tsx` over `draft-scout.ts`)
reaches it from the `/draft` page render (`draft-scout-service.ts`, a 60s
per-season memo), never the poll. A lost response is presented
as indeterminate until an authoritative refresh; session expiry, stale season,
initial failure, delayed sync, paused, waiting, completed, and short-roster
completion each have distinct UI states.

The room directly offers `pauseDraft`/`resumeDraft`, `voidCurrentLot` (paused
active lot only), and `undoLastSale` (reverts the newest `price > 0` purchase,
only while it is the sale the confirm named: `expectedSaleMembershipId`),
plus a link to `/admin` for typed-confirmation Abort. Abort is one Serializable
pre-season reset: it preserves registrations, teams, authoritative
`Team.captainId` captains, draft settings/night/readiness; removes every other
roster row plus bids and unplayed downstream schedule/fantasy/reminder data;
normalizes retained captain price/flag and refunds every roster price; returns
the season to SIGNUPS; and refuses any started or game-bearing match. Every
admin correction is logged and announced best-effort; sales, completion, and
the recap (`src/lib/draft-recap.ts`) announce to Discord too.

**Team formation and roster moves.** Auction purchases become `TeamMember`
rows with a `price`. Post-draft rosters are maintained by `signFreeAgent`
(adds a registered unrostered player at $0), `releasePlayer` (frees the seat,
refunds the price, cancels unstarted standin cover — three effects in one
transaction), and `promoteStandinToPlayer` (the mid-season refill path,
guarded by `promoteGateError`). Promotion is available in DRAFT before Start
and after auction completion, and during REGULAR_SEASON/PLAYOFFS; it is blocked
during a live/paused auction and after COMPLETE (during SIGNUPS the player can
switch type directly). Signing and release require the auction to be COMPLETE
when the season is in DRAFT, stay available through REGULAR_SEASON and
PLAYOFFS, and are never available in SIGNUPS, a live/unstarted auction, or
COMPLETE. `withdrawTeam`/`reinstateTeam` are REGULAR_SEASON-only rulings: the
former preserves rosters and played history while forfeiting remaining regular
fixtures, and the latter restores eligibility without silently reopening those
forfeits. Every path re-reads lifecycle and row authority in its Serializable
write so it cannot race Start/Abort, phase changes, standin cover, or another
roster command.

**Schedule generation.** `generateSchedule`
(`src/app/actions/admin-schedule-results.ts`, over `replaceRegularSchedule`,
shared with `swapGroupTeams`) builds the layout the season builder posted
(saved to `Season.formatConfig` with the fixtures), else the stored one, else
Recommended for the team count (`plannedSeasonFormat`,
`src/lib/season-format.ts`; the builder's rules are `src/lib/season-builder.ts`
and its save is `saveSeasonFormat`; readers print the format a season plays
through `resolveSeasonFormat`, which is the same except for a table of ten or
more generated before groups. Recommended is one table up to nine teams,
played twice up to four, and two groups from ten; groups are drawn by roster
MMR and stored on `Team.groupKey`), runs the pure circle-method round robin per group
(`regularSeasonFixtures` over `roundRobin` in `src/lib/schedule.ts`,
home/away fairness, rotating BYE, mirrored second leg for small tables) and
stamps kickoffs as pure arithmetic off `Season.firstMatchNight`
(`roundNight`: week N = first + (N−1)×7d on the league's clock, skipping each
break in `Season.breakDates`, a league night with no games). The week after the last
regular week is reserved for tiebreakers; round one plays the week after it
(`firstPlayoffWeek`). Breaks are added and removed by
`changeSeasonBreak` (`src/lib/season-break-service.ts`, pure rules in
`src/lib/season-breaks.ts`, the post in `src/lib/season-break-announcement.ts`),
which moves the fixtures of every later round in one Serializable
transaction. The rendered active-season
id is a required mutation claim. Active season, lifecycle/Draft, teams,
withdrawal flags, played rows, attached games, and replacement collateral are
read in the same Serializable transaction that deletes/recreates fixtures and
their reminder markers. Generation refuses stale authority, withdrawn teams,
landed results, fewer than two teams, and a missing first match night (an
untimed fixture gets no check-in, reminder, auto-import or pick'em lock). Replacement counts its dependent
RSVP/prediction/standin/proposal rows, and displaced standins are told after
commit. During SIGNUPS/DRAFT, `src/lib/league-lifecycle.ts` requires a
completed auction before schedule or fantasy work opens;
live/paused/not-started DRAFT remains locked even if a stale/direct action
reaches the server. Later playing phases intentionally tolerate a missing
legacy Draft row. Result imports require REGULAR_SEASON or PLAYOFFS inside
their write transaction, which makes them race safely with Abort.
`DRAFT → REGULAR_SEASON` has **no automatic writer** — the auction finishing
does not advance the phase; the admin uses the positive-policy
`setSeasonPhase` handoff, which refuses until fixtures exist. That control is not a generic state editor: it
permits safe adjacent moves and narrowly proven recovery shapes, while Start/
Abort draft, Start/Return playoffs, and crowning own transitions that also
change dependent data. `/api/calendar` serves every timed active-season fixture
(including completed rows) as an RFC 5545 feed (`src/lib/ics.ts`), with
persisted `Match.createdAt` DTSTAMP values and strict active-team filters.

**The regular-season loop.** Each week:

- _Check-ins_: `MatchAvailability` RSVPs via the shared `<CheckinBanner>`
  (`src/components/checkin-banner.tsx` → `setAvailability` in
  `src/app/actions/availability.ts`). `matchCheckinOpen` requires an active
  post-auction lifecycle, `SCHEDULED`, a real kickoff, and no more than the
  48-hour result-sync tail after kickoff; the action re-reads that gate and the
  standin-adjusted roster inside its Serializable write. Pure aggregation in
  `src/lib/availability.ts` (`matchNightRoster`/`teamAvailability`) shared by
  the dashboard, `/schedule`, and the Discord week reminder. A new OUT pings
  the affected captain (throttled via a Setting claim). Replaced seats cannot
  RSVP; the actual standin can.
- _Standins_: guards in `src/lib/standin-service.ts` (Serializable
  transactions forming a deliberate write-skew triad with the withdraw and
  sign-free-agent paths), the pure same-night conflict and MMR rules in
  `src/lib/standin.ts`, and in `src/lib/standin-series.ts` whether a booked
  standin played a recorded game of the series (only those stay locked
  mid-series). Captains self-serve on `/standins`, the one place
  standins are coordinated (`src/app/standins/`, actions in
  `src/app/actions/standins.ts`; every other page and post links the game
  there); admins get the any-team override on /admin and in the match
  page's Admin tools. Assign and remove both Discord-mention the standin; a
  booked standin's own "Can't make it" before the night gives the seat back
  (`releaseOwnStandinBooking`, `availability-service.ts`). Past the 100-MMR allowance a
  captain's booking is a `StandinRequest` the other captain answers;
  `cancelPendingStandinRequests` closes the ones a roster or schedule change
  makes impossible. Standins find games on `/standins`: a side with an
  uncovered seat lists itself, a standin's "I can play" is a `StandinOffer`
  (`src/lib/standin-offer.ts`, `standin-offer-service.ts`), and the captain
  books from that list with the same guarded booking. Free-agent signings follow the same allowance against the
  player they replace (`src/lib/free-agent-rule.ts`,
  `src/lib/free-agent-rule-service.ts`).
- _Reschedules_: a ready check. `src/lib/reschedule-service.ts` (one PENDING
  proposal per match offering up to three times; current captain/season/Draft/
  match authority is re-read; every answer, captain lock and accept that moves
  the match goes through `retimeToOption`, which compare-and-sets the kickoff,
  replaces RSVPs with the ready-check answers, and releases exact reminder
  clusters in one Serializable transaction), pure rules in
  `reschedule-ready-check.ts`, per-viewer reads in
  `reschedule-ready-check-service.ts`, thin actions in
  `src/app/actions/reschedule.ts`. Decline/withdraw remain cleanup-safe after a
  later phase lock. Admin `setWeekNight` uses the modal canonical kickoff for
  cascade delta; `setWeekNight` and `setMatchTime` only retime `SCHEDULED`
  rows, preserve no-ops, and atomically clear affected RSVPs, pending proposals,
  auto-sync claims, and reminder clusters.
- _Week reminder_: `src/lib/reminder-service.ts`, invoked by the authenticated
  maintenance pass, mentions exactly the players who haven't RSVP'd. Each
  exact `(season, week, kickoff)` cluster has its own claim, so a split week can
  announce both nights; exact-or-colon-delimited cleanup prevents week 1 from
  colliding with week 10.
- _Result import_: the single write funnel is `importGameForMatch`
  (`src/lib/match-import.ts`) — OpenDota fetch (`src/lib/dota.ts`), pure
  `classifyGame` roster classification, then one Serializable command that
  rechecks active season/phase/captain authority and writes the `Game`, the
  pure `deriveSeriesProjection` result onto `Match`, auto-sync backoff reset,
  and the `resultChangedAt` freshness cursor. Entry points: captain self-serve
  (`src/lib/match-report-service.ts` → `src/app/actions/match-report.ts`),
  admin import/auto-detect/`recordResult`/`removeGame`/`reopenMatch`, the
  Valve league feed (`syncLeagueGames` when `Season.dotaLeagueId` is set), and
  the automatic sync below. `Game` rows are authoritative; admin played scores
  cannot overwrite them, while an explicit ruling may add but cannot erase
  imported wins. Discord, playoff advancement, and weekly honors run as
  idempotent post-commit effects; the heartbeat retries bracket advancement.
  All result writes are locked outside their matching active league phase.
- _Automatic sync_: see §7. Results flow in with no button press.
- _Standings and stats_: everything is derived at read time.
  `computeStandings` (`src/lib/standings.ts`, 3/1/0 points, tiebreak chain
  ending in head-to-head mini-tables) is the regular points table. The shared
  `projectPlayoffField` projection computes that complete table first (one per
  group in a group season, each from its own results) and only then removes
  withdrawn teams from eligibility, preserving every survivor's played/ruled
  results while producing the cut, one-indexed seed map (A1, B1, A2… across
  groups), and first-round pairings used by every page and the write service. Unresolved
  qualification/seeding ties require a tiebreaker week (BO1 single-elimination
  brackets, at most three games per team; ties published before 20 September
  2026 keep their BO3 / BO1 double-elimination rules): `TIEBREAKER`
  fixtures settle only the tied group's order without changing regular points.
  The projection applies those results, and the seeding transaction refuses
  unresolved or stale ties. See [Playoff tiebreakers](TIEBREAKER-WEEK.md) for
  the competition rules and admin recovery workflow. The playoff
  scenario engine (`src/lib/scenarios.ts` + `src/lib/stakes.ts`) enumerates
  equal-weight result combinations for clinch and “win and in” guidance; the
  UI explicitly does not present those combinations as predictive odds. The
  engagement layer (§ fantasy/pick'em/leaders/meta/records) uses the shared 60s
  `"games"`-tagged scans in `src/lib/cached-queries.ts`. All aggregate consumers
  pass `Game.players` through `decodeGamePlayers` and
  `trustedGamePlayers`: only a complete ten-line, five-per-side box with unique
  heroes and no duplicate among supplied account/user ids enters public totals.
  Detail/repair surfaces may inspect
  individually valid lines, but partial evidence never becomes a leaderboard,
  record, Fantasy score, award, profile career, or scouting result. Server
  Actions invalidate with `updateTag` for immediate read-after-write; Route
  Handlers use `revalidateTag(..., { expire: 0 })`.
- _Fantasy_: `/fantasy` opens when `postAuctionWorkOpen` confirms the auction
  is complete, including the DRAFT handoff before an administrator advances
  the season. Any signed-in community member can save five drafted players
  under the computed MMR cap. `fantasyPrices` replaces a missing rating with
  the rounded known-pool average; a wholly unrated pool is explicitly
  uncapped. Exact competing fives and ownership stay private while entry is
  open. The first imported `Game` stamps `Season.fantasyLockedAt` in the same
  Serializable transaction; correction preserves or backfills that one-way
  information lock, while a true pre-result Draft Abort clears it with the
  discarded fantasy rosters. The action carries `expectedSeasonId`, rechecks
  lifecycle, lock, roster membership, prices, and picks in its write
  transaction, then takes PostgreSQL shared Season/Draft locks. Managers can
  save concurrently, while import, phase, and archive writers remain
  exclusive; transient serialization conflicts retry from a fresh snapshot.
  COMPLETE and `?season=` archive views show read-only standings and roster
  breakdowns. After the lock the page is the standings and player scores:
  only a manager's own five gets a lineup section, and the subtitle tells
  everyone else why they cannot pick. The picker opens the pool most
  expensive first and keeps count, salary and the one Save button in a bar
  that sticks above the phone tab bar (`src/lib/fantasy-picker.ts`). The
  scoring card explains that fantasy scores impact points.
- _Pick'em_: `/pickem` uses the same post-auction lifecycle boundary. Each
  prediction locks at scheduled kickoff or as soon as the fixture is LIVE or
  COMPLETED. `savePrediction` re-reads the active Season, optional Draft,
  matchup, eligible sides, status, and deadline in the Serializable command
  that performs the upsert. Shared PostgreSQL Season/Draft/Match locks keep a
  deadline rush concurrent while excluding phase, archive, reschedule, and
  result writers; SQLite uses guarded no-op claims and both providers retry
  transient conflicts. The page exhaustively partitions open, locked, graded,
  and void fixtures, orders open groups by the next real deadline, hides the
  community split before lock, and preserves the viewer's locked or void pick.
  A deadline refresh moves the whole card into its authoritative locked state.
  COMPLETE and archive views are structurally read-only.
- _Scrims_: `/scrims` is casual practice outside every league table. A
  captain posts an OPEN time; another captain claims it in one click from the
  list or the scrim's own page (`scrimJoinCheck` explains a refusal there),
  which books it and withdraws both teams' other open times within four
  hours. The booked page's Lobby setup card says how to host so the games
  record: the poster hosts, the lobby's name and a password only the two
  teams see, and the season's league ticket. A game hosted with the ticket
  records by itself from the league feed (`recordScrimGamesFromFeed`, for 8
  hours after the start); otherwise by match ID or a search of the players'
  matches (`scrim-result-service.ts`). Either captain or an admin can end a
  LIVE series at its current score through one guarded claim that re-asserts
  status and score. A booking with no games 36 hours after kickoff is listed
  as "Not played" (display only, so a late game can still be added). Posts,
  claims and cancels ping only the captains who must act. The team page,
  My Team and Home point a team's players at their scrims. League
  fixtures win: a playoff round build cancels booked scrims within four hours
  of its night and reports LIVE ones, and every schedule refusal names the
  scrim that caused it.

**Playoffs.** `startPlayoffs` calls `createPlayoffBracket`
(`src/lib/playoff-service.ts`). The rendered Start, Reset, and Return-to-regular
controls carry an explicit intent, expected phase, and content-addressed
`playoffSetupRevision` over every season/team/match/game input that can alter
seeding or teardown, including postseason availability, cover, prediction, and
reschedule rows that a Match cascade would delete. The Serializable command
recomputes that revision and the canonical `projectPlayoffField` before
writing, so a replayed form or a late result, withdrawal, import, phase/config
change, participant action, or prior bracket change is refused rather than
silently deleting or replacing newer state. Start and Reset share
`removePostseason`, which merge-archives deleted Dota ids, releases
round/result/champion/reminder markers, returns standin stand-down receipts,
then seeds the projected field into `R{round}M{match}` slots and advances the
freshness cursor. The after-snapshot/before-delete seam has a real-Postgres
race proof: a late child write either fails or survives an aborted teardown;
it is never silently cascade-deleted. `returnToRegularSeason` is the only
supported backward path once a bracket exists; it runs the same teardown and
clears the champion in the same transaction as
`PLAYOFFS|COMPLETE → REGULAR_SEASON`, then attempts the bracket-void and
stand-down notices. Failed sends are surfaced to the administrator for manual
follow-up, but are not durably retried.

`advancePlayoffBracket` runs after every playoff result and on every result-sync
heartbeat. It builds the next round behind an atomic `playoffRoundBuilt:`
Setting claim and rereads the source winners plus current playoff/final series
lengths and first-match night inside the transaction. Crowning rereads the
exact sole latest completed final and its still-valid winner in the same
Serializable snapshot as the guarded `PLAYOFFS → COMPLETE` write, clears no
history, and advances `resultChangedAt`; only the claim winner sends
`championMessage`. Reconciliation reports a committed round/crown as an
`updated` sync response. The root layout supplies `<ResultSyncPing>` with the
cursor captured during that server render, so both the winning request and a
losing first heartbeat detect any post-render change. Generic phase controls
cannot manufacture Complete, enter Playoffs without a seeded bracket, or
retract a crowned/bracket-backed season.

**Champion → archive → Hall of Fame.** `COMPLETE` is derived only from a
decided authoritative grand final. `resolveChampionPresentation`
(`src/lib/champion-presentation.ts`) is the shared public boundary: when saved
postseason rows exist it requires one latest completed FINAL whose participant
and winner match the stored id; champion-only legacy archives remain trusted.
Dashboard, schedule, teams, match detail, season page, player careers, Hall
of Fame, feature metrics, bracket trophies, and Discord champion sends all use
that proof. A hand-entered final can be reopened and an imported final game can
be removed through dedicated correction commands even when the stored title
incorrectly names the losing finalist: both atomically clear the
champion/announcement marker, return to PLAYOFFS, preserve earlier rounds, and
recrown if the recomputed series is still decided. Earlier rounds are locked by
the shared `hasLaterBracketRound` rule. A finished season's page
(`/seasons/[id]`) keeps the champion, bracket, and completed series even when
there are zero imported Dota games; only its player-stat awards become
unavailable. `/recap` only redirects there (`src/app/recap/route.ts`,
`recapDestination`), so old links and Discord champion posts keep working. `/seasons` and `/seasons/[id]` recompute
archived standings and brackets from stored rows; `/hall-of-fame` rolls up
cross-season careers (`src/lib/hall-of-fame.ts`, career impact points,
all-time oracle). `/seasons` also hosts a non-restorable JSON audit archive
(`/api/admin/season-export`) and `deleteSeason` behind the strongest confirm
tier plus a recent full-database backup receipt in production.

**Completion, archive, and offseason.** Offseason is represented by **zero**
active Season rows; archived seasons retain their exact phase and data. A
normal handoff first passes `completedSeasonArchiveReadiness`
(`src/lib/season.ts`): COMPLETE, an authoritative same-season champion, and a
stored final that agrees whenever postseason rows exist. From there an admin
can either `archiveCompletedSeason` and deliberately stop in offseason, or
`createSeason` can close that same completed season and open the next SIGNUPS
season in one Serializable transaction. `createSeason` cannot conceal an
unfinished league cancellation.

`archiveIncompleteSeasonAction` (`src/app/actions/admin-season.ts`) is the separate,
explicit and reversible cancellation path. It deactivates the claimed
unfinished Season without deleting or changing its phase; in the same
transaction it parks an IN_PROGRESS/PAUSED auction, clears only its clocks,
and preserves its lot, bids, turn, budgets, and rosters. Deadline resolvers and
playoff advancement independently require an active season, so stale pollers
cannot sell a lot, build a round, or crown a champion after cancellation.

Opening a season from offseason is either `createSeason` with no active id or
the offseason-only `reactivateSeason` (`src/lib/season.ts`). Reactivation
compare-and-sets the archived target's rendered `updatedAt`, restores its exact
phase, and parks legacy live auction clocks before activation; it never
silently archives a different active season. The season-scoped public pages
(Leaders, Hero meta, Pick'em, Fantasy) resolve `?season=` or the active season
through `resolveSeasonScope` (`src/lib/season-scope.ts`); in offseason they
open the most recent season (side games read-only) rather than an empty
screen, and one season switcher appears only when two or more seasons have
that page's data. Every season-settings form also
claims the rendered active id and revision. These lifecycle commands run at
Serializable isolation because "at most one active season" has no database
constraint. `resultChangedAt` invalidates dependent reads after each committed
transition. When the next season opens, `/me` prefills signup from the player's
most recent prior registration ("Welcome back" hint).

The public dashboard, Players, and Teams have dedicated no-active-season
states with links into history rather than dead ends. `/seasons` keeps export,
reactivation, and permanent deletion separate: audit-archive format v2 captures
a transaction-consistent, relation-closed JSON snapshot with a SHA-256 digest
and explicit `restorable: false` warning. It has no importer and is not a
database backup. Delete requires the exact season name and rendered revision;
in production it also requires a signed, same-database full-backup receipt less
than 24 hours old. It removes the season's relationless operational Settings as
well as relational data.

## 3. The inhouse lifecycle

State machine on `InhouseLobby.status`: `READY_CHECK → CAPTAIN_VOTE →
DRAFTING → READY → IN_PROGRESS → (AWAITING_RESULT →) COMPLETED | CANCELLED`,
with up to `INHOUSE.MAX_LIVE_GAMES` (2) live lobbies at once, one per game
slot (`InhouseLobby.slot`). "Game over" (`finishGame`) moves a game being
played to AWAITING_RESULT, which is not live: its slot and its ten are free
while the result scan keeps looking for it. A player's press on a game the
lobby bot launched asks Dota first (the bot's `check`), and the room asks
again while Dota has no result yet. Pure rules in `src/lib/inhouse.ts`, the engine in
`src/lib/inhouse-service.ts` (queue, all phases, results, admin recovery,
the room's shared reads `loadInhouseRoomRows`, the pure viewer payload builder
`buildInhouseState`, and `getInhouseState`, which runs the maintenance chain
and then both), the room poll in `src/lib/inhouse-room-state.ts`
(`pollInhouseState`, over the pure due check `inhouse-room-due.ts`, the
per-instance snapshot `inhouse-room-cache.ts` and the version token
`inhouse-room-version.ts`), the client in
`src/components/inhouse-room.tsx` (poll loop and actions) with one file per
stage under `src/components/inhouse/`, one dispatch endpoint `POST /api/inhouse`.
Each result is graded as it lands: `gradeInhouseResult`
(`src/lib/inhouse-grade-service.ts`) over the pure `src/lib/player-grades.ts`
stamps every box-score line's grade, the MVP and the highlights;
`src/lib/inhouse-grade-view.ts` and `src/components/inhouse-grade.tsx` show
them. A game graded before OpenDota parsed its replay books a re-grade
(`src/lib/inhouse-regrade.ts`); the worker's `regradeDueInhouseGame`
(`src/lib/inhouse-regrade-service.ts`) grades it again once the replay is in
and edits the game's Discord result post in place.
The mode remains available through signup, draft, season play, playoffs,
completion, and the real no-active-season offseason.

1. **Queue** — `joinQueue` (MMR trust chain: the live MMR an admin set
   (`User.inhouseMmr`, set on `/admin/inhouse` (Inhouse players)) > league registration >
   clamped typed value > last lobby snapshot; the MMR cap, `inhouse-mmr-cap.ts`,
   refuses a Divine 3+ medal or an MMR over `HARD_MMR_CEILING`) into the
   userId-unique `InhouseQueueEntry`. Presence is heartbeat-based (`lastSeenAt`, refreshed
   by the player's own polls); stale entries dim to "away" and are pruned.
   Outsiders may queue for the next game while a lobby is active; nobody in
   a live lobby can queue (a game marked over is not live). An admin can
   take one player out (`removeFromQueue`), or ban them from both inhouse
   queues for a length or for good (`banInhousePlayer`,
   `inhouse-ban-service.ts`). A queue crossing
   7 present players fires a throttled Discord ping. Positions (1 to 5) are
   `User.inhouseRoles`, read with the room's rows, with the latest signup's
   `Registration.roles` standing in until a player picks.
2. **Formation** — `maybeFormLobby` fills free game slots: each formation
   (Serializable, one slot) takes the lowest free slot and 10 present players
   in exact `[joinedAt, userId]` order, snapshots `joinedAt` as each player's
   immutable `queuedAt` plus their W/L record, and Discord-mentions all ten by
   `<@discordId>` ("Game 2" when another game is live). The partial unique
   `InhouseLobby_live_slot_idx` holds one live lobby per slot. The state
   payload uses the same total queue order.
3. **Ready check** — 90s; all ten must `acceptMatch` (claim guarded on both
   `acceptedAt: null` and the lobby still being in READY_CHECK). Decline or
   expiry fails the check. A decline drops the decliner, keeps accepters at the
   front, and backdates still-pending players so they must reconfirm; expiry
   keeps accepters and drops no-shows. Requeued players sort by
   `[queuedAt, userId]` and restore that exact timestamp to queue `joinedAt`, so
   overflow players cannot steal their promised positions.
4. **Captain vote** — 25s; the ten vote how captains are chosen
   (`VOTE`/`MMR`/`RECORD`, tallied by pure `tallyMethod`/`orderCaptains` —
   the same functions the room uses for its previews). Ballots atomically
   reassert both phase and `voteEndsAt > now`; tied rankings use the real
   snapshotted queue order.
5. **Snake draft** — 60s per pick, order `F O O F F O O F` via `nextPickTeam`;
   `applyPick` is the most heavily guarded transition in the repo (turn claim,
   player claim, advance claim, `PickRaceError` thrown past the first write).
   Captains act normally; timed auto-pick and the displayed pool both rank MMR
   descending, then exact `[queuedAt, userId]`. An admin has an explicitly
   labelled recovery pick without receiving captain-only title/chime attention.
6. **Game setup** — READY/IN_PROGRESS render the game's hand-hosted lobby
   name (`GGD2L Inhouse`, `GGD2L Inhouse 2` for game 2), `ggd2l` password,
   required `Under 5K In-House League` ticket, and the game's team voice
   channels. Player-account matching remains authoritative; the ticket
   is what makes the private game available to OpenDota for that scan.
   When the lobby bot answers, its panel (`DotaLobbyControls` over
   `POST /api/dota-lobby`) is the path instead and the by-hand steps fold
   under "Set up by hand": a captain creates the bot's lobby, the bot
   invites the ten in Dota once it is ready, and the panel shows who is in
   the lobby, with the name and password as the fallback
   ([DOTA-LOBBY-BOT.md](DOTA-LOBBY-BOT.md#lobby-invites)).
7. **Result detection and publication** — OpenDota only, no manual winner:
   background scan
   (`maybeAutoDetectResult`), the detect button, or a pasted match id all
   converge on `buildResult` (league `classifyGame` reuse; emits `teamFixes`
   when players sat on the opposite side they were drafted to — the played game
   is the truth). A game marked over only takes a match that started before
   its players' next game formed (past its ready check), since its ten may be
   playing it; it is given up on 6 hours after the press (`finishedAt`). `applyResult` first
   commits the guarded `READY | IN_PROGRESS | AWAITING_RESULT → COMPLETED`
   claim plus side fixes, immutable `completedAt` and the exact durable RESULT
   payload in one transaction, computes Elo through that game
   (`inhouseEloDeltasFor`), then claims that exact completed match again to
   store `eloDeltas`. A leased outbox worker sends only after
   commit and outside every transaction. A racing void cancels the RESULT only
   while it is still PENDING; if it is already SENDING or SENT, the durable
   sequence-2 correction waits behind or follows it. `updatedAt` is not result
   chronology; it remains mutable operational state.
8. **Corrections** — every successful admin cancel is audited; every
   successful void is audited and posts a correction.
9. **Ladders and history** — Elo is derive-don't-store
    (`summarizeInhouse`, K=32, recomputed from all COMPLETED lobbies on ladder
    and stat reads); the live room reads the stored per-game delta. `/inhouse`
    shows the Elo ladder. `/inhouse/history` includes
    every completed lobby, 100 per page, displays
    `matchStartTime ?? startedAt ?? createdAt`, and gives admins an exact-row
    void. Cancelled/voided lobbies are excluded. The shared site/Discord
    proof-of-life loader chooses the newest formed completed lobby by
    `[createdAt desc, id desc]` and reports played start plus duration, falling
    back to `completedAt`; it never uses the mutable `updatedAt`.
10. **The board** — a single pinned, self-editing Discord message
    (`src/lib/inhouse-board.ts` render / `inhouse-board-service.ts` service)
    showing the live queue; digest-gated so a motionless queue costs zero
    Discord requests. A pre-POST compare-and-swap reservation prevents duplicate
    boards. Its 30s lease distinguishes an active post from an interrupted,
    possibly orphaned one; stale reservations are never auto-reposted and get
    an explicit admin clear/review path. A null POST response or response with
    no usable message id immediately converts the retained reservation to the
    stuck state, blocking every repost until an admin checks Discord and clears
    it. Repainted from both resolver chains.

Lazy resolution mirrors the draft. `getInhouseState`'s maintenance pass runs
heartbeat → abandoned-lobby sweep → formation → ready check → captain vote →
stalled pick → (auto-detect) → publish → reads → board repaint; the tenth join
also attempts formation synchronously. A room poll runs that pass only when the
pure `inhouseRoomDue` finds a resolver with work and the poll wins the 2s
`inhouseRoomMaintenanceAt` claim; otherwise it writes the viewer's heartbeat
only when one is due, checks the board when what it shows moved, and builds
the reply from this instance's snapshot of the room's rows. The snapshot
serves only while the `inhouseRoomVersion` Setting it was labelled with
(read before the rows) is unchanged, and every writer the room shows publishes
a new version after its commit and before any Discord or OpenDota call
([inhouse](features/inhouse.md#scope-and-where-it-runs)). The authenticated
maintenance worker runs the equivalent chain sitewide so an unwatched lobby
still resolves. Inhouse result and void Discord messages use the durable
`InhouseAnnouncement` outbox: the exact payload commits with the state change,
then a leased/tokened worker sends outside the transaction and retries with
backoff even when the room is idle. The webhook API has no idempotency key, so
delivery is at-least-once across a crash after Discord accepts a message but
before `sentAt` commits. Routine queue/cancel notifications remain best-effort.

**The 1v1 mid duels** ([inhouse-duels](features/inhouse-duels.md)) ride the
same page, room and route on their own tables (`InhouseDuelQueueEntry`,
`InhouseDuel`): pure rules in `src/lib/inhouse-duel.ts`, the engine in
`inhouse-duel-service.ts`, the room's rows in `inhouse-duel-room.ts` (an
additive `duel` block in the room's reply), the bot side in
`inhouse-duel-bot.ts`, and `duel*` actions on `POST /api/inhouse`. Join pairs
at once (ACCEPTING), both players' accepts make it READY and ask the bot for
the lobby, the bot's reads move a duel to PLAYING and AWAITING_RESULT,
and OpenDota's match closes it COMPLETED (or a clock, a call-off or an admin
CANCELLED). Their clocks (the accept's too), the bot's reads and the result scan are
worker-only (`syncInhouseDuels` after the 5v5 half of `syncInhouse`); the
1v1 Elo is derived from completed duels, like the 5v5 ladder.

## 4. Architecture: the layering rules

**Five layers, with naming conventions that tell you where you are:**

| Layer                       | Convention                                                                                                                                                   | Examples                                                                                                                                |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| Pure logic (no DB, no IO)   | `src/lib/<name>.ts` + sibling `<name>.test.ts`                                                                                                               | `draft.ts`, `standings.ts`, `schedule.ts`, `inhouse.ts`, `rank.ts`, `scenarios.ts`                                                    |
| DB services (transactional) | `src/lib/<name>-service.ts`, covered by `test/integration/*.itest.ts`                                                                                        | `draft-service.ts`, `inhouse-service.ts`, `playoff-service.ts`, `standin-service.ts`, `reschedule-service.ts`, `result-sync-service.ts` |
| Thin mutations              | `src/app/actions/*.ts` (server actions: auth + parse + delegate + toast + Discord send + revalidate) and `src/app/api/*` route handlers for the polled rooms | `actions/admin-*.ts`, `actions/registration.ts`, `api/draft/*`, `api/inhouse`                                                           |
| Server pages                | `src/app/**/page.tsx` — query Prisma directly (no read API), run pure libs, serialize plain props                                                            | `page.tsx` (dashboard), `schedule/page.tsx`                                                                                             |
| Client leaves               | `src/components/*.tsx` `"use client"` — polling rooms, forms, clocks, toasts                                                                                 | `draft-room.tsx`, `inhouse-room.tsx`, `action-form.tsx`, `local-time.tsx`                                                               |

Rules that follow from the layering:

- **Big pages keep a thin route file.** The dashboard's `page.tsx` loads the
  data and picks the phase; its hero and per-phase views live in
  `src/components/home/`. `/matches/[id]` reads the match once in `load.ts`
  (roster, draft and check-in reads are request-cached) and renders one card
  file per section beside `page.tsx`. Admin server actions are split by job
  (`actions/admin-*.ts`, shared helpers in the non-`"use server"`
  `admin-shared.ts`). Source guards read these through `homePageSource()` and
  `folderSourceFiles` (`test/support/source-files.ts`).
- **Prefer adding logic to a pure lib with a test beside it.** Services should
  be thin transactions over pure decisions; the room components have had every
  behavioral rule extracted into pure modules precisely because there is no
  jsdom (`vitest.config.mts` is `environment: "node"`).
- **One authenticated worker, public observation only.** `getDraftState` and
  `getInhouseState` retain guarded resolvers so a fleet-throttled authenticated
  room poll can respond immediately without multiplying writes or provider
  calls across every tab; the inhouse and draft polls run them only when
  their snapshot shows one due. Anonymous room snapshots never run them. Sitewide
  work is different: the private Cloudflare Worker in
  `ops/cloudflare-automation-worker` owns the repository's only one-minute Cron
  Trigger and calls `GET /api/cron/automation` with `Authorization: Bearer
  <CRON_SECRET>`. Nothing on the box (no systemd timer or in-process cron)
  calls that route, so there is never a second clock.
  `runAutomation` elects one runner across all instances with a tokened,
  database-global 90-second lease, fences finalization with the same token,
  and gives `runResultSync` a 45-second deadline/abort budget. The persisted
  `AutomationRunState` records safe status, cadence, duration, source, failure
  streak, and bounded machine-code summary. Browser `<ResultSyncPing>` calls
  **read-only GET** `/api/sync` to learn `watch` and the result cursor; there is
  no POST handler and no page-render notification component. Thus visitors can
  refresh after committed changes without importing results, advancing a
  phase, calling OpenDota/Discord, or multiplying worker executions.
- **Concurrency doctrine** (two sentences; the full treatment with worked
  examples is CLAUDE.md's "Concurrency: the two rules"): a read-time
  precondition is not a guard — re-assert it in the WHERE of the write
  (`updateMany` claims, Serializable transactions for cross-table write-skew
  pairs); and past the first write, failure must THROW a typed error caught
  _outside_ the transaction callback, never return. SQLite serializes writers
  and hides every violation; only `npm run test:pg` and the mutation ratchet
  exercise these guards for real.
- **Derive, don't store.** Standings, scenarios, leaders, records, meta,
  power rankings, Elo, awards, MVPs are all recomputed from `Game`/lobby rows
  at read time (through `src/lib/cached-queries.ts` for the whole-table
  scans — `unstable_cache`, 60s TTL, tag `"games"`, busted by every import
  path). Deliberate exceptions, each with a stated reason:
  `InhouseLobby.eloDeltas` (stamped once at completion so the
  1.5s poll path never scans history), immutable `InhouseLobby.completedAt`
  (stable result recency while later writes move `updatedAt`), and
  `InhouseLobbyPlayer.wins/losses/games` plus `queuedAt` (record/queue snapshots
  frozen at formation).
- **Feedback contract.** Mutations return `ActionResult`
  (`src/lib/action-result.ts`), rendered through `<ActionForm>` /
  `<SubmitButton>` (`src/components/action-form.tsx`) into the global
  `<Toaster>`. The live rooms bypass forms but reuse `pushToast`.
- **Personal-data visibility.** `src/lib/visibility.ts` is the shared read
  policy: league contact details are visible only to the subject, an admin, or
  a current active participant; named RSVP lists are for the two captains and
  admins (each player still sees their own response); aggregate readiness is
  for active participants and admins. Public pages blank these DTO fields and
  skip the underlying contact/availability queries for outsiders.
- **Accessibility baseline.** The UI kit supplies labeled progress, visible
  field focus, opaque high-contrast error/brand surfaces, and non-blocking
  avatar loading. `globals.css` has a catch-all reduced-motion rule for
  animation and transition duration in addition to component-specific motion
  alternatives, so a newly added spinner/pulse does not silently bypass the
  user preference.
- **HTTP security boundary.** `next.config.ts` applies `DENY` framing,
  `nosniff`, strict-origin referrers, HSTS, a restrictive Permissions Policy,
  and the hydration-safe CSP baseline `base-uri 'self'; form-action 'self';
  frame-ancestors 'none'; object-src 'none'` by default. The OBS picker uses
  one read-only preview. Public `/overlay/[id]` sources with `embed=1`
  allow only same-origin framing (`SAMEORIGIN` and `frame-ancestors 'self'`).
  Private Studio channels and regular source URLs keep `DENY`. Script/style
  CSP directives are deliberately not claimed: Next hydration still uses
  inline assets and there is not yet a nonce pipeline.

## 5. Page inventory

28 pages. "Nav from X" = the link appears from that phase onward
(`src/lib/site-nav.ts`, the one page list behind the header, its More menu, the
phone tab bar and the footer); most pages still render if visited directly.

| Route              | Purpose                                                                                        | Gating                                                                                             | Notable data sources                                                                                          |
| ------------------ | ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `/`                | Phase/offseason-aware dashboard (five league phases plus offseason), plus the roll call, the match-night poll and the inhouse night bar | Always; the roll call while an admin has it open during signups or the draft, the poll card while a poll is open and for a week after it closes, the bar while a night is planned or on | `getSeasonSnapshot`, `computeStandings`, `scenarioReport`, `focusSlate`, cached leaders scan, `loadHomePoll`, `loadHomeRollCall`  |
| `/login`           | Steam login + dev quick-login, return-path/error/logout feedback                               | Signed out; available in every phase                                                               | —                                                                                                             |
| `/me`              | Signup & account, the first of the account pages' tabs (`AccountTabs`): Availability, Following, Alerts, My coach | Signed in; identity controls available in every phase, signup interaction follows season phase     | Registration, prior-season prefill, live Discord membership, rank/medal hint (independent reads parallelized) |
| `/my-team`         | A rostered player's or captain's private page: Match (check in, lineup, kickoff, lobby and result, one step open), Roster, Scrims, Manage (captains: team name, logo, coaches) and Prep (`/teams/[id]/room`); before the auction is done, the draft card leads. `?match=` and `?scrim=` pick what is open; `/captains` redirects here | `myTeamOpen`: on or captaining a team of the active season, SIGNUPS to PLAYOFFS; anyone else gets where to go instead | `captainTodos`, `teamMatchSteps`, `scrimManageView`, `draftBudgetsForDisplay` |
| `/players`         | Compact player pool (standins as rows), filter sidebar, row scouting cards; URL filters        | Always                                                                                             | 4 inline queries → client `PlayerPool`                                                                        |
| `/players/[id]`    | Player overview; tabs for `/games`, `/heroes`, `/career` and `/rivals` once they have league games (`PlayerTabs`) | Always                                                                                             | Indexed `getPlayerGameFacts` two-pass read; cached `getRecordWatchBook`                                       |
| `/players/compare` | Two-player career comparison as a two-sided tape with a stats-led tally; a GET form whose second pick opens the matchup; invalid/missing/same-player states | Always                                                                                             | Cached career directory, indexed participant histories and `meetings`. Metadata uses the same career eligibility                             |
| `/teams`           | Tabs: Teams, Power rankings, Draft recap                                                       | Nav from DRAFT                                                                                     | Standings order post-results; `powerRankings`                                                                 |
| `/teams/[id]`      | A team's public page, in tabs: Overview (next series, roster, playoff outlook), Matches (with scrims and progress), Heroes, Jerseys | Always (archived works)                                                                            | `seasonScenarioReport`, cached season scan                                                                    |
| `/draft`           | Live auction room                                                                              | Active season; redirects to /teams after DRAFT unless the auction is live/paused                   | Polls `/api/draft/tick`                                                                                       |
| `/schedule`        | Three views: Matches (weeks), Table (standings, head-to-head, playoff race) and Bracket        | Nav once the auction is complete; phase-specific published/locked/read-only states                 | `computeStandings`, `crossTable`, `buildBracketRounds`, `matchCheckinOpen`                                    |
| `/matches/[id]`    | Box scores or pre-match preview (scouting, stakes, RSVP, standins, reschedule, captain report) | Always                                                                                             | Game JSON, `scouting.ts`, `PlayoffOutlook`                                                                    |
| `/matches/[id]/cast` | Caster sheet: talking points, lineups with key heroes, draft habits, tale of the tape | A match that isn't finished (else the match page) | `cast-sheet.ts`, `draft-habits.ts`, Game JSON, `GameStory` |
| `/leaders`         | One ranking of every player or team (`?view=teams`) that any stat sorts (`?stat=`), with a card per player; Team of the Season, best draft buys and evidence-gated weekly awards under it; `?games=inhouse` ranks inhouse games | Nav from REGULAR_SEASON once a game exists; direct/archive reads always work                       | Trusted `getSeasonGameLeaders`, `topBy`, `getSeasonHonorReadiness`                                            |
| `/meta`            | Headlines over hero art, one sortable table of picked heroes (win % places 3+ picks), unpicked pool in one line; `?games=inhouse` | Nav from REGULAR_SEASON once a game exists; direct/archive reads always work                       | `getSeasonGameScores`, `heroMeta`, bundled hero catalogue                                                     |
| `/meta/[hero]`     | One hero's season: /meta's numbers for it, most-built shop and neutral items, every game with final items, who plays it; `?games=inhouse` | Linked from /meta's table and the "Find a hero" box; `/meta/find` is the box's no-script redirect | `getSeasonHeroGames`, `heroPageView`, `getInhouseHeroGames`, bundled hero and item catalogues |
| `/fantasy`         | Half of Side games (one page top with `/pickem`): fantasy-five picker (sticky Save bar), standings, player scores, impact-points explainer; `?view=playoffs` is the playoff five | Nav while picks are open, then for entrants; COMPLETE/archive read-only                            | `fantasyPrices`, `fantasyPoints`, durable `Season.fantasyLockedAt`                                            |
| `/pickem`          | Side games' menu entry: match predictions, one "Your picks" history, and oracle board (shared places); `?view=bracket` calls the whole bracket | Nav once the auction is complete; picks until each kickoff; COMPLETE/archive read-only             | `partitionPickemMatches`, `predictionOpen`, `pickemStandings`                                                 |
| `/standins`        | The one place standins are coordinated: a captain's team cover (book, ask, agree, decline, withdraw, remove, share the game), a standin's own games (check in, or give the seat back), and the games that need a standin, where a standin says "I can play". `?match=` opens on one game; a share link (`?match=&team=`) opens that game's accept card, where Accept puts a standin on the list | Nav from the completed auction until COMPLETE; the address works in every phase, and lists nothing while booking is closed | `loadStandinBoard`, `loadStandinOfferViewer`, `loadSideNeeds` (`standin-offer-service.ts`), `getCaptainTeam`, `loadMatch` per fixture |
| `/records`         | Compact trusted single-game record book (no Most deaths), first-achiever tie policy; a record opens its next-best marks | Nav (Stats) once a game exists                                                       | Cached `getRecordBookView` per scope (`recordBookView`, deterministic chronology)                             |
| `/hall-of-fame`    | Short note until a champion exists; then shared-place career boards (Careers, under Stats)     | Nav once a season has an official champion (`hasOfficialChampion`)                                 | Cached `getCareerFacts`, `careersFromFacts` over fresh results                                                |
| `/recap`           | Redirect only: to a finished season's page, or Leaders while the season runs                   | Old links and Discord posts; `?season=`                                                            | `recapDestination`                                                                                            |
| `/seasons`         | Season history with each champion, final and title roster + audit archive/delete; offseason-only reactivation | Nav once an archive exists; reactivation disabled while a season is active                         | —                                                                                                             |
| `/seasons/[id]`    | A finished season: champion, standings, bracket, awards, Team of the Season, best draft buys, results, rosters; a running one redirects to Schedule. `/weeks/[n]` is one week: story, results, awards, clips | Same                                                                                               | Recomputed from archived rows; `computeSeasonAwards`                                                          |
| `/inhouse`         | Tabs: Queue (the live room, mounted on every tab, whole queue on the first screen, then a strip of the planned night and open times), Play later (`?at=`, `?imin=1`), Ladder (5v5 and 1v1), Results, Help; link preview and picture follow the night, or the linked time | Always (season-independent)                                                                        | Polls `/api/inhouse`; `summarizeInhouse`                                                                      |
| `/inhouse/history` | Completed 5v5 games by night, 25 per `?page=N`, exact-row admin void; `/duels` is the 1v1 tab  | Always                                                                                             | Stable formation ordering; authoritative played-time fallback                                                 |
| `/news`            | Headlines, pinned first; a regular week's issue opens its week page, any other post `?post=<id>` | Always: More (also the phone tab bar's sheet), footer                                              | `NewsPost`; create request receipts; `NewsMedia`                                                              |
| `/how-it-works`    | One-screen explainer: steps, who can join, match night, standins, FAQ, one phase-aware button; one bar with `/rules` | Always: More, footer, signups hero; `/features` redirects here                                  | `howItWorksAction` (join / standin / Discord), `seasonMatchNightLabel`, `pollDecidesMatchNight`               |
| `/rules`           | The league's rules by section, every number from the season's settings or the code             | Always: More (League group), `/how-it-works`, the match page's How to host line                 | `leagueRules` (pure), `announcedMatchNight`, `pollDecidesMatchNight`; the active season, else the latest      |
| `/admin`           | The control panel (§8)                                                                         | Admin only                                                                                         | `loadSeasonAdminData`                                                                                         |

`/overlay/[id]` is a route handler, not a page: the casters' OBS overlay for
one fixture, drawn outside the layout (no header, footer or session read) from
`src/app/overlay/` and fed by `/api/overlay`
([pages-and-ui](features/pages-and-ui.md#stream-overlay-overlayid)). The match
page links it, folded at its foot.

`/schedule` has three views: Matches, Table and Bracket. What if
(`/schedule?whatif=…`, `src/components/what-if/`) tries scores on the last two,
in the browser. `/simulator` and `/rooting` are redirects into it.

`/team-logos/[file]` is a route handler too: a team logo a captain or admin
uploaded through the team form (`uploadTeamLogo`), served from the
`TeamLogo` row its SHA-256 names, cached for good
([players-and-registration](features/players-and-registration.md#team-identity)).

API routes (one per `route.ts` under `src/app/api/`): `/api/auth/steam` +
`/callback`, `/api/auth/discord` + `/callback`, `/api/auth/twitch` +
`/callback` (Connect Twitch on /me, live stream alerts), `/api/auth/dev`,
`/api/auth/logout`, `/api/auth/refresh` (same-origin POST, always an empty
`no-store` 204; `refreshSessionCookie` re-issues a due session that
`getSessionUser` still accepts) — auth (§2);
`/api/draft/tick|bid|nominate|admin-nominate` — the auction. Every draft POST
requires an `application/json` media type and canonical same-origin `Origin`;
tick takes a 1,200/min/IP preflight before session or database work, then a
signed-in user also takes a 300/min/user allowance. Bid, nominate, and
admin-nominate share one 120/min-per-user mutation bucket;
`/api/inhouse` — single POST dispatch (`{action: state|join|leave|accept|
decline|vote|pick|start|finish|roles|detect|record|cancel|giveup|void|remove}`); valid JSON object and
explicit action required. Every call requires the JSON media type. Public state
reads remain origin-independent and allow 1,200/min/IP; every mutation requires
canonical same-origin proof and allows 300/min/signed-in user (signed-out
attempts fall back to IP);
`/api/dota-lobby` — the lobby bot panel's POST (`{kind, id, action:
status|create|start|release|invite}`; signed in, 60 reads and 10 writes per
minute per user), sent to the bot by `callLobbyBot` (through the relay, or
over loopback once the bot is on the box), with every panel of a game sharing
one status read per 2 seconds; the browser gets names, sides, seats, invite
results and the bot's releasing and game-over flags, never a Steam ID, and a
read showing Dota's postgame marks the game over (`endInhouseGameFromBot`);
`/api/dota-lobby/recovery` — the admin-only bot recovery check;
`/api/live` — public, read-only GET of the league series being played, by match id, and the inhouse games and 1v1s, by lobby or 1v1 id (`live-game-service.ts`; one shared answer per process, Valve asked at most every 30 seconds while a page asks);
`/api/sync` — public, read-only GET snapshot for `<ResultSyncPing>` (`watch` +
result cursor; no POST/mutation path); `/api/overlay/[id]/[rev]` — public,
read-only GET of one fixture's overlay data, its version (the result cursor and
a 10-minute bucket until the series is decided) in the path so an edge cache
could keep each answer (Vercel's did; on the box none does), 60/min/IP;
`/api/cron/automation` — the
`CRON_SECRET` bearer-authenticated one-minute worker route (Node runtime,
60-second route ceiling); `/api/health/live` — dependency-free process
liveness; `/api/health/ready` — database readiness (`SELECT 1`, 503 on
failure); `/api/health/automation` — public, read-only dead-man probe with only
a bounded status enum (200 for fresh clean success, 503 otherwise);
`/api/health/release` — public code identity (`ok`, `region`, `commit`, and
`site` and `deployEnv`, the origin the build was baked with and the box's
deploy marker) that a release reads to confirm what is live;
`/api/calendar` — the .ics feed, each feed built at most once per 30 seconds
(an in-process memo keyed by `?team=`; it reads no cookie or session) and
600/min/IP shared with the two downloads; `/api/calendar/inhouse-night` — the
planned inhouse night as a one-event .ics download (404 when none);
`/api/calendar/inhouse-time?at=` — a Play later time as a one-event .ics
download (404 once nobody is in on it or it's over);
`/api/checkin` — POST, same-origin JSON: the check-in buttons on an Android
phone alert ([phone-alerts](features/phone-alerts.md));
`/api/reschedule?match=<id>` — read-only,
viewer-tailored GET of a match's open reschedule ready check (the card's 15s
poll; `private, no-store`, 240/min/IP);
`/api/admin/season-export` — the non-restorable season JSON audit archive. It
serializes one complete snapshot, measures the result in UTF-8 bytes, and
returns an admin-only 413 with backup/out-of-band-export guidance above the
4,000,000-byte hosted-response ceiling instead of letting the platform fail an
oversized response; `/api/test/cache` — fixture-only cache expiry, gated behind non-production + dev login + an
e2e/fixture database URL and otherwise 404. Rate limiting
(`src/lib/rate-limit.ts`) is an in-memory per-process speed bump, not a
distributed limit. On the box one process serves each league (two during a
release's 90-second overlap), so it acts league-wide, behind Cloudflare's own
DDoS protection. Its key is the client IP: with
`CLIENT_IP_HEADER=cf-connecting-ip` (the box) only Cloudflare's
`cf-connecting-ip` counts and every other header is ignored, which is safe
because only Cloudflare reaches Caddy, through the tunnel; without it (Vercel,
development) `x-vercel-forwarded-for` wins over spoofable fallback headers.
A missing or invalid value collapses into the shared `unknown` bucket.
Attacker-controlled key growth is bounded to 5,000 live
buckets with expiry pruning and oldest-window eviction. App-level files:
`layout.tsx` (session + season + nav
gating fetched per request), `error/global-error/loading/not-found.tsx`, `sitemap.ts`,
`robots.ts`, `manifest.ts`.

All five JSON mutation routes stream at most 8,192 UTF-8 bytes, reject a lying
or absent `Content-Length` by the measured body, require one JSON object, and
fail before authentication/database work on malformed input. Their canonical
same-origin proof compares the `Origin` with `publicOrigin(req)`
(`src/lib/public-origin.ts`): `APP_URL` when `LEAGUE_DEPLOY_ENV` is declared
(the box, where Next builds `req.url` from the local bind address,
`https://localhost:<port>`, never the public hostname), else the request's
own origin. Every route-handler redirect builds on it too, never on `req.url`
(`src/app/route-redirect-origin.test.ts`). The Steam `return_to` and `realm`
and the Discord `redirect_uri` build on `providerReturnBase(req)` instead:
the canonical origin when declared, else `APP_URL` or the request's origin
(the pre-box rule, so a request on another host still hands the provider its
registered callback); don't replace it with `publicOrigin`. Scalar-only
Server Actions have a 64 KB raw multipart ceiling; the app has no file upload.
`/api/sync` and
calendar are viewer-independent and carry short `vercel-cdn-cache-control`
microcache headers that only Vercel's edge honored, while browsers must
revalidate; the overlay page and each version of its data carry a day-long
edge lifetime. On the box no edge caches any of them (the Cloudflare zone has no Cache Rules), so
the box answers each request; room state remains personalized and `no-store`.

## 6. Database models

55 models in `prisma/schema.prisma` (`grep -c "^model "`), committed on the sqlite provider
(`scripts/switch-db-provider.mjs` swaps to postgresql at build). SQLite has no
enums, so every status column is a string whose allowed values live in
`src/lib/constants.ts`. Uniques double as concurrency guards throughout.

**Identity & content**

- `User` — Steam-keyed identity (steamId @unique); role, rank medal
  (`rankTier`), `fhUnavailable` (public-match-data flag), Discord link
  (`discordId` @unique = the OAuth-proof collision guard, `discordName` the
  unverified fallback), and OpenDota scouting snapshot. Steam OpenID is the
  Dota-account ownership proof: normal identity is derived from `steamId`, new
  arbitrary manual overrides are refused, and verified-owner login retires a
  conflicting legacy override. During the rollback window the old physical
  signed-`Int` column is exposed as `legacyDotaAccountId`, while current writes
  use `dotaAccountIdV2 Float?`; all readers prefer v2, then legacy, then the
  Steam-derived identity. Dota metadata writes compare-and-set both stored
  columns, so a relink or rollback-column cleanup drops stale in-flight
  responses. The v2 `Float` is deliberate: JavaScript/PostgreSQL double
  precision represents every positive unsigned 32-bit account id exactly,
  while Prisma's signed 32-bit `Int` cannot represent the full Dota range.
  Postgres refuses to bind an id of 2^31 or more to the legacy column, so
  every query leaves the legacy predicate out for such an id
  (`fitsLegacyDotaAccountColumn`).
- `MatchNightPoll` / `MatchNightBallot` — the season-independent match-night
  poll (slots as JSON on the league's clock, one `closesAt` deadline, at most
  one open) and one availability ballot per voter per poll (the slots they can
  play, in the `ranking` column); ballots cascade from the
  poll and from their voter, the poll's creator is `SetNull`
  ([match-night-poll](features/match-night-poll.md)).
- `RollCallAnswer` — a player's "I'm in" on the season's roll call, keyed
  `(seasonId, userId)`, storing the match night as the card printed it so a
  moved night stops counting it; cascades from the season and the player.
  `Season.rollCallOpenedAt` is the roll call's open switch
  ([roll-call](features/roll-call.md)).
- `NewsPost` — admin announcements; author `SetNull` so posts outlive users.
  Creation request UUIDs are durable `Setting` receipts, making browser replay
  idempotent across the post and audit log. League Discord delivery persists in
  `LeagueAnnouncement`; a temporary transport failure cannot discard it.

**Season core**

- `Season` — the root aggregate and state machine; `isActive` marks "the"
  season, while zero active rows means offseason. Serializable lifecycle
  commands provide coherent handoffs and the PostgreSQL-native partial unique
  `Season_one_active_idx` is the final storage barrier against two active rows.
  Reads still fetch at most two rows and `singleActiveSeason` fails closed for
  pre-migration or manually corrupted data rather than silently choosing one;
  carries `draftBudget`, `budgetMmrWeight`, `maxMmr` (soft), series lengths,
  `firstMatchNight`, `draftAt`, `dotaLeagueId`, `championTeamId`, the
  `formatConfig` an admin chose (null: the Recommended format; read through
  `parseFormatConfig`), and the one-way `fantasyLockedAt`
  competitive-information marker.
- `Registration` — `@@unique([seasonId, userId])`; type PLAYER/STANDIN,
  status ACTIVE/WITHDRAWN/REMOVED, MMR + questionnaire.
- `Team` / `TeamMember` — rosters; `TeamMember @@unique([seasonId, userId])`
  stops double-drafting; `price > 0` is the exact auction-vs-free-agent
  discriminator `undoLastSale` relies on. `Team.groupKey` ("A"/"B") is the
  team's group in a season that plays groups, null for one table.
- `Draft` — one row per season: the whole auction state (status, rotation,
  live lot, both clocks). Every transition is a guarded `updateMany` claim on
  this row.
- `Bid` — per-lot audit trail (swept by undo/abort; `AdminAction` is the
  surviving record).
- `TeamStaff` — optional additive team roles (such as COACH) that can manage
  casual scrims without touching the drafted roster; `Team.captainId` stays
  authoritative.

**Fixtures & results**

- `Match` — fixture + series score + `bracketSlot` (`R{r}M{m}` — no unique;
  round exactly-once rests on Setting claims) + auto-sync bookkeeping
  (`autoSyncedAt` = the per-match scan claim column, `autoSyncAttempts` =
  backoff counter). `Match→Team` is RESTRICT, which dictates delete order.
- `RescheduleRequest` — one PENDING per match (enforced by the service's
  Serializable cancel-then-create); `options` JSON (null on pre-ready-check
  rows: `proposedTime` alone), `note`, `lockedAt`.
- `RescheduleVote` — one ready-check answer, `@@unique([requestId, userId,
  time])`; cascades with its request.
- `MatchAvailability` — RSVPs, `@@unique([matchId, userId])`.
- `StandinAssignment` — cover rows; null `replacingUserId` = filling an empty
  seat.
- `StandinRequest` — a captain's booking over the standin MMR rule, waiting
  for the other captain (PENDING/APPROVED/DECLINED/CANCELLED). Not cover:
  agreeing creates the `StandinAssignment` in the same transaction. Cascades
  with its match, the standin, the covered player and the requester;
  `baselineUserId` (`baselinePlayer`, the lower OUT teammate it was measured
  against) is set null when that user goes.
- `Game` — an imported Dota game; `dotaMatchId` @unique is the import dedupe;
  per-player stats live in the `players` JSON column (hence the whole-table
  scans in `cached-queries.ts`).
- `ImportCandidate` — bounded, expiring provider evidence for the resumable
  importer (PENDING/READY/RETRYABLE/IGNORED/NEEDS_REVIEW);
  `@@unique([seasonId, dotaMatchId])`, and fixture eligibility is rechecked at
  commit. A retryable failure never becomes a deliberate exclusion.
- `ImportSuppression` — deliberate per-season exclusions (an admin-removed or
  ignored game), `@@unique([seasonId, dotaMatchId])`; they survive retries so
  auto-sync cannot re-import them.
- `DotaMatchClaim` — global ownership guard keyed by `dotaMatchId`: one Dota
  match belongs to exactly one league `Match` or `Scrim` (`kind` + `contextId`).

**History** (see [Historical participation](HISTORICAL-PARTICIPATION.md))

- `RosterTenure` — when each roster membership began and ended, with the
  acquisition facts known at the time; outlives today's `TeamMember` row.
- `DraftRun` / `DraftLot` — each draft start's frozen rules, opening budgets and
  pool, then one row per nomination with its accepted bids and outcome. Undo
  and abort annotate lots instead of deleting them.
- `GameParticipant` — an indexed projection of each validated `Game.players`
  line for player queries; the JSON stays canonical.
- `MatchLineup` / `MatchLineupSeat` — retired. The Playing lineups card was
  removed on 2026-09-26; nothing writes these rows, and existing ones are only
  copied by the season export and the postseason reset receipt.

**Scrims**

- `Scrim` / `ScrimParticipant` / `ScrimGame` — casual team-vs-team practice.
  A scrim belongs to a season so it can use that season's Valve league ticket,
  but its games live in their own table so standings, fantasy, records and
  awards never read them.

**Engagement**

- `FantasyRoster`/`FantasyPick` — one manager roster per season and one row per
  selected player: `@@unique([seasonId, userId])` / `[rosterId, userId]`.
  Rosters survive archival and are removed only with the season or a safe
  pre-result Draft Abort.
- `PlayoffEntry` — a playoff five or a called bracket (`game`, JSON `picks`),
  `@@unique([seasonId, userId, game])`; closed by the first playoff series.
- `Prediction` — one pick'em selection per user and fixture,
  `@@unique([matchId, userId])`; rows follow Match archival/deletion.

**Inhouse**

- `InhouseQueueEntry` — userId-unique rolling queue with `lastSeenAt`
  presence heartbeat.
- `InhouseBan` — an admin's inhouse ban: reason, `endsAt` (null is
  permanent), who banned and lifted, and the site's record of the Discord
  role (`roleAddedAt`, `roleTriedAt`, `settledAt`). Rows are history; a new
  ban for a banned player lifts the old one ([inhouse](features/inhouse.md#bans)).
- `LeagueBan` — a ban from the league: reason, `endsAt`, `seasonId` (set for a
  this-season ban; neither set is permanent), who banned and lifted. Rows are
  history ([players-and-registration](features/players-and-registration.md#league-bans)).
- `MedalApproval` — one per player: a request to play over the medal line,
  or one the smurf check filed (`reason` MEDAL or SMURF, with its findings
  in `signals`), with status PENDING, APPROVED or DECLINED, the player's
  note and medal, and the admin's answer with the MMR they play at.
  Season-independent; any approval sets that MMR and clears the smurf
  check, and a MEDAL one lets the league signup and the inhouse queue past
  the medal rule
  ([players-and-registration](features/players-and-registration.md#medal-approvals),
  [smurf check](features/players-and-registration.md#smurf-check)).
- `StreamChannel` — a player's connected Twitch channel (one per player, one
  player per channel: `twitchUserId` @unique), its login and display name,
  independent settings for Discord alerts (`announce`) and public player
  listings on Home and TV (`shareDota`, off by default), and when Twitch last
  confirmed it is watching it (`watchedAt`). `LiveStream` — one broadcast
  (unique on Twitch's stream id): start and end, title and category, and its
  #live post (`postClaimedAt` claim, `messageId` + `webhookId`, `pinged`).
  The channel's optional `matchId` and `matchSelectedAt` track the player's
  chosen series. A broadcast carries its last confirmation (`verifiedAt`)
  and Discord content digest (`postDigest`). Both rows cascade from the
  player ([discord](features/discord.md#live-streams)).
- `InhouseNightRsvp` — a player's "I'm in" for the planned inhouse night
  (which needs a linked Discord account), keyed by (`nightId`, `userId`). `nightId` is the night's id inside its
  Setting row, not a foreign key; rows cascade from their player, only the
  current night's are read, and planning the next night or cancelling prunes
  the rest ([inhouse](features/inhouse.md#inhouse-night)).
- `InhouseTimeRsvp` — a player's "I'm in" for a Play later time, keyed by
  (`startsAt`, `userId`). A time is just the rows that share a start (no
  parent table): posting one is being first in, and it is gone once its last
  player leaves. Rows cascade from their player; rows of times that are over
  are pruned after the next "I'm in" ([inhouse](features/inhouse.md#play-later)).
- `InhouseLobby` — the game + state machine + result columns (`boxScore`
  JSON, `winnerTeam`, `eloDeltas`, `matchStartTime`, immutable result clock
  `completedAt`), its game `slot`, and a unique `dotaMatchId` (one Dota match
  is one lobby's result). Its mutable `updatedAt` is never result chronology. The
  retired Cred columns (`betDeltas`, `betsCloseAt`, `betSettlement`) remain in
  the schema, dormant.
- `InhouseLobbyPlayer` — `@@unique([lobbyId, userId])`; team, captaincy,
  pick order, MMR + record + exact original `queuedAt` snapshot, vote,
  ready-check `acceptedAt`.
- `InhouseAnnouncement` — durable RESULT/RESULT_VOIDED Discord outbox;
  `@@unique([lobbyId, kind])` deduplicates events, sequence preserves
  result-before-correction order, and a 30-second claim lease makes failed or
  interrupted sends retryable without holding a database transaction open.
- `InhouseBet`, `InhouseCredit`, `InhouseCreditEntry` — dormant. Cred betting
  was removed on 2026-09-27 by the owner's decision; the tables were left
  in place (no destructive migration) and nothing in the app reads or writes
  them.

**Infrastructure**

- `AutomationRunState` — singleton operational record for the unattended
  worker. `leaseToken` + `leaseOwner` + `leaseExpiresAt` form the 90-second
  database-global election/fencing boundary. Attempts, starts, finishes,
  success/failure timestamps, source, duration, failure streak, safe error
  code, and a bounded non-identifying summary drive operator health without
  exposing the token or secret.
- `LeagueAnnouncement` — globally ordered durable league-channel outbox. A
  nullable unique `dedupeKey` binds marker-backed events to one row; ordinary
  events remain distinct. PENDING/SENDING/SENT/CANCELLED state, a tokened
  30-second delivery claim, bounded drain, and exponential backoff keep work
  recoverable. Earlier non-terminal rows block later rows so related messages
  cannot intentionally overtake one another. Discord has no idempotency key,
  so a crash after webhook acceptance but before `SENT` commits retains the
  unavoidable at-least-once duplicate gap. Discord's answer decides the row
  (`discordRefusalKind`): 400/413 cancels that post, 401/403/404 keeps it
  and pauses the queue at the slowest retry until a working webhook is
  saved (saving one, or a test post, resumes it), and anything else backs
  off. A time-bound post carries `expiresAt` and is cancelled rather than
  sent late; the admin Discord card and Needs attention show the queue's
  delivery health.
- `AdminAction` — append-only audit log; deliberately no FKs (records outlive
  what they describe; every table wipe must name it explicitly). Coverage
  includes phase/draft/playoff recovery, session revocation, league and Discord
  settings, registration moderation, captain/roster/team changes, schedule
  retiming, result rulings, and manual import/detection. Routine automatic
  sync and maintenance work is intentionally not represented as exhaustive
  human-operator history.
- `Setting` — a two-column key/value table serving **five distinct
  patterns**: (1) plain config via `getSetting`/`setSetting`
  (`src/lib/settings.ts`; empty value _deletes_ the row) — the Discord
  webhooks, ping role id, `sessionEpoch`, and the worker-written
  `leagueFeedWait` (the feed games the last automatic league-feed pass waited
  on, `src/lib/league-feed-wait.ts`); (2) atomic global throttles via
  `claimThrottle` (conditional `updateMany` on an ISO-string value, then
  create-with-P2002-catch) — `leagueAutoSyncAt`, `rosterAutoSyncAt`,
  `announceRetryAt`, `inhouseBoardAt`, `leagueStatusAt`,
  `leagueStatusCheckAt`, `inhouseRoomMaintenanceAt`,
  `draftRoomMaintenanceAt`, `outPing:<matchId>:<scheduleRevision>:<userId>`;
  (3) once-only domain markers — series, champion, and reminder markers use
  tokened 90-second `claim:v2:` leases and preserve an event generation across
  stale/failed recovery; that generation becomes the `LeagueAnnouncement`
  dedupe key, closing the claim/enqueue/finalize crash gaps. Honors use the
  equivalent generation-preserving CAS state machine for initial, stale,
  corrected, and failed awards. `playoffRoundBuilt:<season>:<round>` remains a
  transactionally revalidated round-build marker;
  (4) JSON state blobs written by compare-and-swap — `inhouseBoard` and
  `leagueStatusCard` (a live message state or leased pre-POST reservation; a
  row means on or posting),
  `importSkip:<seasonId>` and
  `leagueSyncSkip:<seasonId>` (legacy, still read, never written),
  `playoffGamesArchive:<seasonId>` (merge-only).
  (5) the monotonic `resultChangedAt` freshness cursor, written in the same
  command as result imports/corrections, bracket start/reset/removal, round
  creation, crowning, and generic phase changes. Each open tab compares it to
  the cursor captured during its own server render, preserving render-to-first-
  heartbeat causality.
  (6) the `inhouseRoomVersion` token: an opaque randomUUID that
  `publishInhouseRoomChange` (`src/lib/inhouse-room-version.ts`) replaces with
  one `INSERT … ON CONFLICT` after every commit the inhouse room shows, never
  inside a transaction, and that each room poll compares for equality with
  its instance's snapshot label. No row means no snapshot is kept; polls
  never create it.
  The dynamic keyspace is invisible to `SETTING_KEYS` — consumers rely on
  prefix conventions, so key-format changes have cross-file blast radius.

## 7. Background/automatic processes

The production clock is explicit and single-owner, one per league. No systemd
timer, in-process cron or `vercel.json` `crons` entry calls the route;
`ops/cloudflare-automation-worker/wrangler.jsonc` (Europe's
`wrangler.europe.jsonc`) declares the league's only `* * * * *` trigger. Its
private scheduled handler validates an exact canonical HTTPS `AUTOMATION_URL`
pinned as a reviewed, non-secret Wrangler `var`
(`https://us.ggd2l.com/api/cron/automation`, or Europe's), refuses redirects,
sends encrypted `AUTOMATION_SECRET` as the bearer with
`user-agent: ggd2l-automation-scheduler`, limits the response to 2 KiB, and
accepts only HTTP 200 with `{ ok: true, status: "SUCCEEDED" }`.
`AUTOMATION_SECRET` is the same byte-for-byte value as the league's
`CRON_SECRET` on the box and is the Worker's only required secret binding.
`src/lib/cron-auth.ts` accepts only the header bearer token matching the
non-placeholder `CRON_SECRET` and compares fixed-length digests in constant
time. Query strings and browser cookies are not credential sources. The route
returns 401 before worker work on bad auth, 202 when another owner holds the
lease, 200 only for a healthy completed pass, and non-2xx for a degraded,
failed, or unavailable pass; those outcomes fail the Cloudflare Cron Event
while the next minute owns recovery. After each unpaused pass the Worker also
tells its league's SQLite Durable Object (`src/alert-state.ts`, rules in
`src/alerts.ts`), which posts to the admin Discord channel when 3 passes in a
row fail and again when 2 pass, through the optional `ALERT_DISCORD_WEBHOOK_URL`
secret; that bookkeeping never changes the pass's outcome.

`src/lib/automation-service.ts` wraps every scheduled and admin-requested pass
in the same database-global 90-second owner/token lease. Work gets a 45-second
deadline and abort signal inside the route's 60-second maximum. Finalization is
fenced by owner + token, so an expired process cannot clear or overwrite its
replacement. `AutomationRunState` persists RUNNING/SUCCEEDED/DEGRADED/FAILED,
attempt/start/finish/success/failure times, source, duration, consecutive
failures, a safe code, and a bounded summary. A replacement counts and reports
an expired RUNNING lease before taking ownership.

| Process | What it does | Trigger | Bound / recovery contract |
| ------- | ------------ | ------- | ------------------------- |
| Scheduled maintenance (`runAutomation` → `runResultSync`) | Owns unattended league, draft, inhouse, reminder, playoff, Discord, and cursor work | Private Cloudflare Cron Trigger every minute; Admin → Automation → **Run maintenance now** uses the same election path | One global 90s tokened lease; 45s work budget; independent steps report stable issue/deferred codes instead of suppressing unrelated work |
| Draft clock resolver (`resolveExpiredNomination` / `resolveStalledNomination`) | Resolves an expired nomination or bid clock when no draft-room client remains open | Every maintenance pass; draft-room reads also resolve immediately | Cheap due-time preflight plus phase/turn/lot write claims; duplicate room/worker attempts are harmless |
| Result sync, roster scan (`syncDueMatches` → `autoDetectGamesForMatch`) | Claims one due fixture and roster-scans OpenDota | Every pass in REGULAR_SEASON/PLAYOFFS when the match throttle permits | Global `rosterAutoSyncAt`, per-match compare-and-set, exponential empty-scan backoff; recent-list and match calls receive the worker deadline/abort signal; a scan stops at its first unreachable recent list and keeps its turn and the throttle, and a deadline scan releases its throttle for recovery |
| Result sync, league feed (`syncLeagueGames({auto:true})`) | Uses one Valve league feed to discover all league games when `Season.dotaLeagueId` exists | Preferred result path in the same phase-bound pass | `leagueAutoSyncAt` (180s), ≤25 unknown ids, revision-fenced `ImportCandidate` decisions (reconsidered each pass; the legacy `leagueSyncSkip` Setting is read-only), and the same deadline/abort propagation; discovery fails closed on a game in review or retry backoff, and a pass that stopped only on those keeps its claim, names them in `leagueFeedWait` and lets the gate sleep to their earliest retry; manual admin sync remains a bounded override |
| Playoff reconciliation (`advancePlayoffBracket`) | Repairs a committed result whose immediate round-build/crown handoff was interrupted | Every maintenance pass while PLAYOFFS | Round claims plus Serializable revalidation of current source winners/final; committed work is idempotently rediscovered |
| Inhouse resolver chain (`syncInhouse` + `getInhouseState`) | Abandoned-lobby sweep, formation, ready check, vote, stalled pick, auto-detect, board repaint | Every maintenance pass; a signed-in `/api/inhouse` state poll resolves at once when `inhouseRoomDue` finds work and it wins the 2s claim | Each transition has its own claim; auto-detect is throttled and deadline-aware; parked lobbies no longer depend on a visitor; both chains publish the room version after their resolvers and before any provider call |
| League marker reconciliation | Recovers series, champion, reminder, and honor announcement generations | Immediate domain path plus bounded maintenance retry sweep | 90s marker leases recover pre-enqueue death; stable generation/dedupe keys reuse the same `LeagueAnnouncement` after enqueue-before-finalize death; exact-value finalization cannot overwrite a newer claim |
| League outbox (`deliverLeagueAnnouncements`) | Sends all league-channel webhook work in global creation order | One immediate bounded attempt after enqueue; maintenance drains existing work before creating/retrying later marker events | PENDING/SENDING/SENT/CANCELLED, tokened 30s claims, bounded batches, exponential backoff; an earlier non-terminal row blocks later rows. Discord accept-before-`SENT` death can still duplicate once on recovery (at-least-once) |
| Inhouse result recovery/outbox (`reconcileMissingInhouseResultAnnouncements` / `deliverInhouseAnnouncements`) | Reconstructs missing completion-derived Elo/result work, then sends RESULT/RESULT_VOIDED in per-lobby order | Maintenance/inhouse reconciliation plus an immediate post-commit delivery attempt | Source completion and `dotaMatchId` are revalidated; unique `(lobbyId, kind)`, sequence, tokened 30s claims, cancellation of invalidated unsent results, and backoff. The same unavoidable Discord accept/commit duplicate gap applies |
| Week reminder (`maybeAnnounceUpcomingWeek`) | Announces each kickoff cluster in the 24-hour window, names every player who still owes an RSVP, and mentions the linked ones only where the kickoff is news to their side (`kickoffIsRoutine`) | Maintenance pass only | Exact `(season, week, kickoff)` key, 90s recoverable marker lease, stable outbox dedupe generation (one row per post, later posts `:2`, `:3`), and exact-delimiter cleanup on retime |
| Draft-night reminder (`maybeAnnounceDraftNight`) | Posts the draft time and pool/captain counts in the 24 hours before draft night, mentioning the captains and the linked players who haven't confirmed that time | Maintenance pass only; the automation gate wakes the worker when `draftReminderDue` opens | One `draftReminder:<season>:<revision>` marker on the week reminder's claim machinery; moving draft night re-arms under the new revision, and `setDraftNight` drops the old revision's in-flight markers. Exception: when a reminder was already delivered and the new time is still inside the `draftReminderDue` window, `setDraftNight` records the new revision as covered, so no second reminder posts (the "draft rescheduled" message carries the change) |
| Weekly honors (`maybeAnnounceWeekHonors`) | Announces Player/Team of the Week only from publication-ready attributed 5v5 evidence | Result recomputation/correction plus maintenance retry | Generation-preserving CAS supports initial, stale, corrected, failed, and expired-claim recovery; reopen/remove marks previous awards stale |
| Board repaint (`syncInhouseBoard`) | PATCHes the pinned Discord queue board when its semantic digest changes | Scheduled `syncInhouse`; a signed-in state poll that wins the 2s room claim, as the maintenance winner or when its per-instance board check is due (new version, presence change, 60s, or a throttled/failed edit) | Pre-POST CAS reservation + 30s lease; ambiguous/no-id POST requires explicit admin recovery; digest gate; `inhouseBoardAt` (10s); permanent gone handling |
| Standin and Captain roles (`syncLeagueRole` in `league-role-service.ts`, a spec per role) | Gives and takes the Discord Standin role so it matches `holdsStandinRole` (the active season's ACTIVE unrostered STANDIN signups, and its free agents once the auction is done), and the Captain role so it matches `holdsCaptainRole` (the captains of the active season's teams that haven't withdrawn) | After the response of admin actions, the player actions in `registration.ts` and the Discord link callback (`refreshLeagueRoles`, both roles); the auction's completion; the maintenance pass after a pass that imported, sold or built a round, else every 10 minutes (`syncLeagueRolesFromWorker`, each role in turn); Admin → Discord → **Sync Standin role now** and **Sync Captain role now** (`reconcileLeagueRole`, a live read of every member) | Each rule against its ledger (`standinRoleState`, `captainRoleState`), writing only the difference; a new Captain role id first takes it off past captains; `standinRoleAt` / `captainRoleAt` spam floors (5s); at most 60 writes per pass; role writes paced from Discord's rate headers; no gate wake |
| Status card repaint (`syncLeagueStatus`) | PATCHes the #schedule league status card when what it says changes | After the response of admin actions and the player actions that move it (`refreshLeagueStatus`); the maintenance pass after a pass that imported, sold, built a round or started an inhouse night, every pass during a live draft, else every 10 minutes (`syncLeagueStatusFromWorker`) | The board's contract: pre-POST CAS reservation + 30s lease, digest gate, `leagueStatusAt` (5s, doubling per failure to 300s), permanent gone handling; read-only snapshot; no gate wake of its own (time-only changes wait for the 10-minute look or the hourly hard wake) |
| Match and player streams (`syncMatchStreams` in `match-stream-service.ts`) | Batch-checks live status and category, updates public scores and expires selections | Minute worker for selected matches and active or recently ended broadcasts shared on TV or through configured Discord alerts (`MATCH_STREAMS`) | Per-channel settings, observed timestamps and one Discord post claim per broadcast |
| Live stream upkeep (`syncLiveStreamsFromWorker` in `live-stream-service.ts`) | Retries a #live post that failed, re-reads a stream's unknown category, closes a stream still open past 49 hours, watches connected channels Twitch isn't watching yet, and once a day deletes this league's subscriptions for channels nobody connects and re-subscribes missing ones | The maintenance pass, after the Discord roles, at most every 5 minutes and only once a channel is connected (`liveStreamCheckAt`; the daily check is `liveStreamWatchAt`). The posts themselves come from Twitch's EventSub deliveries (`POST /api/twitch/eventsub`), not from here | The `postClaimedAt` claim and its 2-minute lease (one post per broadcast); claims on `endedAt: null`; only subscriptions whose callback is this league's own; no gate wake |
| Session epoch (`src/lib/session-epoch.ts`) | Invalidates all signed sessions | Admin `revokeAllSessions` | 30s in-process cache; tokens carry the epoch minted into them |

`GET /api/sync` is intentionally absent from this table: it only reads
`watch`/cursor state for browser refresh cadence. It cannot invoke any process
above, and POST is not implemented.

## 8. Admin tools

`/admin` is seven fixed tabs, one route each (`src/lib/admin-tabs.ts`):
Overview (`/admin`), Season, Matches, People, Inhouse, Discord & news and
System. Each tab's route (`src/app/admin/<tab>/page.tsx`) gates the viewer
and reads the shared `loadAdminContext()` (`src/components/admin/admin-context.ts`,
cached per request), then renders its cards; each card lives in its own file
in `src/components/admin/`, over the shared loader (`season-admin-data.ts`)
and visibility predicates (`season-admin-rules.ts`). `ADMIN_SECTION_TAB` maps
every card to its tab, `adminHref` builds every link to one, and Overview
forwards old `/admin#card` links. Set-once cards are collapsed as `<details>`,
and the slow cards are Suspense-streamed on their own tabs. An `adminNextStep`
line (`src/lib/admin-next-step.ts`, pure, tested) at the top of Overview's
To-do card says what to do next per phase — it exists because several
transitions are silent (notably DRAFT→REGULAR_SEASON). Confirmation tiers:
**plain** form, **confirm** (`<SubmitButton confirm>` → `window.confirm`), and
**DangerSubmit** (`src/components/danger-submit.tsx`, type the exact
season/team name) — reserved for exactly the five actions with no in-app undo.

| Card                       | Key controls (action → tier)                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phase (Overview)           | `setSeasonPhase` (confirm, positive policy-approved handoff/recovery) |
| Settings (Season)          | `renameSeason`/`setMaxMmr`/`setSeriesLengths`/`setMatchSchedule` (plain), `setDraftSettings`, each behind its row's Edit |
| Draft (Season)             | `randomizeDraftOrder`, `startDraft` (confirm names the seat math), `pauseDraft`/`resumeDraft`, `voidCurrentLot` (confirm, paused lot), `undoLastSale` (confirm), **`abortDraft` (DangerSubmit in a fold, enumerates roster/schedule/fantasy/reminder collateral)**, `setDraftNight`, `refreshPlayerData` (one "Refresh player data now" button: Steam names, signup medals, stalest scouting snapshots, a few games) |
| Teams (People)             | **`removeCaptain` (DangerSubmit once fixtures exist)**, `changeCaptain` (pre-draft swap that keeps the team row; plain confirm), `transferCaptaincy`, `renameTeam`, the captain's `setRegistrationMmr`, `withdrawTeam`/`reinstateTeam` |
| Signups (People)           | `addCaptain` (confirm), `setRegistrationMmr`, `withdrawSignup`/`reinstateSignup` |
| Schedule & results         | Generate (confirm, only when empty) vs **Regenerate (DangerSubmit, names collateral)** as separate controls; `setWeekNight` (confirm); per match: phase-aware `recordResult`/ruling, `reopenMatch`, `setMatchTime`, `removeGame`, import/auto-detect, and pending-reschedule Clear. Imported scores and off-phase fixtures are read-only; archive corrections require reactivation/phase restoration (and regular corrections require playoff reseeding).                              |
| Playoffs                   | Start (confirm) vs **Reset (DangerSubmit)** with explicit intent + revision claims; **Return to regular season (DangerSubmit)** removes the bracket/champion through the shared teardown; postseason-game archive listing. The result card separately supports grand-final-only reopen/import correction without discarding earlier rounds.                                                                                                                                            |
| Roster moves               | `signFreeAgent` (the 100-MMR rule against the player replaced; "Sign over the 100-MMR rule" box), `promoteStandinToPlayer`, `releasePlayer` (confirm — names refund + cover effects) |
| Standins                   | `assignStandin` (incl. empty-seat `seat:<teamId>` form; books over the MMR rule), `removeStandin` (confirm), request agree/decline/withdraw (`approveStandinRequestAsAdmin`, `declineStandinRequestAsAdmin`, `withdrawStandinRequestAsAdmin`) |
| Automation runner (evergreen) | Persisted last attempt/success/source/duration, failure streak, safe issue/deferred codes, active/expired lease signal, and expected one-minute/four-minute-stale cadence. **Run maintenance now** is admin-only and uses the same lease as cron: it can recover an expired owner but is visibly disabled and cannot force or overlap an active run. This card remains available in every phase and offseason. |
| Auto-sync health           | Read-only: per-match scan state, league throttle, cursor, league-feed games set aside, private-data players                                                                                                                                                                                                                                                                                                                                                                             |
| Dota league integration    | `setLeagueId`, `syncLeagueAction`, history backfills; player data refreshes itself hourly (`refreshPlayerDataAutomatically`)                                                                                                                                                                                                                                                                                                                                                           |
| Discord notifications (Discord & news, streamed) | League and status-card webhook set/clear (status first, the league form folded once it works), Standin and Captain roles + "Sync Standin role now" / "Sync Captain role now", test sends, status card post/update/remove/interrupted-post recovery, the bot checklist |
| Inhouse Discord (Inhouse, streamed) | Inhouse board and alerts webhook set/clear (board-webhook moves attempt teardown, alert moves never touch the board), ping role, the queue board's post/remove/interrupted-post recovery |
| Admin activity (streamed)  | `recentAdminActions(40)` — the append-only `AdminAction` log (coverage is partial; see the log's call sites)                                                                                                                                                                                                                                                                                                                                                                           |
| Roll call                  | `openRollCall` / `closeRollCall` (confirm, real counts; signups and the draft only, refused while no night is set or a match-night poll decides it) over the season settings' stale-form claim (`src/app/actions/admin-season.ts`); who is in, who isn't, and the stragglers as Discord mentions |
| Match night poll           | `createMatchNightPoll` (self-filling grid: ticked days × hourly starts, default every day noon–6 PM league time; closing time; optional Discord post), `closeMatchNightPoll` (confirm), `setMatchNightPollClosing` (extend/reopen), `announceMatchNightPollResult` (once per close), `deleteMatchNightPoll` (`DangerSubmit`, the question), and the winner into the Match night box via `setMatchSchedule` (`src/app/actions/admin-match-night-poll.ts`)                                                                                                     |
| League news                | create/edit/pin/delete (`src/app/actions/news.ts`); optional Discord copy tracked by `discordMessageId` (edit PATCHes it, delete removes it), `@everyone` only when ticked                                                                                                                                                                                                                                                                                                             |
| Security                   | `revokeAllSessions` (confirm)                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Season handoff             | A completed authoritative season can be **closed into offseason** with `archiveCompletedSeasonAction`, or closed and replaced by `createSeason`; both use the shared completion/champion gate. From offseason, `createSeason` opens fresh SIGNUPS. An unfinished season uses the separate **Cancel season and enter offseason** `DangerSubmit`, which preserves saved data and parks any live auction. All controls carry rendered lifecycle claims; stale/replayed forms are refused. |

Off-page on `/seasons` (archived seasons only): the audit-only season JSON
download; offseason-only `reactivateSeasonAction` (confirm, rendered target
revision, exact phase restored, legacy live auction parked); and
**`deleteSeason` (DangerSubmit)** — the app's only unrecoverable action. The
adjacent JSON is explicitly not recovery; production deletion additionally
requires a recent signed full-database backup receipt. While another season is active,
reactivation is visibly locked and points the admin to the handoff controls.

Off-page and read-only, each admin-only with the same 404 for everyone else:
`/admin/activity` (the full admin log), `/admin/data-quality` (imported-game
box-score issues) and `/admin/health` (one season's signups and seats, check-in
rate, standin bookings and their lead time, Discord links and posts, and new
accounts per week, as counts; `?season=` picks any season;
`league-health-service.ts` over the pure `league-health.ts`).
The Inhouse tab's Inhouse players card sets any player's live MMR and
medal, signed up for the league or not (`setInhouseRating` over
`inhouse-rating-service.ts`; [inhouse](features/inhouse.md#queue)), and makes
or lifts inhouse and league bans; `/admin/inhouse-players` forwards there.

`/mod` is the moderators' own four pages (`src/lib/mod-tabs.ts`): To do, Teams &
signups, Bans & live MMR and Log. They render the admin cards with a
`StaffScope` that leaves out what a moderator can't do
([admin-and-operations](features/admin-and-operations.md#moderators)).

## 9. External integrations

**Steam** (`src/lib/steam.ts`): OpenID 2.0 login (one-shot browser state,
exact return-to and signed-field pinning, duplicate assertion rejection,
canonical Steam identity, check_authentication round-trip, 8s timeouts) and GetPlayerSummaries for
public persona name/avatar/profile URL (needs `STEAM_API_KEY`). OpenID returns
the SteamID64; the app never receives the Steam password. It stores the ID and
selected profile fields. The login and profile surfaces explain Steam/OpenDota
refresh behavior at the point of use. Failure rule: never overwrite a stored profile with
a placeholder — fetch failures return null and the upsert leaves existing fields
untouched. Login destinations are limited to validated same-origin relative
paths; the short-lived return cookie is secure in production, reset at each
kickoff, and consumed on success or failure.
The authenticated manual profile refresh has a durable 60-second
per-user/Steam-id claim, so duplicate tabs and function instances elect one
provider call and an outage cannot become a retry storm.

**OpenDota** (`src/lib/dota.ts`): match fetches (`/matches/{id}`, 12s cap),
per-player recent-match lists (8s; returns `null` for unreachable vs `[]` for
genuinely empty — callers use the distinction to blame the right thing),
league feeds (`/leagues/{id}/matchIds`, including amateur leagues), and rank medals (`rank_tier` +
`fh_unavailable`), scouting (`/players/{id}/wl` + `/heroes` + `/matches`, the last folded into
counts by `pub-scout.ts`), and player
profiles. These server-side requests send the relevant Dota account, match, or
league id; there is no OpenDota login. Selected rank, visibility, and scouting
fields plus imported match records persist locally. Optional
`OPENDOTA_API_KEY`. Budgets: one roster scan ≈ 10
recent-match lookups (stopping at the first that fails) + ≤12 match fetches
under a 25s deadline; the league feed
fetches ≤25 unknown ids per auto run; inhouse detection needs 4 of 10 lists to
agree on a candidate. Hero names are never fetched — `src/lib/heroes.ts` is a
static table, so no hero label depends on OpenDota being up. Rank/medal writes
follow never-overwrite-on-failure for an unchanged account. Changing the
effective account first clears the old medal/private-data/scouting snapshot;
every asynchronous write re-asserts the account it fetched, so another tab's
newer link or snapshot wins.
Manual medal/account refreshes share one durable 60-second per-user/account
claim. Captain auto-detection claims a 180-second per-captain/match allowance
only after rechecking the active phase, fixture, result state, and captain
permission; duplicate instances cannot multiply the roster fan-out.

**Discord** — three mechanisms (no gateway, no slash commands):

1. _Webhooks_ (`src/lib/discord.ts`): ~24 pure, tested message formatters +
   the transport (`sendTo`, 5s timeout, resolves false and never throws).
   Every runtime/admin/environment value passes one exact URL parser: HTTPS,
   `discord.com` or `discordapp.com`, canonical webhook path, and no port,
   query, fragment, or embedded credentials. Invalid values are never fetched.
   `sendDiscordMessage` validates and persists league-channel work before a
   bounded immediate transport attempt; returning true means durable queue
   acceptance, not proof that Discord already rendered it. Three webhooks form
   a fallback chain:
   league (`discordWebhookUrl`) ← inhouse board channel ← inhouse alerts
   channel, so an alert can never scroll the pinned board out of view. A
   fourth, the status card's (`leagueStatusWebhookUrl`), has no fallback: the
   card is one self-editing Components V2 message in #schedule
   (`league-status.ts` render, `league-status-snapshot.ts` read,
   `league-status-service.ts` service). A fifth, #live's
   (`liveWebhookUrl`), has no fallback either: live stream posts, edited when
   the stream ends ([discord](features/discord.md#live-streams)). Every
   send pins API v10 and `allowed_mentions: {parse: []}` — mentions happen
   only through an explicit server-chosen `MentionAllowlist`; untrusted names
   pass through `escapeDiscordText` (`src/lib/discord-escape.ts`). Webhook
   URLs are bearer credentials: never rendered to the client (masked
   fingerprints only), blank submit = no-op, clearing is an explicit action.
2. _Bot token_ (`src/lib/discord-roles.ts`, env `DISCORD_BOT_TOKEN` +
   `DISCORD_GUILD_ID`): the self-serve inhouse ping-role toggle
   (`setPingRole`), the inhouse ban role (`setInhouseBanRole`), the
   Standin role kept on the season's standins and free agents
   (`setStandinRole`, driven by `standin-role-service.ts`), the Captain role
   kept on the season's captains (`setCaptainRole`, driven by
   `captain-role-service.ts`), the self-serve Live Pings toggle
   (`setLivePingRole`), the OAuth
   `guilds.join`, a direct message to the one person who must act
   (`sendDirectMessage`: a medal approval's request and answer), and the
   `getPingHealth` diagnostic (hierarchy + permission math). Role assignment needs **Manage
   Roles** with the bot role above the target; automatic joining needs **Create
   Invite**, and the bot token must belong to the OAuth application's client id.
   Administrator is neither needed nor recommended. Missing any config piece
   makes the feature invisible, never half-working.
3. _OAuth linking_ (§2): `identify` (+ conditional `guilds.join`) receives the
   basic Discord user response; the app persists only `discordId` and
   `discordName`, does not request email, and discards the temporary access
   token after the callback/join attempt. The bot subsequently reads membership
   and role ids for linked accounts. A failed join never fails the link. A
   versioned one-shot cookie binds state, PKCE verifier, and the initiating site
   user; duplicate callback parameters and a session swap are rejected before
   token exchange. Configured webhook messages send public player, team,
   schedule, and result data plus explicit user mentions to Discord. Unlinking
   a local account cannot erase messages already delivered there.

**Twitch** (`src/lib/twitch.ts` pure, `src/lib/twitch-api.ts` calls, env
`TWITCH_CLIENT_ID` + `TWITCH_CLIENT_SECRET` + `TWITCH_EVENTSUB_SECRET`, all
three or none): Connect Twitch is a scope-less OAuth sign-in that proves a
player's channel and keeps only its id, login and display name (the token is
dropped); an app access token subscribes each connected channel to EventSub
(stream.online, stream.offline, channel.update v2) by webhook to `POST
/api/twitch/eventsub`, which checks the HMAC signature and the 10-minute
replay window before reading anything; Helix `GET /channels` reads a stream's
title and category. Helix `GET /streams` verifies match and player broadcasts. Each
league uses its own settings and touches only subscriptions with its own
callback. Without the env the feature is
invisible ([discord](features/discord.md#live-streams)).

The overarching failure-tolerance rule: **a Discord failure can never fail or
roll back a database write.** League-channel work uses the globally ordered
`LeagueAnnouncement` outbox; inhouse result/correction work uses the
per-lobby-ordered `InhouseAnnouncement` outbox. Both retry with tokened leases
and backoff and both are at-least-once across the unavoidable Discord
accept/our-commit gap. Series, champion, reminder, and honor markers add
90-second recoverable claims plus stable generation dedupe, closing death
before enqueue and between enqueue/finalization. Inhouse completion
reconciliation similarly rebuilds a missing RESULT event/Elo snapshot from the
committed lobby source.

Ordinary low-collateral league actions enqueue immediately after their domain
transaction rather than in that same transaction. Once enqueued they are
durable and ordered, but a process death in the narrow domain-commit-before-
enqueue call gap can still omit one of those non-marker-backed notices. Queue
alerts and the live board use their separate best-effort/reservation contracts;
they must not be described as outbox-exact.

## 10. Testing model

Five layers (depth and the doctrine behind each in CLAUDE.md and
`docs/features/concurrency-and-testing.md`):

1. **Unit** — `npm test` (`vitest.config.mts`, node environment, no jsdom):
   `src/**/*.test.ts` beside every pure lib. Because components can't render,
   focused **source-guard suites** parse component/page/action _source text_ to
   pin wiring, including `src/components/room-source-guards.test.ts` (both rooms route
   through the extracted pure modules, every fetch carries `signal:`,
   sequences minted before the await, exactly two chime call sites),
   `src/app/admin/admin-copy-guard.test.ts` (copy must name real controls;
   bans historically wrong claims), `src/app/dashboard-guards.test.ts`
   (draft-night countdowns carry `passedLabel`), and
   `src/components/danger-submit.test.ts` (the five no-undo actions stay
   behind type-to-confirm). Script tests (`build-db`, `backup-db`, etc.) live
   under `src/lib/` because of the include glob.
2. **Integration on SQLite** — `npm run test:integration`
   (`vitest.integration.config.mts`, dedicated `prisma/test.db`, schema pushed
   once, every table wiped per test): 44 `.itest.ts` files exercising the
   services with `@/lib/dota` and `@/lib/discord` sends mocked (formatters
   real) — except the two real-HTTP suites that run the actual Discord
   transport against in-process `node:http` stand-ins.
3. **The same suite on Postgres** — `npm run pg:up`, point `PG_TEST_URL` at the
   local `ld2l_pgtest` database, `npm run test:pg`, `npm run pg:down` (do not
   skip pg:down — it restores the SQLite provider), then unset the URL. The
   suite truncates every league table: `assertPostgresTestUrl` accepts only the
   exact scratch names `ld2l_test`/`ld2l_pgtest`, and the management commands
   additionally refuse non-local hosts. Never use a production/shared URL.
   SQLite serializes writers, so raced tests
   (`factories.raceAll`) run concurrently _only_ here, and the deterministic
   race-hook seam tests (`src/lib/race-hook.ts` — a test-only fault injector
   with 56 labeled production seams across 12 modules) provide exact
   interleavings. Pre-transaction seams can also run on SQLite; lock-sensitive
   in-transaction races require Postgres. This is the only run where the
   concurrency guards are exercised for real.
4. **The mutation ratchet** — `npm run test:mutation` (verify) /
   `test:mutation:discover` (extend), `scripts/mutation-guard.mjs` + committed
   `test/mutation-baseline.json`: recursively rejects omitted claim-bearing
   source files, deletes each guarded `updateMany` WHERE predicate, and requires
   a real pg test failure rather than a transform/runner failure. Currently 115
   live claims — 73 protected and 42 documented equivalent mutants, each with a
   reviewable justification; zero claims are unclassified. CI runs it as a
   4-shard matrix. Caveat: it models exactly one
   guard shape — early
   returns and count-check-then-throw guards are invisible to it and covered
   by hand-written tests instead.
5. **Three Playwright suites**, each on its own DB and port, so they never
   touch dev.db: `npm run test:e2e` (`e2e/`, `prisma/e2e.db`, :3210 —
   signups/draft phase: two-context live bidding, poll-resilience via hung
   endpoints, the full inhouse lifecycle); `npm run test:e2e:mid` (`e2e-mid/`,
   `prisma/e2e-fixture.db`, :3212 — mid-season reads plus player/captain/admin
   match-night writes and geometry tripwires); and
   `npm run test:e2e:postseason` (`e2e-postseason/`,
   `prisma/postseason-e2e-fixture.db`, :3214 — live and completed brackets,
   desktop/mobile tracing and keyboard scroll, zero-import recap, locked admin
   capabilities, inconsistent-title suppression, and archived champion
   discovery). They run sequentially because Next permits one dev server per
   repo directory.

CI (`.github/workflows/ci.yml`) runs: types + unit + SQLite integration; the
integration suite on PostgreSQL 18, started by a step (`scripts/ci-postgres.mjs`:
mirror.gcr.io, then ECR Public, then Docker Hub, no secret); the 4-shard
mutation matrix; and all three Playwright suites sequentially. CI invokes the release
classifier against the PR/push event base as a conservative job-selection
optimization; only a narrow presentation-path allowlist may skip the Postgres
job, and the mutation job also skips when `needs_mutation` is false (only
pages/components, assets, docs, or tests the Postgres suite never loads
changed; `mutation-nightly.yml` re-verifies main daily). Release
authorization separately extracts the classifier
blob from the resolved canonical production commit and runs it against the
candidate, requires a fetchable ancestor base, and parses the exact
NUL-delimited Git status stream. If the trusted blob is unavailable, every
strict/impact gate is selected rather than trusting the candidate to classify
itself. Schema-neutral
application changes use the standard lane. Schema/migration/build/scheduler
surfaces, unexpected statuses, policy changes, and unknown paths are strict.
Only allowlisted docs and test paths are neutral companions; sensitive-path
tests and policy/runbook docs remain strict, and neutral-only changes cannot
create the UI fast path. Event-base classification never authorizes production:
a strict canonical delta still requires every strict job to have passed.
Destructive local commands (including `db:push`) are gated by
`scripts/assert-local-db.mjs` and per-script URL guards; refusal output redacts
credentials, path, and parameters;
the fixture/e2e databases and guarded Postgres databases are deliberately
separate. CI's ordinary SQLite job uses `file:./ci.db`, while Playwright's base
job starts from its dedicated `prisma/e2e.db`; neither can inherit or target a
remote connection, and the browser fixture never touches `dev.db`.

## 11. Production deployment and recovery

**Status: live.** Production is one self-hosted box, `ggd2l-1`; both
leagues moved there from Vercel and Neon on 2026-10-17
([DECISIONS](DECISIONS.md#hosting)). This section describes the box.

**Ingress and runtime.** Each league's hostname is a proxied Cloudflare CNAME
to a Cloudflare Tunnel; `cloudflared` on the box hands requests to Caddy on
127.0.0.1:8080, which routes by host to the league's live slot and serves
`/_next/static/*` from a per-league union of every build's static files.
Nothing listens publicly but SSH. Each league has two slots (`a` and `b`: US
3001/3002, Europe 3011/3012), each `next start -H 127.0.0.1 --keepAliveTimeout
75000` from a release directory built on the box at an exact commit;
`ggd2l-us@.service` and `ggd2l-eu@.service` run them, and only the live slot
is enabled. Caddy removes `X-Vercel-Forwarded-For`, `X-Real-IP` and
`X-Middleware-Subrequest`, sets `X-Forwarded-Proto` and `X-Forwarded-For`, and
passes `Host` through. A promote restarts the target slot clean, swaps the
league's Caddy mode file and reloads Caddy; a rollback is a promote of the
previous release. Every slot start deletes `.next/cache/fetch-cache`, because
Next keeps cache tag state only in a process's memory. A slot's user can write
only `.next/cache` and `.next/server/route-cache` (Next's response cache for
prerendered routes) of its release (`RELEASE_WRITABLE_DIRS`), and each process
holds one Prisma pool (`src/lib/prisma.ts`). One fixed
`NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` per league keeps action ids stable
across releases. PostgreSQL 18 holds both leagues' databases on
127.0.0.1:5432. `ops/selfhost/` is the kit, and `ops/selfhost/README.md` its
runbook.

**Deploy marker.** `LEAGUE_DEPLOY_ENV` (`leagueDeployEnv`,
`src/lib/deploy-env.ts`) is `production` or `staging` on the box and absent
everywhere else. Declared, it makes `publicOrigin(req)` (the same-origin
guard and every redirect) and `providerReturnBase(req)` (the Steam and
Discord callbacks) answer `APP_URL`, and opens Discord writes only for
`production` (`discordMutationsAllowed`); absent, all three behave as they
always did, and Vercel previews stay closed. Every box unit runs the env
contract (`ops/selfhost/agent/env-contract.mjs`) before it starts and refuses
an environment without a valid marker, with any `VERCEL*` or Neon key, with a
`NEXT_PUBLIC_LEAGUE_REGION` other than its league, with an `APP_URL` that
isn't a bare origin (in production, exactly the league's canonical origin),
or with database URLs that aren't the league's app role on 127.0.0.1.
`/api/health/release` reports `site` and `deployEnv`, so a release can see a
build baked with the wrong origin or a staging environment serving
production.

**Environment gate.** `scripts/validate-prod-env.mjs` runs first for a
production build (on the box, `scripts/vercel-build.mjs` with
`NODE_ENV=production`; the name is kept). It requires PostgreSQL
`DATABASE_URL` and `DIRECT_URL`
that name the same logical database, schema, username (and, for recognized
managed providers, the same project). On the box both are the same URL for
the league's non-owner app role (`ggd2l_<lg>_app`); the migration process
alone gets the owner role (`ggd2l_<lg>_owner`) in both variables, and the
agent's grants check (`ops/selfhost/sql/runtime-grants.sql`) attests that the
app role can read and write every table and owns nothing. It rejects a custom-provider pair unless hostname and effective port
also match; only the reviewed Neon and Supabase forms normalize distinct
pool/direct endpoints. It rejects a pooler as `DIRECT_URL`, a known direct
endpoint as `DATABASE_URL`,
and the obsolete `PRISMA_ACCEPT_DATA_LOSS` escape hatch. It also requires
distinct, non-placeholder `AUTH_SECRET`, `BACKUP_RECEIPT_SECRET`, and
`CRON_SECRET` values of at least 32 characters (the cron credential is capped
at 512 characters and may not contain whitespace); a configured non-placeholder
`STEAM_API_KEY`; complete-or-absent Discord OAuth and bot/guild pairs; no
production `DISCORD_API_BASE`; at least one valid, unique individual SteamID64 in
`ADMIN_STEAM_IDS`; identical canonical HTTPS origins in `APP_URL` and
`NEXT_PUBLIC_SITE_URL`; and dev login unset or exactly `false`.
`BUILD_DB_DRY_RUN` is retired and must be unset.
`PRISMA_SCHEMA_DISABLE_ADVISORY_LOCK` is rejected so concurrent migration
commands retain Prisma's database lock.
Errors identify fields without echoing their values. Production has no
first-user bootstrap path. Secrets belong in root-only files under
`/etc/ggd2l/` that systemd hands to the process, never literal command
arguments, source, logs, or chat. Cloudflare stores the same cron value only
as encrypted `AUTOMATION_SECRET`; the reviewed, non-secret `AUTOMATION_URL`
remains pinned in the Worker's `wrangler*.jsonc`.

**Build and schema order.** The database gate in the build deliberately
contains no writer. In production, `build:vercel` (`scripts/vercel-build.mjs`,
which the agent runs on the box as the unprivileged `ggd2l-build` user from a
clean clone at the exact commit) validates
the environment → switches the Prisma provider to PostgreSQL → validates the
checksum-pinned committed migration set → generates the client → attests the
exact migration ledger, Prisma schema, and required PostgreSQL-native objects
read-only through `scripts/production-schema-check.mjs` → runs the Next
production build, with Next's own type check skipped on the box
(`GGD2L_SKIP_BUILD_TYPECHECK=1`; CI type-checked the exact commit). Without
`NODE_ENV=production` both gates skip silently, so the agent requires their
pass lines in the output. Pending, missing, failed, extra, or changed
migrations and schema/native-object drift stop compilation instead of being
applied implicitly. Development and local builds attest nothing, and no build
deploys migrations. The subsequent Next build
still receives its runtime environment, so application build code must remain
side-effect-free; the read-only guarantee belongs to the database gate, not to
arbitrary application code.

Database expansion is a separate controlled operation. From a clean ephemeral
checkout whose `HEAD` is the reviewed full 40-character commit, the operator
runs `npm run db:migrate:release -- --apply <reviewed 40-character HEAD SHA>`;
on the box `agent migrate` runs that script from a tools clone at the commit,
as the league's owner role, with `VERCEL_ENV=production` set only in that
process.
The guarded wrapper binds approval to that exact checkout, validates production
configuration and immutable migration SQL, requires `VERCEL_ENV=production`,
refuses root or `prisma/` `.env` files that Prisma could auto-load afterward,
runs the read-only data preflight, applies `prisma migrate deploy` through the
direct connection, and then runs the same exact postflight. It has no
abbreviated-SHA or build-environment mode-flag shortcut. Migrations land before
the candidate application is promoted and must remain backward-compatible with
the currently serving release. Production has no data-loss override and never
uses `prisma db push`. The wrapper enforces these technical gates, but cannot
prove human approval, exact-SHA CI success, backup and drill evidence,
scheduler propagation, or lease drain; operators must verify and record every
applicable prerequisite before invoking it.

This split is also the release boundary: schema-neutral UI/app candidates need
neither a fresh release backup nor a scheduler pause. A strict classification
always requires full CI and review, but does not by itself imply a database
release or scheduler pause. Separate database-release and scheduler-impact
flags (`needs_db_release` and `needs_scheduler_pause`) select fresh recovery
evidence and/or the 15-minute pause propagation bound, two missed slots, and
90-second lease drain before the explicit writer.

**Migration history and existing databases.** The first committed migration is
an immutable baseline of the last production schema managed with `db push`;
the second is the additive release-readiness change, and the third adds
`AutomationRunState` plus the league announcement outbox. A fresh database
applies all three in order. An existing untracked database must first pass
`db:migrate:baseline-check`: its semantic Prisma schema and every relevant
public-schema object must exactly match the pinned baseline, and the current
data must pass the release preflight. Only then may an operator run the guarded
`db:migrate:baseline-resolve`, which records the baseline as applied before
`migrate deploy` adds the later migrations. A database with an existing,
partial, failed, or unexpected migration history is rejected instead of being
silently adopted. The release migration preserves the legacy Dota column and
old-writer compatibility triggers for one rollback window; rollback means
promoting the previous application build, not attempting a destructive SQL
down migration. The automation/outbox tables are additive and safe for that
older binary to ignore.

**Scheduler and health launch gate.** No systemd timer, in-process cron or
Vercel cron calls the automation route. Each league's Worker
(`ops/cloudflare-automation-worker/wrangler.jsonc`, Europe's
`wrangler.europe.jsonc`) is its sole clock: it pins the reviewed production
`AUTOMATION_URL`, declares one `* * * * *` Cron Trigger, disables
`workers.dev`, and requires only encrypted `AUTOMATION_SECRET`. That secret
must equal the league's `CRON_SECRET` on the box; it is a machine boundary,
never a browser credential or URL/query value. The Worker
throws for every redirect, non-200, oversized/invalid response, or body other
than `SUCCEEDED`, making the Cron Event fail visibly. The next minute's
invocation and persisted recovery primitives own retry, while observability
owns alerting.

Cloudflare Workers Free currently permits 100,000 requests/day, five Cron
Triggers/account, 50 external subrequests/invocation, 10 ms CPU per Cron
Trigger, and 15 minutes wall time. Each league's Worker consumes about 1,440
scheduled invocations/day, one trigger, one external fetch per invocation, a 65-second
timeout, and a bounded 2 KiB parse. Those limits are shared provider state, not
an application guarantee, so initial-launch or scheduler-change evidence must
re-check capacity and current
[Cloudflare Workers limits](https://developers.cloudflare.com/workers/platform/limits/).

The runtime contract: `/api/health/live` returns 200 without dependency work;
`/api/health/ready` returns 200 with the target database and 503 when that
probe fails; unauthenticated/incorrect-auth cron is 401; POST `/api/sync` is
405; GET `/api/sync` is a read-only `updated`/`watch`/`cursor` response; and a
manual Admin run can complete (on a fixture server or the rehearsal, never a
candidate). The
exact reviewed SHA is built on the box as a production candidate with the
league's production configuration; its read-only database gate attests the
actual production database. The candidate starts in the league's idle slot,
reachable only on 127.0.0.1, and passes the shared smoke
(`ops/selfhost/smoke/smoke.mjs`, the same script CI's postgres job runs on its
own build): the probes, release identity, database-backed pages, the
same-origin guard, the sign-in redirects, image resizing and the overlay. The
smoke never calls `/api/sync` or `/api/health/automation`, which would cache
automation state in the candidate's own process. That exact release is then
promoted without rebuilding. The production Cloudflare Worker always targets
the canonical origin, never a candidate or a staging slot. Immediately
after a controlled production promotion, the sole Cloudflare trigger must
produce two consecutive authenticated one-minute 200/SUCCEEDED invocations,
and `/api/health/automation` must return 200. The evergreen Admin →
Automation card must show those attempts and successes, Source = Scheduled
cron, cleared leases, and zero consecutive failures. The manual control must
complete under Source = Admin manual run while idle and refuse to overlap an
active scheduled lease. Alerts go to Discord: each scheduler Worker reports
its league's failing passes from outside the box, and the box reports failed
backups, drills and config archives, its disk, memory, swap and failed units,
stale passes and the lobby bot (`ops/selfhost/backup/discord-alert.mjs`).
healthchecks.io dead-man pings still go out if their URLs are configured.
The pinned-commit promotion, release evidence, traffic freeze, rollback,
recovery, and secret-rotation contract lives in
`docs/PRODUCTION-OPERATIONS.md`.

**Application rollback sequencing.** The Cloudflare clock is independent of a
slot rollback. A schema-neutral rollback that preserves the authenticated
automation contract leaves the scheduler active, promotes the previous
release (`agent rollback`, which restarts it clean), verifies normal health,
and observes two scheduled successes. A
rollback that crosses a schema/scheduler boundary, predates that contract, or
has uncertain compatibility deploys the committed `wrangler.paused.jsonc` through
`npm run scheduler:pause`; its empty `crons` array removes every Cron Trigger
without relying on dashboard-only drift. Wait the full 15-minute propagation
bound, prove no Scheduled cron attempt lands across two further expected minute
slots, then wait at least 90 seconds after the last possible attempt and verify
the admin health card shows no active owner. Never delete or overwrite a live
lease.
Promote the previous tested application build while leaving the additive
migrations/tables intact, then verify Steam login, the current schedule, and a
known database-backed read. Verify live/ready only if that release exposes
those probes. Never use `/api/sync` as a rollback health check: an older build
may still mutate state on GET. Keep scheduling disabled if that build predates
the authenticated route and point platform probes at endpoints that exist in
the rollback release. After the forward repair is deployed, re-enable the
one-minute bearer-authenticated Cloudflare trigger from the reviewed Worker
configuration and repeat the two-consecutive-success gate. A data incident
follows the rehearsed restore path below, never an improvised SQL down
migration.

**Database backups.** `npm run db:backup` prefers `DIRECT_URL`, translates the
connection into dedicated libpq environment fields rather than passing a URI
or password in argv, and produces a non-empty dump under a random temporary
name. The backup directory is forced to `0700`; backup, SHA-256, and sanitized
database-identity metadata files are `0600`. They are renamed from
same-directory temporaries only after checksum creation, and every
partial/published piece is removed if any step fails. SQLite uses its online
backup API and verifies the resulting snapshot with `PRAGMA integrity_check`
instead of byte-copying a potentially live WAL database; it uses Node's
built-in `node:sqlite` (22.16+, no `sqlite3` CLI) and fails rather than
falling back to an inconsistent copy.
`npm run db:backup:verify -- backups/<file>` checks the sidecar
filename/digest and artifact modes. With `BACKUP_RECEIPT_SECRET` configured it
also signs a portable receipt naming the artifact digest, kind, creation and
verification times, and credential-free logical database identity. Production
`deleteSeason` accepts only a same-database PostgreSQL full-dump receipt whose
backup and verification are both less than 24 hours old. Unknown-provider
identity includes hostname and effective port so a receipt cannot cross between
clusters listening on different ports; reviewed Neon/Supabase pool/direct forms
normalize to their managed project identity. The season JSON is an
audit archive with no restore path and cannot satisfy that gate.
On the box each league's `ggd2l-backup@<lg>.timer` runs those two scripts
every hour as the app role (so receipts keep matching the database), without
the receipt secret, then gzips the dump, encrypts it with `age` to Tim's
offline key and copies it to the `ggd2l-backups` R2 bucket; there is no
point-in-time restore, so the recovery point is the newest hourly dump.

**Recovery proof.** A checksum proves byte integrity, not that SQL is parsable,
complete, or compatible. `npm run db:backup:rehearse -- <backup.sql>` accepts
only the exact guarded local `ld2l_restore_test` target, verifies the digest
and private file modes (plus signed metadata when a receipt secret is
configured), recreates the database from `template0`, restores with
`psql -X`, `ON_ERROR_STOP`, and one transaction, then requires exactly one
application schema. Against that discovered schema it runs migration
preflight, deploys the reviewed migrations from an isolated Prisma workspace,
and only then runs the same full schema/migration/native-object postflight. The
legacy mode preserves its additional baseline-adoption step before preflight.
CI also asserts that known legacy User and Season fixture rows survived the
round trip. On the box the same rehearsal runs weekly per league
(`ggd2l-drill@<lg>.timer`, as the scratch-only `ggd2l_rehearsal` role) and
before every production migration (`agent drill`), with the result recorded
before the backup is trusted for recovery.
