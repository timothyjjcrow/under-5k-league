# Discord integration

League announcements (webhook plus a durable outbox), inhouse alerts, the
pinned inhouse queue board and the league status card, the small bot behind
the ping role, the Standin and Captain roles and membership checks, and
Discord account linking. Main files:
`src/lib/discord.ts` (formatters, transport), `league-announcement-outbox.ts` +
`league-delivery.ts`, `discord-payload.ts`, `discord-escape.ts`,
`discord-mentions.ts`, `inhouse-board.ts` + `inhouse-board-service.ts`,
`league-status.ts` + `league-status-snapshot.ts` + `league-status-service.ts`,
`discord-roles.ts` (bot), the kept roles (`league-role.ts` +
`league-role-service.ts`, `standin-role.ts` + `standin-role-service.ts`,
`captain-role.ts` + `captain-role-service.ts`, `discord-league-roles.ts`),
`discord-reach.ts`, `discord-oauth.ts` + `discord-link-service.ts`, and live
stream alerts (`twitch.ts` + `twitch-api.ts`, `live-stream.ts` +
`live-stream-service.ts`, `twitch-link-service.ts`). Admin actions:
`src/app/actions/admin-discord.ts`.

## Weekly news

The regional bot needs Message Content enabled, View Channel and Read
Message History for public discussion, and Send Messages in the public
`#community-content` channel. The recap only uses text channels where
everyone can view and read history. It skips ambiguous names, age-restricted
rooms, threads, bots and webhooks. Preview and declared staging builds skip
both history and delivery.

`weekly-news-reporting.ts` samples the seven days ending one hour after
the last result. It reads up to three pages of 100 posts from each of the
first eight available public channels in regional order. These include
community content, announcements, general, public captains' chat, US Dota gamers, season
reviews, questions, stand-in requests and casting. Set
`DISCORD_WEEKLY_NEWS_CHANNEL_IDS` separately in each league to replace the
default selection with up to eight comma-separated public channel IDs. An
empty value disables discussion. Leave it unset for defaults. This setting
never changes the destination.

The signed reporter request returns short exchanges with reply context,
reactions, aliases, approved links and opaque evidence references. It
excludes private rooms, bots and webhooks and strips common contact details
and Discord mentions. Free-text redaction is best effort. The agent must
review the material for privacy and accuracy before publication. The site
keeps no chat archive. The article is the only public output.

`weekly-news-link.ts` sends only a permalink to the unique public
`#community-content` in that guild. It disables mentions and notifications
and never uses the announcements webhook. The next local check can retry a refused link
after an hour for up to 48 hours. A lost reply leaves the send marked
in progress. Check the channel before retrying it under Admin → Discord
& news. Edits keep the same link. Deleting a post attempts to remove its link.

## Rules for the whole area

- **Never send a Discord credential to the browser, a log or an admin page.**
  Webhook URLs, the bot token and the client secret are bearer credentials.
  The admin card shows a boolean plus `maskWebhookUrl`'s fingerprint; webhook
  inputs start empty (no `defaultValue`), so a blank submit is a no-op and
  turning one off is the explicit Remove action (`clearDiscordWebhook` etc.).
  An env-only webhook shows a note and hides Remove (clearing the DB key can't
  touch env). Bot token and guild are env only (`DISCORD_BOT_TOKEN`,
  `DISCORD_GUILD_ID`) so no page can read a token back.
- **Two admin cards, split by audience.** Discord notifications (Discord &
  news tab, `discord-controls.tsx`) holds the league webhook (its status
  first, the form folded once it works), the #schedule status card, the
  Standin and Captain roles and the bot checklist, which every "couldn't check" line
  points at. Inhouse Discord (Inhouse tab, `inhouse-discord-controls.tsx`)
  holds the inhouse channel and alerts webhooks, the ping role and the live
  queue board. They were one card until 2026-11-24.
- **Put every Discord write behind `discordMutationsAllowed()`**
  (`discord-mutation-policy.ts`). Vercel previews may carry production
  credentials, so posts, edits, deletes, role changes, joins and outbox
  enqueues refuse there; reads still work. A declared `LEAGUE_DEPLOY_ENV`
  (`leagueDeployEnv`, the box's marker) opens them only when it is exactly
  `production`: the cutover rehearsal and the staging slot run `staging`
  against a copy of a league's database, whose webhook rows and message ids
  would otherwise post into the real server. Undeclared (Vercel production,
  development, tests) behaves as before.
  `test/integration/discord-deploy-env.itest.ts` pins that a staging send
  makes no request. The staging env also carries no bot token, OAuth secret
  or webhook (the env contract refuses them) and its database's webhook rows
  are scrubbed: three locks, so a stray post needs all three to fail.
- **Branch on `res.ok`, and on the body's `code` where a status is
  ambiguous.** Discord errors are valid JSON, so a parsed body proves nothing.
  `GET /guilds/{g}/members/@me` is not a route (400 "not snowflake"): a bot
  reads its roles via `GET /users/@me`, then `GET /guilds/{g}/members/{id}`.
- **Render unknown as unknown, never as a negative.** A null membership or role
  answer means Discord didn't say; show what the page shows without the check.
  A hiccup must never tell a player they left or an admin that ten are missing.
- **Read Discord state live; never mirror it into a column** (it drifts the
  moment someone changes it in Discord). Memo hot reads instead. Don't mirror
  rosters into per-team roles: mentioning who owes an answer does the same
  targeting with no reconcile debt. Two roles the site keeps in step with
  the league: Standin (Tim's call, 2026-11-17;
  [below](#the-standin-role)) and Captain (2026-12-01;
  [below](#the-captain-role)), one engine for both. Each one's ledger
  records the site's own writes so a quiet pass asks Discord nothing, and
  the admin's Sync reads live. A new kept role is a rule plus a spec on that
  engine, never a copy of it, and needs its own DECISIONS row.
- **Return the announcement; let the action send it after commit.** Services
  return `announcement` + `mentions` (or `notifyUserId`). Sends return a boolean
  and never throw, so a webhook failure can't touch the write.
- **Build `BigInt` from strings:** `permissions` is a string bitfield, so
  `BigInt("268435456")`, never `1n << 28n` (tsconfig targets ES2017).

## Webhooks and delivery

- **Three webhooks.** League: `discordWebhookUrl` / `DISCORD_WEBHOOK_URL`
  (`getWebhookUrl`). Board: `inhouseWebhookUrl` / `DISCORD_INHOUSE_WEBHOOK_URL`
  (`getInhouseWebhookUrl`, falls back to league). Inhouse alerts (queue ping,
  match found, results, voids): `inhouseAlertWebhookUrl` /
  `DISCORD_INHOUSE_ALERT_WEBHOOK_URL` (`getInhouseAlertWebhookUrl`, falls back
  to board, then league). The board is read from the bottom of its channel and
  one alert under it pushes it out of view; changing the alert webhook never
  touches the board. A fourth, the status card's (`leagueStatusWebhookUrl`,
  `getLeagueStatusWebhookUrl`, Setting only), never falls back: see
  [the league status card](#the-league-status-card).
- **League posts go through the durable outbox.** `sendDiscordMessage` queues
  the row, returns true, and makes one attempt; the worker's
  `deliverPendingLeagueAnnouncements` drains in order. `discordRefusalKind`
  (`league-delivery.ts`): 400/413 drops that post; 401/403/404 and a
  forum-channel 400 (codes 220001-220004) mean the webhook refused, so the queue
  pauses until an admin saves a working webhook or a test post succeeds (both
  call `resumeLeagueAnnouncements`); anything else backs off.
- **Drop stale posts instead of sending them late.** `expiresAt` for deadlines
  (week reminders); `expiryGroup` for event-bound posts (the live draft's
  `draftLiveAnnouncementGroup`, expired by `expireLeagueAnnouncementGroup` when
  the draft ends). On hot paths pass `afterResponse: true` so the request never
  waits on Discord. The Discord card and Needs attention
  (`leagueDeliveryAttention`) show queue health; Discard drops only posts up to
  the newest one the admin saw.
- **Three sends skip the league outbox.** `durable: false` (the webhook test
  must report this attempt); news (`postNewsToDiscord` needs the message id to
  edit or delete; it pings @everyone only when the admin ticks the box, and
  edits never re-ping); inhouse alerts (`sendInhouseDiscordMessage`, direct and
  best-effort; the queue and match-found pings are sent after the response). Inhouse results and voids have their own outbox
  (`inhouse-announcement-outbox.ts`, see `docs/features/inhouse.md`). A
  result posts with `?wait=true` (`postInhouseResultMessage`) so the
  re-grade can edit it once the replay is parsed (`editInhouseResultMessage`).
- **Pin API v10** (`webhookApiUrl`); unversioned routes ride deprecated v6.
  **Validate URLs with `normalizeDiscordWebhookUrl`**; `runtimeWebhookUrl`'s
  loopback exception is test-only, never widen it.

## Writing messages

- **Escape every player and team name with `escapeDiscordText`**
  (`discord-escape.ts`, `name` in `discord.ts`). Webhook messages render
  markdown and do NOT suppress masked links, so a persona of
  `[free mmr](https://evil.test)` becomes a league-looking link. It strips
  newlines first (they would forge rows in one-per-line lists), escapes `<>`
  (no fake `<t:...>` or `<@id>`) and breaks bare URLs with a zero-width space.
  Don't escape admin-authored text (news, season names) or `<@id>` markup.
  `discord.test.ts` sweeps the formatters for `](`.
- **Wrap site links in `<angle brackets>`** to stop a huge unfurl card; only
  `newsMessage`'s media URL stays bare, so the GIF embeds, and the inhouse
  night's Discord event link, so it unfurls as the event with its Interested
  button.
- **Write times as `<t:epoch:F|R|T>`**, never formatted strings, and keep
  content within 2,000 characters (`isValidDiscordContent` checks the exact
  rendered text).
- **Say the season's shape where the season is announced.** The
  regular-season start post (`regularSeasonStartedMessage`, from
  `seasonOpeningSlate`) adds the format line for every season ("One table:
  the top 4 make the playoffs.", since an admin may have chosen a top 2 or a
  top 8), each group's teams in a group season, and the first playoff night
  and the reserved tiebreaker night (`<t:…:D>`). A stored format this release
  can't read gets no format line. Saving a format or generating posts no
  format announcement (a regenerate still stands down each standin booking
  it removes, reason `SCHEDULE_REGENERATED`). The playoffs post names a group season's seeds as the bracket does
  ("(A1) … vs (B4) …", `bracketSeedLabels`).

## Mentions

- **Send `allowed_mentions: { parse: [] }` always; ping only server-chosen
  ids** through `MentionAllowlist` (`{ roles?, users? }`, `discord-payload.ts`),
  so a persona of "@everyone" stays inert. Ids are normalized to snowflakes
  (max 100), and `materializeAllowedMentions` prepends any listed id missing
  from the text (Discord honours only tokens present). Never put "roles" or
  "users" in `parse` beside the arrays; Discord rejects that.
- **Mention the person who must act, and nobody else** (a ping people can't act
  on gets the channel muted). OUT or "can make it after all": their captain,
  never about their own answer. Standin booked or removed: the standin, plus
  the covered captain when someone else acted. Standin request (a booking past
  the 100-MMR allowance, `standinApprovalRequestedMessage`): the other captain
  only; agreed (the booking post, with `agreedBy`): the standin plus the asking
  captain; declined (`standinRequestDeclinedMessage`): the asking captain;
  withdrawn: nobody. A booked standin who gave their seat back
  (`standinDroppedOutMessage`, sent by `setAvailability` or an away range
  under the OUT ping's throttle key): the covered team's captain only. A standin's "I can play" (`standinOfferedMessage`): that
  side's captain alone, for the first offer and then at most once per
  `STANDIN_OFFER_PING_THROTTLE_SECONDS`; the standin hears nothing until
  they are booked. Reschedule proposed (a ready
  check): the other captain, then every other seat on both sides, since each
  must answer, but only for a kickoff's first proposal in
  `READY_CHECK_ROSTER_PING_SECONDS` (6h, `readyCheckRosterPingKey`, keyed by
  match and schedule revision, so a lock opens a fresh window); a re-proposal
  pings the other captain alone (Tim's call, 2026-10-05); moved: the proposer, booked standins (their ping quoted the old
  time) and the seats that never answered (they still owe a check-in), never
  whoever just acted; declined: the proposer. Inhouse night start
  (`inhouseNightStartMessage`): the inhouse role plus each player who said
  "I'm in" on the site with a linked Discord, at most
  `INHOUSE_NIGHT_START_PINGS_MAX` and only what fits the post; the rest are
  counted (Tim's call, 2026-10-08). Week reminder: unanswered players only
  (`unansweredUserIds`), every one of them, across as many numbered posts as
  the limits need ([rosters-and-standins](rosters-and-standins.md)), and only
  where the kickoff is news to that side: on a routine one (`kickoffIsRoutine`:
  a regular fixture never retimed, past the side's first) they are named
  without a ping (Tim's call, 2026-10-24: ping on a change, not on the
  calendar). Free-agent signing or release: that player (a signing over the
  100-MMR rule names both MMRs in the post, still pinging only them). Standin
  request closed because the standin left or was signed, or the covered player
  was released (`standinRequestCancelledMessage`): that team's captain, who has
  to line up someone else; a request closed by a filled seat, a forfeit, a
  reopen or a teardown posts nothing. Draft
  started (`draftStartedAnnouncement`, sent by `startDraft`): the linked
  captains only, in draft order, unlinked captains named in plain text; a
  captain who misses the start loses turns to auto-nomination, while everyone
  else only needs the link. Draft-night reminder (`draftReminderAnnouncement`):
  the captains, then linked players who haven't confirmed the current draft
  time, at most 20 (`DRAFT_UNCONFIRMED_SHOWN`); only names that fit the
  2,000-character post are allowlisted, and the rest are counted, never pinged.
  Captaincy: every change pings both sides, so a "you now captain" ping never
  stands uncorrected — `transferCaptaincy` (old captain stays on the roster),
  `changeCaptain` (`captainChangedMessage`: old captain goes back into the
  pool, "(was <old name>)" when the team name followed the captain) and
  `removeCaptain` (`captainRemovedMessage`).
- **Use `mentionsOf` / `mentionUsers`, never hand-rolled lists.** `mentionsOf`
  drops nulls and returns `undefined` when empty, so an unlinked league sends
  the same text as before (`{ users: [undefined] }` fails silently).
  `mentionUsers` costs a query: mutation paths only. Only the OAuth-proven
  `discordId` is mentionable, never the typed `discordName`.
- **Every standin post links the game on the Standins page,** the one place
  standins are coordinated (Tim, 2026-11-17): `standinHubPath`
  (`/standins?match=`) for the captain's posts, where they land on their
  team's cover. A post that says a seat is open (`playerOutMessage`, the
  away range's lines, `standinDroppedOutMessage`) ends with
  `standinCallLine`: "Standins who can play: say so here, and the captain
  picks" over the game's share link (`standinOfferPath`), so the standins
  reading the channel can offer straight from it. That adds a link, never a
  mention.
- **Send standin posts from every site that writes the change:** assign and
  remove from `standins.ts` and `admin-roster.ts` (twice each), agree and
  decline from both files too, and the request-cancellation posts from the
  roster moves that close a request (`releasePlayer`, `signFreeAgent`,
  `leaveLeague`, `withdrawSignup`). Stand-down paths:
  `docs/features/rosters-and-standins.md`.
- **Throttle the OUT ping.** `setAvailability` also claims
  `outPingThrottleKey` (`claimThrottle`, `RSVP_OUT_PING_THROTTLE_SECONDS`)
  because the prior-status check misses OUT, IN, OUT; "I'm away" shares the
  key. An IN after an announced OUT posts `playerBackInMessage` via
  `claimThrottleAnswer`, which deletes the OUT row (a later OUT is news again)
  and claims `outBackPingThrottleKey`: at most three buzzes per window
  (`availability.itest.ts`). Both keys carry the match's `scheduleRevision`,
  like `checkinNudgeKey`: a retime wipes the answers, so an OUT for the new
  kickoff pings the captain at once instead of waiting out the old window.
- **A break's post pings only booked standins.** Adding or removing a break
  (a night with no games, `seasonBreakMessage` from `announceSeasonBreak`)
  is league-wide news: one post names the night, the moved and kept fixtures
  and the season's new dates, and mentions only the standins booked on a
  moved fixture, whose booking quoted the old kickoff. No post before the
  season starts; the season-start post names the break nights instead
  ([season-schedule-playoffs](season-schedule-playoffs.md#breaks)).

## Announcements that post once

- **Find senders:** `grep -rn "sendDiscordMessage(\|sendInhouseDiscordMessage(" src`.
- **Claim a marker first.** `claimAnnouncementMarker` (`announcement-marker.ts`)
  leases the Setting row; a failed send stamps `failed:v2:` and the throttled
  `retryFailedAnnouncements` sweep (`result-sync-service.ts`) re-claims only
  those (series results, champion, playoff rounds), since nothing else would
  re-trigger them. Marker values and keys are stored in production: change a
  format only with a migration, and build keys only via `settings.ts` helpers.
- **Check the webhook before you claim a marker.** With no league webhook, the
  week and draft reminders (`reminder-service.ts`), `announceChampionOnce`,
  `announceSignupsOpenOnce`, `announcePlayoffRoundOnce` and the result nudge
  return before `claimAnnouncementMarker`, so nothing is burned and a league
  that adds Discord later still gets the post. Series results are the
  deliberate exception (below). Pick one of the two on purpose for any new
  claim-then-send post.
- **Every decided series goes through `announceSeriesResultOnce`**
  (`match-import.ts`, marker `resultAnnounced:<matchId>`), admin
  `recordResult` included; it deletes the old marker in its result transaction
  so a corrected score is a new event. With no league webhook the marker is
  stamped `suppressed:no-webhook:`, so adding Discord later never replays old
  scores. It re-reads the match (bracket slot, game count) and the bracket
  depth itself, so the first send and the retry sweep post the same text: the
  site's round name (`matchRoundLabel`), and a link that says "Box score" only
  when a Game row exists ("Match page" for a manual score or ruling). A failed
  bracket read costs the round name, never the post.
- **Draft completion posts once per run:** a teams post mentioning linked
  players, then the recap (`afterResponse`); single sales post nothing. A repeat
  completion after Undo posts plain names and no recap, gated by a Setting
  CREATE on `draftTeamsPingKey(season, runId)`, released if nothing was queued.
- **The queue ping fires only on an upward crossing** of
  `INHOUSE.QUEUE_PING_AT` present players, never on the lobby-forming join, at
  most once an hour (`QUEUE_PING_MIN_MINUTES`, Setting `inhouseQueuePingAt`;
  15 minutes re-pinged a queue hovering at 3 and 4 all evening). The line is
  seven since 2026-10-30 (it was four): Tim wants the role rung for a queue
  three short of a game, not for a rally. It must stay below `LOBBY_SIZE`,
  since the forming join never pings. It links `joinLink()` (`/inhouse?join=1`).
- **Lobby formed mentions all ten** (`maybeFormLobby`, after commit):
  `<@discordId>` if linked, escaped name otherwise, plus the accept deadline,
  and "(Game 2)" when another game is already live. It goes out after the
  response (`runAfterResponse`), so the tenth joiner's POST and a room poll
  never wait on Discord; the worker alone sends it during its pass, which
  answers too late for the accept clock
  ([inhouse](inhouse.md#scope-and-where-it-runs)). The queue ping above is
  posted after the response too.
  Queueing is the consent; don't add an opt-out. One tabbed-away player burns
  the league's scarcest event on a short `INHOUSE.ACCEPT_SECONDS` clock.
- **Only the interrupting posts carry the ping role:** queue filling and the
  inhouse night's two (planned, and on now; `inhouse.md`), never match found,
  results, the board, or a night moved or called off. Match found rang the
  whole role on every lobby, re-formations after a failed ready check too,
  about a game none of them could join; it mentions the ten alone (Tim's call,
  2026-10-24). `SETTING_KEYS.INHOUSE_PING_ROLE_ID` (env
  fallback `DISCORD_INHOUSE_ROLE_ID`; the admin field takes an id or `<@&id>`).
  Unset pings nobody. It must be self-assignable: an un-opt-out-able ping gets
  the channel muted.
- **`?join=1` auto-joins once per page load** (behind a ref), scrubs the param
  with `history.replaceState`, and defers `act()` a tick (state set inside an
  effect cascades a render). `autoJoinDecision` (`inhouse.ts`, tested): nothing
  signed out, "already in" if queued or in the lobby; a live lobby doesn't
  refuse, since the join is for the next game. It is also the queue's
  invite link (/inhouse's "Copy queue link"; [inhouse](inhouse.md#queue)):
  pasted bare it unfurls as the queue, with its own picture, so the bot's
  posts keep it in angle brackets as before.
- **The inhouse night's invite (`?imin=1`, `INHOUSE_NIGHT_INVITE_PATH`) is the
  one site link in its planned post** (`inhouseNightInviteLink`): before the
  night it says "I'm in" on the site (after the account link for a player
  without one), once the night is on /inhouse turns it into `?join=1`. Admins copy it from /admin's night card ("Copy invite link")
  to paste themselves: bare, it unfurls as the night with its own picture.
  The post keeps it in angle brackets beside the Discord event's bare link,
  so the event's Interested embed is the post's one unfurl.

## The ping role and the bot

- **Keep the bot tiny.** `discord-roles.ts` is the only bot-token user: REST
  only, no gateway, process or slash commands. Besides the ping role, the
  inhouse ban role and the Standin and Captain roles (below) it creates,
  edits and deletes the inhouse night's server event (`createGuildEvent`,
  `updateGuildEvent`, `deleteGuildEvent`; `forbidden` means the bot lacks
  Create Events, `gone` that someone deleted the event) and reads who marked
  it Interested (`guildEventInterested`: the member ids, bots left out, paged
  100 at a time after the last id, memoized two minutes, null when any page
  fails). The ids only feed the site's headcount; they are never shown. Discord has no
  endpoint for a bot to mark someone Interested, so the site's "I'm in" is
  its own list ([inhouse](inhouse.md#inhouse-night)). `getPingHealth` reports `canCreateEvents` (Create Events or
  Manage Events) as its own line in the checklist. `sendDirectMessage` opens
  a DM channel, posts with mentions disabled, and returns `closed` when
  Discord won't deliver. It handles [medal approvals](players-and-registration.md#medal-approvals)
  and [private kickoff reminders](#private-kickoff-reminders). Discord has no self-assign
  toggle, so /me's `setInhousePingOptIn` calls `setPingRole` (PUT/DELETE
  `/guilds/{g}/members/{u}/roles/{r}`) on an OAuth-proven `discordId`. Missing
  token, guild or role hides the opt-in (`pingOptInAvailable`), never
  half-works. Each press is one bot-token write, so the toggle takes a
  per-player `claimThrottle` (`INHOUSE_PING_TOGGLE_THROTTLE_SECONDS`, 10s):
  a script can't spend the guild's role rate limit, which every player's
  opt-in and unlink share.
- **The inhouse ban role ("Inhouse Banned", Tim, 2026-11-02)** is the
  `inhouseBanRoleId` Setting, set on `/admin/inhouse` (Inhouse players) (a raw id or a
  pasted `<@&id>`; blank turns it off). `getInhouseBanRoleConfig` needs it,
  the token and guild, and Discord writes allowed here (so a preview or
  staging never claims a role was given); `setInhouseBanRole` is the ping
  role's own PUT/DELETE on it. The bot gives it after a ban commits and the
  worker takes it off when the ban ends ([inhouse](inhouse.md#bans)). The
  role does nothing by itself: in each server it must sit below the bot's
  role and be denied the inhouse channels (🎯 INHOUSES) by its own channel
  permissions, and no other role of the player's may explicitly allow them
  there, since a role's allow beats another role's deny.
- **Role writes are paced like the member route.** `setMemberRole` (behind
  `setPingRole`, `setInhouseBanRole` and `setStandinRole`) reads
  `X-RateLimit-Remaining`/`Reset-After` and waits out an empty bucket, and on
  a 429 honours `retry_after` once, under the same `RATE_WAIT_MAX_MS` cap; a
  longer wait is `failed`, which each caller retries later. The Standin sync
  is the caller that makes several writes in a row.
- **`hasPingRole` returns `boolean | null`;** null is unknown (an unticked box
  for an opted-in player invites a click that changes nothing). **`forbidden`
  (403) is its own outcome:** the bot's role sits below the ping role, retrying
  never helps, so say that instead of blaming the click.
- **`canGrant` needs hierarchy AND permission:** the bot's highest role
  strictly above the target (equal is refused) and MANAGE_ROLES or
  ADMINISTRATOR (which doesn't bypass hierarchy); managed roles never.
- **`getPingHealth` names the first broken step, in fix order.** Missing env is
  reported without calling Discord. Bot checks need only token and guild, so
  they run without a ping role (supported; the checklist then explains an
  all-unknown funnel). It checks `canInvite` (CREATE_INSTANT_INVITE, for the
  join) and `appMatchesOauth` (a bot's user id is its app id; compared with
  `DISCORD_CLIENT_ID`). Print the raw role positions beside the verdict.
- **Strip the role when a link goes away.** `unlinkDiscord` reads the snowflake
  before clearing it, then best-effort `setPingRole(..., false)`, saying so in
  the toast if that failed (the off toggle shows only to linked players).
  Re-linking a DIFFERENT account: `linkDiscordAccount` returns
  `previousDiscordId`, and the callback's `stripPingRole` dep strips it after
  the link commits. Same-account re-links strip nothing.

## The Standin role

Tim's call (2026-11-17, [DECISIONS](../DECISIONS.md#product-decisions)): each
league Discord marks who a captain can call on to cover a seat, and the site
keeps that role right by itself. It was first given by hand that day (a
one-off bot script: 39 US members, 5 Europe). Rule: `standin-role.ts`
(pure, `standin-role.test.ts`); the role's spec and reads:
`standin-role-service.ts` (`standin-role.itest.ts`). The ledger, the passes
and the admin Sync are the engine it shares with the Captain role:
`league-role.ts` (pure, `league-role.test.ts`) and `league-role-service.ts`.
Every hook calls both roles through `discord-league-roles.ts`; call sites
are pinned by `league-role-hooks.test.ts`.

- **Who holds it is one rule, `holdsStandinRole`:** in the active season,
  not COMPLETE, an ACTIVE signup with no roster seat (a `TeamMember` row or a
  team's `captainId`) that is a STANDIN signup, in every phase from signups
  on, or a PLAYER signup once the auction is done (`postAuctionWorkOpen`: a
  free agent, who can cover). During playoffs an ACTIVE rostered player or
  captain who opts in after elimination also holds the role while eligible.
  Before the auction an unrostered player is in
  the draft pool, so a purchase never touches the role; the auction's
  completion gives it to the unsold. A withdrawal, a removal, a signing and a
  draft seat take it off, and the season's end takes it off everyone. A
  promotion (STANDIN to PLAYER) takes it off before the auction and keeps it
  after (a free agent until signed). It needs the OAuth-proven `discordId`.
- **The id is the `standinRoleId` Setting,** set on /admin's Discord card
  ("Standin role": a raw id or a pasted `<@&id>`; blank turns it off and the
  site leaves the role alone). `getStandinRoleConfig` needs it, the bot token
  and guild, and Discord writes allowed here, like the ban role. In each
  server the bot's role must sit above Standin.
- **Automatic passes write only the difference.** `syncStandinRole`
  (`syncLeagueRole` with the Standin spec) compares
  the rule's answer with the `standinRoleState` ledger (who the site last
  made sure holds it, and who wasn't in the server, with when) and writes
  only what differs: with nothing to change a pass is six small reads (the
  role id, the season, its signups, rosters and teams, the ledger) and no
  Discord request. A
  holder whose give answered `not-a-member` waits
  `LEAGUE_ROLE_AWAY_RETRY_MS` (6h) before a pass tries again, except for
  the Discord link callback's `retryNow`, which reapplies the role to a
  returning member even if the ledger still records an earlier grant. A
  failed write is retried by a later pass. Discord refusing permission stops
  the pass, flags the role on the admin card and reports the failure when
  encountered by the worker. The
  ledger is written last-write-wins: overlapping passes (the 5s
  `standinRoleAt` floor keeps that rare) at worst repeat an idempotent
  write. A new role id starts an empty ledger and leaves the old role where
  it is.
- **Who runs a pass** (`refreshLeagueRoles`, a `refreshStandinRole` and a
  `refreshCaptainRole` after the response, each with a second look if it
  lost its floor): admin-shared `refresh()` and `refreshGames()`
  (every admin action: signings, releases, promotions, removals, captain
  changes, phase moves, a recorded final), `registration.ts`'s `refresh()`
  (signups, withdrawals, the Discord unlink), the OAuth callback after the
  join (`syncLeagueRoles` dep, the new account with `retryNow`; a replaced
  account falls out of the rule and loses it), `announceDraftComplete` (the
  auction's last sale, from whichever request closed it), and the worker
  (`syncLeagueRolesFromWorker`, each role in turn, one's failure never
  skipping the next: after a pass that imported a game, sold a lot or built
  a playoff round, else every `LEAGUE_ROLE_IDLE_CHECK_SECONDS`, on each
  role's own `…RoleCheckAt` throttle). No automation-gate wake of its own,
  like the status card. At most `LEAGUE_ROLE_MAX_WRITES` (60) writes and
  `LEAGUE_ROLE_PASS_MS` per pass; the rest wait for the next.
- **"Sync Standin role now" reads every member live** (`reconcileStandinRole`,
  admin `syncStandinRoleNow`): this season's linked signups of any status,
  plus everyone the ledger lists (a past season's standins, an unlinked
  account), four at a time through `fetchGuildMember` within
  `LEAGUE_ROLE_SYNC_MS`. Each gets `leagueRoleLiveStep`: give, take, keep
  or absent (not in the server); an unknown read writes anyway (both writes
  are idempotent and the write's answer is the truth). It rewrites the
  ledger from what it saw and its toast counts who should hold it (standins
  and free agents), what it gave and took, who isn't in the server, who has
  no linked Discord, and what Discord didn't answer
  (`standinRoleSyncMessage` over the shared `leagueRoleSyncMessage`); a
  hierarchy refusal is an error toast naming
  the fix. This is how a role changed by hand in Discord comes back in line:
  automatic passes trust the ledger.
- **The card reads only the database** (`getStandinRoleStatus`): who should
  hold it, standins and free agents, the names with no linked Discord, and
  how many the site last gave it to. Sync is disabled where writes are off
  or the bot isn't configured.
- **Not built:** a periodic live sweep (a hand edit in Discord waits for the
  admin's Sync), removing the old role when the id changes, and per-team
  roles (see the mirror rule above). Captains got their own role on
  2026-12-01 ([below](#the-captain-role)).

## The Captain role

Each league Discord's private #captains channel is open to Captain and
League Admin, so the Captain role is how a captain gets the channel. Europe's
8 Season 1 captains were given it by hand on 2026-12-01 (a one-off bot
script); the US role still held Season 1's captains. From 2026-12-01 the
site keeps it ([DECISIONS](../DECISIONS.md#product-decisions)), on the same
engine as Standin (above): the same ledger, automatic passes, hooks, worker
look, write caps, live admin Sync and database-only card. Rule:
`captain-role.ts` (pure, `captain-role.test.ts`); spec and reads:
`captain-role-service.ts` (`captain-role.itest.ts`). Both roles' sections
of /admin's Discord card are one component, `AdminDiscordRole`
(`admin-discord-role.tsx`), each card passing its own actions and words.

- **Who holds it is one rule, `holdsCaptainRole`:** the captain
  (`Team.captainId`) of a team in the active season that hasn't withdrawn,
  in every phase from signups on, never once the season is COMPLETE.
  `addCaptain` gives it; `removeCaptain`, `changeCaptain` and
  `transferCaptaincy` move it (the outgoing captain loses it, the incoming
  one gets it); `withdrawTeam` takes it off that captain and reinstating
  the team gives it back; the season's end takes it off everyone. It needs
  the OAuth-proven `discordId`; an unlinked captain is listed on the card.
  Team staff and players don't hold it.
- **Its targets read every team the league has had** (one `team.findMany`
  with the captain's `discordId`, beside the active season: three reads, plus
  the role id and ledger, per quiet pass). `others` is every linked captain
  who shouldn't hold it, last season's included, so the admin's "Sync
  Captain role now" checks them live (a hand-given role on someone who never
  captained on the site is the one thing it can't see: remove it in Discord).
- **A role id with no ledger yet presumes `others` hold it**
  (`presumeOthersOnNewLedger`, `presumeLeagueRoleHeld`): the first pass
  for a new id takes it off every past captain (an idempotent remove; a
  failed one stays in the ledger and is retried), so last season's
  hand-given role comes off with no admin step. Standin keeps the old
  behaviour: a new id starts empty.
- **The id is the `captainRoleId` Setting, with a per-league default**
  (`CAPTAIN_ROLE_DEFAULT_IDS`, read by `getCaptainRoleId` through
  `resolveCaptainRoleId`): US `1524293427523616828`, Europe
  `1545717985342267444`, read from each server's role list on 2026-12-01,
  so each site keeps its role with no setup. A saved id wins (/admin's
  Discord card, "Captain role"); saved blank stores `"off"` (nothing saved
  would mean the default) and the site leaves the role alone; to go back to
  the default, save its id. Saving the Standin role's id as Captain, or the
  other way round, is refused: the two passes would fight over it. In each
  server the bot's role must sit above Captain; on 2026-12-01 it did in
  both (US `ggd2l` 17 over Captain 14, Europe `GGD2L Europe` 14 over 12).
  The site never edits the role itself: Europe's shows as its own group in
  the member list, the US one doesn't, and that stays a Discord setting.
- **The first US pass changes who holds it:** the US role still held Season
  1's captains, so the first pass after release takes it off every Season 1
  captain who isn't a Season 2 captain and gives it to the Season 2
  captains. Europe's first pass re-gives it to the 8 captains who hold it.
- **The admin Sync reads members one at a time** (`fetchGuildMember`, a
  single-member GET), never the member list, which the Europe bot can't
  read (403 on `GET /guilds/{id}/members`).
- **Its own Settings:** `captainRoleState` (ledger), `captainRoleAt` (the 5s
  floor) and `captainRoleCheckAt` (the worker's idle look), written only by
  the engine.

## Account linking (OAuth)

- **Show contact info only through `src/lib/visibility.ts`.** `discordName` is
  the typed handle ("" = unset; `normalizeDiscordName`, `updateDiscordName`).
  The `<DiscordTag>` chip (pool, rosters, profiles, draft room) is for the
  subject, admins and active registrants (`canViewLeagueContact`), never merely
  a signed-in viewer.
- **Only the OAuth callback sets `User.discordId`.** It proves ownership;
  `<DiscordTag verified>` means ownership, never membership.
  `updateDiscordName` refuses while linked via an atomic
  `updateMany({ where: { id, discordId: null } })` (a read-then-write loses to
  the callback and puts a typed handle under the check mark). `unlinkDiscord`
  clears both fields.
- **The inhouse night's "I'm in" needs a linked account** wherever accounts
  can be linked (`discordLinkingConfigured`, the one test of that, shared
  with `/api/auth/discord`): its button is the link for a player without
  one, with `next` back to the night's invite
  ([inhouse](inhouse.md#inhouse-night)).
- **Flow:** `/api/auth/discord` (session required; linking, not login), then
  `/api/auth/discord/callback`, a thin shell over `handleDiscordCallback`
  (`discord-link-service.ts`, `discord-link.itest.ts`). Pure helpers:
  `discord-oauth.ts` (RFC 7636 vector). The Link button needs
  `DISCORD_CLIENT_ID` and `DISCORD_CLIENT_SECRET`.
- **Bind the flow to the user who started it.** The one-shot httpOnly cookie
  (`packOauthCookie`: `v2.<state>.<verifier>.<userId>[.<next>]`, 10 minutes,
  path `/` for `__Host-`) is checked for state AND session user before the code
  is spent (else `?discord=state`), so a sign-in swap in another tab can't take
  the identity. Older cookie shapes are refused.
- **Keep only id and username.** Tokens are exchanged server-side and dropped.
  The `@unique` on `discordId` is the collision guard (P2002 caught):
  `?discord=taken`.
- **Ask for the smallest scope:** `identify`, plus `guilds.join` only when a bot
  and guild are configured (`buildDiscordAuthUrl({ withGuildJoin })`); never
  email or the guild list. `discord-oauth.test.ts` pins both directions.
  `getGuildConfig` (token + guild) stays separate from `getRoleConfig`
  (+ role) so the join works on a server with no ping role.
- **`joinGuild` needs the bot token in the header AND the user's token in the
  body,** so it runs only inside the callback. `204` = already a member
  (success); `201` + `pending: true` = Membership Screening (`joined_pending`,
  not success); 403 = no CREATE_INSTANT_INVITE, or a token from a different
  app. Tested over real HTTP in `discord-roles.itest.ts` (the stand-in buffers
  the body); a mock can't catch a counter-intuitive status.
- **A failed join never fails the link.** The link commits first; join errors
  land on `?discord=join_failed`. The callback primes the membership memo with
  the join's answer.
- **Honour `?next=` only on full success.** `safeReturnPath` checks it at pack
  and unpack (the cookie is client-held). `oauthLandingPath` uses it only for
  `joined`/`linked`; every other code goes to `/me?discord=<code>`, the only
  page that renders and scrubs it. Dashboard cards pass `next="/"`. No
  half-filled signup form is lost to the redirect: /me shows the Discord step
  in place of the form until it is done
  ([players-and-registration](players-and-registration.md#discord-before-a-signup)).
- **Map only known `?discord=` codes** (`discordLinkNote`, `hasOwnProperty`, so
  `__proto__` gets the generic note); `<StripQueryParam param="discord">`
  scrubs it after render. The live membership answer beats the code.

## Guild membership and reach

- **Linking proves ownership; only membership makes a player reachable.**
  `fetchGuildMember` makes ONE GET for membership (member, pending, not-member)
  and roles; `guildMembership` and `hasPingRole` wrap it. Only 404 body codes
  10007/10013 mean not a member: 10004 (unknown guild, i.e. bot missing or
  wrong id) would otherwise nag the whole league. Anything else is null.
- **Memo hot reads with `memoGuildMembership`:** "member" for 5 minutes, the
  rest for 30 s (a non-member is mid-fix). It shares in-flight promises, never
  overwrites a fresher entry, and `primeMembershipMemo` ignores null. /me primes
  it after its live read so the dashboard agrees.
- **Pace the member route.** Read `X-RateLimit-Remaining`/`Reset-After` and
  wait out an empty bucket; on 429 honour `retry_after` with ONE retry; cap
  waits at `RATE_WAIT_MAX_MS` (longer = unknown now). The stand-in enforces a
  bucket, so the request COUNT proves pacing.
- **`sweepGuildMemberships` goes per id,** four at a time, under
  `SWEEP_DEADLINE_MS` (per-call timeouts compound); late ids come back null.
  The bulk member list would need the GUILD_MEMBERS privileged intent, one more
  way to be half-configured.
- **A new signup needs Discord; nothing else blocks on it.** Joining a season
  needs a linked account in the server, and an unknown answer never refuses
  ([players-and-registration](players-and-registration.md#discord-before-a-signup),
  Tim's call, 2026-10-19). `startDraft`, standin bookings and every other
  path warn and name, never block.
- **/me has one card** (`account-discord-card.tsx`). Pure `discordCardCtas`
  gives one primary button per state, and the callback's join button only when
  membership is unknown, so CTAs never stack. The typed handle hides behind
  "Can't link? Type your handle" unless linking isn't configured. For a
  player joining the season, the signup card's steps own the Discord buttons
  and callback note (`signupOwnsDiscord`,
  [players-and-registration](players-and-registration.md#discord-before-a-signup)):
  the card keeps its badge, handle, Unlink and ping opt-in, and points to
  step 2.
- **On /me, ask for Discord through the next-steps list, not the Home
  prompt.** The season card comes first, and its derived "Next" list (pure
  `accountNextSteps`, `src/lib/account-page.ts`, tested in
  `account-page.test.ts` and `src/components/account-next-steps.test.ts`)
  points at the Discord card (`#profile-discord`). Its Discord steps appear
  only once the viewer has signed up (before that the season card is the ask).
  Discord counts as done only when the linked account is in the server, and
  unknown membership adds no step.
- **The dashboard prompt is derived, never dismissible.** `DiscordSetupPrompt`
  (`discord-setup.tsx`, rendered by `src/app/page.tsx`) shows only to ACTIVE
  registrations, in every phase except COMPLETE (`page.tsx` gates it: nobody
  needs to reach them for a finished season): unlinked gets `DiscordSetupCard`
  (copy branches on `autoJoins`); not-member or pending gets `DiscordJoinCard`;
  unknown gets nothing.
- **Name each join CTA distinctly and keep an invite beside one-click.** "Join
  the server" (re-OAuth), "Use the invite instead"; pending gets "Open the
  server" (dashboard) or "Open Discord" (/me). Re-OAuth alone loops a player
  whose join 403s. `account-discord-card.test.ts` pins it; no invite link
  (`hasInvite` false) means no invite button.
- **"Missing" is about the LINKED account.** A player who linked an alt reads
  not-member while in the server, so show the linked handle (`ReachPlayer`) and
  the fix (join on it, or re-link; OAuth Join re-links the browser's account).
- **Admin reach card** (`getDiscordReachFunnel`): the linked count is DB-only;
  guild counts come from the sweep when a bot exists. Unknown is its own count,
  never "missing"; the headline counts only players we could check, and if
  none, only the couldn't-check line shows. Below 50% linked it says chase
  links first. Data lists are uncapped; the card shows 12. Never promise
  "reload fixes it" for unknowns (the memo window, or a kicked bot forever).
- **Start draft warns without slowing /admin:** `discordReachWarning` (names
  only) via the Suspense-wrapped `StartDraftControl`
  (`admin-start-draft.tsx`), whose fallback is the same working button. Its
  funnel counts PLAYER signups only (`getDiscordReachFunnel(id, {
  playersOnly: true })`): the line says "of N signed-up players" beside
  readiness counts over the same players, and counting standins too made it
  read "0 of 62 ready" then "of 65 signed-up players"
  (`admin-start-draft.test.ts` guards the call). `adminNextStep`'s two
  Start-draft steps and Needs attention take `unlinkedDiscordCount` /
  `unlinkedSignups`, counted over all ACTIVE registrations in
  `loadSeasonAdminData` so banner and card agree, and say "players and
  standins" because that is who they count.
- **The chase post** (`discordChaseMessage` + `<ChaseCopy>`) names everyone
  (invite for missing, rules nudge for pending, profile link for unlinked, who
  are told being in the server isn't enough), with the origin read at click
  time and names through `pasteSafeName` (zero-width splices, not
  backslashes). The builders live in client-safe `discord-reach.ts`
  (`discord-roles.ts` re-exports them).
- **The returning-player reminder** (`returningReminderMessage` +
  `<ReturningCopy>`, `returning-players.ts`; the read is
  `loadReturningPlayers`) sits under the reach card while signups are open:
  "{back} of {previous} {last season} players have signed up", who isn't
  back yet, and one post that says the season's progress, that last season's
  answers carry over (the one-tap rejoin card on /me), and mentions everyone
  not back with Discord linked and names the rest, under 2,000 characters.
  Like the chase post, the admin's paste is the send, so the site never
  mass-mentions anyone itself. Anyone who withdrew or was removed this season
  isn't listed. Names go through `pasteSafeName`.
- **`reachabilityNote(userId)`** rides the assign-standin (captain and admin)
  and free-agent toasts when the post can't reach the player: silent on
  unknown, raced against 2.5 s, never throws. Join it with
  `withReachabilityNote` (`discord-reach.ts`), which ends the toast's sentence
  first; plain `+` printed "Standin assigned Heads up: …" (source-guarded in
  `discord-reach.test.ts`).
- **Quote copy that follows a JSX expression onto a new line** (`{" text"}`);
  JSX trims the plain space ("(@gone4)isn't").
- **Coverage limit:** the dashboard join card has no render test. Check it with
  the `discord-fixture` launch entry (port 3115): `node
  scripts/discord-standin.mjs` (stand-in API on :4310; discordId suffix ...02
  member, ...03 pending, ...04 404-10007, ...05 500), seed
  `signups-fixture.db`, run `scripts/link-fixture-discord.ts`, sign in via
  `/api/auth/dev`.

## The inhouse queue board

One pinned message shows the live queue, rewritten in place; keep it (Tim's
call). Under every state it lists the running inhouse bans with their
reasons (Tim, 2026-11-02; [inhouse](inhouse.md#bans)). Render: `inhouse-board.ts` (pure). Service: `inhouse-board-service.ts`
(`inhouse-board.itest.ts`). Transport: `postWebhookMessage`,
`patchWebhookMessage`, `deleteWebhookMessage`
(`discord-webhook-transport.itest.ts`). It rides the board webhook; no bot.

- **The `inhouseBoard` Setting row is the on/off switch.** Live:
  `{ webhookId, messageId, digest, lastOkAt?, failures? }`; posting:
  `{ webhookId, messageId: "", digest, reservedAt }`. No row = off (one PK
  read). No separate toggle; only `inhouse-board-service.ts` writes it.
- **Claim before posting; never auto-take a reservation.** `claimBoardRow`
  creates it (P2002 loser stands down). Lease `INHOUSE_BOARD_POST_LEASE_MS`:
  fresh reports "posting" and refuses a second post or removal; expired,
  malformed or untimed reports `postingStuck`. Discord may have accepted the
  POST before a crash, so nothing reposts automatically: the admin checks
  Discord and clears it (reported `orphaned`). A POST with no readable id is
  ambiguous: CAS `reservedAt: null` at once. Take over only a settled board in
  another channel, by CAS (seam `inhouseBoard.claimBoardRow.beforeTakeover`).
  If the live swap loses after posting, delete with the same credential.
- **Write back only by CAS on the exact previous value** (`swapState`,
  `clearStateIf`): a blind write after the 2.5 s round trip would resurrect a
  removed board.
- **POST with `?wait=true`** (else 204, no id, never editable). **Repeat
  `allowed_mentions: { parse: [] }` on every PATCH:** Discord rebuilds mentions
  per edit with defaults, and an "@everyone" persona would mass-ping from a
  pinned message.
- **Keep the clock out of the digest.** Semantic state only; elapsed time is
  `<t:...:R>`. A time-varying digest costs a PATCH every throttle window,
  forever. Both builders (`loadBoardSnapshot`, and `boardInputFrom` over the
  room's rows, which `getInhouseState` and the room poll share) list every
  live game in game order through `lobbyView`; if they disagreed they would
  repaint each other in a loop.
- **Two live games:** the board leads with the one that needs the channel
  most (a ready check, then a draft, then a game being played; the lower game
  number on a tie), titled "Game N · ...", with an ALSO LIVE line for the
  other. Once both slots are taken the waiting list says the next lobby forms
  when a game finishes. A lone game 1 renders as it always did.
- **Throttle:** `claimThrottle` on `inhouseBoardAt`, `BOARD_MIN_SECONDS`
  doubling per failure up to 300 s. A lost claim is fine: the digest still
  differs.
- **PATCH 404/401/403 is `gone`:** clear the row (guarded), never re-post;
  deleting in Discord is the off switch. **429/5xx is `failed`:** keep the old
  digest, bump `failures`.
- **Tear down before the board's webhook changes.** A board whose webhook id no
  longer matches is forgotten, never written to the new channel.
  `setDiscordWebhook` (when it carries the board), `clearDiscordWebhook`,
  `setInhouseWebhook` and `clearInhouseWebhook` call
  `removeInhouseBoard({ force: true })` first. A regenerated token keeps its id
  (`webhookIdOf`) and survives.
- **Report removal honestly;** an orphan (row gone, message pinned forever) is
  the worst end state. Confirmed: ok. Refused: keep the row, admin retries.
  `force`: clear and report `orphaned` ("delete it by hand"). A stranded board
  never goes through `deleteWebhookMessage` (webhook-scoped: a 404 reads as
  success).
- **Health must not flatter:** last edit is `lastOkAt` (Discord accepted),
  never the throttle stamp. The card also shows `boardStateLabel`, `inSync`,
  failures, stranded and posting/stuck.
- **Who repaints:** the one-minute worker (`syncInhouse`, then
  `syncInhouseBoard`), including its early return with no lobby and an empty
  queue (a game just ended, the last player left), pinned by the
  `runResultSync` tests. The gate (`inhouseBoardNeedsSync`,
  `automation-gate.ts`) wakes on digest drift and at each entry's away
  moment; `watch` includes a present queue. Mutations never repaint
  (`syncBoard: false`). A signed-in room poll repaints only as a winner of the
  2s `inhouseRoomMaintenanceAt` claim: the maintenance winner when a resolver
  is due, else a poll whose per-instance board check is due (`boardCheckDue`
  in `inhouse-room-due.ts`: a new key of room version plus present ids and
  away count, `BOARD_RECHECK_MS` (60s) since the last check, or a `throttled`
  or `failed` outcome, which stay due so the board's retry-on-difference
  holds). The room long-polls, so "the next poll" is a woken one: a
  `throttled` memo wakes the signed-in held requests when the throttle ends
  (`boardRetryAtMs`, `inhouseRoomWakeAt`), and a `failed` one waits for a
  hold's end inside its own 20s-and-up back-off. `syncInhouseBoard` returns its outcome for that memo (`off`,
  `no-webhook`, `cleared`, `unchanged`, `throttled`, `edited`, `failed`,
  `gone`), and `edited` expires the automation gate. Signed-out polls never
  check. Never use `/api/sync` as a heartbeat.
- **The board informs; it does not convert.** Edits notify nobody; the pings
  reach phones.
- **Design "Find Match":** Dota's own state names (Find Match, Searching,
  Match Found, Preparing, live); `▰` taken, `▱` open; the trailing `▱ open`
  rows are the call to action; one player per row, capped by
  `escapeMarkdown` (`escapeDiscordText` plus 32 characters).
- **No emoji** on a permanently visible message (it becomes wallpaper). The
  4 px colour bar carries state; LIVE red means broadcast, never Dire (sides
  aren't known until import).
- **The empty state is the product** (most views; a bare 0/10 reads as a dead
  league). `BoardStats` (last result and MVP, all-time lobbies, established
  ladder leader) comes from `loadBoardStats` (60 s memo on the ladder
  summary). **Load it only for the empty board:** `resolveSnapshot` calls it
  and `pingOptInAvailable` only with no lobby and no present player, so a busy
  queue, when the board syncs most, never pays for the full-history Elo scan;
  keep that condition when you add to the empty state. Last game: the
  latest FINISHED COMPLETED lobby by `[completedAt desc, id desc]` (two games
  overlap, so formation order isn't finish order; rows from before
  `completedAt` come after), ended at `inhouseEndedAt`; never `updatedAt`.
  Monotonic figures only, never a trailing window ("this week" rots in a quiet
  stretch); omit what's missing; no "updated <t:R>" line ("3 days ago").
- **Keep `public/brand/banner.png` off the board:** its "Under 4.5K, sub-4500
  MMR" gate doesn't apply to inhouses.

## The league status card

One message in the read-only #schedule channel, rewritten in place, that says
where the league is: signups and the team goal, the match-night poll's
turnout, draft night, the live draft, this week's fixtures with their standins,
open reschedule offers and moved kickoffs, the table with its playoff line
(in a group season, one block per group under **Group A** / **Group B**, with
places within the group and the line under that group's qualifiers, in the
same one text display), last week's Player and Team of the week, the playoff
round, the champion, and a planned inhouse night (Tim's call, 2026-10-12). Render: `league-status.ts`
(pure, `league-status.test.ts`). Read: `league-status-snapshot.ts`
(`league-status-snapshot.itest.ts`). Service: `league-status-service.ts`
(`league-status.itest.ts`). It is the queue board's machinery, and the board's
rules above hold word for word (the row is the switch, claim before posting,
CAS write-backs, `gone` turns it off, health from `lastOkAt`), with these
additions.

- **Its own webhook, never a fallback.** Falling back to the league webhook
  would drop a self-editing message into the feed. It is set on /admin's
  Discord card ("League status card"); saving one for another channel removes
  the old card first (`removeLeagueStatusCard({ force: true })`). Admins post
  it, update it now, remove it, and see its last edit, failures, a stranded
  card and whether it matches the league ("League right now").
- **Components V2, one container.** `flags: IS_COMPONENTS_V2` with sections, a
  thumbnail, dividers and link buttons; a webhook may send display components
  and link buttons only, and only with `?with_components=true` on the POST and
  every PATCH (`webhookQuery`). The flag can't come off a message, and a V2
  message carries no `content` or `embeds`. Stay inside 40 components and
  4,000 characters: an over-limit edit is refused whole and leaves the card
  stale, so `fitToLimits` trims the longest text first.
- **Every number is the one the site prints.** The snapshot reuses Home's
  helpers: `capacityInfo`, Home's captain count, `announcedMatchNight`,
  `isRelevantOpenMatch` for the week in focus, `projectPlayoffField` for the
  table and its cut, the honors readiness for the highlights,
  `resolveChampionPresentation` and `championFinalLine`. Add to the card
  through the same helper, never a second count that can disagree with Home.
- **The poll's count never reaches it.** Turnout and the closing time only: the
  poll view is built for no viewer, so `results` is null while voting is open,
  and the snapshot type has no field for a leader.
- **Reading never writes, and stays cheap.** Never `getDraftState` (it resolves
  expired clocks); honors read one finished week at a time, newest first, at
  most three, never the season's box scores.
- **Who repaints.** `refreshLeagueStatus()` runs after the response of every
  admin action (`refresh()`, `refreshGames()`, and the two tiebreaker actions)
  and of the player actions that move it: signups and withdrawals, standin
  bookings, reschedules, team names and logos, match reports, poll votes and
  box-score identity fixes. Losing the 5 s spam floor waits it out once and
  looks again, so a burst ends on the last write. The worker
  (`syncLeagueStatusFromWorker`) looks after a pass that imported a game,
  resolved a draft lot, built a playoff round or started an inhouse night;
  every pass while the card shows a live draft (`hot`: its sales land through
  the draft room's own requests); otherwise at most every 10 minutes
  (`leagueStatusCheckAt`).
- **No automation-gate wake of its own.** What only time changes (a poll
  closing, an inhouse night ending, the week in focus moving on) arrives with
  the 10-minute look while the worker runs, or the gate's hourly hard wake
  when it sleeps. Every time on the card is a Discord timestamp that keeps
  counting by itself, so that window is cosmetic, and a wake would bump the
  gate's version for it.
- **Cost.** Off is one primary-key read anywhere. On, a look is one snapshot
  read (about a dozen queries) and no Discord request unless the digest moved.
- **Design.** One idea per section, the number first and the detail as grey
  subtext; times as `<t:…>` on the reader's clock; no emoji (the board's
  rule). The strip's colour is the phase: blue signups, amber draft, red only
  while the draft is live, green season, coral playoffs, gold champion, grey
  between seasons. Names players and captains chose go through
  `escapeDiscordText`; season names, round labels, the match-night label and
  the inhouse night's note are admin or site text and print as written (the
  note on one line). The table is a 28-character code block of position, name
  and points (W-D-L is on the site): a phone's code block holds about 30
  characters, and a wrapped row breaks the columns. Standin and offer lines sit under unplayed fixtures
  only, and an offer whose every time has passed is dropped. Budgets are left
  out of the draft card: they are MMR-weighted per team, so no one figure is
  true.
- **No inhouse headcount.** Discord's own event shows who is interested, and
  the site never hears those clicks, so a count on the card would go stale.

## Live streams

### Find coverage and receive a private reminder

Go to **League TV → Find a series**, then open the match’s **Broadcast plans**.
**Request a stream** adds one interested viewer to the public count. It sends
no messages and cannot guarantee coverage. A volunteer can connect Twitch,
choose a perspective and select **Plan to stream**. **Backup only** leaves
the game open for a primary caster. Overlapping bookings show a warning.
A plan never starts OBS, selects a match or publishes a Twitch link.

Link Discord to request any of these independent, one-time DMs.

- **Remind me on Discord** sends the viewer the current kickoff time and
  match link, even if no stream appears.
- **Notify me when live** sends a viewer the series link once Twitch confirms
  live Dota 2 coverage on a channel sharing that match. A switch in coverage
  does not generate another DM. Both viewer choices count as interest.
- **DM me when sharing opens** reminds a booked caster one hour before the
  scheduled start. Open the link, select the match and broadcast on Twitch.

Cancel an alert to keep your interest. Removing interest cancels both viewing
alerts. Canceling a plan cancels its caster reminder. Changing or unlinking
Discord revokes the old account’s opt-ins. Scheduled notices follow changes
to kickoff and expire after 20 minutes. The regional bot, open DMs and an
HTTPS site URL are required. The worker claims consent and rechecks it
before sending. All three alerts share 16 attempts and five seconds per
pass. A timeout after an attempted send is final to avoid duplicate DMs.

### Optional Discord boards

In **Admin → Discord & news → Live streams**, save the regional `#live`
webhook and choose **League match announcements**. Individual streamer posts
are the default. Enable either or both boards independently in each league.

- **One match-night board** groups verified channels by series. Scores use
  Discord spoilers. Select the pairing for the series or a caster for a
  specific feed. Only a new board can ping the configured role, at most once
  per six hours. Changes and the final coverage-ended edit are silent.
- **Weekly open casts** lists upcoming series without a primary volunteer
  over the next seven days. Sign-up links open the matching plan. This post
  never pings. It refreshes at most twice an hour and rolls over on Monday
  in the league’s time zone.

Player stream preferences stay separate. Change modes between broadcasts.
Before moving a webhook, switch to individual posts and allow the worker
to close old boards. A new webhook ID resets the posting mode. Remove any
orphaned post in Discord manually. A lost response to a new post suppresses
reposting for the rest of that local day or week to avoid duplicate pings.

The existing worker reads verified streams from the league database and
edits only changed content. Boards add two small state records and throttle
timestamps per league. There is no new Twitch poller, video relay or worker.
For a local check, use the isolated SQLite fixtures and mock transports.
Run the browser command once per region with `NEXT_PUBLIC_LEAGUE_REGION`
set to `us` and `eu`. The admin webhook test sends a real Discord message.

```sh
npm run test:integration -- test/integration/{cast-planning,cast-reminders,live-stream-board}.itest.ts
MID_CAST_REMINDERS=1 npm run test:e2e:mid -- e2e-mid/cast-planning.spec.ts
```

### Streaming pubs and ranked games

1. Open **My account → Streaming → Connect Twitch**. Sign in to the channel
   you use to play. You can share without a scheduled match, even between
   seasons. Set your Twitch category to **Dota 2**.
2. **Post my streams in Discord’s #live** controls automatic announcements.
   Connecting from My account turns these on by default. If you connected
   from a match, turn them on here to announce pubs too.
3. Choose **Show on TV** to list your live Dota 2 broadcasts publicly under
   **Player streams** on Home and TV. This is off by default, including for
   existing channels. **Hide from TV** turns off future player listings and
   removes the current one. It leaves Discord and match sharing alone.
4. Start streaming as usual. If you were already live when you connected,
   **Check Twitch** can pick up the broadcast. Once listed, use **Watch my
   stream** or copy your TV link. A Discord alert for a listed player also
   links to that league’s TV page. Discord-only alerts link directly to Twitch.

A selected league match takes priority. Switching between a personal stream
and a match edits the same Discord message without another ping. Player
streams stay out of the match schedule, OBS overlays and match follow alerts.

### Streaming a league match

1. Sign in and open **Schedule → Stream a match**, or open the match itself.
   Pick **Connect Twitch** once. Twitch returns you to that match. Linking
   here leaves automatic posts for other streams off. Connecting from the
   profile instead turns on the separate automatic alerts described there.
2. Pick a **Stream type** (Spectator by default, Player POV or Commentary),
   then **Stream this match**. Start broadcasting in OBS or your usual
   software with Twitch set to Dota 2. Either action can come first. The
   match page links to its optional OBS overlays. The website never needs a
   stream key, a Dota client, an encoder or a video relay.
3. Once Twitch confirms the channel is live in Dota 2, anyone can find it on
   Home, Schedule, the match page and league TV (`/watch`). Each caster gets
   their own listing. An individual `#live` post includes both teams, the
   spoiler-tagged series score, streamer, stream type, match page, TV link and Twitch link.
   Scores follow the league's recorded results.
   A caster chooses the series manually. Twitch confirms the channel and
   category, but cannot verify which series appears on screen.
4. **Update type** corrects a listing in place, including its Discord post.
   **Switch to this match** on the schedule moves your listing and updates
   the existing post silently. The [permanent OBS overlay](pages-and-ui.md#permanent-source-for-casters)
   follows your choice. Switch the game in Dota yourself. **Stop sharing** removes the
   match listing. It leaves your Twitch broadcast running. Player listings
   and automatic Discord posts resume according to your account settings.
5. To receive notifications, link Discord under **My account** and turn on
   **Ping me when league players go live**, or take the role in Discord.

### Turning it on for a league

- Register a [Twitch application](https://dev.twitch.tv/console/apps) for each
  league and allow its exact HTTPS callback, either
  `https://us.ggd2l.com/api/auth/twitch/callback` or
  `https://eu.ggd2l.com/api/auth/twitch/callback`. Configure that deployment's
  `TWITCH_CLIENT_ID`, `TWITCH_CLIENT_SECRET` and a new
  `TWITCH_EVENTSUB_SECRET` (generate one per league with `openssl rand -hex 32`).
  Keep credentials in the regional server environment. The public signed
  event endpoint is `/api/twitch/eventsub`. Use the
  [shared release procedure](../RELEASING.md) for both sites.
- In each Discord server, create a dedicated `#live` channel with a webhook
  and an optional **Live Pings** role. Allow the webhook to mention that role.
  To let members opt in from the website, the league bot needs Manage Roles
  and a role above Live Pings. Save that server's webhook and role ID under
  **Admin → Discord & news → Live streams**. Leaving the webhook blank
  keeps match and player listings on the website only. Leaving the role blank disables
  pings. The admin test button sends a real message.
- Check with a consenting caster on match night. Verify one post, one
  optional role ping, the score and watch links, then a silent switch and
  removal. Check both leagues separately. No webhooks, settings or user
  links should cross between them.

### Live checks and announcements

- **Explicit selections.** A signed-in player can select one eligible
  series from one hour before the scheduled start until eight hours after
  it. The series must still be open in the active season and phase. A
  completion, forfeit or move outside that window ends the listing.
  The streamer's choice of perspective (`StreamChannel.matchKind`) describes
  only this selection. Editing it keeps the original selection time. The
  site lists only the three supported types and never infers one from the
  channel title. The type is part of both the public stream digest and the
  Discord message digest, so a change refreshes viewers and edits silently.
  A channel can reconnect within five minutes of going offline. Unconfirmed
  or stale listings stay off public pages. See `match-stream.ts`,
  `match-stream-service.ts` and `app/actions/match-stream.ts`.
- **Twitch events and the minute worker.** Signed EventSub notifications
  handle starts, category changes and stops. Selecting a match or enabling
  TV sharing without fresh confirmation triggers [Get Streams](https://dev.twitch.tv/docs/api/reference/#get-streams)
  to find an already-live broadcast. The minute worker checks up to 100
  channels per request, refreshes scores and clears expired choices. It
  checks selected matches and active or recently ended player broadcasts
  with TV sharing or configured Discord alerts. Five minutes after a
  confirmed end it stops checking an unselected channel. After five minutes
  without confirmation, live listings and alerts are withdrawn until Twitch
  confirms the broadcast again.
  `postDigest` suppresses edits when nothing changed. The browser's existing
  `/api/sync` heartbeat checks a digest of public listings and fixtures.
  Viewers never trigger Twitch API reads or Discord writes.
- **Connect Twitch proves the channel.** A typed channel name could announce
  anyone's stream as a league player's. The sign-in asks for no scopes
  (identity only), shows Twitch's consent screen every time (`force_verify`),
  binds the one-shot cookie to its state and the site user who started it
  (the Discord link's cookie format), keeps only the channel id, login and
  display name, and drops Twitch's token at once. One channel, one site
  account: another account's channel is refused ("taken"), and an admin can
  remove a channel that isn't theirs.
- **Every delivery is checked before it is read.** The route needs
  `TWITCH_EVENTSUB_SECRET` (404 without it), caps the body at 64 KB, checks
  `Twitch-Eventsub-Message-Signature` (HMAC-SHA256 over id, timestamp and raw
  body, constant-time) and refuses a timestamp outside Twitch's 10-minute
  window. It answers at once (Twitch retries anything slow) and runs the
  Twitch read and the Discord post after the response.
- **Individual posts use one post per broadcast.** A stream is one `LiveStream` row, unique on
  Twitch's stream id, so a redelivery finds its row. The post is claimed on
  `postClaimedAt` before it is sent; only the claim's winner sends. A failed
  send hands the claim back for the worker; a claim lost mid-send lapses
  after 2 minutes. A sender whose claim lapsed and was taken deletes its own
  duplicate. Each is pinned by a seam test.
- **Dota 2 only on TV.** Automatic Discord posts also default to Dota 2.
  An admin can allow any game in `#live` (`liveGames`). stream.online carries no category, so the route reads the
  channel (one Helix call); a category it couldn't read is unknown, never
  "not Dota", and the worker reads it again. A stream that moves into Dota 2
  later (channel.update) is posted then. Automatic posts stop after the first two hours of a broadcast. An
  explicit match selection can feature an older broadcast once verified.
- **A restart keeps the post.** A stream that starts within 30 minutes of the
  last one's end (a crash, a scene change), or before Twitch said the last
  one ended, takes over its post: the old row ends at the new start and hands
  its message over, the post is edited back to live, and nobody is pinged
  again. The move claims the message the transaction read.
- **Ping rarely, and only those who asked.** A post pings the Live Pings role
  at most once per streamer every 6 hours, through an `allowed_mentions` roles
  allowlist of that one role; edits never ping. The role must be
  self-assignable and is never one of the site's other roles. /me's toggle
  gives it on the OAuth-proven `discordId` (throttled like the inhouse ping);
  unlinking Discord, or linking a different account, takes it off with the
  inhouse ping.
- **Its own webhook, never a fallback.** Like the status card: a live post in
  the league feed would bury results. Posts from a replaced webhook can't be
  edited, so a stream live while the webhook moves keeps its "is live" post.
- **The worker keeps it honest** (`syncLiveStreamsFromWorker`, after the
  Discord roles): at most every 5 minutes and only once a channel is
  connected, it retries failed posts, re-reads unknown categories, closes a
  stream still open past 49 hours (Twitch ends broadcasts at 48), and watches
  channels Twitch isn't watching yet. Once a day it lists this league's
  subscriptions: those for channels nobody connects are deleted, and a
  channel missing a live one is subscribed again. Both leagues may share one
  Twitch app, so it only ever touches subscriptions whose callback is its own.
  No automation-gate wake of its own, like the roles.
- **Cost.** Webhook subscriptions cost 1 each against Twitch's 10,000, three
  per channel. Player and match sharing reuse these subscriptions and edit posts when the public
  contents change. Twitch delivers video directly to viewers.
- **Credentials stay on the box.** `TWITCH_CLIENT_ID`, `TWITCH_CLIENT_SECRET`
  and `TWITCH_EVENTSUB_SECRET`: all three or none
  (`validate-prod-env.mjs`), refused on staging (the env contract), and the
  `TWITCH_API_BASE` / `TWITCH_ID_BASE` test seams are refused in production.
  Without them /me shows no Streaming card and the admin section says what is
  missing. Twitch only delivers to a public https address, so local
  development relies on direct checks for matches and player streams.

## Ops alerts (outside the app)

Outages, failed backups and a full disk post to the admin channel through one
more webhook that the site never holds: each scheduler Worker's
`ALERT_DISCORD_WEBHOOK_URL` secret and the box's `/etc/ggd2l/alerts.env`.
The code is `ops/cloudflare-automation-worker/src/alerts.ts` (a league failing
3 passes in a row, counted in a Durable Object) and
`ops/selfhost/backup/discord-alert.mjs` (the box's heartbeat and its backup,
drill and config-archive units); when each posts is in the box runbook's
Alerts (`ops/selfhost/README.md`) and [DECISIONS](../DECISIONS.md#hosting).
Neither bundles app code, so each keeps copies of `normalizeDiscordWebhookUrl`
and `escapeDiscordText`, which `src/lib/ops-alerts-parity.test.ts` pins to the
originals and the two rule sets to each other. The area's rules hold there too:

- **Only production posts.** The Worker alerts only for its league's canonical
  route; the box only with `ALERT_DEPLOY_ENV=production`, its version of
  `discordMutationsAllowed`.
- **The webhook is a credential.** It lives only in Worker secrets and a
  root-only file read through `EnvironmentFile=`, never in argv, a log or a
  message; logs say `ALERT_POST_FAILED` or `Discord answered HTTP 503`.
- **Ping only the person who must act.** `allowed_mentions: { parse: [] }` on
  every post, plus `users: [ALERT_PING_USER_ID]` on failures when that one id
  is set; recoveries and hellos ping nobody.
- **Only fixed text reaches Discord.** A failed pass is named by its kind
  (`failureDetail`), a failed unit by the step token its script logged, and
  everything dynamic is escaped or held to a strict pattern (unit names in
  code spans).
- **Unknown is never bad.** A measurement the heartbeat couldn't take, or a
  league the box can't reach (the Worker's to report), changes no alert.

## Personal follow alerts

Following starts on the website. Each follow has a separate opt-in for
Discord DMs when the member has linked Discord and the league bot is enabled.
Team and player follows cover scheduled starts, verified live coverage,
final scores, player records and approved highlights. Channel follows cover
verified live league games on that Twitch account. An existing one-game
reminder takes precedence for the same start.

The worker rechecks the event, member, linked account and consent before
sending. Messages suppress mentions and link previews. Overlapping follows
share one delivery attempt per event. After an interruption the bot can
catch up on starts and live streams for 20 minutes, and other updates for
an hour. An ambiguous delivery failure is final to avoid sending twice.

Use **Following** to turn off all follow DMs or edit individual alerts.
Unlinking or replacing Discord clears prior DM consent. Neither disconnecting
nor muting all DMs clears the private website feed. Editing an individual
follow starts that follow's updates from the time of the edit.
