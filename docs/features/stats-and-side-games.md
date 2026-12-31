# Stats pages, awards and side games

What GGD2L builds on imported box scores (impact points, MVPs, weekly honors,
Leaders, Hall of Fame, Record book, upsets, streaks and record watch, Hero
meta, power rankings, scouting), the side games (fantasy, pick'em), scrims and
league news. Rules are pure and tested in `src/lib/` (`fantasy.ts`,
`achievements.ts`, `honors*.ts`, `pickem.ts`, `hall-of-fame.ts`, `records.ts`,
`upsets.ts`, `hero-meta.ts`, `power-rankings.ts`, `scouting.ts`, `scrim-*.ts`,
`news*.ts`).

## Impact points, MVPs, achievements

- **One per-game score, "impact points" in public**: `fantasyScore`/
  `fantasyPoints` (`fantasy.ts`, weights in `FANTASY`). Kills, assists,
  deaths, a win bonus, plus the best ONE of three capped bonuses (economy,
  playmaking, pressure; `BONUS_CAP`) so farm and damage can't stack. Fantasy,
  match MVPs, Player of the Week, the season MVP (`awards.ts`) and the Hall of
  Fame all use it. Explain it with `impactPointsRule()`, which is built from
  the weights so copy can't quote stale numbers.
- **`gameMvp`** (`achievements.ts`): best impact line among mapped players,
  then kills, fewer deaths, user id. League box scores use it. Inhouse games
  are graded instead (a grade out of 100 per player, the MVP the best grade:
  [inhouse](inhouse.md#post-game-grades-and-the-mvp)); an inhouse game from
  before grades still falls back to `gameMvp`. **`achievementsFor`** is the profile trophy case over all
  seasons: Match MVP ×N, Deathless (5+ kills, 0 deaths), Killing spree (15+
  kills), Playmaker (20+ assists), Tycoon (600+ GPM), Veteran (10 games),
  Centurion (100 career kills).

## Weekly honors

- **`weeklyHonors`** (`honors.ts`): Player of the Week = most impact points;
  Team of the Week = most game wins, then points. Credit lines to their
  import-time `teamId`, never the live roster, so a release and re-sign can't
  move old weeks' points.
- **Publish only through `evaluateHonorWeeks`** (`honors-readiness.ts`, via
  `getSeasonHonorReadiness`). Regular season only. READY needs every fixture
  final; each played series backed by exactly its score in complete 5v5 games
  (forfeits may have fewer, never more); each game with ten unique attributed
  users whose teams match Radiant/Dire and whose winner matches the result.
  `/leaders`, Home and `honors-service.ts` share it, so an incomplete week
  waits for repair instead of crowning from partial data. **A league player
  imported with no `teamId`** (an unbooked fill-in from another roster, or a
  released but registered player: "attribution only" in
  results-and-opendota.md) **counts for the side they played on**, the credit
  a booked standin already gets; the stored box score is unchanged. Requiring
  a stored `teamId` held Season 1's week 5. **A line with no league user** (a
  fill-in who never signed in on the site) doesn't hold the week either: it
  can't win an award, and the other nine count. A line credited to the other
  team still holds the week, and /leaders names every held
  week, not only the newest. `blockers` names each series holding the week
  and what is wrong in it (`HONOR_ISSUE_TEXT`): the "Weekly honors on hold"
  card on `/admin/data-quality` lists them with a link to each match's Admin
  tools, and /leaders links an admin there.
- **A missing box score stops holding a week after 7 days**
  (`HONORS_SETTLE_MS`), on site pages only (`settle` in
  `getSeasonHonorReadiness`): the awards use the games there are, the missing
  game's win still counts from the final score (`unrecordedWins`), and the page
  says a game is missing (`missingGamesNote`). Discord, news and notifications
  never pass `settle`.
- **A week's first honors post is at most 7 days late**
  (`HONORS_FIRST_POST_MAX_AGE_MS`): an older week that only now became ready
  fills in on the site and its marker is suppressed as `late`. Corrections
  still post.
- **/leaders reads the readiness through the public cache**
  (`getPublicSeasonHonorReadiness`, `cached-queries.ts`: the result revision
  and the "games" tag), so a view doesn't re-read the season's box scores
  beside the cached leaderboards. The worker and the announcement paths read
  it directly; so does Home's honors line, which sits in a nested Suspense
  where a cached wrapper has hung before (admin-and-operations.md).
- **The post says "167 impact points (best game on Dark Willow)":** the
  points are the week's total and the hero the best game; "on Dark Willow"
  read as one game's score.
- **`honorsAnnounced:<season>:<week>` is a retryable CAS state, not a sent
  bit.** Every path that changes a completed regular result calls
  `markWeekHonorsStale(tx, …)` inside its result transaction; the next ready
  slate posts a corrected award or withdrawal exactly once.
  `retryPendingHonorAnnouncements` (result sync) sweeps failed claims.
- **Keep `honorBestGame` out of `weeklyHonors`**: that result is hashed into
  the marker, so a new field reads as a changed award.
- **The Oracle of the Week rides the same post and marker**: `weekOracles`
  over the week's REGULAR matches, every tie listed, omitted if nobody called
  one. `weekOracleLine` is best-effort: a failure costs the line, never the
  award.

## Week wrap (`/seasons/[id]/weeks/[week]`)

- **One page per regular week tells its story from stored results** (Tim's
  call, 2026-10-05; pure parts in `week-wrap.ts`): the results with upset
  tags (`seriesUpset`, the same rule as Home), the week's honors through the
  public readiness cache (or why they are held), the pick'em oracle
  (`weekOracles`), the best single game (`bestGameOfWeek`: highest impact line
  by a league player, ties by kills, fewer deaths, user id), the table after
  the week with places moved (`weekWrapTable`: `regularTableBeforeWeek(week +
  1)` against `(week)`, no arrows until a week of results is behind it; in a
  group season `weekWrapTables` over `standingsSections` gives each group its
  own table, places and arrows, each waiting for its own results), and
  next week's fixtures. Results and fixtures are `Matchup` lines, crests
  included; in a group season the two tables stand side by side at full width
  and the next week goes two across under them. Under the season's own URL (`weekWrapPath`), so an old
  link opens its week after the handoff; an unknown week is a 404.
- **Linked from where a week ends:** each finished week on /schedule, the
  week label on /leaders' honors, Home's honors line, and the Discord honors
  post ("Week 4 wrap: …"), which used to link the leaderboards. The post's
  send-once marker is a digest of the honors, not the text, so the new link
  never re-posts a week. `e2e-mid/week-wrap.spec.ts` covers the page.

## Leaders

- **Rank what the player did** (Tim's decision). No total-wins, win-rate or
  "Winningest" ranking: they ranked the team's record. Kills and assists are
  per game with a flat `PER_GAME_MIN_GAMES` (3, `src/lib/player-stats.ts`,
  shared with the season awards) so volume can't win; the other averages cap
  their floor at the most-played count (`rateGamesFloor`) so they aren't
  empty early. Keep "Most games". `leaders-guards.test.ts` pins the constant,
  both per-game rankings and the absence of a wins key.
- **One table, worked out once** (`buildLeaderTable`, `src/lib/leader-table.ts`,
  tested): every player's season line under every stat in `LEADER_STAT_KEYS`.
  A cell is a value, its label, a hint, a sample and `ranked` (whether it
  meets that stat's minimum). A zero or a missing optional field (GPM, net
  worth, healing, benchmarks) is no cell at all, never a zero. Kill
  involvement, sustain and the report card are listed only when someone ranks
  on them; the rest always show.
- **`rankByCell` (`leader-ranking.ts`) is the one ranking:** players who meet
  the minimum, best first, then the bigger sample, then id, with competition
  ranks on the value shown (1, 1, 3). The explorer calls it once per stat
  for the list's order, the tiles' leaders and each player's place in their
  card, so the three can't disagree.
- **The MVP race is the season MVP's own rule** (Claude's call, 2026-11-12,
  on Tim's "use your judgment"): impact points per game with the award's
  floor, half the most games anyone has played (`mvpGamesFloor`, the same
  number as `awards.ts`). It is the default ranking, so mid-season the page
  opens on who the award would crown today. `leader-table.test.ts` pins it
  to `computeSeasonAwards`. It is impact points, so a win adds to it: that
  is the award's rule, not a team-record ranking.
- The impact points formula sits in "How awards work" on the Weekly awards
  card, folded.
- Layout and nav: `pages-and-ui.md`.

## Season awards (the recap)

- **`computeSeasonAwards` (`awards.ts`, tested) ranks per game, never a
  count** (a count crowns whoever played most for the best team). MVP is
  impact points per game with a floor of half the most games anyone played
  (`ceil(maxGames / 2)`). Kill Leader and Playmaker use the one-decimal
  per-game average and the same flat `PER_GAME_MIN_GAMES` and tiebreaks
  (more games, then id) as the /leaders boards, and are skipped until someone
  qualifies, so the recap always crowns who those boards put first.
- **Team of the Season and Best draft buys** (`season-team.ts`, tested;
  `SeasonTeamCard`) sit under the rankings on `/leaders` ("so far" while the
  season runs) and under the awards on `/seasons/[id]`. Both rank by the
  MVP's number and its floor.
- **Positions come from lanes, never the signup** (`playedPositions`): the
  richest hero of each lane at ten minutes is its core, the rest are
  supports. A side that doesn't read as one of each names nobody (21 of the
  last 24 US sides did on 2026-12-31), and a player stands where they mostly
  played. Only a player with no stored lanes falls back on the signup, and
  only when it named one position: two in three name several.
- **No team until half the season's games have lanes.** Past games get theirs
  a few an hour, and until then the signup fallback names whoever listed one
  position and drops the best players, who mostly listed several. Best draft
  buys needs no lanes, so it shows from the start.
- **A draft buy is places, not points per dollar,** which would always name
  the $1 players: the place by impact per game against the place by price,
  among bought players over the floor. Captains and later signings paid
  nothing, so they aren't in it. Equal prices share a place.

## Hall of Fame

- **It waits for a champion.** Until one season resolves a champion, the page
  is one note pointing at Leaders and the Record book. Every entry point
  (menus, `/seasons`, the Record book's "Career legends") uses
  `hasOfficialChampion` (`official-champion.ts`), never "a COMPLETE season has
  `championTeamId`", which says yes during an admin repair.
- **Careers come from recorded appearances, never today's roster**
  (`appearanceCareers`): title contributions (substitutes included) and series
  wins. Game boards (`careerGameCounts`, `pointsByPlayer`) appear only once
  trusted games span two seasons, since one season would repeat Leaders.
  "Pick'em calls" places by `pickemStandings` (row `rankValue`) and skips zero
  correct. Empty sections are left out. Its link says "Make a pick" only when
  /pickem can take one (active season, `postAuctionWorkOpen`), else "Open
  Pick'em": the board shows all year, pick'em is closed between seasons.
- **Equal scores share a place, and ties at the cutoff show** (`topPlaces`:
  1, 1, 3; top 5 by place, capped at 10 rows plus "+N more tied"). Decimal
  boards place on the shown precision (`placeKey`).
- **Box scores come from cached facts; results and champions are read
  fresh.** The page reads `getCareerFacts()` (`cached-queries.ts`: the result
  revision, the "games" tag, 60s): every trusted line folded per match,
  player and team (`appearanceFacts`) and the game boards' per-player counts
  (`hallOfFameGameFacts`), about 68 KB at 500 games, so a view decodes no box
  score. Series results and champions stay the render's own reads, folded in
  by `careersFromFacts`, so a final or a crowned champion shows at once.
  `appearanceCareers` is the same fold over raw games (the profile's Seasons
  card), and `appearance-careers.test.ts` pins the cached fold to the
  per-line walk it replaced. /players' last-season token reads the same entry.

## Record book

- **`/records`**: all-time single-game records (Player, Match lists; season
  switcher once two seasons have games). A record opens the marks behind it
  (`recordLadders`, `RECORD_LADDER_SIZE` 5 with the record): one entry per
  game line, so a player can hold several places, and an equal mark sits
  behind the earlier game, which makes every ladder's first entry exactly
  the record `leagueRecords` names (`records.test.ts` pins that). Player records: kills, assists, net
  worth, GPM, XPM, last hits, denies, hero and tower damage, healing
  (`PLAYER_RECORDS`). Game records (`GAME_RECORDS`): longest, fastest,
  bloodiest, biggest stomp, closest (20+ kills), most kills in defeat.
- **Never add "Most deaths"**: the book doesn't name anyone for their worst
  game. **Unreported is not a record**: 0-0 or 0-duration games never qualify.
- **Big moments is its own tab** (`moment-records.ts`, `getMomentRecords`):
  multi-kills (every rampage, up to 20), kill streaks, first blood, wards,
  stacks and the biggest comeback, from the games whose replay has been read
  ([game stories](results-and-opendota.md#game-stories-drafts-gold-graphs-moments)).
  They stay out of `leagueRecords`: stories arrive days late and in any order,
  so a "new record" post or a watched mark would be wrong.
- **The first achiever keeps a tie**, so every reader orders games with
  `compareRecordChronology` (start time, unknown last, then id); the page says
  so.
- **Map games only through `analyzeRecordGames`/`toRecordGames`** (shared with
  profile chips): a malformed, partial or duplicated box drops the whole game;
  unsafe stored duration/scores become 0 and show in `StatsDataNotice`;
  missing economy fields are null, never 0.
- **The book is cached as what it shows, never as rows.** `/records` reads
  `getRecordBookView(scope)` (`recordBookView`: the book and its ladders,
  its diagnostics and counts, the seasons with games, the fixture of every
  match on a match record's ladder) and the match
  preview, the profile and its link picture read `getRecordWatchBook()` (the
  book plus every career best, as JSON through `recordWatchBookData`), both in
  `cached-queries.ts` under the result revision, the "games" tag and 60s:
  about 5 KB and 12 KB at 500 games, where the raw all-history rows pass
  Next's 2 MiB entry at about 160 (`history-cache-size.test.ts`). `/records`
  reads its scope only after the season is found, so a made-up `?season=`
  never fills an entry.
- **A broken player record rides the series result post**: one line at most,
  inside `announceSeriesResultOnce`'s marker (no new send). Silent until
  `RECORD_ANNOUNCE_MIN_GAMES` (20) complete games exist outside the series;
  strictly greater only. `seriesRecordLine` is best-effort.

## Upsets, streaks and record watch

Reasons to open the site between match nights, each a pure rule with its
numbers in one named constant. Stored results only: no pace, averages or
predictions. Where each one shows: `pages-and-ui.md` (Home, the profile, the
match preview) and `season-schedule-playoffs.md` (the standings chip).

- **An upset is judged on points going into the week, never places**
  (`seriesUpset`, `upsets.ts`). Regular season: the winner had at least
  `UPSET_MIN_POINTS_GAP` (3, a full win) fewer points than the loser in
  `regularTableBeforeWeek` (`standings.ts`: completed REGULAR results from
  earlier weeks, so a postponed fixture is judged against its own week; the
  movement arrows use the same table). Places would invent upsets: teams
  level on points are split by tiebreaks and finally team id. Nothing is
  tagged until `UPSET_MIN_PRIOR_WEEKS` (2) earlier weeks have results (week 3
  at the soonest); after one night the table only says who won.
- **A series in hand raises the bar a full win.** Each series the loser had
  played more than the winner adds `UPSET_MIN_POINTS_GAP` again: a team
  with a bye or a postponed fixture trails on points without being worse.
- **The table is what was known at kickoff.** An earlier week's result
  counts only if it kicked off before the series being judged (untimed
  results always count), so a postponed result played later never flips a
  verdict after the fact (`upsetContext` builds one table per week and
  kickoff).
- **Playoffs judge the frozen seeds** (`seedsFromFirstRound` over PLAYOFF and
  FINAL rows only, because a tiebreaker's `TB1` slot parses as round 0). The
  higher seed number winning is the upset; a side without a seed gets no
  tag. In a group season (`upsetContext`'s `teams`) the place within the
  group decides and the seeds are named like the bracket's ("seed A3 over
  seed B2"); two teams at the same place in different groups are no upset.
  **Draws, forfeits and TIEBREAKER series are never upsets.**
- **The upset of the week** (`biggestUpset`) comes from the latest week with
  a played series: the largest gap, then the lowest match id. When that
  week had none there is no line; an older week's never stands in. Forfeits
  don't make a week the latest: a withdrawal rules all of a team's later
  fixtures at once, and those weeks hold nothing anyone played yet.
- **A win streak is consecutive series wins in play order**
  (`seriesWinStreak` through `standingsForm`, `team-matches.ts`): week,
  kickoff (untimed last), then id, never a query's row order. A draw or a
  loss ends it. The table's strip and chip read one sorted list
  (`standingsForm`), so they always agree: regular-season and tiebreaker
  series, never playoff ones, which don't move the table (Schedule counted
  them and the season page didn't, so one team had two strips). Shown from
  `WIN_STREAK_MIN` (2), wins only (no losing streaks), and only on a live
  table (`standingsStreaksShown`: the active season in REGULAR_SEASON),
  never a final one (from the playoffs on) or an archived one. The stream
  overlay's streak counts every phase.
- **Record watch is the league record minus a career best**
  (`recordWatchBook`, `recordWatchFor`, `recordWatchLines` in `records.ts`),
  both read through the record book's own mapping and metrics, and cached
  with the book (`getRecordWatchBook`, above). Silent until
  `RECORD_WATCH_MIN_GAMES` (20) complete games; a line only within
  `RECORD_WATCH_WITHIN_PERCENT` (15, inclusive) of the record and never for
  a record the player holds; one line a player, their closest by share of
  the record (ties in book order); at most `RECORD_WATCH_PER_MATCH` (3) on a
  match preview. An equalled mark reads "level with the record" because the
  first achiever keeps a tie. `recordWatchText` states stored facts with
  exact numbers ("Career best 18 kills · record 21, 3 short"). Player
  records only: no game records, and deaths were never a record.
- **None of it posts to Discord.** An upset line in the result post or a
  record-watch line before match night would be a new message, so it waits
  for Tim's call.

## Hero meta

- **`/meta` is one season's report** (`?season=`): headlines, one sortable
  table (`HeroMetaTable`, no URL state), never-picked heroes in one
  `<details>`. "Best win rate" needs `META_HEADLINE_MIN_PICKS` (8) picks,
  compared exactly (a 3-0 hero is not a headline).
- **"Signature pick" is the player with the most games on one hero**
  (`metaHeadlines`' `signature`): from `META_SIGNATURE_MIN_GAMES` (3), then
  more wins, then the more-picked hero. Two games on a hero is a repeat, not
  a signature, so early in a season the headline is absent.
- **Sorting by win % places only heroes with `META_WIN_RATE_MIN_PICKS` (3)
  picks.** The rest keep their record and list after a ruled line that says
  why: a 1–0 hero is "100%" and used to head the table. No control for it:
  the page's old sample filter was removed as clutter (2026-09).
- **Only trusted, complete 5v5 boxes count.** A game with any unknown hero is
  dropped whole (`allHeroesKnown`, through `metaLines`) so coverage can't pass
  100%, with a catalogue-update notice. A deleted player shows as "Former
  player".

## Hero pages (`/meta/<hero>`)

- **Every hero has a page, picked or not,** at its display-name slug
  (`heroSlug`: "anti-mage", "natures-prophet", never the asset key that names
  Clockwerk "rattletrap"); an unknown slug is not found. It is season-scoped
  like /meta (`?season=`, the same switcher) and reads the cached season
  snapshot (`getSeasonHeroGames`). Pure rules: `hero-games.ts` (tested).
- **It counts exactly /meta's games and shows /meta's own numbers.** Both pages
  take a game's lines from `metaLines`, and the page's record, win %, KDA and
  pick rate are `heroMeta`'s row for the hero, so the two can never disagree
  (`hero-games.test.ts` cross-checks).
- **Builds are end-of-game items only:** the six inventory slots, backpack and
  neutral slot each player finished with (`player-items.ts`; storage rules in
  `results-and-opendota.md`). "Most-built items" counts each shop item once
  per game across inventory and backpack, with the record of the games it was
  built in; consumables and recipes are left out, and neutral items get their
  own short list. Buy order and timings need a parsed replay, which league
  games don't have, so the page says so instead of guessing. Skill builds
  weren't wanted (DECISIONS.md, 2026-10-07).
- **Games without stored items still list,** with "Items not recorded yet",
  and the tallies cover only games with items (the card says "from N of M
  games" until the backfill catches up).
- **"Find a hero"** (`HeroSearch`, on /meta and every hero page) matches
  names, asset keys and the shorthands `findHero` knows ("jugg", "am") through
  `searchHeroes`. On a hero page it opens another hero's page; on /meta it
  narrows the table as you type (`onFilter`), links a match nobody has
  picked, and Enter opens the best match.
  Without scripts the form GETs `/meta/find`, which redirects to the best
  match (`heroSearchDestination`).
- **League and inhouse games never mix.** The page counts one or the other;
  see [Inhouse games in Stats](#inhouse-games-in-stats). The inhouse side has
  no builds card: an inhouse box score keeps no items.

## Inhouse games in Stats

Leaders, Hero meta and each hero's page have a **League / Inhouse** switch
(`StatsGamesSwitch`, drawn by `StatsNav`). `?games=inhouse` is the inhouse
side; without it, every address reads league games as before.

- **Nothing adds the two together.** Season awards, the MVP race, records and
  honors stay league only. Record book and Compare have no inhouse side.
- **All time, not by season:** inhouse games belong to none, so there is no
  season picker and averages need 5 games (`INHOUSE_STATS_MIN_GAMES`).
- **Finished 5v5 games with a complete box score count**, by the league's own
  box-score rules (`inhouseStatGame`). 1v1s and results entered without a box
  score don't.
- **Grade replaces impact points** as the first ranking: the average of the
  grades people saw after each game, never a second formula. Games from before
  grades have none.
- **The switch waits for the first inhouse box score**
  (`getPublicLeagueContent().hasInhouse`).
- **Reads are one saved answer per page** (`inhouse-stats-pages-service.ts`),
  redone when any result changes. The rules are pure, in
  `inhouse-stats-pages.ts`.

## Power rankings

- **Per-game Elo** (`power-rankings.ts`, K=32, start 1000; series expand into
  games, home wins first). REGULAR matches only; the lib skips forfeits
  (awarded games aren't performance). One completed week shows no movement.
- **Keep it, below the rosters** (Tim's decision): `PowerRankingsCard` on
  `/teams`, folded to one line, "Frozen" after the regular season.

## Scouting report

- **Public, two-sided, on the unplayed match preview**
  (`src/app/matches/[id]/scouting-report.tsx`), over all seasons' games.
  Folded on phones (`AutoOpenDetails` `match-scouting`, open from 64rem and
  by the Scouting jump). Role coverage reuses `roleCoverage` (`pool-stats.ts`).
- **Hide one-offs behind `SCOUT_MIN_GAMES` (2)**: at a few games per player
  one game is noise. `threatList` shows heroes won on (50%+ at `threatBoard`'s
  `max(2, ceil(picks / 25))` floor), else most picked; `comfortPicks` falls
  back to stored pub heroes, labelled "pubs".
- **Keep its read uncached** (`fetchGamesForScouting`): `unstable_cache` hung
  the preview's nested Suspense stream (`e2e-mid/match.spec.ts`). It is the
  participant read, whose cost grows with history (admin-and-operations.md,
  Performance).

## Fantasy and pick'em: shared rules

- **Open only after the auction is COMPLETE** (`postAuctionWorkOpen`); COMPLETE
  and archived seasons are read-only.
- **Gate the control, not its look.** Both save actions write to the ACTIVE
  season, so a control on an archived page would edit the current one.
  `/fantasy`'s `locked` folds in `readOnly` and alone renders the picker;
  `/pickem` forces `open` empty unless `canPlay`; Home and the match preview
  fold `season.isActive && postAuctionWorkOpen(…)` into `canPlay`. Pinned by
  `src/app/side-game-archive-guards.test.ts`.
- **Both pages take `?season=`** (`resolveSeasonScope`; unknown or repeated is
  a 404; `readOnly = !season.isActive`), so past winners stay visible.
  `/seasons/[id]` links both.
- **Re-validate in one Serializable transaction and claim what you read**:
  `claimSideGameSeason`/`claimSideGameDraft` (+ `claimOpenPredictionMatch`)
  in `side-game-claims.ts`. A Serializable read alone doesn't conflict with a
  child-row write. Postgres uses `FOR SHARE` (managers stay concurrent;
  import, phase, reschedule and archive writers are excluded); SQLite uses
  guarded no-op `updateMany`s. `retrySerializable` retries
  `isSerializationConflict` (P2034, or raw P2010 with SQLSTATE 40001) after a
  short random wait. Seams
  `fantasy.save.afterLockRead`, `pickem.save.afterLockRead`.

## Fantasy

- **Discord says when fantasy is open:** the draft recap (it posts as the
  auction completes, when fantasy opens) and the regular-season start post,
  while `fantasyLockedAt` is unset, end with "🧙 Fantasy is open until the
  first game is imported" and a link, no mentions. Nothing on Discord said so
  before, and 3 of 95 users entered. This promotes it only in its pick
  window, as the 2026-09-27 "Fantasy stays for good" row allows.
- **Keep fantasy forever; promote it only in the pick window** (Tim's
  decision). `fantasyListed` (`site-nav.ts`) lists it from the completed
  auction until the lock, then only for viewers who entered; menus, Home's
  tile and `/seasons/[id]` use it. The URL always works.
- **MMR salary cap.** `fantasyCap` = average known rostered MMR × slots × 1.05,
  rounded to 50. `fantasyPrices` prices unknown MMR at the pool average (no
  free picks); an all-unrated pool runs uncapped. The form carries
  `expectedSeasonId` so a stale tab can't save into a new season.
- **`Season.fantasyLockedAt` is a one-way lock.** The first import stamps it in
  the game's transaction; `removeGame` backfills and never clears it (stats
  are public); only a pre-result `abortDraft` clears it. Readers treat "stamp
  OR any game" as locked.
- **Fives are private before the lock** (only the count shows). A released
  player's pick stays visible and removable, or it blocks a slot forever.
- **After the lock the page is the standings, never a dead end.** `#lineup`
  renders only while open or for your own five (`!locked || myRoster`); the
  subtitle says "New fives open after next season's draft." A season nobody
  entered gets a compact note where the standings go. Each standings row folds
  open to show that five and each pick's points.
- **The summary tiles follow the lock** (pure `fantasyWindowTiles`,
  `fantasy-tiles.ts`, tested). Open: draft pool and salary cap. Locked: Top
  player, then Your rank (else Leader, else Players scored). Never the pool or
  cap after the lock, when nobody can pick.
- **One sticky bar holds count, salary and the one Save button**
  (source-guarded), above the phone tab bar. On phones it reads "Save" or
  "Update"; its accessible name keeps "… fantasy five". The pool opens
  price-descending (`fantasy-picker.ts`). Format MMR with `formatFantasyMmr`
  (en-US), never `toLocaleString()`, or hydration shows "7.200" over "7,200".
- **The scoring card leads with impact points** and says a standin night
  earns nothing.

## Pick'em

- **Lock at kickoff, on LIVE, and on COMPLETED** (`predictionOpen`; LIVE so a
  mid-series reschedule can't reopen picks). `predictionOpenWhere` is the same
  rule as a WHERE: edit them together (a unit sweep pins it).
  `partitionPickemMatches` is exhaustive so locked picks never vanish.
- **ONE ranking: `pickemStandings`.** Most correct, then fewest misses; draws
  void picks; ties share a place. The oracle board, Hall of Fame and weekly
  Oracle use it and print `PICKEM_RANKING_NOTE`. Never re-sort it.
- **`PickemPickForm` is the only pick control and the only importer of
  `savePrediction`** (guarded). Other surfaces (Home's This-week cards, the
  match page) use `pickemControlFor` + `PickemTray` for a one-tap pick (open
  control, or your locked pick with ✓/✗/void; never the crowd split). Every
  mark carries screen-reader text ("right", "wrong", "your pick"). Signed out:
  nothing outside `/pickem`; on it, one "Sign in with Steam to pick" button
  (`signInHref`), never dead buttons. Sides are a container query
  (`@container/pick`, side by side from 26rem).
- **Order by deadline** (`groupOpenByWeek`); the crowd split stays hidden
  until lock. Closed picks are ONE newest-first "Your picks" list
  (`pickHistory`). A completed match shows "Your pick: X ✓ (2 of 3 called it)"
  (`calledItCount`, null over "0 of 0"). A save revalidates `/pickem`, `/` and
  the match page. `PickemDeadlineRefresh` re-renders at the next deadline; the
  server render stays the authority on what is open.

## Playoff five and bracket Pick'em

Two games that open with the bracket and close at the first playoff series.
Pure rules in `bracket-pickem.ts`, saves and reads in
`playoff-games-service.ts`, one `PlayoffEntry` row per person and game.

- **Both close together** (`playoffGamesOpen`): at the first playoff kickoff,
  or once any series is LIVE or COMPLETED. There is no stamped lock. A save
  claims the season and EVERY playoff series still open
  (`claimOpenPredictionMatch`) in one Serializable transaction. Seam
  `playoffGames.save.afterLockRead`.
- **A bracket already under way never opens them.** A season whose first
  series is played shows neither game.
- **Playoff five** (`/fantasy?view=playoffs`): players on the teams in the
  bracket, the season's prices and cap worked out over that pool, impact
  points from PLAYOFF and FINAL games only. The season's five is untouched.
  It leads `/fantasy` while it is open.
- **Bracket** (`/pickem?view=bracket`): a winner for every series, saved only
  when complete. The series come from the simulator's own draw
  (`bracketDraw`), single or double elimination. 1 point for an opening
  series, 2 for each later one, 4 for the champion. The grand final reset
  isn't a series: the grand final is graded by the champion, and waits for
  the reset when one is owed. A pick that can't be in its series is dropped
  on save and on read (`fillBracket`), so a rebuilt bracket never scores
  picks for a team that isn't there.
- **`/pickem` opens on the matches,** since reminders link one of them by
  `#pick-<id>`; a line there points at the bracket until you have called it.
- **Entries are private until the lock** (`loadPlayoffEntries` returns only
  the viewer's own; others see a count).
- **"Waiting on you" lists the ones left** only for people who already play a
  side game. No alert and no post of its own: the playoffs-are-set post
  carries one line.

## Scrims

Captains post an OPEN time, another captain claims it (SCHEDULED), and the
games record from the season's league feed when the lobby had the ticket, or
by match ID or a search of the players' matches (LIVE, then COMPLETED);
nothing touches league standings. `scrim-service.ts` (post, claim, cancel,
end, guests, coaches), `scrim-result-service.ts` (imports, the feed's scrim
half); pure `scrim-view.ts`, `scrim-lobby.ts` (lobby setup, next steps),
`scrim-discord.ts`, `scrim-schedule-conflict.ts`, `scrim-window.ts`; server
only `scrim-lobby-password.ts`. Keep scrims (Tim's decision).

- **Team records and leaders show once a scrim has finished** (`hasResults`,
  `/scrims`), with their section links; before that both would only say so.
- **The ticket is what records a scrim.** Valve publishes a private lobby's
  game only when the lobby carries a league ticket: not one of US Season 2's
  first five booked scrims was recorded, because none had it. A booked
  scrim's page leads with the Lobby setup card (`ScrimLobbyCard`, its copy in
  `scrim-lobby.ts`): the posting captain hosts and the other is backup (only
  the league's ticket admins see a ticket in Dota's League list), the lobby's
  name (`<LEAGUE_CONFIG.name> Scrim <scrimLobbyCode>`) and password, the
  season's ticket to pick (`scrimTicketNote`: not the in-house one, when the
  league has one), server, mode and lobby count, and how everyone joins.
  Never call the ticket optional. Without a ticket the card and the claim
  ping say the games won't record. /scrims says to use the ticket only for
  scrims booked here: only a booking owns its games, and an unbooked game
  under the ticket between two teams that meet in the league within three
  days can be taken for that league match (its window opens 3 days before
  kickoff, `league-result-window.ts`).
- **The lobby password is for the two teams.** `scrimLobbyPassword` is an
  HMAC of the scrim id under `AUTH_SECRET` with its own label: the id is
  public, the secret isn't. The page renders it only for either team's
  rostered players, captains, coaches and admins; everyone else reads that
  the teams see it there (`e2e-mid/scrims.spec.ts` checks the page source).
- **Ticketed games record themselves.** A scrim game hosted with the
  season's ticket is in the league feed. `syncLeagueGames` never imports a
  game a booked scrim may own: a complete pass returns them as
  `scrimCandidates`, and every caller (the worker's `syncDueMatches`, the
  admin's Sync league games) passes them to `recordScrimGamesFromFeed`. It
  applies the manual import's own checks to each booked scrim, records a game
  only when exactly one scrim claims it, and per scrim keeps the real session
  (`pickSeriesGames`) and commits in play order through the manual import's
  transaction, stopping at the first refusal. A partial pass hands nothing
  over. Their evidence rows say `SCRIM_CANDIDATE`, not "no eligible fixture"
  (which /admin counts as set aside). Tests: `scrim-feed-import.itest.ts`.
- **A booked scrim wakes the worker.** `scrimFeedDueWhere`: SCHEDULED or LIVE
  with an opponent, on a ticketed season, from 25 minutes to 8 hours after its
  start (`scrimFeedWindow`, far shorter than the 36-hour result window, since
  a scrim night reads the feed for the scrim alone). The gate wakes for the
  same window (gate v17), and booking, cancelling, ending or importing
  expires `AUTOMATION_GATE_TAG` (`refreshScrims(id, { feedWork: true })`).
  Scrims get no automatic roster scan and don't make clients poll fast. A game
  outside that is added by match ID or "Search the players' matches"
  (captains, coaches, admins; folded under "Game missing?" while a ticketed
  scrim hasn't started or is live).
- **Each viewer gets their next step** (`scrimNextStep`, under the header):
  the host captain, the other captain, a teammate or coach; nobody else.
- **A team's players find their scrims where they look:** /scrims leads a
  team member with "<Team> scrims" (the post form for its captain) before the
  "How scrims work" strip; the team page's Scrims card (`team-scrims.tsx`:
  coming up with its Lobby setup, recent results, practice record);
  My Team, which draws a booked scrim's Lobby setup, lineups and
  result tools itself (`scrimManageView` decides the controls for both
  pages), with the ticket reminder; and Home's Scrim line
  in the player panel, 12 hours before a booked scrim to 4 hours after, in
  every branch of `MyNextMatch`.

- **League fixtures win.** Playoff builds call `yieldScrimsToOfficialFixture`:
  cancel booked scrims of those teams within four hours, keep LIVE ones but
  report them. A refusal would silently stop the automatic next round. Each
  clash pings its two captains, is logged ("League automation" if no admin)
  and joins the Start playoffs toast. The cancel is an equivalent claim.
- **Every refusal names the scrim** (`findConfirmedScrimConflict`,
  `describeScrimConflict`, `scrimConflictFix`): schedule tools, reschedules,
  tiebreakers, booking. Known gap: the automatic tiebreaker continuation
  (`advanceTiebreakerWeek`) is still blocked by a clash instead of yielding.
- **Booked page**: both captains, `<DiscordTag>` behind
  `canViewLeagueContact` (never public), and the Lobby setup card above. The
  signed-out "Sign in to
  see the handles" prompt names who they are for (this season's signed-up
  players, active seasons only, or either team's captains and coaches):
  signing in alone unlocks nothing. **Open page**: a one-click Join
  or the reason from `scrimJoinCheck` (shared with `/scrims`; grace
  `SCRIM_PAST_GRACE_MS`, the service's own).
- **Ping only captains who must act** (`mentionUsers`, post-commit,
  best-effort): new time, other captains (throttled per team by
  `SCRIM_POST_PING_THROTTLE_SECONDS`); claim, the poster (they host, both
  teams get the lobby's details on the scrim page, set the ticket when the
  season has one, which of their open times it withdrew); cancel, whoever didn't
  cancel (both for an admin, nobody for your own unclaimed time). Names go
  through `escapeDiscordText`. `joinScrim` reads the offers its sweep
  withdraws with the SAME WHERE in the same snapshot; don't fold that into the
  sweep's WHERE (a protected claim).
- **"Not played" is display only**: SCHEDULED past the import window
  (`scrimNotPlayedCutoff`, the same `SCRIM_DETECT_WINDOW_AFTER_MS` the
  importer uses; `isScrimNotPlayed`), row unchanged so a late "Add game"
  works. Stats count COMPLETED only.
- **`endScrimSeries`** (captains or a verified admin, not coaches) ends a LIVE
  series at its score (the leader wins; level means no winner): one guarded
  `updateMany` on LIVE + both scores, spelled `hostScore: scrim.hostScore`
  because the ratchet can't see shorthand keys. Seam
  `scrim.endSeries.beforeClaim`.

## League news

The Codex task on the operator's Mac checks each site for a finished week.
It can publish once per active season and match week, at least an hour
after the last result, including rescheduled games. Every series must be
final and at least one must be played. Compact lower brackets wait for both
series and a grand final waits for a confirmed champion. Recovery looks back
seven days. The app's scheduled result worker does not write articles.

`weekly-news-service.ts` supplies the writer with verified game data, recent
announcements and [public discussion](discord.md#weekly-news). The reporter
writes the story and a separate editor checks it against those sources. On
submission, the site rechecks the cited excerpts and links. It recalculates
the official report revision in the same transaction that records the
article and its `weeklyNews:<seasonId>:<week>` receipt. If the results have
changed, the writer needs a fresh report. The receipt survives deletion so
a replay cannot restore an unwanted article. Admins can make corrections in
the editor. Later imports do not overwrite their edits.

See the [newsletter workflow](weekly-news.md) for the local runner.

### Admin announcements

- **News has no season**: the admin card (`src/app/actions/news.ts`) always
  renders; every change writes `logAdminAction`. Create is idempotent via a
  `newsPostRequest:<uuid>` Setting committed with the post (it survives
  deletion, so a replay can't resurrect a post). Pin and delete are
  conditional writes.
- **Revalidate on every outcome, not just a change.** Every news action calls
  `refreshNewsSurfaces()` (`/`, `/news`, `/admin`); `toggleNewsPin` and
  `deleteNewsPost` also call it for the no-op answers ("Already pinned",
  "Already deleted"), a missing post and the changed-under-you refusal, so a
  stale admin tab catches up instead of offering the same dead control again.
- **Home shows each post once**: pinned posts in `PinnedNotices` (max 3),
  newest 3 unpinned in `LeagueNews` (`src/components/home/news.tsx`). `/news`
  lists pinned first, 20 per page; each post is an `<article>` anchored by id,
  `?post=<id>` is a permalink. The newest newsletter is open and older ones
  show their lead over "Read the full issue"; a search or a permalink opens
  everything. Dates render via `<LocalTime>`. Media respects
  reduced motion (animated GIFs become opt-in links). Known gap: no alt text
  or transcript field for media.
- **Create season unpins the old season's news** (`unpinNewsBeforeFinal`,
  `news-rollover.ts`): only posts pinned before its authoritative final;
  none without one. Guarded claim on `pinned` (seam
  `news.unpinNewsBeforeFinal.beforeUnpin`); failure never fails the create.
  The toast names the unpinned posts, and they all stay on `/news`.
- **Discord copy is tracked.** "Also post to Discord" on by default, "Ping
  @everyone" off. `postNewsToDiscord` uses `?wait=true` (not the outbox, which
  can't return an id); `discordMessageId` lets Edit PATCH it (parse `[]`,
  never re-pings) and Delete remove it best-effort.
- **Every write to `discordMessageId` is a CAS on the value read.** A
  `posting:<ms>` mark covers an in-flight post (`newsDiscordCopy`), so nothing
  posts twice and a request that lost its mark deletes its own copy. A failed
  post frees the mark; Edit's "Also post to Discord" is the only retry, and
  every save of a tracked post re-PATCHes it. A mark past
  `NEWS_DISCORD_POST_STALE_MS` means "check the channel first".

## Player careers

Use **Player card** in a profile header or **Career stats & player card** in
its Career section. The all-time view and each season have their own URL at
`/players/[id]/career`. **Download PNG** saves the same regional 1200 × 630
card that a shared Discord link previews. **Copy for Discord** prepares the
caption and link on the device. The site never posts them automatically.

- Choose a season to scope game totals, achievements, top clips, teammates,
  opponents and personal bests. Profile shortcuts keep your selected season,
  including archived seasons. Each personal best shows its round and links
  to the game's box score.
  The timeline keeps the rest of the career in view for comparison. Missing
  data stays blank and a missing season returns 404.
- `career-data.ts` uses trusted appearances and the same team history and
  title rule as the profile. A roster spot or booked stand-in shift alone
  never adds a game. A promoted captain keeps their original auction sale.
  Voided sales and captain budget deductions are excluded.
- **In game** adds recorded league game durations. Time, damage, healing
  and last-hit totals require complete data for the selected games. Pick
  a standout performance or a single-game achievement to see the box score.
  A player can earn **Lifesaver** with 5,000 hero healing, **Demolition**
  with 5,000 tower damage, **Heavy hitter** with 40,000 hero damage or
  **Always there** with 75% kill participation on at least 12 team kills.
- The profile, career card and Wrapped keep other activity separate from
  league results. A current active signup can show a favorite hero and a
  dated OpenDota snapshot with up to 100 recent pub results. The all-time
  most-played pub hero and the separate all-mode sample (including Turbo)
  each have their own labels. No lifetime account totals are published.
- Completed inhouse 5v5s and verified 1v1s have separate all-time records.
  Select either record on the page to see the player’s history. Switching
  league seasons leaves these records and the current pub snapshot alone.
- The page and card share the same calculation. These pages follow the
  player profile’s noindex rule. Accounts without a public season row or
  trusted game have no career page or card.

## Teammates and rivals

Open **Teammates and rivals** on a career, or select a player in the career’s
most frequent lists. The player comparison links to their shared games.
A match has a captain comparison when a trusted box score shows both listed
captains on opposite sides. The team page links to its captain’s history
when that player has a recorded appearance during the season.

- `/players/[id]/rivals` accepts a season and an optional peer. Switch sides,
  see both records, select a hero or open the original game. Changing seasons
  keeps the selected peer even when no games match. When the same pair
  played together and against each other, choose which meetings to see.
  Each meeting includes both players' kills, deaths and assists. Copy for
  Discord preserves the player, season, pairing and selected side. Search
  and other game filters stay on the device.
- Each game uses the players’ actual Radiant and Dire assignments. Wins belong
  to the first player. A pair can appear on both sides of the directory.
  Chemistry and toughest rival rankings require at least three games on that
  side. A playoff rematch requires two distinct playoff or final series.
- Captain history uses team records and valid designations at roster entry,
  with no assumption about who captained a particular game. Only dated games
  can establish that two players faced each other after teaming up.
- Enemy hero counts include opponents without a linked league account.
  These are results against a lineup containing the hero, across all lanes.

## Season Wrapped

Each player’s **Season Wrapped** is a public, shareable recap of one season
with imported games. Open it from the Career section of a player profile,
the player card, a recent match-night summary or your personal link on the
season page. A season still underway says **Season so far**.

- `/players/[id]/wrapped` opens the newest season the player actually played
  in. Select another season to see its own games. The story has four to
  eleven slides. Highlights can include a standout game, hero records,
  time played, personal bests, achievements, recent pubs and inhouses.
  Open a game from the recap or the recent results to see its box score.
  A single match with someone never establishes a recurring partnership
  or rivalry.
- Use the arrows, swipe or focus the story and press Left, Right, Home or
  End. Pause and resume at any time. Background tabs and off-screen slides
  pause. Opening a shared slide or using reduced motion starts paused.
  Changing slides updates the link in the browser without fetching the story
  again. Follow a slide to the game, pairing, achievements or player card
  behind it. The transcript and slide links work without JavaScript.
- **Copy for Discord** prepares a link to the selected season and slide.
  **Download slide** saves the same 1200 × 630 PNG used in link previews.
  The career card and Wrapped posters share bounded rendering and caching.
  Before reusing a career card or pub poster the server rechecks signup
  visibility. Both responses request that browsers skip caching. A file
  someone has already downloaded or shared remains in their hands.
  Removing the result behind a shared chapter falls back to that season’s
  current story if the player still has games in it.
