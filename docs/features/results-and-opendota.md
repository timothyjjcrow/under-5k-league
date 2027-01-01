# Results, OpenDota imports and automatic sync

How a played Dota game becomes a GGD2L result: the OpenDota client, the one
import funnel every path uses, the Valve league feed, the scheduled worker that
imports results unattended, and the player data (medals, private-data flag,
report cards) that rides the same API. Main files: `src/lib/dota.ts`,
`match-import.ts`, `import-candidates.ts`, `result-sync-service.ts` (pure timing
in `result-sync.ts`), `automation-service.ts`, `automation-gate.ts`,
`player-data-refresh.ts`, `benchmarks.ts`.

## OpenDota client (`src/lib/dota.ts`)

- **What lives there.** SteamID64 to `account_id` conversion, match, league and
  account id/URL parsing (`parseMatchId`, `parseLeagueId`, `parseAccountId`)
  and every OpenDota fetch. `OPENDOTA_API_KEY` is optional; it only raises the
  rate limit. On the self-hosted box both leagues call OpenDota from one IP
  address and share its anonymous limit. Neither has a key yet: watch the
  journal for 429s on busy evenings before getting one.
- **Never fetch hero names.** `heroById` (`src/lib/heroes.ts`) is a static
  table, so no hero label depends on OpenDota being up.
- **Keep "unreachable" distinct from "nothing there".** `fetchRankTier` and
  `fetchPubStats` return `ok: false` on a 429, 5xx or timeout;
  `fetchRecentMatchIds` and `fetchLeagueMatchIds` return `null`, never `[]`.
  Never overwrite stored data with a failed fetch, and never report a scan that
  couldn't reach OpenDota as "found nothing" (admin, captain and automatic
  paths all say it "proves nothing"). `fetchPlayerRankTier` collapses both into
  `null`: use it only where a null can't overwrite a medal (the signup fetch).
  Unattended callers also pass a deadline (`OpenDotaFetchOptions`).
- **Write `BigInt("…")`, never a `123n` literal.** `tsconfig` targets ES2017.

## The import funnel (`src/lib/match-import.ts`)

Captain report, admin import, league feed and roster scan all end in
`importGameForMatch`. Tests: `test/integration/match-import.itest.ts`,
`import-lineups.itest.ts`, `result-sync.itest.ts`.

- **Classify strictly by roster.** Pure `classifyGame` accepts a game only when
  at least `minPerSide` known accounts per team (3, capped by team size) sit on
  opposite sides, and fails closed if one account is linked on both rosters.
  `gatherTeamAccounts` counts standins booked on the match for their team; a
  released but registered player is mapped for attribution only (`teamId` null).
- **A COMPLETED match takes no more games, on any path.** A late import must not
  rewrite a decided series or an admin's manual/forfeit ruling; amending is
  admin work (Reopen a manual score, remove an imported game). A series never
  exceeds `bestOf` games. Imports also refuse archived seasons and fixtures
  whose results are locked in the current phase (`matchResultsOpen`).
- **Re-check everything in the write.** No transaction spans OpenDota IO. After
  the fetch, one Serializable transaction re-asserts not-COMPLETED, `bestOf`,
  the lifecycle, the fixture window, captaincy and (for scans) admin
  exclusions, and re-classifies against current rosters. Failures throw `ImportRaceError`,
  caught outside.
- **Let the unique indexes dedupe.** `Game.dotaMatchId @unique` is the real
  arbiter against a concurrent import. `DotaMatchClaim` (one row per Dota id,
  `LEAGUE` or `SCRIM`) stops one game counting in both the league and scrims,
  whose results stay in a separate table so scrim stats never leak into league
  roll-ups.
- **The Match row is a projection of its games.** The Game, the derived score
  (`deriveSeriesProjection`) and the result cursor commit together, so a crash
  can't leave a Game on a 0-0 SCHEDULED match that every scanner then skips.
  `recomputeSeries` is a retried compare-and-swap: a stale caller must never
  revert a completed 2-0 to a live 1-0 (seam
  `match-import.recomputeSeries.beforeSwap`).
- **Run external effects after commit.** A decided series announces once
  (`announceSeriesResultOnce`, see `discord.md`), advances the bracket
  (`advancePlayoffBracket`) and closes out week honors, whichever path finished
  it. A failed effect never undoes the result; the worker re-runs bracket
  reconciliation and retries failed announcement markers.
- **A game belongs to the meeting it is closest to.** Teams meet more than once
  and an unimported fixture stays a candidate forever, so a game must be inside
  the fixture's window (`isWithinLeagueResultWindow`) and strictly closer to it
  than to any other eligible meeting of the same teams, scrims included
  (`claimsGame`; ties refuse).
- **Import only the real series.** `pickSeriesGames` splits candidates into
  sessions on `SERIES_SESSION_GAP_MS` (longer for a two-lobby Bo2), keeps the
  largest session and stops at the clinch, so a bonus game after a 2-0 never
  records 2-1. The roster scan (`autoDetectGamesForMatch`, capped by
  `SCAN_BUDGET_MS`) and the league feed both use it.

## Manual import controls

- **Played series with missing stats.** Verify the final score first. For a
  regular-season Bo2 or playoff Bo3 with some games imported and neither
  team clinching from those imports, select **Played game without stats** in
  Admin tools. Enter a final score that includes every imported win. A
  previously ruled final can be converted in place at the same score and
  winner until the usual round locks apply.
- **League ticket was missing** records the confirmed reason on the match
  page and in the audit log. Leave it unchecked for a delayed feed or
  unknown cause. With zero imports you can select this option directly.
  Choose **Save played result**. Standings, Elo and Discord treat the result
  as played. All imported stats remain intact. Missing games get no player
  lines or Dota match claims. Weekly honors still require complete stats.
- **Reopen for import** restores the imported score, clears the ticket note
  and resumes sync. Add recovered games by ID while corrections are open.
  Use **forfeit / ruling** only for an actual awarded result.
- **One control, two callers.** `MatchImportControls`
  (`src/components/match-import-controls.tsx`) takes its server actions as
  props: the admin's `importGameAction`/`autoDetectAction`
  (`src/app/actions/admin-schedule-results.ts`, via `admin-match-tools.tsx`) or
  the captains' `captainImportGame`/`captainAutoDetect`
  (`src/app/actions/match-report.ts`, via `src/app/matches/[id]/report-result.tsx`).
  It is one `<ActionForm>` with a `detect`/`import` intent, so results toast.
  `admin-copy-guard.test.ts` and `match-import-controls.test.ts` pin the button
  names ("Auto-fetch games", "Add game") and the wiring. One line at a time
  sits under the field: the help while it is empty, then what the typed text
  will import, or in red that no match ID was found in it.
- **Captains import; only admins type a score.** Guards live in
  `src/lib/match-report-service.ts` (`test/integration/match-report.itest.ts`):
  active season, results open for the phase, match not COMPLETED, viewer
  captains a side. The write re-asserts captaincy (`expectedCaptainId`), a
  pasted id is held to the fixture window (`enforceFixtureWindow`), and
  Auto-fetch takes a per-captain, per-match cooldown (`claimProviderCooldown`).
  Manual score entry (`recordResult`) stays admin-only.
- **Admin controls are the override.** Admin Add game skips the fixture-window
  check, and admin Auto-fetch passes `ignoreSkips`, so a game removed by
  mistake is one click from coming back. They are the ONLY way back: every
  other path honors removals (`respectImportSkips`) — automatic sync, the
  league feed in both modes (the admin's manual "Sync league games" included),
  a captain's Auto-fetch and a captain's pasted id (`reportImportGame`). A
  pasted removed id is refused before any OpenDota call or cooldown, telling
  the captain to ask an admin; manual league sync skips removed ids before
  fetching them and its toast counts them and names the way back. Both pinned
  in `test/integration/import-removals.itest.ts`.
- **Bust the caches after an import.** Both action files call `refreshGames()`,
  which expires `"games"` and `AUTOMATION_GATE_TAG` and revalidates the layout.

## Valve league feed (`syncLeagueGames`)

- **What it is.** A season with `Season.dotaLeagueId` (admin `setLeagueId` in
  `admin-season.ts`) reads `/leagues/{id}/matchIds`, so no public match data is
  needed. The league is registered at dota2.com/league; games are tagged by
  hosting private lobbies with the id. "Sync league games" runs
  `syncLeagueAction` (`admin-schedule-results.ts`). A `null` id list is an
  unreachable feed: say so, not "imported 0 of 0".
- **Buffer per fixture, then import in play order.** The feed lists newest
  first. Classify against every fixture the rosters fit, attribute by closest
  kickoff, run `pickSeriesGames`, then import oldest first; a failed earlier
  game stops later ones leapfrogging it. COMPLETED fixtures and full `bestOf`
  fixtures never take a game. A game a booked scrim may own (a scrim hosted
  with the ticket) is never imported here: a complete pass returns it in
  `scrimCandidates`, and every caller hands those to `recordScrimGamesFromFeed`
  ([scrims](stats-and-side-games.md#scrims)).
- **Bound automatic runs and remember their work.** `auto: true` fetches at most
  `AUTO_SYNC.LEAGUE_MAX_FETCHES_PER_RUN` unknown ids per run (a typo'd league
  id can list thousands). Fetched payloads persist as `ImportCandidate` rows
  (bounded evidence, `IMPORT_CANDIDATE_TTL_MS`, revision-fenced writes) and are
  reclassified every pass, because a roster, standin or fixture repair can make
  a skipped game importable. Provider failures retry, then become
  `NEEDS_REVIEW` after `IMPORT_CANDIDATE_MAX_ATTEMPTS` for an admin to retry or
  ignore with a reason (`src/app/actions/import-progress.ts`). A retryable
  failure never becomes a permanent exclusion. Manual sync skips the fetch cap
  and the legacy skip list, but never admin removals.
- **One stuck feed game holds every feed import, on purpose.** While any feed
  game is in review, still in its retry backoff, or failed this pass,
  discovery is incomplete and no fixture imports from the feed: a partial
  newest-first buffer can't prove the real series (a counted 4v5 skipped as
  game 1 would record game 2 alone as the series). Don't import around it.
  The result says why: `waitingOn` lists those games, and `blocked` means
  discovery stopped on nothing else (no fetch cap, deadline or failure this
  pass). Manual sync's toast names a game whose details failed and points at
  Saved import progress. Per-fixture blocking and an alert are deferred
  ([decisions](../DECISIONS.md#deferred-on-purpose)).
- **Admin removals exclude a game from every import but the override.**
  `removeGame` writes an `ImportSuppression` row, deletes the game and
  releases its `DotaMatchClaim` in one transaction; importers re-check
  suppressions in their write, and the toast says no sync or captain can
  re-import it and points at Auto-fetch games. Without it auto-sync
  re-imported a removed game within minutes. The two admin overrides are
  listed under "Admin controls are the override" above. The legacy
  `importSkip:<season>` and `leagueSyncSkip:<season>` Settings are still read,
  never written; a corrupt legacy `importSkip` fails closed.

## Automatic result sync

- **The scheduler is the only clock.** `GET /api/cron/automation` checks
  `Authorization: Bearer <CRON_SECRET>` first, then `runAutomation`
  (`automation-service.ts`) takes the single global lease and runs
  `runResultSync` within `AUTOMATION_WORK_BUDGET_MS`. Pages, `/api/sync` and
  anonymous polls never run maintenance. The one exception is a signed-in
  room poll that wins a 2s `claimThrottle` (the inhouse room's only when its
  snapshot shows a resolver due, [inhouse](inhouse.md#scope-and-where-it-runs)):
  it resolves that room at once, and it never scans OpenDota. The admin
  run-now action (`src/app/actions/automation.ts`) uses the same worker.
- **Keep the automation gate honest.** Before leasing, the route asks
  `getAutomationGateDecision` (cached under `AUTOMATION_GATE_TAG`) and answers
  `NOT_DUE` when nothing is due. A mutation that creates or moves due work
  (kickoff, import, queue join, reschedule) must expire that tag (`updateTag`
  in an action, `invalidateAutomationGateBestEffort()` elsewhere) or the worker
  may sleep until `AUTOMATION_GATE_HARD_HORIZON_MS`. Give a new automated step
  its own wake in the gate, and bump `AUTOMATION_GATE_VERSION` and its key when
  the snapshot shape or deadline rules change (`automation-gate-constants.ts`).
  The `MATCH_STREAMS` wake covers selected matches and active player broadcasts
  even between seasons. Version, cache key, tag and the tests that pin them move
  together. When two branches each bumped it, the merge takes a number above
  both, so neither build's cached decision is trusted.
- **Isolate steps and name failures.** Each `runResultSync` step checks its
  budget first (`canStartWork`) and fails alone, adding a stable issue or
  skipped code. Add new codes to `SAFE_WORKER_CODES` (`automation-service.ts`)
  or the run summary drops their names.
- **`/api/sync` is a read-only status snapshot.** Its GET returns
  `{watch, cursor}`; there is no POST handler (`route.test.ts` pins it). Never
  use it as a scheduler or health signal. `<ResultSyncPing>` (root layout,
  renders nothing) polls it every `WATCH_POLL_SECONDS` while `watch`, else
  `IDLE_POLL_SECONDS`, never while hidden, and calls `router.refresh()` when
  the cursor advances (pure `syncPingStep`). Its baseline is the server
  render's cursor (`initialCursor`), not the first ping, so a result landing in
  between still refreshes.
- **A page that keeps itself current skips the ping** like a hidden tab
  (`syncPingSkipsPage`: /inhouse, whose room polls and refreshes the page
  below when a game ends), and leaving it wakes the loop
  (`syncPingWakesOnNavigation`). The loop outlives navigations and reads the
  path from a ref: restarting it per page would reset its cursor baseline and
  refresh pages that just rendered. /inhouse tabs sent 128 of the US site's
  175 pings in an hour on 2026-10-11. The route still sends a 30-second
  `vercel-cdn-cache-control` (pinned in `route.test.ts`), which Vercel's CDN
  honored and the box ignores: there no edge caches it (the Cloudflare zone
  has no Cache Rules), so each ping is one cheap read, and a result reaches a
  parked tab within about a minute.
- **Bump the result cursor inside the write.** `stampResultChange(tx)`
  (`settings.ts`) sets `resultChangedAt` and a fresh `publicGameRevision`. Call
  it in the transaction of every write that changes results, games, box-score
  attribution or names shown on them; grep `stampResultChange` for callers.
- **Probe health elsewhere.** `/api/health/live`, `/api/health/ready` and
  `/api/health/automation` (worker freshness; see the README). The last one
  reads `stale` from each wake of a sleeping worker until the next scheduled
  pass finishes, so a monitor or release check must outlast one scheduler tick
  plus a full pass (`AUTOMATION_PROBE_ATTEMPTS` in `scripts/release-both.mjs`).

### Which matches get scanned

- **Only fixtures in their window.** Only REGULAR_SEASON and PLAYOFFS run. A
  match is due from `AUTO_SYNC.MIN_MINUTES_AFTER_KICKOFF` after `scheduledAt`
  until `WINDOW_HOURS` later while not COMPLETED; a LIVE series keeps scanning
  for games 2 and 3; a match with no kickoff is never auto-scanned. With a
  ticket, a booked scrim in its feed window (`scrimFeedDueWhere`, 8 hours) is
  due for the feed too, on the same throttle, but never for a roster scan.
- **League feed first, roster scan as fallback.** With a league id, one
  `syncLeagueGames({ auto: true })` runs per `LEAGUE_INTERVAL_SECONDS` behind
  the `leagueAutoSyncAt` claim. A fixture still missing after
  `LEAGUE_FALLBACK_MINUTES_AFTER_KICKOFF` (a LIVE series at once) falls back to
  the roster scan, for lobbies hosted with an old or wrong ticket. If the feed
  was unreachable, pending or out of time, delete the throttle claim (scoped to
  this run's exact stamp) so the next run retries.
- **A blocked feed keeps its claim.** A pass that stopped only on games in
  review or retry backoff (`blocked`) keeps the claim: the next tick could
  only stop on the same games, and rolling it back made the worker read
  `/leagues/{id}/matchIds` and run a full pass every minute for nothing.
  After every feed pass that ran, `syncDueMatches` records what it waited on
  in `leagueFeedWait` (`SETTING_KEYS.LEAGUE_FEED_WAIT`, pure rules in
  `src/lib/league-feed-wait.ts`, reads in `league-feed-wait-service.ts`), or
  clears it. While that pass's claim still stands and every recorded game is
  waiting to retry, the gate wakes the feed at their earliest
  `nextAttemptAt` instead of the throttle; a game in review keeps the
  ordinary 3-minute cadence, and a recorded game that clears (Retry next
  sync, Ignore this game, an import) drops the delay at once, because the
  gate re-reads the rows. Tests: "a league feed waiting on a stuck game" in
  `test/integration/result-sync.itest.ts`.
- **One roster scan per run, claimed.** A scan costs about a dozen OpenDota
  calls. Take the stalest `Match.autoSyncedAt`, win the global
  `rosterAutoSyncAt` claim (`SCAN_GAP_SECONDS`) so concurrent workers can't fan
  out, then claim the match with an `updateMany` that re-asserts
  `status: { not: COMPLETED }`: if an admin ruling or rival import decides the
  series in between, OpenDota must not be called (seam
  `resultSync.syncDueMatches.beforeMatchClaim`).
- **Back off on empty scans, not on outages.** Each empty scan increments
  `Match.autoSyncAttempts`, doubling the interval (`autoSyncIntervalSeconds`,
  capped at `MATCH_INTERVAL_SECONDS << BACKOFF_DOUBLINGS`); any import resets
  it, so a forfeit or private-data fixture costs a handful of scans. For
  `BACKOFF_GRACE_MINUTES` after the window opens the cap is
  `BACKOFF_GRACE_DOUBLINGS`, because league nights start late. An unreachable
  scan gives its increment back, a pending one keeps its turn, and one that ran
  out of time restores its exact claim and the throttle (seam
  `resultSync.syncDueMatches.beforeDeadlineRollback`).
- **A scan stops at the first lookup OpenDota can't answer.** Missing one
  player's recent games, a scan can't prove the series and imports nothing,
  so `autoDetectGamesForMatch` returns unreachable and pending at once
  instead of asking the rest (every caller, manual buttons included). The
  fixture keeps its turn and the throttle stands, so a slow OpenDota costs a
  pass one lookup timeout, not its budget. On 2026-11-21 `recentMatches` took
  about 12s (over `OPEN_DOTA_RECENT_TIMEOUT_MS`) for over an hour: each US
  pass waited out one fixture's lookups until its budget ran out, skipped
  every later step, and the scheduler alert reported the site failing. The
  league feed's `/leagues/{id}/matchIds` stayed fast and kept importing.
  Test: "a slow OpenDota costs the pass one lookup" in `result-sync.itest.ts`.
- **Show the backoff.** A match in backoff looks exactly like "no games yet",
  so the admin "Automatic result sync" card (`AutoSyncHealth`,
  `src/components/admin/auto-sync-health.tsx`) shows each in-window match's last scan, empty-scan
  count and next check (pure `autoCheckStatus`/`autoCheckCopy`/
  `nextRosterScanAt`, tested), the feed throttle, the cursor, how many feed
  games the last pass set aside (`IGNORED` candidates with a
  `NO_ELIGIBLE_FIXTURE*` reason, which only `syncLeagueGames` writes and every
  pass reconsiders) and the players with private match data. Never count the
  legacy skip Settings there: nothing writes them.
- **Name the games a blocked feed waits on.** From `loadLeagueFeedWaiting`
  (the recorded games whose rows are still in review or waiting to retry):
  the card's danger line (`leagueFeedWaitText`), a line on each such Saved
  import progress row, and, for a game in review, a Needs attention item
  (`adminAttention`'s `feedWaitingForReview`). Each names the controls that
  clear it, Retry next sync and Ignore this game; `admin-copy-guard.test.ts`
  pins both names and that the page renders the lines. No Discord ping.
- **Inhouse resolvers run here too.** `syncInhouse` runs them behind a cheap
  lobby/queue read, so a lobby whose ten players all closed /inhouse still
  advances and records its result (see `inhouse.md`).
- **LIVE chips.** `/schedule` rows and the dashboard This-week strip pulse a
  partial score while a series is LIVE (`MatchView.live`); "Bo3 at 1-0" is a
  common, minutes-fresh state. Past the sync window it is no longer scanned
  and reads "Unfinished" (`seriesStalled`; an admin imports the rest:
  [season-schedule-playoffs](season-schedule-playoffs.md#bracket-and-schedule-views)).

## Player data from OpenDota

- **Ranked medals.** `src/lib/rank.ts` decodes `rank_tier` (pure, tested) for
  `<RankBadge>` (`ui.tsx`) on players, teams and the draft room. Filled at login
  (`ensureRankTier`/`ensurePubStats` in `users.ts`, missing-only, so login
  pays for OpenDota at most once per account), on `/me` link/refresh
  (`updateDotaAccount`, `refreshMyAccounts` in
  `src/app/actions/registration.ts`), hourly, and by the admin button.
- **/me has one refresh button, and each half has its own cooldown.** "Refresh
  my Steam & Dota info" (`refreshMyAccounts`) runs the Steam half (name,
  avatar) and the OpenDota half (medal, public-data flag, scouting) in
  parallel. Each takes its own `claimProviderCooldown` claim and handles its
  own failures, and the toast says what each did, so one provider's cooldown
  or outage never blocks the other. The claim fails closed: if it can't be
  recorded, no provider call is made, so a database outage never becomes
  unthrottled calls on the shared Steam and OpenDota budget.
- **Private match data.** `User.fhUnavailable` mirrors OpenDota's
  `profile.fh_unavailable`: true means "Expose Public Match Data" is off, the
  top reason a roster scan can't see a player. Store only a definite answer
  (null = unknown). Shown on `/me`, the admin player list and the auto-sync card.
- **Re-assert the linked account in every metadata write.** Each async medal,
  flag or scouting write puts both link columns (`dotaAccountLinkSnapshot`) in
  its WHERE, so a relink mid-fetch drops the stale result. Changing the
  effective account clears the old account's metadata first; an outage on an
  unchanged account keeps the snapshot. Raced in
  `test/integration/rank-sync.itest.ts`.
- **Admin medal corrections win.** The admin "Edit medal & MMR" editor sets
  `User.rankTierManual`; every automatic medal write has
  `rankTierManual: false` in its WHERE.

## Player data refreshes itself (`src/lib/player-data-refresh.ts`)

Tested in `test/integration/player-data-refresh.itest.ts`.

- **Run last, and only when idle.** Only the automation worker passes
  `runResultSync({ refreshPlayerData: true })`, and the refresh skips whenever
  the league, inhouse or draft step is watching: it shares OpenDota's budget
  with result sync. Players waiting in the 5v5 queue with no game on don't
  hold it (`onlyQueued`): a place there lasts four hours, and a steady queue
  kept the US refresh off for 20 hours on 2026-12-31. It claims `playerDataRefreshAt` (`claimThrottle`) only
  after those checks and with time left, so a busy run leaves the claim.
- **Small and stalest first.** Steam names and avatars (batched, only changed
  rows written, no-op without `STEAM_API_KEY`), then
  `PLAYER_DATA_REFRESH_ACCOUNTS` accounts from pure `pickStaleAccounts`
  (`pub-stats.ts`: this season's signups, never-fetched, then oldest; a
  current snapshot skipped via `pubStatsDue`, which also counts one from
  before the scouting counts as due), then `PLAYER_DATA_REFRESH_GAMES`
  games through `enrichStoredGames`.
- **Retry failed accounts after other stale players.** The last week's
  unsuccessful lookups are kept in `playerDataRefreshFailedUser`. A pass uses
  spare places to retry them oldest attempt first. A missing account (404 or
  410) leaves the rest of the pass running. A provider failure, such as a rate
  limit or timeout, stops the pass and adds `PLAYER_DATA_REFRESH_BACKOFF_MS`
  to the shared throttle.
- **Hands off during a live or paused auction** (`profileSyncAllowed`): the
  draft room re-reads medals and names every poll. The admin button is hidden
  and refuses then too.
- **One manual button.** "Refresh player data now" (`refreshPlayerData` in
  `admin-captains-draft.ts`, the admin Draft card) refreshes Steam names,
  every active signup's medal, the stalest few scouting snapshots and a few
  games, stopping early if the first batch is all unreachable. Its toast names
  signups whose newly learned medal is above `HARD_MMR_CEILING` and removes
  nobody. The hourly pass toasts nobody; admins see that case in Needs review's
  "MMR ≠ medal" flag. "Sync league games" and the history backfills stay
  separate buttons.

## Hero report cards

- **Stored fields.** Each `Game.players` line carries `xpm`, `denies`, `level`,
  `heroDamage`, `towerDamage`, `heroHealing` and `benchmarks` (per-metric
  `{raw, pct}` percentiles against the world on that hero, from the plain
  `/matches/{id}` payload, no replay parse). `sanitizeBenchmarks` keeps only
  finite percentiles clamped to 0..1 and stores `null` when none remain. The
  `"benchmarks":` key is the "already enriched" marker; legacy lines lack the
  fields and every surface degrades.
- **End-of-game items ride on the same lines.** `buildPlayers` stores `items`
  (the six inventory slots in slot order, 0 for an empty slot), `backpack`
  (three slots), `neutral` and `neutralEnchantment` from the plain payload's
  `item_0..5`, `backpack_0..2`, `item_neutral` and `item_neutral2`
  (`playerItemsFromOpenDota`, `player-items.ts`); `items: null` means
  OpenDota had none. Saved feed and scan evidence (`serializeImportEvidence`)
  keeps those item fields (`openDotaItemFields`), because a later pass imports
  from it without refetching: evidence that drops a field `buildPlayers`
  stores loses it for good. Readers validate them through `normalizedPlayerItems`,
  and names and icons come from the bundled catalogue
  (`src/lib/item-catalogue.ts`, regenerated by
  `node scripts/generate-item-catalogue.mjs` when a patch adds items; an
  unknown id shows as "Item <id>"). `purchase_log` (buy order and timings) is
  in parsed replays only, so nothing stores it.
- **Items never reach `GameParticipant`.** The participant projection writes
  only its columns (`buildParticipantProjection` drops the item keys);
  `createMany` refuses an unknown field, so a box-score field without a column
  would fail every import (`game-participants.test.ts` checks every projected
  key is a column).
- **Pure grading.** `src/lib/benchmarks.ts` (tested): `BENCH_METRICS`,
  `gradeFor` (S/A/B/C/D), `gameReportCard`, `careerReportCard` (averages plus
  strength/work-on callouts behind an observation floor), `percentLabel`.
- **Surfaces.** Grade chips under each box-score line
  (`src/app/matches/[id]/box-score.tsx`), the Report card on `/players/[id]`,
  the "Best report card" board on `/leaders`.
- **Backfill never touches attribution.** `enrichStoredGames` re-fetches
  games missing either marker (`"benchmarks":` or `"items":`) by `dotaMatchId`
  in bounded batches (oldest `fetchedAt` first) and fills gaps only: never
  `userId`, `teamId`, results, or a field already stored (stored benchmarks
  and items survive a later fetch that lacks them). The write is a
  compare-and-swap on the exact stored JSON, so a newer identity repair wins.
  A refused game goes to the back of the queue; a 404 game gets null markers
  for what it lacked (`benchmarks: null`, `items: null`) so it isn't
  refetched every hour.
- **`items: null` is re-checked once.** Until 2026-10 the saved evidence
  dropped the item fields, so a game imported from it stored `items: null`
  that OpenDota never said. A game with a null build and no `itemsChecked`
  key is due again: the re-check fills what OpenDota has, and a line still
  without items (or a 404) gets `itemsChecked: true` and leaves the queue.
  Only the backfill writes the marker, never an import: evidence saved
  before the fix may still import with a null build, and the re-check must
  see it. No separate button: the hourly pass
  (`PLAYER_DATA_REFRESH_GAMES`, 3 a run) and the manual refresh each do a
  few, so games imported before items were stored fill in over a few days.

## Game stories (drafts, gold graphs, moments)

- **`GameStory` holds how a game went**: bans and picks in order, Radiant's
  gold lead each minute, objectives, each hero's multi-kills, streak, wards and
  gold at ten minutes, and first blood (`buildGameStory`, `game-story.ts`). It
  is keyed by the Dota match alone, so league and inhouse games share it, and
  names heroes and sides, never people: pages find the player through the
  game's own box score, so an identity repair is right here too.
- **Three writers, one rule** (`game-story-service.ts`): the league import and
  the inhouse re-grade keep the payload they already fetched
  (`saveFetchedGameStory`, best-effort, after the commit), and the hourly pass
  fetches the ones still missing (`fillGameStories`, 6 a pass, league first,
  newest first). A parsed story replaces anything; an unparsed answer only
  starts a row or books the next look, so a late one never loses a graph.
- **The draft is there before the replay is.** An unparsed game is looked at
  again after 30 minutes, 3 hours and a day, then left with its draft. A game
  over two weeks old isn't: Valve has deleted its replay. A 404 settles as
  `"{}"`; a refusal stores nothing and stops the pass.
- **Lanes compare the richest hero on each side at 10:00**, roamers left out,
  and under 300 gold is "Even". It never says a lane was "won".
- **Draft habits** (`draft-habits.ts`, `<DraftHabits>`): what each team bans,
  picks in its first two, and has banned against it, this season, from two
  times up. On the match preview's Scouting report and the caster sheet.
- **The caster sheet** (`/matches/[id]/cast`) puts one unfinished match on one
  page. Its talking points (`castStorylines`) are true sentences from stored
  results, each only when it is worth saying: past meetings, runs of two or
  more, old teammates now facing each other, 5k comebacks, rampages. It shows
  nothing the match page or a profile doesn't, so it is public. Linked from
  Watch and stream on the match page and from the stream studio.
- **Drawn by `<GameStoryPanel>`** (`src/components/game-story.tsx`) under the
  players on match pages and in inhouse results. A game without a story shows
  nothing in its place. Hidden scores hide it with the box scores.

## Player questionnaire

- **Fields.** `Registration.roles` (comma-separated keys, `src/lib/roles.ts`),
  `favoriteHeroes`, and one "About you (shown to captains)" box, captured on
  `/me` and shown in the pool and the draft room (`getDraftState` carries them
  for the nominated player).
- **Never drop half an old answer.** New text goes to `captainNote` and clears
  `statement`; an unchanged submit leaves an old two-part row alone; every
  surface shows old rows joined via `aboutText` (`src/lib/about-you.ts`).

## Live scores

`live-game.ts` (pure, tested), `live-game-service.ts`
(`test/integration/live-games.itest.ts`), `GET /api/live`,
`src/components/live-game.tsx` (`e2e-mid/live-scores.spec.ts`).

- **Valve's `GetLiveLeagueGames`, not OpenDota,** whose `/live` never lists
  our games. It lists any lobby on a league ticket, spectators or not, so a
  series needs the season's `dotaLeagueId`; a lobby hosted without the ticket
  shows nothing. Inhouse games and 1v1s come from the same answer, by the
  inhouse ticket (`DOTA_INHOUSE_LEAGUE_ID`; [inhouse](inhouse.md#live-scores)).
- **The one outside call a public read may start.** Every reader shares one
  answer kept on `globalThis` in the process (Rule P): Valve is asked at most
  once every `LIVE_GAME_REFRESH_MS`, only while a page asks, and only when a
  series is inside its hours (`liveGameWindow`) or an inhouse game or 1v1 is
  being played. Nothing is written, so it
  needs no worker step and no gate wake. Don't copy this for anything that
  changes league state or spends OpenDota's budget.
- **It never decides a result.** Scores and series status still come only from
  the import.
- **A game belongs to a series when three known players sit on each side**
  (`homeIsRadiant`): roster and booked standins, by Dota account.
- **Gold is always old** (`LIVE_GOLD_DELAY_SECONDS`): Dota hides the enemy's
  gold, and a player can open the page mid-game. Items, positions, Roshan's
  timer and anyone's net worth never leave the server.
- **Unreachable isn't over.** After a failed read the last score stands for
  `LIVE_GAME_STALE_MS`, then goes. An answer without the game clears it.
- **One loop per page** however many series it lists, stopped by a hidden tab
  and by the end of the series' hours. "Hide results" hides all of it.
