# Seasons, schedule, standings and playoffs

How a GGD2L season changes phase, gets fixtures and kickoff times, reschedules,
ranks teams, settles ties, runs its bracket and becomes history. Main files:
`src/lib/season-phase-policy.ts`, `season-format.ts`, `season-groups.ts`,
`schedule.ts`, `standings.ts`, `playoff-field.ts`, `tiebreaker-service.ts`,
`scenarios.ts` + `stakes.ts`, `playoff-service.ts`, `reschedule-service.ts`;
admin actions in `src/app/actions/admin-season.ts`, `admin-schedule-results.ts`,
`admin-roster.ts`.

## Season format

- **The admins choose the format; Recommended follows the team count**
  (Tim's call on 2026-10-24, reversing 2026-10-19's "nobody designs a
  season"). The layout is three settings (`FormatKnobs`): one table or two
  groups, each played once or twice, and the top 2, 4 or 8 in the playoffs
  (with groups, the winner, top 2 or top 4 of each). Recommended
  (`recommendedKnobs`, the 2026-10-19 rule) is one table up to nine teams,
  played twice up to four (`DOUBLE_ROUND_MAX_TEAMS`); two groups from ten
  (`GROUP_STAGE_MIN_TEAMS`), split as evenly as possible, each a single round
  robin on the same match nights; the top 2 of a table of two or three, the
  top 4 of a table of four to nine and the top 4 of each group.
  `buildSeasonFormat` turns settings into the season, and `seasonFormat(n)` is
  Recommended's. Nothing carries into the next season: each opens on
  Recommended.
- **What may be chosen** (`formatProblems`, `season-builder.ts`): two groups
  need 6+ teams (3 in each), a top P needs P teams, and twice only while the
  largest group (or the table) has 6 teams or fewer (`TWICE_MAX_GROUP_SIZE`;
  13 teams twice would be 26+ weeks). Those are errors: Generate refuses them,
  and so does a save once the auction has started (`countFinal`); before it, a
  save stores the layout and the toast and the Draft preflight say it can't be
  generated with today's captains. Warnings (everyone makes the playoffs, a
  group sends all its teams, over 12 weeks, under 4 matches, one withdrawal
  shrinking the bracket) never block. Recommended never errors (property
  test).
- **The season builder** (`season-format-builder.tsx`, a client island) shows
  the layout, its preview (`previewSeasonFormat`: weeks, matches per team,
  groups, fixtures, the plan with dates once week 1 is set, each group's off
  weeks) and every layout that fits the count (`formatAlternatives`). It judges
  with the same functions the actions use, so the preview can't promise a
  season the schedule won't build. During signups and the draft it is the
  Season format card on the admin Season tab (open until a layout is saved,
  then folded to that layout's line, and folded from the auction on), saving only, with a
  preview count to try other captain counts; once the schedule card shows it
  moves into Schedule & results with First match night and Generate (only
  one builder renders). It is keyed by the stored format and the schedule
  revision, so other season saves keep an admin's unsaved picks.
- **When it can change** (`formatEditState`, the card and `saveSeasonFormat`
  share it): OPEN before fixtures; BUILT with fixtures and no result, where a
  playoff-places change saves in place ("Save format (the fixtures stay)":
  every fixture id, check-in, pick and booking survives, and the result stamp
  moves) and a groups or meet change goes through Regenerate schedule, which
  saves the layout with its fixtures; LOCKED while any regular result or game
  stands, and in the playoffs or a complete season. A reopened only result
  unlocks it, the same rule as Regenerate. The season-start post isn't
  re-sent after a playoff-places change.
- **Save and generate claim what the page showed.** Save uses the rendered
  season claim (`updateRenderedSeason`: id, active, `updatedAt`); Generate
  posts the layout with `expectedFormat` (`formatToken`: the stored value at
  render, or `RECOMMENDED`) beside `expectedSchedule`, and refuses when another
  admin's save landed in between. Save counts the fixtures, results and games
  inside a Serializable transaction, and recordResult and generate read the
  Season inside theirs, so a save racing the first result or a rebuild
  conflicts and the loser retries into a refusal (seams
  `admin.updateRenderedSeason.beforeWrite` with a rival result, and
  `admin.generateSchedule.afterRead` with a rival save, Postgres only).
- **The Recommended format is frozen.** `season-format-golden.test.ts` pins
  its formats, copy, plans and bracket sizes for 2–32 teams and its fixtures
  for 2–17, captured before the resolver existed. Every season without a
  stored format plays it, archived ones included (the one-table exception is below), so a new
  recommendation is a new rule beside it, never an edit to this one.
- **A season may store its format** (`Season.formatConfig`, the season
  builder): versioned JSON, `{"v":1,"groups":2,"meet":1,"playoffs":4}`, with
  groups 1 or 2, meet once or twice and playoffs 2, 4 or 8. Null is the
  Recommended format. Double elimination uses version 2 with an additional
  `doubleElimination` object. `parseFormatConfig` accepts only the exact shapes
  of versions 1 and 2. A newer version or a malformed value is
  UNREADABLE, never Recommended, because read as Recommended a season whose
  group winners play the final would seed a top 8. Pages show an UNREADABLE
  season as Recommended and /admin's attention card says why, while every
  command that builds from it refuses (`FORMAT_UNREADABLE_MESSAGE`): a
  generate without a posted layout, swap, Start playoffs and the admin
  tiebreaker commands. The
  automatic tiebreaker pass waits quietly instead of failing every minute.
  The season-start post leaves out its format line: a post is never
  corrected, and the stand-in could name a cut the standings don't use.
  Before fixtures exist the builder's Save format or its Generate (which
  posts a layout) replaces the value: a rollback's way out. Once fixtures
  exist only Regenerate schedule does, since a save can't tell whether the
  fixtures fit a layout it can't read. The attention line says which, or,
  once a result locks the format, that only the newer version can build
  from it.
  While regular fixtures exist, the stored format is what they were built
  from: generation builds from it, in the same transaction.
- **Read the format through the resolver, never from a count.**
  `plannedSeasonFormat(season, teamCount)` is what a schedule generated now
  would build (generation, the fixture seeder, the captain-count note).
  `resolveSeasonFormat(season, teams, regularFixturesExist)` is what a season
  plays and every page and post prints (/schedule's and Home's plan, the admin
  format box, the season-start post, /rules through `rulesSeasonFormat`).
  Pass the season that owns the teams (an archive page its archived season)
  and the whole field, withdrawn teams included, so a withdrawal never changes
  the format. With no stored format, once fixtures exist, a season whose teams
  carry no groups (`seasonGroupKeys`, the rule the field uses) is one table: a
  table of ten or more, which only exists in a season generated before groups,
  keeps showing the table and the bracket it was built for (`pickBracketSize`)
  instead of "Two groups".
- **The field takes the season.** `projectPlayoffField(teams, matches,
  season)` sizes the bracket with `seasonBracketSize`: a stored format's
  playoff places, else the Recommended ones, shrunk to what the eligible teams
  fill. The argument is required, as `FieldTeam.groupKey` is, so tsc lists
  every caller; narrow selects spread `SEASON_FORMAT_SELECT`.
- **A printed plan follows a bracket withdrawals shrank.** The format never
  changes with a withdrawal, but a chosen top 8 of 8 that loses a team seeds
  4, so /schedule's and Home's plan, the admin format box and /rules print
  `withBracket(format, field.bracketSize)`: the semifinals and the final a
  week earlier, not quarterfinals. /rules prints no plan at all for a saved
  layout today's captains can't fill (`rulesSeasonFormat` returns null until
  the schedule exists).
- **Every layout is played end to end in a test.**
  `season-builder-lifecycle.itest.ts` takes each layout from Generate to a
  champion twice, once with decided results and once with every match drawn
  so the tiebreaker week settles every place, and checks the fixtures, the
  season-start post, each group's cut, the bracket's shape and its weeks
  against the plan. `e2e-postseason/season-layouts.spec.ts` walks the pages
  of seasons in chosen layouts (`FIXTURE_FORMAT` in `scripts/seed-fixture.ts`).
  `playoffSetupRevision` hashes the stored format and every team's group.
  `season-format-guards.test.ts` keeps `seasonFormat(`, the count constants,
  `playoffBracketSize(` and `pickBracketSize(` inside the modules that own
  them, keeps `season-format.ts` free of server-only imports (the builder
  previews in the browser), and the scenario engine's cut comes from the field
  (`seasonScenarioReport` takes it required).
- **The week after the regular season is reserved for tiebreakers.** Round
  one plays at `firstPlayoffWeek` (two weeks after the last regular week, or
  the week after tiebreakers that ran long), whether or not a tie needed the
  week, so `seasonPlan` can print every date the day the schedule is made.
  Tiebreakers still take the week after the last fixture (the reserved one),
  and the reschedule deadline is that week's night.
- **Groups are drawn when the schedule is generated** (`drawGroups`): teams
  ranked by their roster's average signup MMR (`rosterAverageMmr`, players with
  none on file ignored, ties by team id) and dealt A, B, B, A, A, B… A
  regenerate keeps groups that still fit the format (a swap survives a new
  first night) unless "redraw the groups" is ticked; `swapGroupTeams` trades
  one team from each group and rebuilds the fixtures from the season's week-1
  night. Both write `Team.groupKey` in the same Serializable transaction as the
  fixtures (`replaceRegularSchedule`); a one-table schedule clears it.
- **A smaller group finishes with the bigger one** (`regularSeasonFixtures`):
  13 teams are 7 and 6, and the 6-team group's five rounds spread over seven
  weeks (off weeks 2 and 5) so both groups end on the same night. There are no
  cross-group games: a 5- or 7-team group has a bye week.
- **A group is its own league.** `projectPlayoffField` computes each group's
  table from its own results (a result between the groups counts in neither),
  plays off its ties against its own cut (`resolveTiebreakers` per group, with
  a tiebreaker basis bound to the group's results and only the group's
  tiebreaker fixtures; one between the groups fails closed), and the scenario
  engine runs per group (`groupScenarioReport`, whose ranks are group places
  and whose scenarios carry `groupKey`). A team without a group in a group
  season makes the whole season render as one table; regenerate to fix it.
- **Seeds interleave place by place** (`seedGroups`): A1, B1, A2, B2…, so the
  standard order pairs A1–B4, B2–A3, B1–A4, A2–B3 and the two group winners can
  only meet in the final. A group left short by withdrawals hands each spare
  spot to the other group's next team, which takes the missing team's slot and
  keeps its own name (B5). The bracket engine is unchanged.
- **`FieldTeam.groupKey` is required.** A page whose team query left it out
  would show a group season as one table, seeded wrong, with no error; the type
  makes every caller select it.
- **Never read a place from an index of `field.standings`.** In a group season
  it is group A's table followed by group B's. Use `tablePlaceOf` and
  `placeLabel` ("2nd in Group A"), `standingsSections` and `<SeasonStandings>`
  for the tables (each group's own cut, seeds and sizes), `tableMovement` for
  arrows, and `bracketSeedLabels` to name a frozen bracket's seeds ("A1").

## Season phases

- **One pure policy decides every phase button.** `seasonPhasePolicy` serves the
  admin UI and `setSeasonPhase`, so no button offers a move the action refuses.
  Buttons make only non-destructive forward moves and recoveries the data
  proves. Commands own the transitions they change rows for: `startDraft` /
  `abortDraft`, Start playoffs / Return to regular season, and crowning (the
  only way to COMPLETE). A crowned season can't move backward by button.
- **`setSeasonPhase` re-judges at the write.** Inside a Serializable transaction
  it re-reads, re-runs the policy and flips with an `updateMany` re-asserting
  `isActive` and the judged phase (zero count: "changed under you"). Seam
  `admin.setSeasonPhase.beforeWrite`. Rivals: `startDraft` and `undoLastSale`'s
  season read.
- **Never re-open DRAFT over results.** Moving to DRAFT is refused while any
  series is COMPLETED or any Game exists, whatever the Draft row says (missing,
  or NOT_STARTED after an abort). DRAFT with results has no exit: `abortDraft`
  refuses over results and nothing leaves DRAFT mid-auction. Only a live or
  paused auction stranded outside DRAFT may move back. `startDraft` has the same
  check (`draft.md`).
- **The Regular season needs fixtures.** DRAFT to REGULAR_SEASON needs a COMPLETE
  auction and at least one regular fixture; generate the schedule in Draft.
- **Archived seasons are read-only for players and captains.**
  `match-report-service`, `reschedule-service` (propose, answer, lock, accept),
  `setAvailability` and `standin-service` refuse a match whose season is not
  active, and the match page hides those controls. Declining or withdrawing a
  proposal stays legal (cleanup). An import there would run `recomputeSeries`,
  the bracket and every cross-season board.

## Schedule and kickoff times

- **`generateSchedule` requires the first match night**
  (`Season.firstMatchNight`): an untimed fixture gets no check-in, reminder,
  auto-import or pick'em lock.
  Week N is `roundNight(first, N, breaks)`: week 1's night plus whole league
  nights on the local clock of `LEAGUE_CONFIG.timeZone` (datetime rule in
  CLAUDE.md), skipping the season's breaks ([Breaks](#breaks)). Wall-time
  conversion lives in `zoned-time.ts`: a skipped spring-forward time moves
  forward by the jump, a repeated fall-back time takes the earlier one.
- **Name a single fixture with `matchRoundLabel` (`schedule.ts`, tested),
  given `playoffTotalRounds` over the season's matches:** "Week 3",
  "Tiebreaker", "Semifinal", "Grand final". Playoff rows still count weeks in
  the database, so never print "Week N" or a bare "Playoffs" for one when the
  bracket can place it. "Final" means the grand final only (a finished result
  is "Final score"; a round counter says "1 of 2 series complete"). Pages,
  pick'em, the calendar, /me, profiles, reschedule refusals and Discord
  result posts all use it; `loadPlayoffRoundsBySeason` (`playoff-rounds.ts`)
  reads the depth for cross-season lists.
- **`generateSchedule` re-reads its inputs in one Serializable transaction**
  (seam `admin.generateSchedule.beforeTx`): active season, post-auction phase,
  no COMPLETED regular series AND no Game (both halves pinned in
  `admin-flow-audit.itest.ts`), no withdrawn team, 2+ teams, no confirmed-scrim
  clash. A regenerate replaces fixture ids, so it names the check-ins, picks,
  bookings and proposals it wipes, before (confirm) and after (toast, log;
  waiting standin requests are counted there too, never posted),
  and drops the queued check-in reminders and result nudges of the fixtures
  it deletes (`invalidateMatchNudges`, as every retime does), or a reminder
  held by a Discord outage would ping players for a match that no longer
  exists.
- **A schedule form claims the fixtures it showed.** Generate, Regenerate and
  Swap teams post `expectedSchedule` (`regularScheduleRevision`: "none", or a
  digest of the regular fixture ids), and the rebuild recomputes it inside
  its transaction. Every rebuild writes new ids, so a tab opened before
  another admin generated or rebuilt the schedule is refused ("The schedule
  was generated or rebuilt while this page was open") instead of replacing
  that schedule behind a confirm written for the one it saw: a Generate
  click from such a tab used to rebuild a fresh schedule behind a plain
  confirm. A form with no claim gets the stale-form reload copy.
- **The format decides the round robin, not a checkbox.** Four teams or fewer
  play it twice (`plannedSeasonFormat`); the double round robin checkbox is gone, and
  a stale form's `doubleRound` field is ignored. The toast names the format,
  the groups, the week count, the tiebreaker week and the first playoff night.
- **Every retime follows one contract.** Set time (`setMatchTime`), "Move a match
  night" (`setWeekNight`) and a reschedule accept each, in their transaction:
  re-assert SCHEDULED, bump `Match.scheduleRevision`, reset
  `autoSyncedAt`/`autoSyncAttempts`, invalidate queued result nudges and
  check-in reminders (`invalidateMatchNudges`), delete the match's
  check-ins, cancel open proposals (admin paths) and release week-reminder
  markers. A ready-check lock then writes each seat's answer to the locked
  time as their check-in at the new revision (✓ IN, ✗ OUT), so nobody answers
  twice. A reminder is one post per kickoff cluster (week + exact kickoff,
  `weekReminderKey(season, week, kickoffMs)`), so the moved fixture's new
  kickoff has its own marker and is reminded afresh. Retiming ONE fixture
  (Set time, a reschedule lock) releases only its OLD kickoff's marker, and
  only once no other SCHEDULED fixture of the week still kicks off there
  (`releaseRetimedReminderMarker`, `reminder-service.ts`): releasing every
  marker of the week re-posted the reminder, with @-mentions, for fixtures
  that never moved (`reminders.itest.ts`). The accepted trade-off: a fixture
  moved onto a kickoff of its week whose reminder already posted gets no
  reminder, so its players, whose check-ins the retime just cleared, are not
  pinged by name. The move's own post (Set time's, which pings the captains and
  booked standins, or a reschedule's "Rescheduled") says the check-ins were
  reset or how many still owe one, and each captain's "Remind the N who haven't
  answered" on the match page (`sendCheckinNudge`) pings exactly the missing
  ones. A one-off reminder for just the moved fixture is a possible follow-up.
  The Set time toast names the exception. "Move a match night" moves whole
  weeks and releases all their markers.
  After commit, report standin clashes with `clashesAfterRetime`; don't refuse.
  A no-op resubmit returns before touching anything.
- **The week mover moves the rhythm only when asked.** The week's night is
  its most common kickoff (earliest on a tie), so a rescheduled outlier is
  never the baseline. The optional cascade shifts later weeks by the
  local-clock delta (`shiftMatchNight`) and shifts `firstMatchNight` with
  them, so playoff rounds and the reschedule deadline follow; moving week 1
  sets the anchor. A one-off move of a later week (cascade unticked, the
  default) leaves the anchor alone: re-anchoring on it dated every playoff
  round on the one-off weekday. A season with no anchor derives one from the
  rhythm (the new night on a cascade, else the week's night before the move).
  Pinned in `admin-claims.itest.ts`.
- **The season's printed match night is the slot most timed fixtures share,
  played ones included** (`fixturesMatchNightLabel`, `match-night.ts`, tested):
  a tie goes to the slot with more fixtures still to play, then the earlier
  slot. Counting only the open fixtures let the last one, usually the
  rescheduled one, name the night on /rules, /how-it-works and /schedule. It
  never reads `firstMatchNight`, which a one-off week-1 move sets. Known lag,
  accepted: a late cascade (weeks 7-10 of 10 moved to Thursdays) keeps the old
  night printed until the new slot holds as many fixtures; weighting open
  fixtures more is the fix if that matters.
- **Date new postseason rounds with `upcomingRoundNight`**, which rolls a passed
  date forward in whole weeks to the next night no break covers. Otherwise a
  slipped season stamps a new round with last week's kickoff and auto-sync
  searches a closed window.
- **Regular matches must fit before the tiebreaker night.** `rescheduleDeadline`
  (via `loadRescheduleDeadline`, shared by the check and the form hint) is the
  earliest postseason kickoff (a tiebreaker counts), else the night of the week
  after the last regular week, the reserved tiebreaker night (past any
  break), while still ahead. Start playoffs refuses while any regular result
  is outstanding.

- **Fixture lists sort by week, kickoff, then id** (`MATCH_LIST_ORDER`,
  `byKickoff` with an id tiebreak; `schedule.ts`): /schedule, Home, the season
  archive, /teams, /pickem, the match preview and /admin. They sorted by week
  then createdAt, and one `createMany` gives every fixture the same
  createdAt, so a week listed "Aug 16" above "Aug 15" and could reshuffle
  once rows were updated.

## Breaks

A break is a league night with no games, for a holiday (Tim's call,
2026-11-21; [DECISIONS](../DECISIONS.md#product-decisions)). Main files:
`src/lib/schedule.ts` (the date math, "Breaks"), `src/lib/season-breaks.ts`
(pure decisions), `src/lib/season-break-service.ts` (the write),
`src/lib/season-break-announcement.ts` (the post),
`src/components/admin/season-breaks-controls.tsx` (/admin's box) and
`src/components/home/break-notice.tsx`.

- **Weeks stay rounds; only the dates skip.** Week 4 is still Week 4 when a
  break delays it: standings, honors, reminders and every "Week N" label are
  keyed by `Match.week`, and none of them changes. Round N plays on the N-th
  league night from week 1's that no break covers (`roundNight`,
  `roundSlot`); week 1's own night is never skipped.
- **A break is a date, and covers the nearest league night.** `Season.breakDates`
  is a sorted JSON array of calendar dates on the league's clock
  (`["2026-12-26"]`, `parseBreakDates`, `serializeBreakDates`). A date covers
  the league night at most three days from it (`BREAK_REACH_DAYS`); nights are
  seven days apart, so every date covers exactly one. With week 1's night set,
  Add break stores the night's own date (`chooseBreak`, and the toast names
  it); before it is set, any later date can be planned. A break keeps covering
  its week when the season's night moves to another weekday.
- **Every date a round gets skips the breaks.** Generation, the season plan
  (`seasonPlan`'s last argument), the season builder's preview, Start playoffs
  and each next round (`upcomingRoundNight`), tiebreaker weeks, the reschedule
  deadline (`rescheduleDeadline`'s `breaks`, through `loadRescheduleDeadline`'s
  season calendar), and the #schedule card's week night all read the season's
  breaks. `schedule-break-guards.test.ts` fails on a new caller of the raw
  `matchNightForWeek` outside its listed places, on `upcomingMatchNight`
  (removed) and on a `seasonPlan` call without the breaks. The bracket's
  `playoffSetupRevision` hashes the breaks when there are any, so a Start
  playoffs form from before a break changed is refused.
- **Adding a break moves the fixtures it delays; removing one moves them
  back.** `changeSeasonBreak` runs in one Serializable transaction: it claims
  the season as the form showed it (`expectedBreaks`, `seasonBreaksToken`),
  works out each round's night before and after (`breakShift`), and moves the
  scheduled fixtures on a moving round's night to its new night at the same
  time of day (`shiftMatchNight`), under the retime contract above: the
  revision bump, the auto-sync reset, nudges invalidated, check-ins deleted,
  open proposals cancelled and each old kickoff's reminder marker released
  (`releaseRetimedReminderMarker`). Rounds with no fixtures yet need nothing:
  they are dated from the breaks when they are built.
- **A fixture off its round's night keeps its time.** A time the captains
  agreed (or an admin set) is someone's arrangement, so only fixtures on the
  round's night move; the rest are counted in the toast and listed in the post
  ("Staying at their arranged time"), and Update time on the match
  row moves one by hand. A moving round with a live or played fixture on its
  night is refused ("Week 3 has already started"), as is a night that has
  started, week 1's night or earlier, a night that is already a break, a
  second break in one week and a finished season. Every refusal is thrown, so
  none leaves half a move.
- **Breaks can be planned in any phase but a finished season**
  (`seasonBreaksEditable`). The box sits under the season builder: in the
  Season format card during signups and the draft, in Schedule & results
  after the auction. Its select offers every league night still to come
  through two past the season's last round (`breakNightOptions`), each with
  the round on it and how many scheduled matches it would move, and each
  break's Remove confirm counts the matches it moves back. A break whose
  night has passed shows "passed" and has no Remove (`breakRemoveRefusal`):
  removing it would re-date later rounds onto nights already gone.
- **Players are told where they look.** The season plan (Home, /schedule, the
  admin format box) lists each break as "Break · <date> · no games" before the
  step it delays (a break inside the regular season follows it, and the
  regular season's last date moves). Home (`BreakNotice`) and the #schedule
  card (`seasonBreak`, "League break · no games …") speak up from a week
  before the night until its end and say when the league is back: the first
  scheduled kickoff after it, or the next planned round's night when that
  round isn't built yet, never the reserved tiebreaker week, which may not be
  played (`upcomingBreak`). The season-start post names the
  break nights, and the generate toast says "no games …: break".
- **One post per change, pinging only booked standins.** `announceSeasonBreak`
  posts after the commit, best-effort, once the season has started (the
  regular season or the playoffs; before that the season-start post names the
  breaks) and the break has a night: the night, the moved fixtures (eight at most), the kept ones,
  the cleared check-ins and the season's new dates from the plan
  (`seasonBreakMessage`). It pings only standins booked on a moved fixture,
  whose booking quoted the old kickoff; captains read it with everyone else.
- **Concurrency.** The Season row and every fixture are read and written in
  the one Serializable transaction, so a rival break, a week move's cascade,
  Start playoffs or a retime or result on a moved fixture either lands before
  the snapshot (and is seen) or forces a serialization failure, which is
  refused with the stale-page copy. Both claims are reviewed equivalents in
  the ratchet; `season-breaks.itest.ts` races two adds and pins a cascade at
  the `seasonBreaks.change.beforeWrite` seam (Postgres; red only with the
  isolation downgraded too). The proposal cancel's `status: PENDING` is
  protected: its blind write cancels an answered proposal.

## Rescheduling

- **A reschedule is a ready check.** A captain offers one to three times
  (`RescheduleRequest.options`, JSON epochs ascending; `proposedTime` is the
  earliest, and on ACCEPTED the time that won) with an optional note. Everyone
  playing the match answers each time ✓ or ✗ (`RescheduleVote`): the seats from
  `loadSidePlayerIds` (roster minus covered players, plus standins) and both
  captains. The rules are pure in `reschedule-ready-check.ts`; guards in
  `reschedule-service.ts` (`test/integration/reschedule.itest.ts` and
  `reschedule-ready-check.itest.ts`); auth, toasts and Discord in
  `src/app/actions/reschedule.ts` (mention targets in `discord.md`).
- **The match moves the moment everyone's in.** An option locks itself when
  both captains and a full lineup each side are in (`tallyOption`: a side
  needs `min(teamSize, seats)` ready, so a sixth man's ✗ or silence doesn't
  block it). The answer that completes it retimes the match in the same
  Serializable transaction (`voteReschedule`).
- **One flaky player never holds a match hostage.** Either captain may lock
  in an option the OTHER captain has said yes to (`lockRefusal`), whatever the
  lineup: the toast and the post say who can't make it and how many haven't
  answered. The lock agrees to the time and is the locker's yes only when
  they gave no answer: a captain who said ✗ for themselves can lock a time
  their team can make with cover, and their ✗ stands (an OUT check-in, listed
  as out), never rewritten to IN. Lock shows wherever `lockOffered` says,
  including an "Everyone's in" time on a still-open check: the last answer
  moves the match by itself, so that is a time whose move was refused (a
  clashing scrim, a player released mid-check), and Lock is the retry. The opposing captain's accept
  (`respondReschedule`) is that lock and must name the option when there is
  more than one. The proposer's yes on their own times is implied
  (`withProposerYes`), so a proposal made before the ready check still settles.
- **Every move goes through `retimeToOption`** (accept, lock, last answer):
  claim the request PENDING to ACCEPTED with the winning time and `lockedAt`,
  claim the match SCHEDULED, then the retime contract above, then each seat's
  answer becomes their check-in. Its claims are reviewed equivalents in the
  mutation ratchet (every caller reads both rows first, Serializable).
- **Answers retry a lost serialization race.** Two last answers each see the
  option one short; SSI aborts one, and its retry (`VOTE_ATTEMPTS`) is what
  locks. `reschedule-ready-check.itest.ts` races it on Postgres
  (sabotage-verified: Read Committed or no retry leaves the match unmoved).
  The retry waits first (`retrySerializable`): the winner may still be
  committing, and a retry that starts before its commit lands loses again.
  Three immediate retries all lost that way in CI on 2026-10-06, and the
  answer was refused; a slow-commit test database reproduces it
  (`concurrency-and-testing.md`).
- **One open proposal per match, by Serializable.** There is no unique
  constraint: a new proposal (or a counter-offer from either captain) cancels
  the open one in a Serializable transaction, or two simultaneous proposals
  leave a zombie to accept days later. Answers to the old one stay with it.
- **Check the calendar at propose AND lock** (a proposal can sit open): a sane
  time (under 1h past, under 180 days ahead), no fixture of either team or
  confirmed scrim within four hours (`findFixtureConflict`), and the deadline.
  With several options a propose refusal names the option. An everyone-in
  option that stopped fitting keeps the answer and says why nothing moved.
- **A re-proposal pings the other captain only.** The first proposal of a
  kickoff pings both rosters; within the next six hours a counter-offer pings
  only the captain who owes the answer (`readyCheckRosterPingKey`, swept with
  the season). Each proposal used to ring nine people; players still see the
  open check on Home and the match page. A lock moves the kickoff and opens a
  fresh window. `reschedule-pings.itest.ts` pins it.
- **A committed proposal or move is never reported as failed.** A move's
  follow-up reads (`acceptedFromCommit`: standin clashes, the round label, the
  out names) fall back instead of throwing; a clash check that couldn't run is
  said so in the toast, never read as "no clash". A failed mention lookup posts
  unpinged (`mentionsAfterCommit`). Propose reads its audience after the commit
  as unknown on failure (`readyCheckUserIds: null`: the other captain alone)
  and resolves both mention lists before it claims the roster window, so a
  failed read leaves the window for the next post. A throw there used to tell
  the captain the move failed and lose the "Rescheduled" post for good
  (`reschedule-pings.itest.ts`).
- **A lock's carried OUT is an announced OUT.** The "Rescheduled" post names
  who can't make it, so `announceLock` claims each one's OUT ping
  (`outPingThrottleKey` at the new revision) once the post is queued. A later
  IN then posts "can make it after all" to their captain.
- **Decline is cleanup.** "None of these work" (the opposing captain) and
  Withdraw (the proposer, or an admin's Clear) leave kickoff, check-ins and
  the reminder marker alone (pinned in the itest). The decline post says
  "turned down all N times" when several were offered, not just the earliest.
- **A check whose every time has passed asks nothing** (`readyCheckLive`):
  Home's strip and the captain's to-dos drop it (no "Answer the ready check"
  nobody can answer); the card still shows it, with Withdraw.
- **The "Or any time" box starts on the kickoff only while it could submit
  it** (`customTimePrefill`): it sits inside the propose form with the
  window's `min` and `max`, so a passed kickoff (a match that wasn't played)
  made the browser refuse Send ready check over a box nobody touched.
- **Who sees what.** `loadReadyCheckView` (`reschedule-ready-check-service.ts`)
  builds the card per viewer: names for the captains and admins only
  (`canViewNamedMatchAvailability`), everyone else counts plus their own seat,
  sorted so a seat's place can't reveal whose it is. Spectators get a
  read-only strip. Surfaces: the card (`src/components/reschedule/`, mounted
  by `src/app/matches/[id]/reschedule.tsx`: in Captain tools for captains,
  under the scoreboard for players), captain to-dos ("Answer the ready check",
  "Lock it in"), the Home strip in `MyNextMatch`, the team page's Match prep
  card, the ⏳ chip on /schedule and the admin list with Clear.
- **A captain's page mounts the section twice** (`part`): "moved" under the
  scoreboard is only the "moved by ready check" card, where the players see
  it, without an anchor or the burst; "tools" in Captain tools is everything
  else and carries `#match-reschedule`, plus the same card for the seconds it
  celebrates, in the place of the check the captain just locked. Everyone
  else gets "all" under the scoreboard. The scoreboard's "Change the time"
  jump lands on the picker card and opens its fold (`AutoOpenDetails`
  `openFor`).
- **The card says what the lock does, and who is in.** Under a time a captain
  can lock but not everyone has answered, one line says the lock moves the
  match now without waiting for the other answers (and that "I'm in" is the
  captain's own answer when both buttons show): "Accept & lock in" was the
  biggest button on the card and only its confirm said so. A named viewer
  reads "In: …" beside "Can't: …" and "Waiting on …": the pips are avatars
  and initials, and a phone has no hover for their titles.
- **The card is live.** It polls `GET /api/reschedule?match=<id>` every 15s
  while its tab is visible (read-only, viewer-tailored, `private, no-store`)
  and answers optimistically (`withMyAnswer`); a lost answer response is
  unknown, never failed (the page refreshes).
- **Quick picks come from `suggestRescheduleTimes`:** the kickoff's time of
  day on nearby days on the league's clock, plus an hour either side, minus
  anything within four hours of either team's other fixtures or booked
  scrims or past the deadline, closest to the kickoff first. Each pick is
  tagged by how it sits against the kickoff ("1 hr later", "2 days earlier",
  "1 week later": `kickoffOffsetLabel`, days counted on the league's clock),
  so a captain doesn't work out that Wednesday is two days before Friday. The
  custom picker reads the viewer's own clock ("your time"; source-guarded).
- **A lock is remembered for a day.** `loadRecentLock` shows "Moved by ready
  check" with the ready count while the locked time is still the kickoff; a
  lock under 20 seconds old plays the burst, which is the celebration the
  person who completed it sees when the page re-renders. Captains get the
  day-long card under the scoreboard too (it used to sit at the bottom of the
  page, inside Captain tools).

## Calendar feed

- **`GET /api/calendar`** (`src/app/api/calendar/route.ts`, pure RFC 5545
  builder `src/lib/ics.ts`). Bare, it
  follows the active season and is a valid empty calendar between seasons, so
  subscriptions carry over. `?team=<id>` is that team's fixtures in its own
  season (unknown id: 404). It lists every fixture with a kickoff, played ones
  too; duration `bestOf × 60 + 30` minutes.
- **Never change the event UID** (`<matchId>@<host>`): calendar apps key on it,
  and a new UID gives every subscriber a duplicate of each match. SEQUENCE is
  `scheduleRevision`, so a retime replaces the event.
- **The UID host is pinned, never the site's.** `LEAGUE_CONFIG.calendarUidHost`
  is each league's first public host (`ggd2l.vercel.app`,
  `ggd2l-europe.vercel.app`), so moving the site to its own domain
  (`us.ggd2l.com`, `eu.ggd2l.com`) leaves every UID as it was: a subscription
  taken before the move (the old host redirects it), archived `?team=` feeds
  included, updates its events instead of doubling them. The inhouse night
  and Play later `.ics` downloads (`inhouse-night.ts`, `inhouse-times.ts`) use
  the same host. Event `URL`s still follow `resolveSiteUrl()`. Never build a
  UID host from the site URL, and never change the pin; the three builders'
  tests pin it for both leagues with `NEXT_PUBLIC_SITE_URL` on the old and
  the new origin.
- **Offer the subscription.** `<AddToCalendar>` (`calendarFeedLinks`) on
  /schedule and active-season team pages gives a download (a one-off copy that
  never updates), a webcal subscription and a Google "add by URL" link.
- **Each feed is built at most once per 30 seconds per process.** No edge
  cache sits in front on the box (DECISIONS.md, 2026-10-15), so the route
  keeps each built feed for 30 seconds (`createShortLivedMemo`,
  `src/lib/short-lived-memo.ts`; what Vercel's CDN used to keep it for),
  keyed by the one thing it is built from, the trimmed `?team=` id (the bare
  feed is `league`). Concurrent misses share one build, a team that doesn't
  exist is never kept (made-up ids can't fill it; the real ones are bounded
  by the league's teams) and a failed build is retried by the next caller. A
  retime shows in a feed within 30 seconds. **The feed reads no cookie,
  session or header**, which is what lets one copy serve every caller;
  `route.test.ts` fails on a session, cookie or header read in the route.
  Tailor it by viewer and the memo must go first.
- **One address gets 600 requests a minute** (`PUBLIC_GET_LIMITS.calendar`,
  `src/lib/public-get-limit.ts`, a 429 with Retry-After before any database
  work), in one bucket with the inhouse night and Play later downloads. Keep
  it generous: Google, Apple and Microsoft fetch subscriptions from a few
  shared addresses for every subscriber, and the feed asks for an hourly
  refresh (`REFRESH-INTERVAL`), so even a thousand subscriptions through one
  address are under 20 a minute. The memo, not the limit, is what caps the
  feed's database work; the limit bounds the 404 lookups and the downloads.

## Standings and tiebreakers

- **`computeStandings`** (`standings.ts`, tested) counts only COMPLETED REGULAR
  matches: win 3, draw 1, loss 0. Order: points, game difference, series wins,
  head-to-head among the still-tied (`headToHeadRanks`: mini points, mini game
  diff), team id. Run head-to-head as a second pass over each tied group, never
  in the comparator: a three-way cycle isn't pairwise-transitive. Identical
  mini-records SHARE a rank so head-to-head never invents an order; rows left to
  the id fallback get `idDecided` + `idTieGroup`. `STANDINGS_RULES` prints the
  order under every table.
- **The recorded score counts, forfeits included**, in `gameDiff` and the
  mini-diff. A forfeit can mix imported and awarded games; dropping it erased
  real games and split identical records.
- **Read seeds, the cut and tie status through `projectPlayoffField`**
  (`playoff-field.ts`): standings (per group in a group season), withdrawn teams
  dropped, the bracket sized by the format and the eligible count
  (`playoffBracketSize`), `resolveTiebreakers`, seeds and their names
  (`seedLabelByTeam`), first-round pairings, `seedingDeadHeatTeamIds`.
  `createPlayoffBracket`, /admin and every public page with seeds use it.
- **Keep `clinchStatuses` points-only and conservative** (ties count against a
  clinch, for a survival). Only the scenario engine refines it.
- **One table layout**: `standings-table-server.tsx` feeds the server-rendered
  `standings-table.tsx` on home, /schedule and the archive (status line
  Qualified / Eliminated / Withdrawn / Tiebreaker pending / Tied / Settled by
  tiebreaker / "Your team", W-D-L, game difference, points, Last 5 from `sm`).
  Movement arrows (`standingsMovement`), ✓/✗ marks. Team names truncate on one
  line (full name in `title`) rather than wrap on phones. A group season shows
  one titled table per group through `<SeasonStandings>`: each with the
  group's own cut line, places, seed names ("Seed A2") and movement, and the
  head-to-head grid splits the same way.
- **A win streak rides the status line, never a column** (`StreakChip`, "W3
  streak", neutral, spoken "Won the last 3 series"): from two series wins,
  and on live tables only. Home and /schedule pass `streakByTeam` from
  `standingsForm` (the same play-ordered list as Last 5) under
  `standingsStreaksShown`; the COMPLETE view and the archive never do, and a
  withdrawn team is never badged (`standings-table.test.ts`). The rule:
  `stats-and-side-games.md`.
- **Public tables show a dead heat only once it can matter**
  (`publicDeadHeatTeamIds`, `playoff-field.ts`, tested): every regular fixture
  final, or tiebreaker fixtures exist. Before that only the quiet "Tied" chip
  shows (none while nobody has played), and seeds, the cut and projected
  matchups keep the displayed order. Presentation only: admin tiebreaker
  scheduling and `createPlayoffBracket` read `seedingDeadHeatTeamIds`.
- **One "Tied" chip:** `TiedChip`, exported beside the table. /teams' cards use
  it under the table's rule: hidden while a (non-withdrawn) team's dead heat
  waits on a tiebreaker (`publicDeadHeatTeamIds`), where the table shows its
  tiebreaker badge instead.
- **Draw the cut line and the ✓/✗ marks only when the cut drops an eligible
  team** (`cutIsReal` in `standings-table-server.tsx`; a team with a pending
  tiebreaker keeps its mark). When everyone makes the bracket every row would
  read ✓. Judge it on the whole league (`totalTeams`/`eligibleTeams`), never
  on the rows a sliced table happens to show.
- **A dead heat at the cut or a seed line is played off, never guessed.**
  `createPlayoffBracket` refuses while ties are unresolved; the admin Tiebreakers
  card schedules an extra week (`src/app/actions/tiebreakers.ts` over
  `tiebreaker-service.ts`). Its matches use phase TIEBREAKER and add no
  regular-season points. New ties play capped BO1 knockouts; published TB/TBD
  fixtures keep their original rules. `tiebreakerBasis` binds the week to the
  exact results, the opening draw is saved (`tiebreakerDrawKey`) so a reset
  can't reroll a bye, and `advanceTiebreakerWeek` (idempotent, never starts an
  unrequested week) creates the next game after every result.

## Playoff scenario engine

- **Exactness only turns unknown into certain.** `scenarioReport`
  (`scenarios.ts`, property-tested against `computeStandings`) always computes
  points bounds (`magicNumber`, `eliminationLosses`, `winAndIn`/`loseAndOut`,
  rank ranges), then enumerates every remaining REGULAR outcome under a
  200,000-leaf cap. Ties count against a clinch and for a survival, so it can
  turn null into CLINCHED/ELIMINATED but never contradicts `clinchStatuses`.
  Keep `magicNumber` and `eliminationLosses` crude bounds: that is what
  "regardless of everything else" means.
- **Branch every unstarted match win / loss / DRAW, whatever its best-of**:
  `recordResult` can record a draw or a partial ruling. A LIVE series branches
  only into outcomes keeping its recorded games (`possibleSeriesOutcomes`).
- **Check `nextMatchId` before pinning "win and in" on a match**: `winAndIn` and
  `loseAndOut` are about the team's next match only (`PlayoffOutlook matchId`).
- **Enter through `seasonScenarioReport`** (`stakes.ts`): the cut comes from the
  projected field (as in `createPlayoffBracket`), and the report is memoised on
  the whole stringified input so a new field can't serve a stale report.
  Outlooks (`scenario-outlook.ts`) count scorelines, never probabilities; home
  hides them until a regular series is final (`playoffOutlookShown`).
- **Render through `src/components/playoff-outlook.tsx`** (`PlayoffOutlook`,
  `playoffStatusLine`, `playoffPathLines`) and `PlayoffStatusLine`: clinch marks,
  /schedule's Playoff race tab, "Tonight's stakes" on regular-season match pages
  (`src/app/matches/[id]/stakes-banner.tsx`), "What we need" on /teams/[id], home.
- **When every team makes the playoffs, say seeds, never "Qualified"**
  (`TeamScenario.seedsOnly`, set by `seasonScenarioReport`;
  `everyoneQualifies` in `home-slate.ts`). Europe's eight teams all make an
  eight-team bracket, so "Qualified for playoffs" was on every row from week
  one. Status lines read "Can finish A1–A3" or "Seed A2", a path reads
  "Finish A1–A2", a team is settled once its seed is, and the clinch marks
  are off.
- **"Tonight's stakes" stays silent until the night decides something.**
  `StakesBanner` renders only for a REGULAR match in REGULAR_SEASON once a side
  has `paths`, a sealed `status` or an `outlook` (forecasts exist only when
  few enough results remain, `NORMAL_FORECAST_CAP`). Never fill it with an
  early-season "everyone's in the hunt" card: that is noise. It says
  "Tonight's" only when the kickoff is today on the league's clock, from the
  preview's one request time, and "What's at stake" before match day
  (`stakesCardTitle`, `stakes.ts`).

## Double elimination

- In **Admin → Matches → Season builder**, choose **Double elimination**.
  The builder selects two groups and eight playoff places. In a season of
  eight, one meeting per pair gives each team three matches in three weeks.
  The seed order alternates A and B. The upper quarterfinals are A1–B4,
  A3–B2, A2–B3 and A4–B1. The draw requires eight eligible teams.
- For a published eight-team round robin before kickoff, use **Schedule tools
  → Two groups of four · keep Week 1**. Review both groups and the changed
  dates, then confirm with the season name. Each opening pair stays together.
  All 12 surviving matches keep their IDs and sides. The conversion preserves
  every opening check-in, booking, proposal and pick. A later booking,
  lineup, reschedule or revised kickoff blocks a draw that would affect it.
  Picks stay with surviving pairings. Clearing picks on cancelled pairings
  or check-ins on changed dates requires separate confirmation of the counts.
  The conversion checks the draw and
  the affected records again inside a serializable transaction. It sends no
  Discord messages. A full regeneration replaces the opening fixtures too.
- **Playoff settings** stay editable through group play until the first
  tiebreaker or playoff fixture. Reserve a week with `tiebreakWeek`, or
  insert time only for actual tiebreakers. The `compact` option puts the lower
  semifinal and lower final on the same day. Set `earlyTime` on the league
  clock at least four hours before normal kickoff. A late result can push
  the lower final to the next available match night.
- `src/lib/double-elimination.ts` defines both paths and replays completed
  rounds before advancement. Each bracket slot keeps its round and index,
  adds a series code, and ends in `!` when `reset` is enabled. An upper loss
  sends a team to the lower bracket. A lower loss eliminates it. With a
  reset, a lower champion's first grand final win triggers a deciding series.
  Advancing moves the first final to PLAYOFF and creates the deciding FINAL
  atomically. Only the deciding winner can then receive the title. With a
  single grand final, its winner takes the title immediately.

## Playoff bracket

- **`createPlayoffBracket` builds or resets in one Serializable transaction**
  (`playoff-service.ts`, seam `playoffs.create.beforeTx`). Start and Reset are
  separate controls, each carrying a claim (expected phase +
  `playoffSetupRevision`) re-checked inside. It needs every regular result and
  resolved ties, writes round 0 as `R0M{i}` (FINAL when one pair) in
  `firstPlayoffWeek`, after any reserved or played tiebreakers, yields
  clashing scrims, tears the old bracket down and flips to PLAYOFFS with a
  guarded `updateMany`. Slots are `R{round}M{match}`; `pickBracketSize`,
  `playoffFirstRound`, `nextRoundPairings`, `roundName` are pure in `schedule.ts`.
- **A bracket short of seeds is refused, not built.** `playoffFirstRound`
  silently drops a pair whose seed is missing, the top seeds' first, and three
  groups into eight places seed only six (`groupShares`), so round one would
  lose 1v8 and 2v7. `createPlayoffBracket` refuses whenever the seeds or pairs
  don't fill the bracket (`bracketShapeProblem`: "The bracket would seed 6
  teams for 8 places."). Only A and B are ever written today, so it is a
  guard for the formats to come (`playoffs.itest.ts`, sabotage-verified).
- **Teardown keeps what it deletes.** `removePostseason` (reset and
  `returnToRegularSeason`, the only way back once a bracket exists) writes a
  history receipt per fixture, MERGES removed game ids into
  `playoffGamesArchiveKey` (union by id: reset, re-import, reset must lose
  nothing), releases their Dota match claims, and deletes the round-built,
  announced, champion and reminder markers. Without clearing round markers a
  reset season could never advance.
- **`advancePlayoffBracket` claims each round and re-asserts its inputs.** It
  runs after every result path and in the worker. The round is claimed by
  creating `playoffRoundBuiltKey` in the same Serializable transaction as its
  fixtures, P2002 caught outside: a find-then-create reads zero rows, takes no
  lock, and two callers build the final (no champion, ever). Inside it re-checks
  the season is active in PLAYOFFS and the current round's rows still exist with
  the same winners; otherwise a stale advance after a reset built a phantom round
  that `maxRound` points at forever (pinned in `playoffs.itest.ts`).
- **Saving series lengths moves every fixture that has not started.** Each
  Match copies its `bestOf` from `regularBestOf` / `playoffBestOf` /
  `finalBestOf` when it is created, so a save that wrote only the Season left a
  grand final built as Bo5 at Bo5 under a "Bo3" setting (live, 2026-09-29).
  `setSeriesLengths` now claims the rendered Season and, in the same
  Serializable transaction, moves each phase's fixtures that are SCHEDULED,
  0-0, gameless and before kickoff (`syncUnstartedSeriesLengths`); TIEBREAKER
  fixtures keep their format's length. A fixture past kickoff with nothing
  imported may have been played (the feed reads 25 minutes after kickoff), and
  a Bo5's games imported into a Bo3 stop at the first 2-0, so it keeps its
  length. Completed series, series under way and past-kickoff fixtures keep
  theirs, and the toast names what moved and what it left
  (`seriesLengthSyncNote`, `series-lengths.ts`). Serializable is
  load-bearing: `advancePlayoffBracket` reads `finalBestOf` inside its build,
  so a save landing after that read must abort one side (seam
  `playoffs.advance.afterConfigRead`). `recordResult` re-reads `bestOf` in its
  Serializable transaction, so a score judged against the old length cannot
  land on the new one (seam `recordResult.beforeSwap`). Both are pinned in
  `series-lengths.itest.ts`.
- **Crown only a real final.** The sole latest-round row must be phase FINAL; the
  crown re-proves it (same row, completed, same winner) and claims Season
  PLAYOFFS to COMPLETE. `announceChampionOnce` posts after commit behind a
  retryable marker.

## Bracket and schedule views

- **The bracket** (`src/components/bracket.tsx`): two wings meet at a centred
  final. `mirrorLayout` (`bracket-view.ts`) puts round i's first half left and
  second half right, the halves the `R{r}M{m}` slots feed forward;
  `bracketSkeleton`, `slotIndex`, `groupPlayoffRounds` build the rounds.
  Seeds come from `seedsFromFirstRound` (frozen pairings), never live standings,
  which drift after a correction. The trophy lights only for the completed
  final's winner. On /schedule, home and /seasons/[id], always inside its own
  `overflow-x-auto` (card rule in `pages-and-ui.md`).
- **ScheduleWeeks** (`schedule-weeks.tsx`): a team dropdown that starts on
  "All teams" (the reader's own series lead each week and are marked); this
  week as cards, weeks to come as one line per series, then "Earlier weeks"
  (`orderScheduleWeeks`, `weekStartsCollapsed`; card rules in
  `pages-and-ui.md`). The current week is `id="this-week"` (home links
  `/schedule#this-week`). Byes show per week (`byeTeamsByWeek`) even under a
  team filter, plus "Week N: bye" (`teamByeWeek`). In PLAYOFFS and COMPLETE the
  regular season folds into `ScheduleFold` (`id="fixtures"`).
- **A series stopped partway stops holding the week** (`seriesStalled`,
  `schedule.ts`): LIVE with its kickoff past `AUTO_SYNC.WINDOW_HOURS` is
  results debt, like an unplayed fixture that old (`isRelevantOpenMatch`).
  So "this week" on Home, /schedule and the #schedule card moves on, Home
  counts it under Overdue and the week gets "Results overdue". Every surface
  that showed it Live says "Unfinished" with its score instead: /schedule's
  rows, the match page's scoreboard, the team page, profiles, the Captains
  page, its share picture and the season archive's rows; the head-to-head
  grid draws its score dashed (`crossTable` takes the clock as `nowMs`;
  without it every LIVE series is live); Home tells its players "Your Week N series
  isn't finished"; the header's "Series live" chip ignores it.
  `stalled-series-guards.test.ts` pins the surfaces. US Season 2,
  2026-11-20: two week-2 Bo2s stopped at 1-0 and every page said Week 2 the
  day before week 3. **Finishing one is an admin's job:** neither Set time
  nor the ready check moves a LIVE series, and the result window (3 days
  before to 6 after kickoff) keeps auto-import and captain reports from
  finding games played a week later. An admin adds each game with Import
  game on the match page, which skips the window; the series then closes as
  usual. Moving the series instead is deferred
  ([decisions](../DECISIONS.md#deferred-on-purpose)).
- **Playoff race tab** (REGULAR_SEASON): every team under In, In the hunt
  or Out (`playoffRaceGroups`), then the "Playoff picture", the projected
  first round (hidden while ties are open).
- **Head-to-head grid**: `crossTable` (`cross-table.ts`) builds cells from the
  ROW team's view over REGULAR matches (a list per pair for double round
  robins); `SeasonGrid` scrolls inside its own box.
- **Show times in the viewer's zone.** `<LocalTime ts initial>` uses the server
  string as the hydration snapshot and the browser zone after. The server
  string is `formatLeagueMatchTime`: the league's clock with its zone named
  ("Sat, Oct 3, 3:00 PM Pacific", "Wed 7 Oct, 20:00 Berlin"), which is what a
  slow phone shows until the page loads and all a visitor without scripts
  sees; the browser half is `formatMatchTime`, which server code never calls
  (it printed UTC with no zone in production; `match-time.test.ts` guards
  both). `<Countdown>` (`countdownLabel`) runs to "happening now". A time
  inside an attribute (an `aria-label` replaces the element's content, so a
  `<LocalTime>` inside never reaches a screen reader) uses `useLocalTimeText`,
  as the bracket's match links and the schedule rows do.

## Forfeits and team withdrawal

- **`Match.forfeit` marks a ruled score; the score still counts.** Set by
  `recordResult`'s checkbox (a ruling may be partial, `seriesScoreError`; an
  unticked score must be a finished series, `playedSeriesFinalError`). Cleared
  by `reopenMatch` and by re-saving unticked, so a ruling never outlives a
  reopen. Badged on /schedule, the match page and admin; Discord says "by
  forfeit". `powerRankings` skips forfeit series (mixed imported and awarded
  games). `MatchLike.forfeit` / `RankableMatch.forfeit` stay optional.
- **`withdrawTeam` is the mid-season dropout; `reinstateTeam` undoes the flag.**
  REGULAR_SEASON only (`teamWithdrawalLockedReason`: before it, `removeCaptain`;
  in playoffs, rule the match). After claiming the Season row it flags
  `Team.withdrawn`, forfeits every unplayed REGULAR fixture 0-N, cancels open
  proposals and scrims, posts one withdrawal message instead of per-series
  results, and stands standins down (deleting the bookings on fixtures with no
  games, so Reopen can't bring them back). Each forfeit is undone with "Reopen
  for import".
- **The flag, not the table, removes a team from seeding.** A team that banked
  points can out-rank the cut and its results are real, so the table keeps it
  ("Withdrawn") while `projectPlayoffField` drops it.
- **A real result landing mid-click wins.** Each forfeit write re-asserts
  `status: { not: COMPLETED }`. Seam `admin.withdrawTeam.beforeTx`; the test in
  `team-withdraw.itest.ts` must be RACED (a staged completed match is filtered by
  the read, so it passes against a blind write).
- **A series past its kickoff is warned about, not skipped.** One played the
  night before but not yet imported looks unfinished, so it is forfeited too,
  and its games are then refused (a final match takes no more). Skipping it
  would break the rule that a series under way is forfeited, so the control
  warns instead: `withdrawalKickedOffFixtures` (`team-withdrawal.ts`: the
  team's unfinished regular series that are live or past their kickoff)
  counts them per team in the picker beside the standin bookings, the confirm
  says to wait for those results, and the toast and the admin log name each
  forfeited one by week and opponent, in week order, never row order.

## Season history

- **`/seasons/[id]` is the page for a finished season**: champion, final
  standings, playoff rounds, weekly results, rosters, and once archived or
  COMPLETE the streamed `<SeasonAwards>`. `/seasons` lists every season newest
  first. Archived `/teams/[id]` pages work because they query by id.
- **Keep `/recap` redirecting**: a route handler (`src/app/recap/route.ts`, pure
  `recapDestination`) so it is a real 307 that Discord unfurls follow.
  `?season=<id>` goes to that season's page (Leaders while running; a repeated
  key is a 404); bare goes to the COMPLETE season, Leaders mid-season, else the
  latest archive. Old champion posts still link it.
- **Season-scoped pages share `resolveSeasonScope`** (`season-scope.ts`):
  Leaders, Hero meta, Pick'em and Fantasy take `?season=` (unknown is a 404,
  never a fallback), else the active season, else the latest one. The
  `<SeasonSwitcher>` (`season-choices.ts`) shows only when 2+ seasons have that
  page's data; Records uses it with "All seasons" as the bare page.
- **`deleteSeason` re-asserts archived-ness at the write.** It clears the
  season's Setting markers and Dota match claims, deletes matches first (Match to
  Team is RESTRICT), then `deleteMany`s the season on `isActive: false` and the
  confirmed `updatedAt`, throwing on zero so the match deletes roll back. A
  reactivation can land in between, and there is no undo. Seam
  `admin.deleteSeason.beforeTx`, tested in `season-delete.itest.ts`; production
  also needs a backup receipt (`admin-and-operations.md`).
- **"Season history" shows only once an archived season exists** (`hasHistory`,
  `site-nav.ts`).

## Rules recorded here that belong elsewhere

- **The /me Dota link accepts only the signed-in Steam account's id**
  (`updateDotaAccount`): a pasted profile proves no ownership. The derived id is
  stored as NULL; only an unchanged grandfathered override survives. The two
  stored columns are each unique, but that can't stop A.v2 = B.legacy, so an
  override copy checks `dotaAccountClaimWhere` across both and Steam; P2002 reads
  "already linked elsewhere".
- **Never filter the legacy Dota column by an id it can't hold.**
  `legacyDotaAccountId` is a signed INTEGER (INT4) on Postgres, but Dota ids
  run to 2^32 - 1, and Steam's newest accounts are past 2^31 (SteamID64
  76561200107749376 and up). Prisma refuses to bind a larger value, so the
  whole query throws: every sign-in of such an account failed in
  `retireStaleDotaAccountClaims`, and so did every lookup through
  `dotaAccountClaimWhere` (the /me override copy, the `/admin/inhouse` (Inhouse players)
  search, adding a team coach). Leave the legacy predicate or write out when
  `fitsLegacyDotaAccountColumn` says no (no stored value can match it). Never
  set the key to `undefined` instead: Prisma drops it, and the retire writes
  would clear every other player's legacy claim. SQLite binds 64-bit integers
  and hides it; `test/integration/dota-account-int4.itest.ts` under
  `npm run test:pg` is the proof.
- **Admin signup edits.** "Edit medal & MMR" (`setPlayerRank`) shows for every
  signup, standins included, until COMPLETE. A PLAYER's MMR locks only while the
  auction is live or paused; a standin's never does. `withdrawSignup` has no type
  gate, so the admin signups card lists standins with a remove form.
- **Leader boards** (`leader-board.tsx`): the server computes values and ranks;
  the client only expands the top-5 preview, and pins the viewer's row with its
  real rank when outside it.

## Playoff simulator

Open **Playoff simulator** in Explore or on the standings card. Team outlooks
open it on that team. The selected team, simulated scorelines and playoff picks
are part of the URL. **Copy for Discord** prepares a short message with a link
that another viewer can open without signing in. It never posts to Discord.

- Filter the board to the focus team's games or unpicked series. The filters
  run in your browser and leave every pick intact.
- Pick a score for any unfinished regular series or scheduled tiebreaker.
  Scores preserve live wins and use played-to-completion results. No one can
  enter an administrative ruling in the simulator. **Win out** and **Lose out**
  use the widest available margins and appear when that outcome is possible
  for every remaining series for the selected team.
- **Compare scenarios** saves one projection for this league and season
  in the current browser tab. Try other scores to compare the outcomes.
  **Restore picks** checks the saved picks against current results.
- The simulator uses the schedule's field projection and scenario report.
  Each group's quota, withdrawals and official tiebreaker results apply.
  Counts describe combinations of scores. They do not measure likelihood.
  When the remaining outcome tree is too large, the outlook shows bounds.
- Try scores in the projected bracket, including lower bracket games and a
  grand final reset if the format allows it. Unresolved seeds wait for the
  tie to be decided. A published draw and completed games take priority over
  guesses. Changing the teams feeding a later match clears its old pick.
- Once every regular and tiebreaker series is final the bracket comes first,
  and the team list keeps only teams with a playoff series left
  (`teamsStillIn`, `sim-bracket.ts`). It also opens on one of them.
- On a phone, where rounds stack, a round no team has reached waits behind
  "Show 2 rounds waiting for teams" (`EmptyRounds`). CSS shows every round
  as soon as they sit side by side. The opening round always shows
  (`awaitingEarlierGames`): its seeds can all be tied, and folding it left a
  phone with a bracket that was only a button.
- `src/lib/simulator.ts` uses stable fixture ordering and a fingerprint of
  the draw. A moved kickoff keeps existing picks. Replacing fixtures, new
  live scores and official results can invalidate a pick. The page warns
  when it drops picks. No scenario is stored in the league database.

## Who should I root for?

The guide is a section of the **Playoff race** page (`/simulator#sim-rooting`)
since 2026-12-28; `/rooting` redirects there with its team and picks. Open it
from standings, a team page or league search. It uses the page's focus team:
the one in the link, then your roster, then the first eligible team.
When teams don't fit on screen, expand the list in either the guide or the
simulator to see all the options without changing your picks.
Choose a score to update the guide in place. **Review picks** lets you
remove a single result or clear the bracket picks. The guide, the remaining
series, the standings and the bracket share one set of picks.
**Reset picks** returns to official results.
**Copy for Discord** shares the selected team and scenario without posting.

- A series can affect qualification, seeding, both or neither. The guide only
  compares other series in the same table. It keeps live wins and freezes
  existing picks. It links to TV when the series has verified live coverage.
- The server reuses at most eight exact guides per process. The inputs
  include team, fixture, time, format and score, so corrections take effect
  immediately. The site marks score links as nofollow and excludes pick
  combinations from crawling. Previously queued Meta-ExternalAgent requests
  skip the calculations. Shared Discord links still open the full board.
- With up to 4,096 possible finishes, compare each score against every other
  legal finish of that series, keeping the other series identical. Qualifying
  outright beats tying for entry, which beats elimination. Once qualified,
  compare both ends of the possible seed range. A recommendation must never
  make either comparison worse and must help at least once. If the best score
  depends on other results, fans can inspect the counts for each score.
- Above the limit each score shows the effect on today's standings alone.
  Try more scores in the simulator to narrow the remaining possibilities.
  Once tiebreaker fixtures are published the schedule takes over.
