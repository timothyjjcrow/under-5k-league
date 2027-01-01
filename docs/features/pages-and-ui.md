# Pages, layout and the UI kit

How GGD2L's public pages are built: navigation, the home page per phase, the
player pool, the inhouse, admin and match page layouts, and the layout,
mobile, tap-target and accessibility rules every page follows. Main files:
`src/components/ui.tsx` (the kit), `src/lib/site-nav.ts`, `src/app/page.tsx`
plus `src/components/home/*`, `e2e-mid/helpers.ts` (layout probes),
`scripts/fixture-server.ts`.

## Navigation and info pages

- **Rosters list the captain first** (`rosterOrder`, `team-roster.ts`) on
  /teams, team pages, the champion moment, the season archive and the match
  preview: by price alone the $0 captain was listed last.
- **Every name is a link:** `<PlayerLink userId>` (`ui.tsx`) for players, a
  plain `Link` to `/teams/[id]` for teams.
- **Links never prefetch: import `Link` from `@/components/app-link`, never
  `next/link`** (`app-link.test.ts` fails on a direct import). Next prefetches
  each link that scrolls into view, and the root `loading.tsx` makes every
  dynamic page prefetchable: each visible link was a server render of the
  root layout, with its database reads, repeated on every navigation. On
  2026-10-11, on Vercel, one page view sent 15 to 27 of them, 114 of the US
  site's 125 page requests in an hour were prefetches, and the bursts started
  the cold instances behind most of a quiet day's CPU. On the box each one is
  a server render on the one vCPU both leagues share. A click now waits for
  the server's first streamed chunk (the loading skeleton). Pass
  `prefetch={null}` (Next's default) only for a link where an instant
  skeleton is worth a server render per view.
- **What if picks are shareable scenarios.** Schedule's What if works out
  every pick in the browser, so a pick asks the server for nothing; the
  address carries it (`/schedule?whatif=<team>&p=…&b=…`). `robots.txt` keeps
  crawlers off that address and off the old `/simulator` and `/rooting`
  queries, which only redirect now. `next.config.ts` still answers GPTBot and
  meta-externalagent requests for `/simulator` with `season`, `team`, `p` or
  `b` with an uncached 204.
- **`src/lib/site-nav.ts` is the one page list** behind the header, the More
  menu, the phone tab bar and the footer: one label, one group, one visibility
  rule per page. It is pure so client, server and tests share it. Never add a
  second list in a component.
- **More has two groups, Play and League** (2026-12-28; it was Explore, with
  four). Inhouse, Teams, Players and Stats are in the primary row and TV is
  always in the top bar, so none is repeated under More.
- **The header always links to TV.** On phones the short label keeps the
  full regional name for screen readers. Only the verified public listings
  from the shared heartbeat light up the red count and open the channel
  picker. A live match alone doesn't imply a broadcast. At laptop widths
  from 1024 to 1151 pixels, My Team moves to the account menu.
- **Merch is a list of shops, read from `LEAGUE_CONFIG.merch.shops`:** the
  Fourthwall shops that sell the league's own season, one per group in the US
  (Group A, Group B) and one for the whole of Europe.
  The desktop header shows one Merch button whose menu has a link per shop
  (the row has no room for a link each at 1024px); the phone menu ends with
  one full-width link per shop and the footer lists them too
  (`MerchShopLinks` in `merch-link.tsx`). Every shop link opens a new tab.
  Add or change a shop only in `league-config.ts`, and count links in a test
  from `LEAGUE_CONFIG.merch.shops`, never as "two".
- **Offer a page only once it has something to show** (each `NAV_PAGES`
  entry's `visible`); hidden pages stay reachable by URL. Schedule and Pick'em
  wait for the COMPLETED auction (`afterAuction` reads the auction, not just
  the phase); the draft room shows from `DRAFT_ROOM_LEAD_HOURS` before draft
  night; stats pages wait for an imported game (Leaders and Hero meta also for
  REGULAR_SEASON: `seasonStatsListed`, which Home and the stats tab bar use
  too); the Hall of Fame waits for `hasOfficialChampion` (via
  `getPublicLeagueContent`), so no link opens onto an empty page. Highlights
  waits for an approved clip the same way (`hasClips`; a review reaches the
  menu within the snapshot's 60 seconds). "Season
  recap" resolves to the finished season's own `/seasons/<id>`.
- **Inhouse holds a phone tab in every phase** (`phoneDock`): the bar is Home,
  the draft room or Schedule once there is one, Inhouse, then the viewer's
  team, Join or Players, then More. It sat in the sheet from the draft to
  the final, when the queue needs players most.
- **`isActive` (`site-header.tsx`) stops "Teams" and "My Team" both
  highlighting** on your own team page.
- **There is one team entry, My Team** (2026-12-28). For anyone on a roster,
  captain or player, it opens `/my-team` while the season is on
  (`myTeamOpen`) and the public team page once it is over. The layout reads
  what it needs from the roster row it already loads: no extra query.
  `/captains` redirects there. See [My Team](#my-team-my-team).
- **The signed-in player's own pages share one bar** (`AccountTabs` and
  `AccountHeader`, `src/components/account-tabs.tsx`): Signup & account
  (`/me`, "Settings" in the menus), Availability, Following, Alerts and My
  coach. The tabs come first,
  then the page's title. Someone who can still join the season sees the
  signup form at once: the bar is one row on a phone.
- **`PageTabs` (`page-tabs.tsx`) is the one bar for pages that belong
  together** (Stats, a player's pages, the account pages, TV, How it works
  and Rules, inhouse history). Each tab is a page with its own address. For
  views inside one page or card use `ViewTabs`: with `page` its open view sits
  in the address as a hash, a link to any section inside a closed view opens
  that view first, and Back returns to it. A bar whose longest word needs more
  than an equal share passes `fit`.
- **The menus have one Stats entry** ("Stats", `/leaders`), one "Side games"
  (Pick'em and Fantasy share a page top, `side-games-bar.tsx`), one "How it
  works & rules" and one "Seasons & champions"; the pages behind them are tabs.
  Entries with `only: "search"` keep every page in league search by its own
  name, and `menuEntryPaths` lights the menu entry for each page behind it.
- **Teams and Players link the practice auction only until the auction is
  over** (`practiceTime`); How it works and league search always do.
- **The footer's page links show from `lg`:** a phone has the same pages in
  its bar and More.
- **The account menu has Settings (`/me`), My profile
  (`/players/<id>`), Following (`/me/following`) and, where the league has a
  Twitch app, Stream a match.** My profile opens the
  public page captains scout. The layout passes the header
  display fields only (`id`, `name`, `avatar`, `role`), never the whole
  session user.
- **Page stats come from pure, tested helpers:** `summarizePlayerGames`
  (`player-stats.ts`, from each `Game`'s player JSON) for profiles,
  `recentForm`/`headToHead` (`team-matches.ts`) for team pages.
- **`/leaders` opens on one ranking of every player**
  (`leaders-explorer.tsx` over `leader-table.ts`): impact, KDA, kills and
  assists per game with `PER_GAME_MIN_GAMES`, kill involvement, sustain, GPM,
  net worth, most games, report card. No wins or win-rate ranking (they rank
  the team's record). Layout: [Stats pages](#stats-pages-leaders-meta-records-hall-of-fame-seasonsid).
- **Every page top is one strip** (`<LandscapeHeader scene>`, 2026-12-28): the
  page's name, one line under it and the page's own buttons, over the art.
  `tall` gives it more room (Players, How it works, Hall of Fame). Home for a
  visitor, a champion's page, sign-in, a profile and the live draft room set
  theirs themselves; the draft's is thin while a player is up for bids.
- **Every page opens on a carved landscape** (`<Carving place>`,
  `src/components/carving/`, 2026-12-29): wood from the league logo with opal
  set in it, lit by a flame. `carvings.ts` has one entry per place, and its
  comments say which pages each is for; the files are in `/brand/carved`.
  Sign-in shows the carving of the page it was opened from, and Season Wrapped
  uses the stills. The inhouse queue has ten standing stones round an opal
  pool; its history and its sign-in have the lake. They replaced the painted
  lake on 2026-12-30.
  - **The art stands beside the words, not under them** (2026-12-30). From
    `md` it runs from just inside the page's columns to the window's edge
    (`--carving-reach`), fading towards the text; on a phone it stands above
    the title. The page's words lie on the plain page.
  - **The server sends a lit still; the movement is extra.** `firelight.ts`
    (WebGL) loads when the page is idle, draws over the still at 30 frames a
    second, and stops off screen and in a hidden tab. Reduced motion, data
    saver, a slow connection, no graphics card or a device that can't keep up
    (`createPacer`) all keep the still, so nothing may depend on the canvas.
  - **It lies at `z-index: -1` in the page's own layer** and fades out under
    the first cards. No wrapper between it and the page may start a stacking
    context or paint a background, and the band clips its sides only.
    `--carving-height` and `--carving-fade` set where it ends: it must be gone
    by the first see-through card.
  - **Each page has a few passing effects, never all of them** (`air` in
    `carvings.ts`, timed in `weather.ts`). Home: a gentle sun by day, mist that
    clears as it climbs, pearl stars and fireflies by moonlight. Schedule:
    far-off lightning and stars. Match: fireflies on the living side, a gust
    of leaves across the river. Team: mist. Players: stars and a gust of snow.
    Teams: mist and fireflies. Draft: thin mist. History: stars and snow.
    Pick'em and fantasy: stars and blown sand. Profile: fireflies and a gust
    of leaves. Heroes: lightning. Guide: mist and fireflies. Most also follow
    the reader's mouse or scroll. Tim
    picked these; he turned down a torch on the pointer, light from a tap, a
    run of light down the river and opal that wakes on opening. The sun and
    the lightning must stay soft (`carving.test.ts` caps how fast any of it
    changes), and mist must lie in flat sheets, never curl into rings.
  - **Words that reach onto the wood carry a shadow in the shape of their own
    letters** (`.shade`), never a dark patch over the picture. Controls and
    cards on it are solid: the queue's blocks and the inhouse tabs are dark
    enough to read with the art moving behind them. Check 4.5:1 with the art
    moving, at phone and desktop widths. A team's wash goes under that shade (`-z-1`; `team-tint.test.ts`).
  - **No people or faces in a carving,** nothing that strobes, and the same
    warm woods as the logo: Tim turned down every round that broke one of
    these.
  - Home alone has a moonlit night, on the sun and moon button (`sky.ts`).
- **A link or button is as wide as its words** (2026-12-30). Never stretch one
  across the page or stack full-width ones: put them in a wrapping row
  (`flex flex-wrap gap-2`, `buttonClasses(…, "sm")`). A phone's one main
  action, such as joining the queue or accepting a match, may fill its card.
- **`/how-it-works` is the one-screen explainer** (`/features` redirects
  there); its rules are pure in `src/lib/how-it-works.ts` (tested). It prints
  the night through `seasonMatchNightLabel` (`match-night.ts`), never a
  built-in default, so it agrees with /me, Schedule and the admin hint; while
  a match-night poll is deciding it (`pollDecidesMatchNight`), "Match night:
  being decided in a player poll" and a link to the poll on Home, as Home
  and /me say ([match-night-poll](match-night-poll.md)).
  `resultsCopy(hasLeagueTicket)` lets only a ticketed season say results
  arrive by themselves; the ticketless copy reuses `NO_TICKET_RESULT_LEAD`
  (`match-hosting.ts`), the match page's wording. Its one button
  (`howItWorksAction`) reuses the header's join label and Home's "Register as
  a standin" (`standinSignupOpen`), so the three pages name one action one way.
  Its Questions card links to `/rules`.

### The rules page (`/rules`)

- **The rulebook is built, not written.** `leagueRules`
  (`src/lib/league-rules.ts`, pure, tested beside it) builds every section
  from the code's constants, the season's settings and `LEAGUE_CONFIG`; the
  page (`src/app/rules/page.tsx`, `force-dynamic`) only loads the season and
  renders one card per section. A source guard in `league-rules.test.ts`
  fails on any digit in the page's shown text, any number literal but
  `headingLevel`, and any import outside its short list, so a rule number can
  reach the page only through the builder.
- **The reschedule rules describe the ready check** (up to
  `MAX_RESCHEDULE_OPTIONS` times, everyone answers, it moves itself, either
  captain can lock a time the other said yes to, answers become check-ins;
  an admin move clears check-ins). The page kept the old propose /
  accept-or-decline flow after #27 because no test pinned it; one does now.
  It quotes the four-hour clash and the tiebreaker-week deadline, never the
  typo guards on a proposal (an hour past, 180 days ahead): those catch a
  mistyped date, and quoted as rules they read as if a league ran half a
  year. The refusal toast still says "check the year".
- **Which season:** the active one, else the latest (worded as how the league
  played it, and that the next season starts with the same settings); with no
  season at all, `carriedSeasonSettings(null)` under a "First-season defaults"
  badge. The night comes from `announcedMatchNight`, so Europe without one
  says it is to be announced, and while a match-night poll is deciding it
  (`pollDecidesMatchNight`, the `matchNightPoll` input) the section says
  "Match night: being decided in a player poll", Home's words; the poll
  service is on the page's import list for that one read. The team count
  ("the top N make the playoffs") and the league-ticket sentences need an
  active season. Only the current tiebreaker format is described
  (`TIEBREAKER_SUMMARY`, `TIEBREAKER_RULES`).
- **Every sentence is derived or left out.** Points come from probing
  `computeStandings`, the season format and who makes the playoffs from
  the format the season plays (`rulesSeasonFormat` over `resolveSeasonFormat`;
  `formatSteps`, `playoffSteps`, `describeSeasonFormat`), the
  bracket size from `playoffBracketSize`, round one from
  `playoffFirstRound` (crossed between groups in a group season), the withdrawal forfeit score from
  `withdrawalForfeitScore` (which the withdraw action uses too), the import
  window from `league-result-window.ts`, the reschedule limits from
  `schedule.ts`, the standin clash window and MMR allowance from the standin
  constants and
  the draft clocks from `DEFAULTS`. Sentences that only hold while a function
  decides them (`teamWithdrawalLockedReason`, `matchResultsOpen`) drop out
  when it changes. The literal copy (the tiebreak order, the draw refusals,
  standin and draft wording) is pinned by the "claims hold in the code" tests
  in the same file: change the behaviour and they go red.
- **Copy rules hold here too:** the soft MMR limit never blocks, signups are
  uncapped (`minTeams` is a target), the league id stays on the match page,
  and the page ends with exactly `RULES_CLOSING`, "Admins rule on anything
  not written here."
- **Links:** the League group of `site-nav.ts` (never the footer, which is
  capped), `/how-it-works`, and both How to host lines (`report-result.tsx`,
  `league-lobby-checklist.tsx`) to `/rules#hosting`, each source-guarded.
- **A phone lists the sections folded to their titles** (`FinderSection`,
  `list-finder.tsx`); a tap, a link to the anchor or any search opens them,
  and from `lg` every section is open. All the text is always in the page:
  only CSS hides it. The fold list is the phone's index, beside the sticky
  search and its Topics menu.
  `e2e/rules.spec.ts` checks the sections, the jump links and no overflow at
  320, 390 and 768px.
- **In-game conduct** comes first at `/rules#in-game-conduct` in both leagues. Admins
  enforce the policy on in-game toxicity, including all-chat insults, taunts
  and BM pauses (pausing to mock another player). They choose a warning or
  an immediate ban, even on a first offense.
- **Admin-ruled rules are written policy, not code.** Tim approved them on
  2026-10-25, adapted from the RD2L rulebook with its penalty ladders
  dropped: Being on time (`#match-day`: lateness forfeits, the forfeit-claim
  screenshot, the gap between games), Pauses and remakes (`#pauses`),
  Accounts and fair play (`#fair-play`) and Conduct and commitment
  (`#conduct`). Their numbers are `WRITTEN_RULES` in `league-rules.ts`,
  pinned by a test; nothing on the site enforces them, and an admin records
  any forfeit they lead to. A double no-show is "an admin rules on the
  series".
- **Rules nothing encodes yet, so the page doesn't state them** (Tim's to
  write; until then the closing line covers them): double-forfeit scoring
  (a 0–0 ruling counts as a draw, so both teams get a draw's points); a cap
  on standins per match or season (Tim chose none on 2026-10-25); side and
  first-pick choice; hero or patch bans; smurfing, disputes and appeals; a
  roster lock
  (admin signings stay open through the playoffs); reschedule notice and how
  many reschedules a team gets; prizes, lobby passwords and spectators; and
  the away captain as backup host, which only the ticketed checklist says.

## Link previews (Discord, X, Slack)

- **Preview text comes from `link-preview.ts`** (pure, tested), loaded by
  `link-preview-metadata.ts`; a result reads the same everywhere through
  `seriesResultText`.
- **The match, team, player and season pages draw their own picture,** and
  /inhouse draws the planned inhouse night's (`OgInhouseNightCard`, the
  league's picture with no night; its preview text follows the night too, so
  the night's invite link unfurls as the night): an
  `opengraph-image.tsx` and a `twitter-image.tsx` beside each page, one line
  each over `src/components/og-share-images.tsx`. The layouts are
  `src/components/og-card.tsx` (Satori: an element with more than one child
  needs `display: flex`, colours are plain hex); the facts come from
  `link-preview-images.ts` over the rules the pages use (standings, seeds,
  `playoffStatusChip`, `resolveChampionPresentation`, the season's crest hues).
  A kickoff is on the league's clock with its zone named: a picture can't
  adapt to the viewer. The running season's address opens Schedule, so
  Schedule's preview names that season's picture (`seasonPageMetadata`).
- **A player's picture is their profile's season card** (`OgPlayerCard`, from
  `playerCardFacts` through `playerPictureText`; rules in
  `players-and-registration.md`): the season line as its kicker, avatar, name,
  that season's team, then chips: one title and "+N more titles", the medal
  drawn from `public/ranks` (`loadRankMedal`), the grade, heroes and honors.
  No MMR: a picture travels without its date. `fitPictureFacts` drops chips
  from the end (honors, then pub heroes, league heroes, the grade) until they
  fit the frame beside a long name. The link's text keeps its own highlights
  (`loadPlayerPreviewFacts`).
- **Write no emoji or "×" in a picture:** next/og downloads any glyph its
  bundled fonts lack while it draws (Twemoji for an emoji).
  `share-image-guards.test.ts` checks the picture files and the card rules
  they borrow words from.
- **The queue's invite link (`/inhouse?join=1`) unfurls with the queue's
  picture,** drawn in `src/app/inhouse/queue/` (no page there) by
  `OgInhouseQueueCard`: N/10 in the queue, the first ten players' avatars
  in their slots (initials without one), the names, "Game live" while one
  is, and "As of" the time it was drawn on the league's clock, since a chat
  keeps a preview long after the queue moves. /inhouse's metadata names it
  for `?join=1` (`shareMetadata`'s `image`), which is what makes Next skip
  /inhouse's own picture. Its address carries the counts
  (`inhouseQueuePicturePath`, `?v=4-1`), so a new count is a new address
  for Discord's image cache; the route ignores the query and draws what it
  reads, kept five minutes under `/inhouse/queue`.
- **Leave the images out of those pages' metadata**
  (`shareMetadata(..., { pageImage: true })`): Next uses a folder's image files
  only where the page's metadata names no images at all, so the failure is
  silent. Every other page, and an account that only signed in, keeps the
  league's picture. `e2e-mid/boards.spec.ts` checks the rendered tags.
- **Draw per request and cache five minutes** (`force-dynamic`,
  `OG_CACHE_CONTROL`): a match's picture follows it from the kickoff to the
  live score to the result. `share-image-guards.test.ts` pins every route.
- **On the box, each process keeps a drawn picture five minutes**
  (`OG_CACHE_TTL_MS`, `src/lib/picture-cache.ts`, used by
  `og-share-images.tsx`). A drawing costs about a second of the one vCPU
  both leagues and Postgres share (measured 0.8 to 1.9 s), and Cloudflare
  caches no dynamic route ([DECISIONS](../DECISIONS.md#hosting)), so a
  burst of unfurls or a crawler would draw the same picture again and again.
  The key is the page's address with no query, so a page's
  `opengraph-image` and `twitter-image` share one entry; concurrent misses
  share one draw; it holds at most 100 pictures and 16 MB, dropping the
  least recently served; only a drawn PNG is kept (never a 404, the league's
  fallback, or a failed read or draw); and a kept picture is sent with an
  `Age` header, so a browser counts the box's time against the same five
  minutes. It lives on `globalThis`, so every route's bundle shares it, and
  only in production: in development every request draws, so a layout edit
  shows at once. Per process on purpose, outside Rule P
  ([concurrency-and-testing](concurrency-and-testing.md#per-instance-caches-the-inhouse-room-snapshot)):
  a preview up to five minutes stale is what the CDN served on Vercel, and
  the two processes of a release's overlap each draw their own.
- **The server fetches a crest or avatar only through `fetchOgImage`:** HTTPS
  on Imgur or Steam's avatar hosts (`ogImageUrlAllowed`), no redirects, a
  2.5-second timeout, a 1.5 MB cap and PNG or JPEG bytes. A logo uploaded
  through the team form (`/team-logos/…`) is read from the database instead,
  PNG only. Anything else draws the team's initials on its hue. A picture that fails to draw redirects to
  the league's own image; a missing page's picture is a 404.
- **The font is Oswald** (SIL Open Font License, `src/lib/og-fonts/`), read
  at request time; without it next/og falls back to its built-in font, so
  `share-image-guards.test.ts` checks the paths `og-assets.ts` reads exist
  (the fonts, the league emblems and the medal files). Spell each path as a
  literal `join(process.cwd(), ...)`: that is what the build's file tracing
  bundles and what the guard reads.
  Keep files like these under `src/`: the release classifier
  (`scripts/classify-release.mjs`) treats a new top-level folder, or a
  `public/` file that isn't an image, video or web font, as an unknown path,
  which turns a routine release into a maintenance one.
- **Match, team and player pages carry a Share control** on the back link's
  row, so it costs no height (`share-button.tsx` over `share-link.ts`). A
  phone opens its share sheet; a mouse copies the link, since a desktop sheet
  rarely offers Discord. It shares the page's own address on the viewer's
  host, with no query or hash, and closing the sheet is not an error. Only a
  copy the clipboard accepted says "Link copied".

## Static files and icons

Next serves `public/` with `Cache-Control: public, max-age=0`, so without a
rule here every page view asks the box, through the tunnel, whether each
image has changed. The rules are in `next.config.ts`, and
`src/lib/next-config.test.ts` matches paths with Next's own route builder.

- **The league's artwork keeps a day, then serves stale for a week**
  (`DAILY_CACHE`: `public, max-age=86400, stale-while-revalidate=604800`):
  `/brand/*`, the full-size medals (`/ranks/<file>`), and the US's files at
  the root (`/icon.svg`, `/apple-icon.png`, `/opengraph-image.png`,
  `/twitter-image.png`). The header logo is on every page, and its
  revalidations were the most requested path after `/api/sync`. The names
  are not versioned, so never `immutable`: an edited file shows within
  about a day (Cloudflare's default caching of image files may keep it at
  the edge that long too). **To show a changed file at once, give it a new
  name** and update its references (`LEAGUE_CONFIG.branding`), so no release
  has to purge anything. The test checks every file `LEAGUE_CONFIG.branding`
  names in both leagues, and that no page or API route gets the header.
- **`/hero-loop.mp4` and the 72px medals (`/ranks/72/*`) keep a year,
  immutable** (`LONG_CACHE`): they never change, and a changed clip gets a
  new name. `/ranks/:file` matches one segment only, so it never overrides
  the 72px copies.
- **`/favicon.ico` and `/apple-touch-icon.png` (and `-precomposed`)
  redirect (307) to the league's own icons** (`leagueIconRedirects`): the
  tab icon the layout links first (`LEAGUE_CONFIG.branding.icons[0]`: the US
  `/icon.svg`, Europe's 32px PNG) and the home-screen icon
  (`branding.appleIcon`). Browsers, unfurlers and crawlers ask for these
  without reading the page's links, and with no file there each rendered
  the whole not-found page through the layout (about 50 KB and a season
  read). The region is read at build time the way `LEAGUE_CONFIG` reads it,
  and the test pins both leagues' targets to `LEAGUE_CONFIG`. Temporary, so
  a renamed icon never leaves a browser holding a dead redirect. Never add a
  `public/favicon.ico` (one `public/` serves both leagues) or an
  `app/favicon.ico`.

## The shared UI kit

- **Change the kit additively.** `Card`, `CardHeader`, `Stat`, `EmptyState`,
  `PageTitle` and `SectionTitle` have many call sites, so a new capability is an
  optional prop whose default renders exactly what shipped. Current options:
  `Card tone` (`feature` is the ONE card a viewer should act on; if two are
  `feature`, neither is; `quiet` recedes); `Stat size="md"` (text-xl, for a
  narrow column where text-3xl wraps a W-L-D record; never an inline
  override); `EmptyState compact` (a routinely empty section that is not the
  point of the page; two full dashed boxes make a full page look broken);
  `EmptyState inline` (one left-aligned line, about 56px, for an empty list
  inside a card whose header already names it; wins over `compact`);
  `CheckinBanner variant` (`strip` on `/schedule` and the match page, `panel`
  one row, the match on the left and two buttons of ordinary size on the
  right, with the buttons under it in a container narrower than 34rem);
  `StatStrip`/`StatCell` (the one-line summary band under a page title;
  `spread` gives a strip that spans the page even columns, or its figures
  huddle at the left of an empty bar); `PageTitle compact` with `nav` (one short row:
  the title, a `SectionNav bare` from md and the action on the title's rule,
  no subtitle, no margin; /inhouse, whose first screen is the queue), plus
  `slim` (below sm a 20px title in a 32px row, for /inhouse's phone first
  screen; sm and up unchanged); `RoleBadges pillClassName` (a 16px pill in a
  phone's "Who's playing" row, 14px in its queue slot rows). One deliberate exception: `TeamCrest`'s initials
  wear `crestInk` by default, not behind a prop, because an opt-in would leave
  white initials at about 2:1 on every yellow crest that didn't pass it. A
  contrast fix belongs at every call site.
- **Who plays whom is `Matchup`** (`src/components/matchup.tsx`): home on the
  left, away on the right, and the score or "vs" on the page's centre line,
  so the eye reads one column down any list. `card` is a crest over each name
  (/schedule's cards, TV), `compact` the same at 40px (Home's rows), `line`
  one row with the crests beside the score (finished rounds, the week wrap,
  tonight's finals). `SeriesScore` prints the winner's figure in gold and
  dims the loser's; `matchupResult` names the winner. Pass `result` only when
  the viewer may see the score: with scores hidden it stays null, or the
  dimmed crest gives the winner away.
- **Fill the row or shrink the box; never cram the left of a wide one.** A
  card across the page puts its words left and its controls right, a list of
  short things is tiles (`auto-fit`), and an ordinary button never spans the
  page (`w-full` is for phones and narrow columns).
- **The page's glow is drawn once** (`no-repeat` on `body` in `globals.css`).
  `body` is one screen tall to the browser, so a repeating gradient drew its
  cut-off edge as a faint line across every screen further down
  (`matchup.test.ts`).
- **The display face (`font-display`) is self-hosted Oswald**
  (`src/app/fonts/oswald.ts`, the files beside it; the licence is the link
  pictures' `src/lib/og-fonts/OFL.txt`, since the release classifier reads a
  second copy as a copied file and demands a maintenance release). Never
  import `next/font/google`: it downloads while compiling, and Turbopack's dev
  server failed to start in CI whenever Google answered with query-string
  font URLs. The five files are what Google serves for weights 500 to 700,
  one family per subset with Google's unicode range, so a browser fetches
  latin-ext or Cyrillic only for a name that uses it. `--font-oswald`
  (`globals.css`) chains them with latin LAST: latin alone is preloaded and
  carries the resized-Arial fallback, which would catch any script listed
  after it. `src/app/fonts/oswald.test.ts` pins the chain and the files.
- **One arrow says "this opens".** A plain `<summary>` gets it from
  `globals.css`, after its words; a `list-none` summary that lays out its own
  row draws `FoldChevron` (`ui.tsx`) and passes its group's `rotate-180`.
  Never type a ▾ or ▸, and never leave the browser's triangle. In a row, the
  words go in one `flex-1 min-w-0` span so the arrow can't wrap below them.
- **Section titles carry no amber bar** (`SectionTitle`, `CardHeader
  prominent`): beside every heading it marked nothing. Amber is for what
  needs attention or is chosen.
- **`EmptyState` is tighter on a phone,** where a nearly empty page is
  mostly its box.
- **Tokens:** `--color-surface-3` is an OPAQUE elevation step (translucent
  lets scrolled rows show through a table header); `--color-line-soft` is a
  rule inside a dense list (`--color-line` boxes every row).
- **Keep the global link reset inside `@layer base`.** An unlayered
  `a { color: inherit }` outranks every Tailwind utility, so every colour class
  on a link was ignored (near-white on the gold accent buttons).
  `src/app/link-color-layer.test.ts` fails on a bare `a` colour rule outside a
  layer. Blue means clickable: don't colour plain text `text-info`.
- **Use only colour tokens `globals.css` defines.** Tailwind v4 emits nothing
  for an undefined one, so `text-warning` rendered plain text with no error.
  Warnings and attention use `accent` (amber: the passed-date chip, the tied
  chip, "No reply", the rooms' delayed status line).
  `src/components/color-token-guards.test.ts` fails on a token-shaped colour
  class (`warning`, `surface-1`, `info-strong`) that `globals.css` lacks.
- **Small tinted text uses the soft tokens.** Red text on a red tint is
  `text-danger-soft` (plain danger there is about 4.3:1, under AA);
  `tint-contrast-guards.test.ts` fails on `bg-danger/5..20` with plain
  `text-danger` in one class string. Blue text on a blue badge is
  `text-info-soft`. A tint laid over a surface colour goes in a flat gradient
  (`bg-linear-to-b from-danger/[0.04] to-danger/[0.04]` on the live schedule
  card): `cn` is twMerge, which keeps only the last `bg-*` colour and so
  dropped the card's `bg-surface`.
- **`CardHeader` wraps instead of crushing:** `flex-wrap` + `basis-48` on the
  title keeps a link action inline and drops a whole form to its own line.
  Title and subtitle clamp (`min-w-0`, `[overflow-wrap:anywhere]`), so free
  text is safe there. A sentence-long subtitle beside a button or badge takes
  `subtitleBelow`: on a phone it gets its own full-width line, where it was
  squeezed into half the card and ran to seven lines.
- **One `<h1>` per page; page sections are `<h2>`.** On Home the season name
  is the h1 and dashboard cards pass `headingLevel={2}` (nested cards default to
  h3), or heading navigation skips what the page is for.

## Team colours

- **A team's colour is its crest hue, never a stored colour.**
  `seasonTeamHues` spaces each season's teams round the wheel, and the root
  layout publishes each team's `--team-hue` and crest ink `--team-ink`
  (`teamHueStyleSheet`, a 60-second snapshot). A team the stylesheet doesn't
  know yet falls back to its hash hue (`teamHueVar`, `teamInkVar`).
- **Every element painted with a hue carries its own `data-team-hue`,** naming
  the team its style reads. Custom properties reach an element only through
  that attribute or inheritance, so without it an element shows the fallback,
  or another team's hue inherited from an ancestor. `team-crest.test.ts`
  parses every file under `src/` and fails on a hue read outside an element's
  props, or on an element whose `data-team-hue` names another team. Build a new
  paint with `src/lib/team-tint.ts`: its helpers return the attribute with the
  style.
- **A wash (`teamTint`) is an empty `pointer-events-none absolute` layer**
  inside a `relative overflow-hidden` host: the team page header, each half of
  the scoreboard (fading out before the score) and the player season card. It
  is a layer of its own so the host keeps its gradient, and empty so its hue
  can't reach a nested crest of another team. `TEAM_TINT_ALPHA` (the crest's
  middle colour at 7%) keeps text, muted text, links and every Badge tone at
  4.5:1 on every hue over the page, a card surface and the hero banners'
  lightest corner (`team-tint.test.ts`). On `surface-2` the success and danger
  Badges have no headroom left, so the same test reads each wash's host and
  refuses any other background. On a carving (a match, a team) the wash lies
  on the wood instead, at `-z-1`, under the dark shade the words bring.
- **A stripe (`teamStripe`) marks a box that belongs to one team:** the
  Matchup and Scouting side boxes, and a box-score side when the game recorded
  which team played it (`radiantTeamId`/`direTeamId`; an unknown side stays
  plain Radiant or Dire, and keeps its win tint and the net-worth bar). It is
  decorative: the team's name in the box says whose it is. It is an inset
  shadow, so it sits inside the border and moves nothing.
- **A generated crest's initials wear `crestInk(hue)`:** white, or the page's
  near-black on the yellows through the cyans, where white fell to about 2:1.
  The worst hue is now 3.8:1. The link pictures' `OgCrest` uses the same rule.
- **Not built:** nudging two near-identical neighbouring hues apart, a
  captain-chosen colour, and a colour taken from the logo (each needs new
  data or an image decoder).

## Grids and bands

- **A fixed two-column split sizes its row to the TALLER column,** leaving a
  hole under the shorter one that looks fine in review. Use one of:
- **Known card count: an explicit grid, and never a short card beside a tall
  one.** Where a short card must sit by a taller one (the COMPLETE view), use
  `items-start` so it does not stretch.
- **A page column plus a rail** (Home from `xl`:
  `xl:grid-cols-[minmax(0,1fr)_21rem]`) is two STACKS, not two cards: each
  column is a `space-y-*` list, the grid is `items-start`, and a block that
  must follow the first column on desktop but the rail on a phone uses
  `xl:grid-rows-[auto_1fr]` with the rail `xl:row-span-2`, so a tall rail's
  extra height lands under the last block instead of between two.
- **Let a list card size its own columns with a container query** (`@container`
  on the card, `@xl:grid-cols-2` on the list) when the same card sits in a
  21rem rail and a full-width band: one column in the rail, two when wide.
- **Unknown card count: auto-fit,**
  `grid gap-6 [grid-template-columns:repeat(auto-fit,minmax(min(16rem,100%),1fr))]`.
  Empty tracks collapse, so no conditional spans. Use it for odd or varying
  counts (This week, since a bye makes the count odd). Add `items-start` when
  heights differ.
- **Never add `grid-cols-1` to an auto-fit grid.** It sets the same property
  and wins, collapsing the band to one column at every width. The
  `min(16rem,100%)` already keeps the track inside the container.
- **Give every ORDINARY responsive grid a base column**
  (`grid grid-cols-1 gap-4 sm:grid-cols-2`). Otherwise the implicit `auto`
  track sizes to max-content and one long row scrolls the page sideways. Grid
  items need `min-w-0` for the same reason. Keep every page at zero horizontal
  overflow at 390px; wide pages carry an `expectNoHorizontalOverflow` e2e.

## Mobile rules

- **Put table column widths on `<col>`, not cells.** The standings table
  (`StandingsTableView`, `src/components/standings-table.tsx`) is
  `table-fixed` with a responsive `<colgroup>`. Long team names wrap inside
  the space left by the numeric columns. Fixed layout
  still gives a `hidden @xl:table-cell` column a share of leftover width, so
  hidden columns get `w-0 @xl:w-*` cols.
- **The standings table breaks on its OWN width** (an `@container` wrapper),
  not the viewport's: the same table fills a phone, Home's main column and
  half of `/schedule`'s full-width card. From `@md` (28rem) the movement
  arrow sits beside the rank. Desktop column widths start at `@lg` (32rem)
  and Last 5 appears at `@xl` (36rem). Playoff status and streaks sit
  beneath each team name at every width.
- **Every flex level between a container and a `truncate` span needs
  `min-w-0`,** and so do flex-wrap chips, or a long name widens the page.
- **`CheckinBanner`'s strip text has `min-w-[14rem]`** so RSVP buttons wrap
  below the copy instead of crushing it.
- **Put `overflow-hidden` on the card around an `overflow-x-auto` scroller**
  (`SeasonGrid`, every card wrapping `<Bracket>`, whose root scrolls a
  `min-w-max` row). Chrome otherwise pushes the inner width into the page.
- **The header is `h-16` (64px); move every offset under it together:** the
  compact clock bars' `top-16` (`draft-room.tsx`,
  `src/components/inhouse/*-view.tsx`), `useBannerOffscreen`'s
  `rootMargin: "-64px ..."` (`room-clock.tsx`), the `lg:top-16` sticky
  `SectionNav`/`AdminJump`, and anchor `scroll-mt-*` values (the draft pool's
  `scroll-mt-32` is header plus clock bar). A resize once clipped the clock bar.
  It was 80px until the 2026-09 overhaul, which gave the height back to
  content on every page.
  Section bars pin only from `lg` up: on a phone, header plus tab bar plus
  chips took a quarter of the screen.
- **The draft room puts the player pool FIRST in the DOM** for captains on a
  phone; grid placement (`lg:col-start-*`, `lg:row-start-*`) fixes desktop:
  the lot and the teams on the left, Recent sales above the sticky pool on
  the right, both from the top
  ([draft](draft.md#the-draft-room-client)).
  Keep the `#player-pool` anchor and `NominateBar`'s link to it. Each
  Available row is one control (the pick or the scouting toggle) plus its ↗
  profile link, and a row's scouting card opens inline under it, never in a
  modal.

## Tap targets

- **Meet WCAG 2.5.8 (24px) by sizing the PRIMITIVES.** A bare text link is
  only its line-height (20px at `text-sm`). Use `TAP_SAFE` (`py-1 -my-1`: the
  padding grows the hit box, the negative margin gives the space back, nothing
  moves) and `textLink()`, `buttonClasses`' sibling for inline links, which
  also adds the focus ring. Never hand-roll `text-info hover:underline`.
  Put the arrow in `<LinkArrow />` on the same source line as the words. A
  flex link swallows the space before it, so `globals.css` gives a
  `[data-link-arrow]` in a flex row without a `gap-*` its own margin.
- **`TAP_SAFE` is a pair that twMerge can split:** a caller's own `py-*` drops
  `py-1` but keeps `-my-1`, so the element reserves 8px less than it paints and
  wrapped rows overlap. A caller setting vertical padding also passes `my-0`
  and must clear 24px itself.
- **A Dota name can be one character.** `PlayerLink` carries `min-w-6`;
  callers that truncate pass `min-w-6`, never `min-w-0` (twMerge lets the
  caller's class replace the floor; `player-link-guards.test.ts`).
- **An ambiguous target is worse than a small one:** overlapping hit boxes
  send the tap wherever paint order decides. `TAP_SAFE` stays at 4px a side,
  and rows whose links carry it need at least 8px between them (the pool's
  meta line is `mt-2`, `gap-y-2`).
- **Don't chase 44px on dense links by shrinking gaps;** a uniform bump
  overlaps neighbours. 44px is free only for standalone controls:
  `buttonClasses` is mobile-first (`h-11 sm:h-10` md, `h-10 sm:h-8` sm) and the
  pool's filter row is `h-11 sm:h-9`.
- **`expectTapTargets` applies the spec's exceptions** (run on the dense
  pages in `e2e-mid/boards.spec.ts`): text inside a run of prose, and a target
  with no neighbour within 24px. It does NOT exempt a row's sole control, and
  has no length exemption: if an exemption is what makes a guard pass, the
  exemption is the bug. `expectNoOverlappingTargets` checks hit boxes never
  overlap.
- **A probe over rendered geometry needs three visibility checks** or it
  reports ghosts: skip `details:not([open])` (a closed `<details>` lays its
  contents out with real boxes but never paints or hit-tests them); skip
  elements failing `checkVisibility({contentVisibilityAuto, opacityProperty,
  visibilityProperty})`; and intersect the rect with every clipping ancestor,
  because `getBoundingClientRect()` ignores clipping (a row scrolled out of a
  `max-h-* overflow-y-auto` list reports on-page coordinates).
- **One control, one name.** Two controls with one accessible name are a UI
  wart and a strict-mode e2e flake. `/players` shows one "Clear filters": the
  count line yields to the empty state's button.

## Accessibility conventions

- **Build clickables from `buttonClasses`/`Button` or `textLink()`** for the
  `focus-visible:ring-2` focus ring (`baseBtn`).
- **Give visual-only indicators an accessible name:** `FormStrip` and the
  schedule `RsvpBadge` are `role="img"` + `aria-label` with glyphs
  `aria-hidden`; `RankMedal` has `aria-label`; `TeamCrest` is `aria-hidden`
  with the name beside it as text; `EmojiLead` hides a leading emoji.
- **A chosen option is `variant="selected"`, amber, never the red
  `primary`:** red is the page's main action. `ui-contrast.test.ts` pins it.
- **Toggle chips use `aria-pressed`; unlabeled selects need `aria-label`;
  countdowns are `role="timer"` with a spoken label.**
- **`SeasonTimeline` is `<ol aria-label="Season progress">`** with
  `aria-current="step"` and sr-only "(done)"/"(current)"; its ticks are
  `aria-hidden`.

## Translated pages

- **Keep the translation guard first in `<body>`**
  (`src/lib/translation-dom-guard.ts`, inlined by the root layout). Browser
  page translation (Chrome's "Translate this page", Edge, Yandex) swaps text
  nodes for its own `<font>` elements. React's next update that removes or
  moves one threw `NotFoundError` ("Failed to execute 'removeChild' on
  'Node'"), and `error.tsx` replaced the page with no reference, because the
  error happened in the browser. A player reading the US league in Russian
  hit it the moment their signup saved (2026-10-06); nothing logged it
  server-side, and an untranslated browser never saw it. The guard (the
  standard workaround for facebook/react#11538) leaves a moved node alone
  and appends instead of inserting before one, so translated text can lag a
  moment instead of crashing.
- **Never answer this with `translate="no"`:** both leagues have players
  who read the site translated. `e2e/translated-signup.spec.ts` translates
  /me the way Chrome does and signs up, and `translation-dom-guard.test.ts`
  pins the layout. An error page with no `ref:` line came from the browser,
  not the server: look for translation and extensions before the logs.

## Home page (`/`)

- **`src/app/page.tsx` loads data and picks the phase; the views live in
  `src/components/home/`:** `hero.tsx` (shared hero), one view per phase with
  a hero-slot builder (`signups-view`, `draft-view`, `season-view` for regular
  season and playoffs, `complete-view`), `offseason-view` (its own hero),
  `this-week.tsx`, `my-next-match.tsx`, `admin-strip.tsx`. Source guards read
  them all via `homePageSource()` (`test/support/source-files.ts`), so moving
  code between files never escapes a guard. `Home()` fetches matches once;
  `SeasonView` computes the scenario report once for every consumer.
- **A visitor gets the big carving; a signed-in player gets what is theirs**
  (`slim`, 2026-12-28). For a visitor the hero is identity plus one control
  slot. Signed in, outside COMPLETE, it is a short strip with the season's
  name, then their own cards (`aside`: the next match and what waits on them;
  `second`: where their team stands, or the inhouse queue for someone with no
  team), then the league's numbers.
- **Builders return `{ action, meta, aside, second }`;** `aside` wins the
  control slot. **Anything passed as `aside` must render something** (a
  present-but-empty aside leaves a 23rem hole), which is why `MyNextMatch` has
  a no-match branch and `SignupsAside` always renders.
- **"Waiting on you" is the slot's first card mid-season** (`WaitingCard`,
  `waiting-card.tsx`; Tim picked it, 2026-12-28): everything that needs an
  answer from the viewer, one row and one button each, and no card when
  nothing does. It replaced the captain strip, the picks count on the Pick'em
  tile and the check-in panel's unanswered state. `loadWaitingRows`
  (`waiting-list-service.ts`) gathers it from the rules other surfaces use,
  so none can disagree: check-ins, votes on a new time and missing results
  are the bell's (`matchNotices`, run whatever the viewer's alert settings
  say), a captain's duties are My Team's (`loadCaptainTodoRows`,
  `loadCaptainCheckins`). The words and the order are pure
  (`waiting-list.ts`).
  - **The next match's check-in is answered in the card** from 24 hours
    before kickoff (`checkinWaiting`, the bell's window), and the next-match
    panel steps aside until then: one check-in on the page. Once answered it
    comes back with the answer to change. Any earlier, the panel asks alone.
  - **Picks count only for someone who has made one this season,** and only
    those locking within a day. For anyone else the card would never go away.
  - Someone with no team and no signup has the standin signup in this slot,
    so their picks stay counted on the tile (`picksOnCard`).
  - The roll call and the match-night poll keep their own cards on Home:
    they are answered there.
- **The slot addresses the viewer.** Mid-season: `MyNextMatch` (what waits on
  them, then their next match, `<CheckinBanner variant="panel">`) with "Where you stand" under
  it in the regular season, or for someone with no team and no signup, the
  late standin signup plus the inhouse queue. With nothing to check in for,
  the card says why: a fixture past the result window with no result
  (`result-due`, `src/lib/my-match-panel.ts`) links to that match, apart
  from one with no kickoff time yet. A rostered player's team's
  booked scrim adds one "Scrim" line to its lobby setup from 12 hours before
  to 4 hours after its start, in every branch of `MyNextMatch`
  ([scrims](stats-and-side-games.md#scrims)).
- **"Where you stand" is said once, in the hero** (`MyStanding`, built in
  `seasonHero`): the team's place and record in words (`tablePlace`,
  `standingSummary`: "5th in Group A · 1 win, 3 losses · 3 pts", "Tied 4th"
  for rows only the team id could split, "No series played yet" before its
  first), then the status line and the Win/Draw/Loss paths of its next
  series, naming the opponent. The stakes wait for the first final series
  (`playoffOutlookShown`). It is Home's only copy of the viewer's paths:
  This week's rows carry one stake line a side, and the regular season has
  no "Your team" card (it showed on a bye week only, and repeated the slate
  on every other). `dashboard-guards.test.ts` pins it.
- **The regular-season hero says the state of the league**
  (`PlayoffRaceLine`): "Playoff race 4 teams in · 8 chasing 4 places ·
  2 out" (`playoffRace`, `playoffRaceParts`; a team is in or out only when
  nothing left can change it, `playoffVerdict`). Until a team is in or out
  it prints the rule instead ("Top 4 of each group make the playoffs",
  `playoffPlacesPhrase`). The playoffs' first date is in the season plan.
  The progress line lists only Live, Time TBC and Overdue counts: "6
  Scheduled" was the fixture list's ordinary state. A series stopped
  partway (`seriesStalled`) counts as Overdue, never Live. COMPLETE: "Relive
  the season" and, under it, where the next season is announced (the league
  Discord, or League news without an invite); the champion banner below is the
  page's one champion block, so the hero names no team.
- **COMPLETE's meta line says what's next:** "Next season: signups open
  {date}" with a countdown once an admin sets the date on `/admin`'s Season
  handoff card (`setNextSeasonDate`), else "Next season: coming soon". The
  date is one Setting row (`NEXT_SEASON_PLAN`, parsed by `next-season.ts`)
  naming the season it was set during, so the handoff makes it lapse without
  a write. Display only: it opens nothing and posts nothing, and its
  countdown carries `passedLabel={NEXT_SEASON_PASSED_LABEL}` for a date that
  slips.
- **"Your match night" leads the main column for 72 hours after the
  viewer's series** (`MyMatchNightCard`, `my-match-night.tsx`; rules in
  `myMatchNight`, `src/lib/my-match-night.ts`; Tim's call, 2026-10-05): their
  line in each game (hero, K/D/A, impact points, Match MVP, win or loss), the
  night's impact total and MVPs, and any badge their career had never earned
  before, with links to the match page and their profile. Only a decided
  series (COMPLETED) counts, "latest" is by when a game ended (start plus
  duration), never an update time, and outside the window it renders nothing
  (streamed with a null fallback). It reads the viewer's own games
  (`getPlayerGameFacts`, as the profile does); no Discord, no schema. That
  read checks every stored game, so the card first reads the start and
  duration of the season's decided games (by the indexed match id) and stops
  unless one ended inside the window (`matchNightWindowOpen`, which can never
  be false when `myMatchNight` would show; tested): on most days of the week
  nothing can show and the read never runs.
- **The regular season pairs the Week card with the table from 1160px**
  (`season-view.tsx`), with the side games under the table, where the
  shorter column left a hole. Then the upset and honors cards share a row at
  one height, and the news has a full-width row of its own, its posts side by
  side. The playoffs stay one column, because the
  two-sided bracket needs the full width: the round in progress, then the
  bracket, which is Home's only list of playoff results.
- **While a season is playing, Home's League news leaves out posts older than
  the end of its draft** (`LeagueNews playingSeasonId`, from
  `DraftRun.endedAt`): "Signups closing soon" was still there in the
  playoffs. Pinned posts always show, and /news keeps everything.
- **`SeasonViewSkeleton` mirrors the season bands** (`playoffs` picks the
  one-column shape); change both together or the page rearranges after
  streaming.
- **A planned inhouse night leads the page** (`InhouseNightBar`, rules:
  [inhouse](inhouse.md#inhouse-night)): one thin bar above the hero in every
  phase, and inside the offseason view's column. It renders inline, never
  streamed, because a bar that drops in above an already painted hero shoves
  the whole page down; only its Discord headcount streams. It is one
  wrapping row of single items (title link, time, countdown, headcount, then
  a spacer and the button), so a phone packs it into two lines. The title
  links to the night's card (`/inhouse#inhouse-night`), which sits under the
  room, below /inhouse's first screen. "I'm in" is
  one toggle (`aria-pressed`, the kit's small button), pressed once you're
  in, the way Discord's Interested button works: a separate "can't make it"
  control took a third line on a phone. For a player without a linked
  Discord it is the account link under the same label, a plain anchor so
  nothing prefetches the route that starts it.
- **The inhouse queue is a side-game tile mid-season** (`InhouseStrip
  variant="tile"`, the live line), and ends the COMPLETE view's rail; the
  other phases keep the full-width strip after the view. The night itself
  is the bar's: the strip and the tile only turn their call to action into
  "Jump in" while it's on.
- **While anyone is queued, the queue line leads Home instead**
  (`inhouseQueueLeadsHome`, `src/lib/home-inhouse.ts`): the full-width strip
  right under the night's bar, above the hero, in every phase and in the
  offseason view's column, and its usual place (strip, tile or rail tile)
  stands down so it shows once. Players looking for a game is the one inhouse
  fact a visitor can act on now, and the usual place is below the news on a
  phone. While the night is on, the night's bar already prints the queue
  count and "Join the queue", so the line stays put. Home reads the line's
  counts with the season snapshot (`loadInhouseQueueLine`, request-cached, so
  the strip reuses them) and renders it inline, never streamed, for the
  night bar's reason. `src/app/home-inhouse-guards.test.ts` pins that every
  other strip on Home sits behind the flag.
- **The match-night poll card sits under the pinned notices in every phase**
  (and in the offseason view), streamed with a null fallback because it is
  usually absent. Its ballot and live count stack, never side by side: a
  voter's folded ballot is one short strip. Rules:
  [match-night-poll](match-night-poll.md).
- **Show a fixture once per job.** `focusSlate` (`schedule.ts`) is the Week
  card's open games, and the week buttons list the rest, so no match shows
  twice. A playoff slate is titled "Next round" until one of that round's
  series has kicked off or finished, then "The round in progress": it said
  "in progress" six days before the semifinals (2026-12-27).
- **One Week card holds the week's games and the season's other weeks**
  (`week-card.tsx`; 2026-12-28). Its week buttons (`?week=`) swap in any
  week's scores, spoiler rules included, so Home has no Recent results or
  Coming up lists and no progress bars in the hero. A finished week links its
  wrap. In the regular season the short standings table sits beside it from
  1160px and under it below that; everything else follows. That table
  (`mini-standings.tsx`) is place, team and points, plus "Tiebreaker pending"
  under a team that waits on one.
- **On a match night the board leads the Week card**
  (`match-night-board.tsx`, rules in `src/lib/match-night-board.ts`; Tim
  picked it, 2026-12-28), in the regular season and the playoffs: from an
  hour before the first kickoff until the last result, giving up on a missing
  one after eight hours. Series within six hours of each other are one night.
  Each row has its score, its verified streams, who hosts, and the seats that
  still need a standin; the viewer's own leads, then live ones, later ones
  and finals. Nothing being played ever folds under "Show N more". The week
  buttons go under it, and another week's scores open in its place (specs
  about an ordinary day use `onQuietNight`, `e2e-mid/helpers.ts`).
  - **A night with one series keeps the Week card** (or the final's
    face-off), which also shows the rest of the week.
  - **Scores move by themselves and nothing new polls.** `ResultSyncPing`
    already reads the result cursor every 30 seconds on a match night and
    re-renders the page. Two moments change no cursor, so an open page
    re-renders on a timer (`NightRefresh`, spread over 20 seconds): the
    board going up, and each kickoff. Check-ins and standins show as of the
    last re-render.
  - **"Kicked off 8:00 PM" is not "Live".** A series is LIVE only once its
    first game is in or a verified stream shows it; the board never claims
    more than that. "Game 2" hides with the scores, since it gives one away.
- **Its open games are compact tiles** once the slate has two or more
  series (`this-week.tsx`), two across where they fit and the odd one out
  over both columns: both sides as a `Matchup`, each with its standin-aware check-in
  count ("3/5 in", shared `matchNightRoster`, as on `/schedule`) and one
  stake line (`slateStakeLine`: "Win to qualify", "Eliminated"; nothing for
  the default "Playoff spot still open"), then the pick on one line
  (`PickemTray layout="inline"`). The viewer's own series is first and
  marked "Your match", a live one next (`orderSlate`), and a kickoff the
  whole slate shares prints once in the card's header (`sharedKickoff`); a
  moved series prints its own. A playoff or tiebreaker row names its round.
  Six full cards with a stacked pick tray each ran about 1,800px on a
  desktop and 3,300px on a phone, with the standings below them (the
  2026-11-09 audit). The rules are pure, in `src/lib/home-slate.ts`.
- **This week faces a lone fixture's sides off** (home left, away right,
  "vs" or the live score between), with the full `PlayoffOutlook` under each
  side, instead of stretching a row built for a third of the width across
  all of it.
- **A lone series on This week gets the big kickoff clock**
  (`<KickoffCountdown>`) in place of the header chip; when it is the grand
  final the card is titled "The grand final" and the clock wears gold.
- **Upcoming streams** appear above the Week card during the regular season
  and playoffs. Home shows the next three series with planned coverage in
  kickoff order. Expand the list for the rest. Each series links to its
  broadcast plans. When matches are open and nobody has signed up yet,
  **Plan a stream** still leads to the TV schedule.
- **Live streams** appear above the hero on Home. Match coverage comes
  first and links to the selected series. Once coverage starts, that series
  leaves Upcoming streams, even before kickoff. A separate row links up to
  three live Dota 2 players to their TV channels, with the full list on TV.
- **The Your team card is the playoffs' only** (`PlayoffTeamCard`: the seed
  and where the team stands in the bracket): one short row, crest and name,
  then the seed and next series, then two small buttons.
- **`WeeklyHonorsLine`** renders only official honors (the readiness rows
  Discord and `/leaders` use; `honorBestGame` picks the game), else nothing;
  the in-progress caveats live on `/leaders`.
- **Upsets on Home** (rules: `stats-and-side-games.md`). A finished row of the Week card
  whose series was an upset carries an amber "Upset" chip (`UpsetChip`,
  `aria-hidden`, the reason on hover), and its spoken sentence opens
  "Upset:" yet still ends "won the series · Match details"
  (`recentResultSpoken`). `WeekHighlights` (`week-highlights.tsx`) is a
  card beside the honors card, never inside it: the latest week's biggest
  upset as a `Matchup` line, winner first, over why it was one ("from 6
  points behind going into the week"), else nothing. A screen reader hears it
  as one sentence. Both judge the matches Home already loaded and add
  no query; `week-highlights.test.ts` pins the wiring.
- **`AdminStrip` (admins only) repeats `/admin`'s next step word for word**
  plus the Needs attention count (`adminHomeLine`). Feed `adminNextStep` and
  `matchAttention` the same inputs as `/admin` or they drift. Database reads
  only, never Discord.
- **PLAYOFFS shows a compact bracket; COMPLETE the gold champion banner and
  "How it was won".** `<ChampionMoment>` (`champion-moment.tsx`) is the
  crowned state only: crest and trophy, "{season} Champion", the final's score
  from `championFinalLine` (null for a legacy archive), the regular-season
  record and the roster chips, captain first. The "needs review" card stays in
  `complete-view.tsx`. The champion's own team page shows `<ChampionStrip>`
  under its header (season and final only: the header and the roster card
  already carry the rest). Keep the "{season} Champion" label and the one
  `/teams/` link siblings under one parent, and never link the beaten
  finalist there (the postseason e2e reads the champion that way).
  `<Bracket>` centres itself when its card is wider than it. Round grouping is
  pure `slotRound`/`groupPlayoffRounds` (`schedule.ts`), shared with
  `/schedule`.

### The SIGNUPS view

Signups never close on a count (`minTeams` is a goal), so most of signup week
the league is already draftable and many visitors have joined. Write for both.

- **A date the page prints must say when it has passed.** `countdownLabel` is
  null 3h after its target and the phase never advances itself, so a slipped
  draft night reads as a plan until an admin acts. Every draft-night
  `<Countdown>` carries `passedLabel={DRAFT_PASSED_LABEL}` (amber chip).
  `hasPassed` (`countdown.ts`) is the same boundary, swept by
  `countdown.test.ts`; `dashboard-guards.test.ts` scans every `.tsx` in `src`
  for a draft-night countdown missing `passedLabel`.
- **Decide "has passed" on the client** (as `<Countdown>` does): a parked tab
  crosses the boundary with no re-render.
- **A signed-up player gets `SignupsAside`, not the join buttons:** the
  draft-night confirmation they owe, else "You're in" with `<InviteLink>`,
  which copies `window.location.origin` at click time (never a server prop) so
  previews and custom domains copy themselves, tagged `?ref=` with the
  viewer's id (invite credit, players-and-registration.md). The hero's counts carry the ask
  (`needed`, then `toNextTeam`). On draft night the slot gives way to "Enter
  the draft room".
- **`phaseSubtitle` (`season-copy.ts`) takes `canDraft`,** so a full league is
  never told "the draft begins once enough players have joined".
- **One Discord CTA in `<main>` at a time.** `DiscordSetupPrompt` sequences
  the invite ("1. Join the server"), so the view's own Discord row renders
  only for viewers it cannot cover.
- **"Who's in" lists captains first and names its cap** ("Latest 12 of 30
  players") instead of silently hiding the rest.
- **"Who's in" carries the captain call** (`captainsWantedLine`): teams are
  captains (Start draft makes one team per captain), so it says "Captains
  wanted: 3 of 10 so far. Each team needs one." against the teams the season
  wants, counting designated captains as offered, and goes quiet once there
  are enough. A signed-up full player who hasn't offered gets "Offer to
  captain", which opens /me's saved signup (`#signup-details`), where the box
  is.
- **The match-night callout follows an open poll:** while a match-night poll
  is open it reads "Match night — being decided in a player poll" instead of
  the season's text (rules: [match-night-poll](match-night-poll.md)).

## Schedule (`/schedule`)

- **A group season shows one table per group** (`<SeasonStandings>` over
  `standingsSections`, `src/components/season-standings.tsx`): each titled,
  named "Group A standings" for screen readers, with the group's own cut
  line, places, seed names and movement. Home, the archive and the COMPLETE
  view use the same wrapper, and the head-to-head grid splits by group. A
  one-table season renders exactly the one table it always did.
- **Group tables share one scoring key,** under the last table, stacked or
  side by side. Each table used to print its own.
- **Four results sit two and two** (`threeAcross`, `schedule-weeks.tsx`):
  three across left two empty cells under the quarterfinals.
- **The check-in count reads "3/5 in".** With a tick in front, "0/5" in amber
  read as done.
- **The season plan folds to one line** (`SeasonPlanFold`,
  `src/components/season-plan.tsx`): "Season plan · Two groups of 6 ·
  playoffs from Sat, Dec 19", opening to every step (`seasonPlan`), dates on
  the viewer's clock. /schedule shows it in DRAFT (with fixtures) and the
  regular season, Home above the standings in the regular season.
  A break (a night with no games) is its own row, "Break · <date> · no
  games", before the step it delays; in the week before one, Home shows a
  `BreakNotice` above This week (the night, and when the league is back) and
  /admin's Breaks box sits under the season format
  ([season-schedule-playoffs](season-schedule-playoffs.md#breaks)).
- **The page is three views: Matches, Table and Bracket** (`ViewTabs page`,
  `src/components/view-tabs.tsx`; 2026-12-28). The bar sticks under the
  header. Matches holds the weeks and the season plan, Table the standings
  card, Bracket the draw, the tiebreakers and the projected first round. The
  regular season opens on Matches, the playoffs and a finished season on
  Bracket. It replaced one long page with a jump bar, a featured strip that
  repeated the week, and the table above or below the weeks by screen width.
- **Every old address still lands on its section.** The server renders all
  three views and hides two, so `#standings`, `#playoff-bracket`,
  `#head-to-head`, `#tiebreakers`, `?week=…#fixtures` and the rest open the
  view that holds them. `SectionHashReveal` asks each hidden ancestor to open
  (`REVEAL_EVENT`, `src/lib/section-events.ts`); choosing a view puts its
  section in the address, so a reload and a shared link return to it. A new
  section id a link can name goes in the page's `SectionHashReveal` list
  (`schedule-views.test.ts`).
- **A page that opened on a section scrolls to it once more after load, but
  never after the reader has pressed, scrolled or typed** (`watchReader`,
  section-nav.tsx; 2026-12-29). On a slow phone that second scroll landed
  between a press and its release, and the tap did nothing.
- **The standings are one card with three tabs:** Table, Head-to-head and
  Playoff race, the last two only when the phase shows them. The Head-to-head
  and Playoff race tabs carry the old fold ids (`#head-to-head`,
  `#playoff-analysis`): a link to either selects it.
- **Two groups' tables sit side by side** once each has 30rem
  (`SeasonStandings sideBySide`), and their grids once each fits whole
  (auto-fit tracks `seasonGridWidthRem` wide, from the larger group), so a
  group of six needs no scrolling. Nothing on the page scrolls in its own box
  at 1280px (Tim, 2026-11-01: "There's two scroll bars";
  `e2e-mid/schedule.spec.ts`).
- **What if lives on the Table and the Bracket** (`src/components/what-if/`):
  one button swaps the official table or draw for the same one with pickable
  scores, and "Back to the real table" swaps it back. The rules of the picks
  are in [season-schedule-playoffs](season-schedule-playoffs.md#what-if).
- **A finished week before the league's focus week is one heading line** (its
  name, date, wrap link and series count; `headingOnly`), opening on tap.
  Under a team or status filter it keeps its result lines.
- **The head-to-head grid is compact** (`SeasonGrid`): rows carry the names
  (cut short on one line), columns only crest and rank with the name for
  screen readers and on hover, and an unplayed meeting reads "wk 5", never
  "W5", which read as a win. On phones a cell drops its W/L letter (the row
  team's score comes first, so the score says it) but keeps a forfeit's F,
  and a group of six fits a 390px screen. `SeasonGridKey` explains the
  colours under the grids.
- **A week's cards go two and three across by the week's own width**
  (`@container`, `@2xl`/`@5xl`), and `GridFillers` paints the empty cells of a
  part-filled last row the surface colour; the grid draws its hairlines as
  the gap colour, so an empty cell showed as a grey block.
- **The week buttons are the only week control.** The select beside the team
  filter is "Filter by status" (live, results, open…) and reads "Any status"
  while a week is picked. It used to list the weeks again, with previous/next
  arrows beside it: three controls for one choice. `?week=` holds either.
- **The section title and the team filter share a row** (`ScheduleWeeks
  heading`); there is no dot legend.
- **The page opens on the whole league, never filtered to the reader's
  team.** A rostered reader's series lead each week (`viewerSeriesFirst`) and
  are marked "Your match", and their team is the filter's first option ("My
  team · …"). It used to open filtered, so the league's week sat behind a
  select and one card stretched across the page under the check-in banner
  that already named that match. Only "Add to calendar" still starts on the
  reader's own team.
- **A card says only what is not the default.** An ordinary upcoming fixture
  shows no status label ("Upcoming" stays in the card's accessible name): the
  label is for live, final, awaited, result needed and no time yet. A week's
  shared kickoff prints once in its header (`sharedKickoffTs`) and a card
  shows a time only when its own differs. The check-in counts show once
  somebody has answered or inside eight days of kickoff
  (`checkinCountsShown`). The card's one link covers it, reads
  "Match details →" or "Box score →" at the foot, and is spoken as "Match
  page: A vs B".
- **A round's cards line up** (`levelTop`, `hasTopLine`): when one card in a
  week carries a line above its crests, the others keep its place, so every
  crest, name and score sits on one level. A closed round is a `Matchup` line
  per series, crests included.
- **Weeks after the league's focus week start closed** (`weekStartsCollapsed`
  with `openThrough`), one line per series like a finished week, with the
  reader's line marked. Five open weeks of identical cards put the page at
  about 3,800px. A closed week's lines go two and three across with its
  cards' breakpoints.
- **A settled side reads as it does on Home:** "Qualified for playoffs" in
  green or "Eliminated" in grey (`fixtureStake`), in place of "Any result ·
  Qualify" in the amber of something still at stake.
- **The Playoff race tab lists the teams under In, In the hunt and Out**
  (`playoffRaceGroups`), the reader's team first in its list and marked. A
  settled team, and one nothing is decided for (`outlookStillOpen`), is its
  name and one line; the Win/Draw/Loss outlook is for a team whose next
  result changes something. When every team makes the playoffs it is one list,
  "Everyone is in", with the seeds each team can still reach
  ([season-schedule-playoffs](season-schedule-playoffs.md)). The projected first round ("Playoff picture")
  is on the Bracket view.
- **The season plan closes the Matches view, and the subtitle is three facts** (the
  season, the week and series count, the match night); "Kickoffs are shown
  in your time zone" sits under the weeks. On a phone the first fixture was
  about 1,400px down.
- **The team filter holds a pick until the URL catches up.** The URL is the
  source of truth, but the router applies `pushState` in a transition and a
  controlled `<select>` snapped back to its old value meanwhile (the pick
  flickered to "All teams"; `e2e-mid/quality-of-life.spec.ts` reads it back
  at once).
- **Every `SectionNav` lights only a section still on screen**
  (`enteredSection` in `chip-bar.ts`): a busy phone delivers several scroll
  updates at once, and lighting the first one to enter left "Fixtures" lit
  over the standings.
- **A side's playoff stakes flow as one wrapping line of outcome pairs**
  (Win, Draw, Loss, each with its result), not a row per outcome.
- **Before fixtures, the empty state's match-night callout follows an open
  poll:** during signups it reads "Match night — being decided in a player
  poll", with `MatchNightPollNote` (the poll on Home) in place of "Confirm
  this slot works before you sign up" (rules:
  [match-night-poll](match-night-poll.md)). The subtitle's "Match night …"
  prints only once fixtures have kickoffs, which a poll never overrides.

## Teams (`/teams`, `/teams/[id]`)

- **The index is three tabs: Teams, Power rankings and Draft recap**
  (`ViewTabs page`, `#team-rosters`, `#power-rankings`, `#draft-recap`), each
  shown only when it has something in it (2026-12-28). It opens on the
  teams, three across from `xl` (two from `md`), each card a compact header
  (48px crest, name, one summary line) over the roster chips.
- **A phone opens /teams as the compact list,** players folded away; a search
  or the List button brings the cards back (`?view=cards`). CSS decides
  (`data-view="auto"` with the `roster-list` and `roster-bare` variants in
  `globals.css`), so the first paint is right. Open rosters for twelve teams
  ran to about ten phone screens.
- **The summary line ends with the roster's average MMR** ("3394 avg MMR"):
  `rosterAverageMmr` (`pool-stats.ts`), the members' known signup MMRs in the
  season, the same figure as the team page's "Avg MMR" tile. It is left out,
  never shown as 0, while no member's MMR is known. The fixtures' rosters have
  no signups, so `boards.spec.ts` gives one team signups to check it.
- **A team page is four tabs: Overview, Matches, Heroes and Jerseys**
  (2026-12-28), the last two only when there are any. Overview is the next
  series, the roster and the playoff outlook; Matches also holds scrims, the
  team's progress and repeat opponents. Every section kept its id, so an old
  link to one opens the tab that holds it. The jerseys are the shirt's front,
  then one back per player linked to that player's product, then the whole
  shop (`TeamJerseyLinks`).
- **Sections size to their own column** (`@container`): the roster goes two
  across and the draft-phase overview splits at `@2xl`.
- **A roster row keeps its chips on the name's line** (flex-wrap), so most
  rows are one 44px line instead of a name over an empty badge row. The
  signup MMR follows the rank badge ("3,400 MMR", left out while unknown): it
  is the number the standin rule measures cover against.
- **The team page is the public one; the team's own people are pointed to
  [My Team](#my-team-my-team)** by a button in its header. The "Match prep"
  card it used to add for them moved there with everything else private.
- **The next-series card shows the weekday and a countdown**
  (`ProfileMatchSpotlight`, shared with the profile: `LocalTime` "full" and
  `<Countdown>` while the state is "Next series").
- **"Edit team name and logo" is an admin's quiet line under the header,** its
  form in a panel only when open. The captain's copy of the form is My Team's
  Manage tab.
- **On a phone the header's other links sit behind More** (`MoreMenu`:
  Compare teams, the team room, the pool, the draft room, archived
  standings); Captain tools, Follow and Share stay out. The team's
  captain finds Share in More, since Captain tools takes its place in the
  row. The panel hangs from the button's right edge, or its left edge where
  the row wrapped and left the button at the screen's left. A match's More
  also holds Standings and the team room, so its two ways back and Share
  keep one row.
- **The Scrims card and its tab show once the team has a scrim**
  (`loadTeamScrims`). The team's captain sees them empty, since they can
  post one.

### Private team room (`/teams/[id]/room`)

Players, captains and coaches can open their active team's workspace from
the team, account, series or scrim page. Coaches can read and edit every
section. Captains can review and remove coaches on the scrims page.
The room closes when the season ends. A copied link selects a plan
and tool. It contains no notes and grants no access. The server checks
the current roster, season, withdrawal and fixture on reads and writes.
The page shell does not include the strategy documents. The client loads
them after sign-in and holds unsaved edits only in memory.

Hero and position preferences follow the team. Each match and scrim has
a separate draft, tactical map, notebook, task list and game reviews.
A general plan is available without a fixture. Use **Needs owner** and
**Assign to me** to claim a task. **Mine** shows your assignments.
Choosing another plan waits for saves. The editor saves after a short
typing pause, supports
Ctrl/Cmd+S and checks for updates every 25 seconds. Two quiet reads slow
checks to once per minute. Hidden and offline tabs pause until they resume.
Each section has its own revision. Concurrent edits pause that section.
Review the team version and combine independent edits where possible. Confirmed replacement
still requires the reviewed revision. No team strategy is posted to Discord.

## The player pool (`/players`)

Rebuilt on 2026-11-12 (Tim: more compact, more players on a screen, more
filters, a useful right sidebar). `src/components/player-pool.tsx` draws it;
the filter rules are pure in `src/lib/player-pool.ts`
(`players-and-registration.md` has the scouting facts).

- **The layout:** the title's subtitle carries the pool's shape
  (`poolSubtitle` includes the average for full players), then the
  toolbar (search, the position chips, the status chips),
  a line with the list's name, its count, "Scouting details" and the sort,
  then the list. From xl a **sticky filter sidebar** (16.25rem, `aside "More
  filters"`) sits beside all of it: the MMR range and its bands, the
  Players toggles and the Positions bars. The results average includes
  every matching signup with a known MMR, including standins. Below xl,
  **Filters** opens the same controls in a native dialog with a live result
  count: on a phone every filter is behind that one button, pinned with the
  search, and each filter that is on shows as a chip above the list that
  removes it in one tap (2026-12-28).
  The page grid is `xl:grid-rows-[auto_auto_1fr]` with the
  aside spanning all three rows, so a short list grows its own row (the
  `1fr`) to the aside's height instead of opening gaps between the toolbar
  and the list. The aside scrolls inside itself only when a short window
  can't hold it.
- **Rows share a sticky column header from lg.** One template string
  (`poolColumns`) is set as `--pool-columns` on the list and read by the
  header and every row (`ROW_GRID`, `lg:[grid-template-columns:var(--pool-columns)]`):
  Tailwind can't see a class built at runtime, and two copies drift until
  the header lies about its columns. The Inhouse, Pubs and Favorites
  columns exist only when someone has that data. **On a phone a player is one
  line** (2026-12-28): avatar, name, position numbers, MMR, one mark (their
  team's crest, S for a standin, C for a captain volunteer; a playoff
  volunteer on a team has the crest and the S) and the toggle;
  the rest is in the card the line opens. A tablet adds a second line with
  the inhouse token, the Pubs cell, favorites and status. From lg that wrapper is `display: contents`,
  so the same cells are grid columns in the header's order. Long team names
  wrap within their cell, clear of the extra favorite-hero count.
- **The toggle sits beside the MMR below lg** (its own track), so nothing can
  push it to another line.
- **A row opens the draft room's scouting card under it** (`DraftPlayerCard`
  `variant="pool"`, built by `draftScout` from the pool's facts, with the
  card's `actions` slot holding Full profile, Dotabuff and the Discord tag
  or "no Discord"), one card at a time. The chevron is the control
  (`aria-expanded`, "Scouting for {name}"); a pointer click anywhere on the
  row that is not a link, a button or a text selection opens it too.
  "Full scouting" is the reader's own (`usePersistedFlag
  "playerPoolScoutFull"`).
- **A list of more than 40 draws its first 30, then "Show all N players"**
  (`FOLD_OVER`, `FOLDED_ROWS`). Search, filters, sorts, counts and the Rows
  menu cover everyone; choosing a hidden row there draws them all. Showing
  all is `all=1` in the URL, so Back from a profile finds its row, and a
  shared link's open card is never left out.
- **"Scouting details" sets row density, not a filter:** off (the default
  everywhere since 2026-11-12), a row is one line; on, a line across the
  row under the name carries the last season, the pub record, the scouting
  read and recent pub heroes, then one line of the player's own words.
  Neither line has a link: those are in the card. The choice persists on
  the reader's device (`usePersistedFlag "playerPoolDetails"`) and stays
  out of the URL and "Clear filters". Below sm the button reads "Scouting".
- **The pool is the whole page:** standins are rows with a Standin badge;
  the Players and Standins chips (`?status=player`, `?status=standin`) appear
  while there are standins. An eligible playoff volunteer appears in both
  filters with one row and their original team badge
  (Tim, 2026-10-30: "you can filter the stand-ins, but you can't just filter
  the players"). Drafted and Free agents are about full players: a standin
  is never a free agent. Rosters live on `/teams`. "Captain volunteers"
  includes everyone who volunteered. The "Wants captain" badge shows
  only while `captainSelectionOpen`, on volunteers not yet picked. A
  rostered captain wears "(C)" in their team chip rather than a second
  badge, which wrapped the status cell.
- **Every chip counts what it would show, given every OTHER filter**
  (`poolFacetCounts`): "Standins 3", "Plays inhouses 12", the MMR bands and
  the Positions bars. The count is part of the chip's name.
- **The filters** (`PoolPageFilter`, `poolRowMatches`): the search matches
  names and, for a hero's name or alias, players with that hero among
  their favorites, recent pub heroes or most played (`heroesForPlayerSearch`
  in `heroes.ts`: an exact hero or alias, else a word that starts with
  three or more letters, never a substring inside a word, so "ant" is
  Anti-Mage and not Enchantress). A row kept for a hero says so under the
  name ("Lion: a favorite, 12 of their last 100 pubs"). Positions are
  any-of ("4 or 5"). The MMR range is inclusive with open ends, a reversed
  range means the span between, and an unknown MMR (0) is never inside one.
  The Players toggles are Returning / New to the league (an earlier league
  season on file or not), Plays inhouses, On Discord (offered only to a
  viewer allowed contact, `showContact`, since every handle is blank for
  anyone else) and Hide inactive, which hides only players whose fresh
  snapshot says they went quiet: no snapshot is unknown, and stays.
- **Filters live in the URL** (`q`, `pos=4,5`, `sort`, `cap=1`,
  `status=drafted|free|player|standin`, `mmr=3000-3500` or `3000-` or
  `-3300`, `history=returning|new`, `inhouse=1`, `discord=1`, `active=1`;
  defaults omitted, so an unfiltered pool is a bare `/players`). They seed
  once from `useSearchParams` on mount (hence the `<Suspense>` around
  `<PlayerPool>`) through `readPoolParams`, which drops anything with no
  control to show it (a stale `cap=1`, `status=standin` with no standins,
  `sort=inhouse` with no ladder, `discord=1` for a viewer without contact).
  They mirror back through `poolParamsQuery` with `history.replaceState`,
  never `router.replace` (that re-runs the page's server queries per tap),
  debounced 250ms (browsers rate-limit `replaceState`), flushed by
  `SAVE_LIST_CONTEXT_EVENT` before a click through to a profile. React is
  the source of truth. `sort` is not a filter: "Clear filters" keeps it.
  `e2e/pages.spec.ts` reopens the URL cold, because seeding from it is the
  half that rots.
- **The sorts:** MMR (default), Inhouse (with a ladder), Medal, Name and
  Newest (the signup's `createdAt`, sent as `signedUpAt`). `PoolSort`, the
  type the draft room shares, keeps only its three (`PoolPageSort` adds the
  page's two).
- **Tests:** `player-pool.test.ts` (filters, facets, sorts, the URL both
  ways), `heroes.test.ts`, `pub-scout.test.ts` (`pubColumn`) and
  `e2e/pages.spec.ts`: the chips, the URL round trip, the density toggle,
  the card, and a 390px pass with the Filters panel and a card open
  (overflow, tap targets, overlapping targets). The mid-season suite's
  pool is empty; see a full one with `npm run fixture:signups`.

## Player profile and compare (`/players/[id]`, `/players/compare`)

- **One season card answers "who is this"** (2026-12-28): their medal, MMR
  and grade with their league record, streak, KDA and team place
  (`ProfileForm`), beside the name from `lg` and under it below. The page
  under the header never repeats those figures. What they wrote about
  themselves sits under their name, a long one cut to its start.
- **"You and them"** (`you-and-them.tsx` over `sharedRecord`,
  `rivalries.ts`): a signed-in viewer who has shared league games with the
  player sees their record with and against them, linking the full rivalry.
  It reads the rows the profile already loaded.
- **A player with league games has five pages behind one bar** (`PlayerTabs`
  over `playerTabs`, `src/lib/career-links.ts`): Overview, Games, Heroes &
  pubs, Career and Rivals. The chosen season rides on every tab. The bar
  sits straight under the name, above the season card, so a phone has it on
  the first screen (2026-12-28; it started a screen down). The other four
  share a short header (`PlayerPageHeader`). A player with no league games
  keeps one page and no bar. Old section links (`#player-matches`) are
  forwarded to their tab (`MovedSections`).
- **What sits above page tabs keeps its height while results are hidden.**
  Every page starts with results hidden until the browser's spoiler choice is
  known, so a `<SiteResult>` with no fallback arrives late and pushes the tabs
  out from under a tap (a click on Career landed above the bar, 2026-12-28).
  The profile's Latest games row and the team page's badges and record hold
  their space with blanks and dashes, never with the result itself
  ("page tabs stay put", `e2e-mid/tv-spoilers.spec.ts`).
- **Follow and Share are the header's two buttons.** Compare sits with the
  outside links: with it in the row, "Following" wrapped the row on a phone
  and the page jumped on a tap. Wrapped is on Overview and Career only, and
  Career opens on its numbers, with the card to share after them.
- **"Edit your signup" shows on a player's own profile** while they are in
  the current season, or have no season yet; never under a past season's
  card.
- **Title badges wrap inside themselves** (`max-w-full
  [overflow-wrap:anywhere]`), so a long season name never widens the name
  row.
- Match history, performance, scouting and career each use the full page
  width. Related cards share a row when there is room for both. When all
  three cards in a section are present, scouting or achievements lead on
  their own row. Hero and achievement grids size to the card they occupy.
- **A profile links each thing once and folds the older detail.** Three series, six league heroes and
  four achievements show, the rest behind "Show all" (`ShowMore`, so it is
  still in the page). The career page shows every achievement. The
  "Recent pubs" card steps aside for the Pub scouting report, which covers
  the same games, and signup favorites are listed once, in Hero pool.
- **Career has one block of totals** ("Career totals", or "Season totals" for
  a chosen season), figures only an older import may lack listed when there is
  one. A season picker shows only with two seasons to pick from, on Career
  and Rivals.
- **Rivals shows a filter only when it has players,** and "Find a player"
  jumps only from a chosen pair.
- **The League records card also shows the record within reach**
  (`recordWatchFor`, rules in `stats-and-side-games.md`): one "Within reach"
  row under any held-record chips, stored marks only ("Most kills · Career
  best 18 kills · record 21, 3 short"). `profileSections` opens the card and
  its Records tab for a held record OR a within-reach line, and both come
  from the one cached book (`getRecordWatchBook`, mapped as `/records` maps
  it; stats-and-side-games.md), so they can never disagree with `/records`.
- **Compare is two columns from `lg`:** career numbers on the left, the
  head-to-head and both hero cards on the right, by grid placement, so the
  DOM and a phone keep head-to-head, numbers, heroes. The rows are
  `auto_1fr`, so a taller numbers card grows the heroes' row, never the
  head-to-head's. Player B's name heads the right-hand column of figures.
- **The numbers are a tape** (`tapeRow`, `compare.ts`): each line is both
  figures with a bar from the middle outwards, sized against the larger one,
  the better figure in green. The bars show size, so on "Avg deaths" the
  shorter bar is the green one. Games and wins are context
  (`contested: false`): never green, never counted. Between the two names,
  "5–3 stats led" (`tapeTally`). Impact per game and kill share sit beside
  K/D/A: the two numbers /leaders ranks that a K/D/A line doesn't show.
- **Choosing the second player opens the matchup** (`compare-picker.tsx`:
  a change with both set does `router.push`, `scroll: false`). Each side is
  one box to type a name in (a combobox: arrows, Enter, Escape) that lists
  everyone when empty, players you follow first with a star, and leaves out the
  other side's player (`comparePlayerMatches`). Choosing the first moves to
  the second. The native selects and their Compare button are the `<noscript>`
  GET form. A hero both have played is tagged "Both" in each pool.

### My performance coach (`/me/coach`)

The My coach tab of your account pages, and your own profile, open a private
review of your league or inhouse games. Choose a season (or "Inhouse games"), position, hero and the most recent 5, 10, 20 or 50
appearances. The report pairs practice prompts and trends with expandable
game details. A drill links straight to its game evidence and, when available,
a contrasting example. Each game links to the box score and OpenDota. There are no
automatic Discord messages or public player grades.

Only full, unambiguous 5v5 scorecards qualify. Ratings use game snapshots,
then the lineup at the start time, then that season's signup. A signup
supplies a position only if it lists exactly one. A comparison requires a
single position and at least three observations. Look for 20 same-position
appearances by at least five other people in the selected season, within
400 MMR of the player's median, widening to 800 if necessary. The selected
hero applies to the player. Comparisons cover all heroes in that role.
Trends use equal halves with at least three readings in each.

League imports retain small measured fields when a parsed replay is already
available. The private view can check a missing replay at the player's
request. This reads a known match without an API key, verifies the scorecard
and uses a conditional update to protect corrections. Checks are throttled
across all ten participants. No parse jobs, background replay scans or
raw event logs are required. The coach checks saved observations against
the scorecard and known game duration. Missing or invalid data stays out
of averages.

"Inhouse games" is the last choice in the season list, once you have played
one with a box score (`coach-inhouse.ts`). It compares only with other
inhouse games, the latest 400. An inhouse records no position, so yours is
worked out from farm (cores and supports) and the lane the replay saw
(`inhousePositions`); with no lane, or two teammates landing on one position,
it stays unknown. Ratings are the MMR you queued with. Its replays are read
by the grading job, so there is no button to check one.

## The inhouse page (`/inhouse`)

- **The queue first, everything else a tab away** (Tim, 2026-12-28: "the
  queue to be prominent", Play later "really isn't that important").
  `InhouseTabs` (`src/components/inhouse/inhouse-tabs.tsx`, over `ViewTabs
  page`) holds five: Queue, Play later, Ladder (the 5v5 ladder, `SceneStats`
  and the 1v1 board), Results (once there are games) and Help (the OpenDota
  guide and the running bans). The tabs share the title row from md and sit
  under it on a phone.
  - **The room is mounted on every tab,** so its polling, bell, desktop
    alerts and one-tap join never stop. A stage that needs the viewer opens
    the room's tab by itself, once per stage (`useInhouseTabs().open`); a
    spectator is never moved.
  - **While the viewer is in a game the first tab reads "Game"** and every
    other tab carries a bar with the step, its clock and "Back to game"
    (`GameBar`, fed by `inhouseGameStatus`).
  - **Under the queue, never above it:** the planned night and the soonest
    open times with their "I'm in" (`InhouseTimesStrip`), or one quiet line to
    the Play later tab. That tab holds the full card, the night's card and
    the busiest hours.
  - Every old address opens its tab (`#inhouse-ladder`, `#inhouse-1v1`,
    `#recent-inhouse`, `#result-<id>`, `#play-later`, `#inhouse-night`,
    `#opendota-setup`, `?ladder=`, `?at=`, `?imin=1`, `?join=1`).
- **The 1v1 mid card and leaderboard sit below the 5v5** ([inhouse-duels](inhouse-duels.md#the-card)):
  the room renders `DuelSection` (`<section aria-label="1v1 mid">`, h2 "1v1
  mid") after every 5v5 card, never above or inside the queue card, and the
  page streams the "1v1 mid leaderboard" (`duel-ladder-card.tsx`, section
  `inhouse-1v1`) after the 5v5 ladder on the Ladder tab, whether or
  not any 5v5 has been played. Its controls never share a 5v5 control's name
  (the 5v5 specs find theirs by name).
- **The whole queue card fits the first screen** (Tim, 2026-10-10: "the
  entire queue on the screen when you go to the in-house page, you
  shouldn't have to scroll down"; his goal is a real browser window, not a
  full device screen; on
  2026-10-11, "yes do the phone pass": a phone in Safari with both
  toolbars showing). On a fresh load the queue card, from its status to
  every slot and the positions count, sits under the 64px header and,
  below 1024px, above the phone tab bar, from 390x844 to 1920x1080, at
  1366x768, on a 390 phone with Safari's toolbars showing (390x664: what
  an iPhone 12 to 15 shows on first load) and in a laptop's browser window
  (1280x690, 1366x657, a screen less its tabs, address bar and dock), in
  every state the spec writes: signed out, signed in with or without a
  signup's MMR, queued, 0 to 9 present, with and without open times under it.
  `e2e-mid/zz-inhouse-queue-fit.spec.ts` measures it (and 375x667: required
  signed out, printed signed in), also prints 1440x790 without asserting
  it, and prints a table of every load's spare pixels (the visible bottom
  less the card's); read the latest run's table rather than a number here.
  The tightest required loads are 390x664 signed in (the filled card's two
  rows of controls) and 1366x657, for every viewer. Run it with
  `FIT_FONT=Verdana` too: CI's Linux runner draws DejaVu Sans, wider than
  a Mac's SF Pro, and Verdana is a close stand-in, so a Mac sees the wraps
  CI will. Its browsers run on a clock that reads 9 PM when it starts, so
  the times it writes always carry their widest words.
  What makes it fit:
  - **Above the room:** the compact title row (`PageTitle compact slim`:
    on a phone a 20px title and a 32px row, "Match history" at its end) and
    the tabs (a row of their own on a phone, in the title row from md). The
    room's blocks sit 8px apart on a phone, 12 from 640 and 16 from md.
  - **The room's header and its stage strip are ONE row** (the connection
    dot, the lobby badge, the stages, Sound; on a phone "Live room" and the
    Sound words are screen-reader text, "Reconnecting" always shows, and the
    badge takes a line of its own). Sound reads "Turn on sound" until the
    page has had a click ([inhouse](inhouse.md#the-room-client)); desktop
    alerts stay out of this row, in their own row under the card. While the queue card shows a queued
    player (no lobby of their own), a phone has no "You're queued" badge
    line: the card's context cell says it.
  - **Below md, a compact card on a four-column grid** (`PHONE_GRID` in
    `queue-view.tsx`): row 1 is a 40px ring, the title and the action at
    its end (Join, "Leave queue" or "Sign in to queue", 40px high); row 2
    is one 120px context cell beside the positions: the MMR box (its "MMR"
    label inside a 40px box, the input borderless, with no spinner), the
    signup's MMR ("4,350 MMR", "from your signup") or "You're queued" over
    "#N in line" (the room's status; " · listen for the ready check" is
    screen-reader text there, and the line under the card starts "Listen for
    the ready check ·" for a queued phone player). The positions
    (`RolePicker queueCard`) are 40px-high toggles sharing the row (34px wide
    at 390, 31 at 375, up to 40 on a wider phone; the picked ones keep a
    transparent border so a tap never shifts them), 8px apart,
    their label for screen readers, and one order line under them cut off
    with an ellipsis (the toggles' ranks and names carry the order; a
    phone says "Tap your favorite first" and "from your signup"). "How your
    MMR is set" sits right under the card on a phone (in it from md), then
    the queue tools panel (below). The
    slots are 32px rows (the name and MMR at 16px, then the slot, or "You"
    in your own, and 14px pills), and the positions count rides the
    "Who's playing" row. That row never wraps (a second line cost a phone
    its first screen in DejaVu): the heading and the counts keep their
    width, and the average sits in a one-line box that drops it whole when
    it doesn't fit, never cut to "4,4…". "N more · waits for a game"
    replaces the row's "Ready check when a game finishes" while every game
    slot is taken.
  - **The empty queue's card on a phone** is tighter: no eyebrow, a 20px
    title and a 12px blurb, the picker's short "Positions" label beside
    40px toggles (`RolePicker phoneRow`), a 24px "How your MMR is set", and
    16px padding below 640. On a phone the join control is 44px high with
    a narrower MMR box (the next-game card's too), so the box and Join
    share one line: stacked, they cost the empty card its first screen in
    DejaVu.
  - **md (768 to 1023):** two columns, the 128px ring centred over the title
    with the controls stacked under it, and 48px slot rows (they grow when a
    narrow slot wraps its positions, with height to spare at 768x1024).
  - **From lg:** the ring 128px beside the title, the controls centred
    under it with the picker's short label beside its toggles, 48px slot
    rows, and a 16px gutter around the slots.
  States outside the target add height and may scroll: "Also queued", the
  away line, "Result on the way", the last result's banner, "Save
  positions", a status line, and an opened "How your MMR is set".
- **Under the queue card, one panel; at the room's end, one admin panel**
  (Tim, 2026-10-21: the centred rows stacked under the card, each with its
  own button, and the admin rows right-aligned one by one with the bot's
  status loose below them, looked sloppy beside the card).
  - **Queue tools** (`QueueTools`, `src/components/inhouse/queue-tools.tsx`):
    tiles side by side from md, stacked on a phone, each an icon, a title, a
    one-line description and its control at the end: "Invite friends" ("Copy
    queue link"; [inhouse](inhouse.md#queue)) and, for a signed-in viewer on
    a desktop browser, "Desktop alerts" ("Turn on", or an "On" badge and
    "Turn off", or "Blocked"; [inhouse](inhouse.md#the-room-client)); the
    invite spans the panel without it. The footer says tab switching keeps
    your spot, led on a queued phone by "Listen for the ready check". It is
    under the card, so it costs the first screen nothing.
  - **Admin tools** (`InhouseAdminTools`,
    `src/components/inhouse/admin-tools.tsx`), for admins at the end of the
    room in every stage: an "Admin" header linking "Players' medal & MMR",
    then one row per tool: "Remove from the queue" while anyone is queued,
    "Void the last result" between games, and the lobby bot's status with
    "Check bot connection" (`DotaLobbyRecovery`, which the page mounts for
    admins and passes in as `botStatus`).
- **Two live games share the room** ([inhouse](inhouse.md#two-games-at-once)):
  a player sees their own game, with the other folded to one line under it; a
  spectator sees the next-game queue card, then each live game read-only,
  named "Game N" once two are live. Only one pinned clock bar ever shows.
- **Each stage after the queue is one compact card, side by side where the
  screen has room** (Tim, 2026-10-31; [inhouse](inhouse.md#the-room-client)
  has the words). The ready check: the question, its clock (beside the
  heading at every width) and the answer, with the ten as two columns of
  slim tiles beside them from lg. The vote: the banner with what it would
  decide now, then the three methods beside the nominations from lg (slim
  rows on a phone, the hint left to screen readers while a card shows its
  pair). The draft: the turn, its clock, the snake and the last pick in one
  banner, the pool first in the DOM, the teams beside it from lg
  and over it, side by side, below that. Set up: one card, "Teams are set!"
  with the bot's status, seat count and buttons beside the rosters from lg,
  each player's seat on their own row ([inhouse](inhouse.md#game-setup)). All
  of these fit one screen ([inhouse](inhouse.md#the-room-client)).
  Play: one banner with "Game over" at its
  end and the result checks in one row, the rosters, then the lobby folded.
  Between games the viewer's last result is a card over the queue for ten
  minutes (both sides, Elo changes, the MVP).
  The player's own side's roster says "Your team".
- **A game marked over gets its own card** ([inhouse](inhouse.md#game-over-result-pending)):
  "Result on the way" above the queue between games, a slim strip (the
  checks in its row, the teams under "Who played"), folded to one line with
  no controls while the viewer is queued or in their next game, named by
  `#code`. The last result's banner puts the scoreline on its own line on a
  phone and the buttons under it. Positions show on every player row, in the player's order of
  preference (`RoleBadges ranked`, first choice ringed): `labelled` on queue,
  roster and matchup rows; the vote and draft-pool buttons, whose label
  replaces their contents, carry them (and "fills Pos N") as an
  `aria-describedby` description. The picker sits in the queue's join
  controls only, its unsaved choice held by the room like the typed MMR.
- **`SceneStats` uses the same memoised `loadBoardStats` as the Discord
  board,** so channel and site agree on counts, last result and MVP. Use
  `inhouseEndedAt`/`inhousePlayedAt` (`src/lib/inhouse-history.ts`) for game
  times, never the lobby's `updatedAt`.
- **Recent results are `<details>` summarised by the scoreline,** with the
  anchor id on the `<details>` so `#result-<id>` jumps land. The newest opens
  itself from 64rem up (`recent-result.tsx`); on a phone its ten player rows
  ran about two screens, so it starts folded like the rest.
- **An inhouse history row on a phone puts the MVP and Box score on one line,**
  and its OpenDota link is the one in the open box score.
- **The OpenDota guide opens only for viewers with public match data off**
  (`User.fhUnavailable`); closed for everyone would hide it from its audience.

## The admin page layout (`/admin`)

- **A long signup list shows a phone its first 12 rows, then "Show all"**
  (`PHONE_ROWS`, `admin-signup-review.tsx`; it was 37 open rows, 8,100px). The
  rest stay in the page, folded with CSS, so an unsaved edit survives. Any
  search, filter or sort shows everything it finds, and the people finder and
  the shortcuts unfold the list before they jump. From `md` the list scrolls
  in its own box.
- **Once a kickoff has passed, a match row's kickoff editor folds to
  "Kickoff <time> · change"**, so the score and Auto-fetch lead.
- **Seven fixed tabs, one route each:** Overview (`/admin`), Season,
  Matches, People, Inhouse, Discord & news and System
  (`src/lib/admin-tabs.ts`, `ADMIN_TABS`). The tabs and their order never
  change with the phase; a card only folds, opens or is absent, and a tab
  with nothing this phase says why (Matches before the auction). Tim's call,
  2026-11-23: the one page had reached ~25 cards and 22 jump chips whose
  order moved between phases.
- **One map says where every card lives** (`ADMIN_SECTION_TAB`, by anchor),
  and every link to a card is built from it with `adminHref("adm-…")`: the
  to-do card, Tonight, the draft room, /schedule, /seasons, the match page
  and the medal-approval Discord message. Inside a card, a plain `#adm-…`
  hash may only name a card on the same tab. `admin-copy-guard.test.ts`
  checks that each mapped card renders on its tab and nowhere else, and
  that every link names a mapped card.
- **Old links still land.** `/admin#card` (bookmarks, Discord messages
  already sent, pages cached before the tabs) is forwarded by
  `AdminHashForwarder` on Overview to the card's tab, keeping the query and
  the anchor (`adminForwardHref`). Retired anchors (`#adm-record`, the stray
  `#playoffs`) land on the card that took over.
- **Every tab is its own server page** that calls `loadAdminContext()`
  (`src/components/admin/admin-context.ts`, cached per request) and, unless
  `gate` is `"admin"`, returns `AdminGateScreen` (sign-in for nobody, an
  access notice for a non-admin). Each sets `maxDuration = 60` like /admin
  always has, since Server Actions inherit their page's budget, and renders
  inside `AdminFrame tab="…"`. The copy guard fails a tab that skips any of
  these.
- **The tab bar** (`AdminTabs`) wraps onto a second row on a phone instead
  of hiding tabs off the edge, pins under the site header from `lg`, and
  shows each tab's to-do count from Overview's list (its name reads
  "People (1 to do)"). The three subpages (activity, health, data quality)
  show it without counts: they stay light, and the health page reads only
  its own service.
- **Overview is triage:** the To-do card (`AdminAttention`: the next step,
  the missing-ticket warning, every Needs attention line and the matches to
  review, each linking to its card's tab), Tonight, and the phase card. The
  offseason shows one card pointing at Season.
- **Season reads first.** Settings (`season-settings.tsx`) is one card of
  rows, each the setting's name and current value, with Edit opening that
  one form underneath (name, match night, soft MMR limit, draft settings and
  clocks, series lengths); they used to fold away inside Overview's phase
  card, which now keeps only the phase. The Season format card is open until
  a layout is saved, then folds to that layout's line, and stays folded from
  the auction on, when the team count is final.
- **The auction is its own card on Season** (`draft-controls.tsx`): what it
  can do now leads (on draft night Go to draft room, Pause or Resume, Void
  live lot and Undo last sale; before it Start draft, Randomize order and
  Refresh player data now, then the preflight), and Abort draft folds under
  it while no result exists. Once the season has moved past the draft the
  card folds to what it sold. Captains are made in Signups and kept in
  Teams, both on People (`signup-controls.tsx`, `team-controls.tsx`); until
  2026-11-24 one Captains & draft card held all three, so signup review sat
  in a setup card all season and Abort sat under the season builder.
- **Results lead Schedule & results once the round robin exists:** the
  weeks come first (finished ones folded), and Schedule tools (Move a match
  night, Breaks, the season builder and its groups) fold under them. Before
  it exists the builder leads, since generating it is the job.
- **People is one list, "Everyone in the season"** (2026-12-28): players,
  captains, standins and roster members with no signup, one line each with
  their team, medal, MMR and anything that needs review; the filters and the
  name search narrow it. The line opens to everything an admin can do to that
  person: medal and MMR, signup changes, and their roster moves (sign,
  release, swap, withdraw: `PersonMoves`), so no move starts by finding a
  name in a dropdown. Teams under it is a compact list, one ruled line per
  team with its tools.
- **Inhouse holds everything inhouse:** the night, the Inhouse players card
  (search any player by name, Steam ID or link; the queue and recent
  players; each row's inhouse MMR, medal and ban), the Inhouse bans card,
  and Inhouse Discord. `/admin/inhouse-players`, its own page until
  2026-11-24, forwards there and keeps a search.
- **A long list can be searched:** Signups' player list gets a name search
  past eight rows (`nameMatchesQuery`), beside its Needs review filter.
- **A link opens a folded card on arrival.** `AdminFrame` mounts
  `SectionHashReveal` (section-nav.tsx) for the tab's anchors with
  `openNested="marked"`: it opens and scrolls to the card the hash names,
  and inside it only a folded `AdminSection`, never a danger fold or an edit
  form. Every jump target carries `scroll-mt-40 lg:scroll-mt-56`.
  Like every jump on arrival it waits while React still holds the target in
  its hidden streaming container (`stillStreaming`): scrolling there does
  nothing, and counting it as done left the reader at the top.
- **One file per card.** Each card and its helpers live in
  `src/components/admin/` (`season-controls.tsx`, `draft-controls.tsx`,
  `schedule-controls.tsx` and so on), over the shared loader
  (`season-admin-data.ts`), the visibility predicates
  (`season-admin-rules.ts`) and `AdminSection`/`AdminAnchor`
  (`admin-section.tsx`). A guard that pins the admin reads the whole area
  through `adminPageSource()`, and one card through `declarationSource()`.
- **A match is one line, whatever its state** (`AdminMatchRow`,
  `src/components/admin/match-row.tsx`, 2026-12-28): the teams, the score or
  the kickoff, and a badge when it needs something ("Result due", "No time
  set", "Cover needed"). It opens to the result and its imported games, the
  kickoff and the standins. The row's id stays inside, so "Manage game →" and
  every attention link open it. One element for every state: a row that
  swapped wrappers as its result saved would remount its form.
- **A missing result can be entered from Overview** ("Enter the result",
  `EnterResult`): the same controls, without leaving the to-do list.
- **Standin cover sits on the match it is for** (`adminCover`,
  `standin-controls.tsx`). The Standins card keeps what is not about one
  match: who can play and the season's playoff pool.
- **Inside a row each fact is said once:** no second "final" badge, and no
  "read-only" on every imported game under a row that already says why.
- **Season-wide diagnostics are their own pages:** `/admin/data-quality` and
  `/admin/health`, linked side by side from System's League reports (a
  `flex-wrap` row with `gap-y-2`). League health is server-rendered
  `SectionTitle` and `StatStrip` bands with a note list under each; see
  [admin-and-operations](admin-and-operations.md#league-health-adminhealth).
- **The admin jump menu goes as soon as a tool is chosen** (`AdminJump`): no
  Go button, and the menu resets, so the same tool can be chosen again.
- **Rarely touched cards fold.** Discord, league id, news, security,
  historical records, database performance, the season handoff and similar
  are `AdminSection`: a `<details>` whose `<summary>` keeps the title as a
  visible heading.
- **Never put a `<button>` in a `<summary>`:** it toggles instead of
  submitting.
- **Links and cards share one visibility predicate**
  (`rosterMovesVisible` and friends, gathered in `loadAdminContext`'s
  `sections`), so a to-do never links to a card this phase doesn't show.
- **Density:** cards sit 20px apart, and a folded `AdminSection` summary is
  set like `CardHeader` (`px-4 py-3`, same title and subtitle sizes), so a
  folded section and an open card share one left edge. The phase card's
  counts and the phase stepper share one `StatStrip` band.
- **A row's disclosures share a line, and the opened one takes the width**
  (`flex flex-wrap` plus `[&>details[open]]:basis-full`): a captain's Edit
  team and Hand over captaincy, and a signup's chips beside Edit medal & MMR.
  Stacked, each summary cost the row a line.
- **Result rows put each label on its field's line** (Kickoff time; Dota
  match ID or URL from `sm`), and a phone keeps the match id field beside
  Add game. `MatchResultRow` and `MatchImportControls` are shared with the
  match page, which gets the same rows.

## The match page (`/matches/[id]`)

- **A loader plus one file per card** in `src/app/matches/[id]/`. `load.ts`
  loads the match (teams, games, bookings, season) once; `page.tsx` passes it
  and the viewer to each card; draft status, rosters and OUT check-ins are
  React `cache()` reads. No card re-reads match, season, draft or viewer.
  `match-page-guards.test.ts` pins this and reads the whole folder with
  `folderSourceFiles` (a glob cannot spell `[id]`).
- **Shared components on the page follow the same rule.** `AdminMatchTools`
  takes the season from the page's match and the draft status from the
  request-cached `getSeasonDraftStatus` (also guarded); only its /admin-shaped
  reads (rosters, standin pool, bookings, named OUTs, open reschedule) are its
  own. `GameIdentityEditor` gets the viewer from the `cache()`d
  `getSessionUser`.
- **`MatchPreview` renders while a match has no games and is not COMPLETED:**
  the stakes banner, then the Matchup card (rosters, recent form, prior
  meetings: who is playing is what people open it for), "Lineups and
  comfort heroes", then the tale of the tape and record watch in a fold.
  When both teams' playoff fate
  is already settled the stakes are one line. A COMPLETED match with
  no games says it was a forfeit ruling or a manual score.
- **The tale of the tape** (`tale-of-the-tape.tsx` over the pure
  `src/lib/tale-of-the-tape.ts`) compares the two teams' season: the regular
  season's record with the table place (a playoff seed from
  `seedsFromFirstRound` in the knockouts), games won across every completed
  series, roster MMR, and kills, KDA, GPM and game length from the box scores
  of each team's own side (`radiantTeamId`/`direTeamId`, complete box scores
  only). A row shows only when both sides have its number, and the card only
  with two rows or a road, so week one goes straight to the rosters. Bars
  grow outwards from the label column in each team's hue; the leader's is
  solid. A knockout series adds each side's road (`playoffRoad`): the series
  it won in the rounds before this one, each linking to its match. It never
  shows the community pick'em split (`pickemControlFor`'s rule).
- **Record watch follows the tape**
  (`record-watch.tsx`, rules in `stats-and-side-games.md`): up to three of
  tonight's players (`matchNightRoster`: standins in, covered players out)
  whose career best is within reach of a league record, each a profile link
  and one line of stored marks. The card is props-only and stays out of the
  jump bar. The record book is read in `page.tsx`'s body
  (`loadRecordWatchBook`: the cached book the profile reads, mapped as
  `/records` maps it),
  only for an upcoming fixture of the active season, and passed down: inside
  a card's Suspense the cached read once hung the stream.
  `record-watch.test.ts` pins the order and the hand-off.
- **The season lobby bot's panel has two render sites, never both for one
  viewer** (off unless `DOTA_SEASON_LOBBY_BOT_ENABLED`): captains get it with
  Create/Start in Captain tools; other players, booked standins and admins get
  `lobby-panel.tsx` (`seesPlayerLobbyPanel`, `lobby-access.ts`, matching who
  `resolveDotaLobby` lets view it).
- **A captain's scoreboard carries jumps to their cards** (`<nav
  aria-label="Captain shortcuts">` over `captainJumps`,
  `src/lib/match-captain-jumps.ts`): "Find a standin", "Change the time" and
  "Set up & report" (or "Record next game", or "Captain tools" while results
  are closed). "Find a standin" goes to the game on the Standins page, where
  every standin control lives (`captainCardHref`); Captain tools keeps a
  Standins summary card at `#match-standins` that links there. The one button used to read "Set up & report" three days before kickoff, so
  nothing said the page could find cover or move the match (audit,
  2026-11-10). Days out, cover and the time lead and nothing is primary; from
  `MATCH_NIGHT_LEAD_MS` (3h) before kickoff, and once a game is in, lobby
  setup and reporting lead as the primary. Each jump shows only while its
  card would take the action (`captainCardsOpen`: the cards' own
  `standinAssignmentOpen` and `matchLogisticsOpen` gates).
- **What you came to do sits above the numbers** (2026-12-27). An unplayed
  match's check-in (`match-checkin.tsx`) is straight under the scoreboard,
  not streamed, so it never lands under a thumb; a live series has
  `LiveSeriesCheckin` in the same place. Captain tools come before the
  preview and the box scores. Both used to sit below them.
- **The games are one card with a tab per game, then Totals** (`#game-index`,
  `match-games.tsx`, 2026-12-28): each tab wears its winner's crest, and
  `#game-<id>`, `#radiant-<id>`, `#dire-<id>` and `#series-totals` open theirs.
  They used to run one under another, about five phone screens for a Bo3.
- **Everything about watching or covering the match is one fold, "Watch and
  stream"** (`#match-watch`), its line naming what is inside: clips, planned
  casters, replays, stream graphics. A live stream still leads the page. An
  old link to `#highlights`, `#cast-plans` or `#match-overlay` opens it.
- **On a phone, Compare teams, Broadcast plans, OBS graphics and Submit clip
  open from More** (`more-menu.tsx`) beside Share; from `sm` they are in the
  row above the teams.
- **The scoreboard's crests are the header's centrepiece:** each sits over
  its team's name at every width, about 110px on a phone, 140px from `sm`
  and 190px from `lg` (`TeamSide`; they were 64px, and from `lg` the row was
  name, crest, score, crest, name). Tim asked on 2026-11-01 for the logos to
  be a big part of the page. The crest is `fluid` (`TeamCrest` sized by its
  classes) inside a capped `w-full` frame, so on a phone narrower than 390px
  it shrinks with its column instead of pushing into the score.
  `team-crest.test.ts` pins it.
- **Before kickoff everyone gets the ticking clock** under the scoreboard
  (`<KickoffCountdown>` over `kickoffClock` in `countdown.ts`), not only the
  two teams' players: an unplayed fixture of the active season, gone once
  there is a score, a live game or "Awaiting result". The server renders
  empty boxes and the browser fills them (`getServerSnapshot` is null), so
  hydration never mismatches; its spoken name gives minutes, never seconds.
  `kickoff-countdown.test.ts` pins both render sites.
- **Players can stream a match from Schedule or its match page.** With
  Twitch configured, `match-streams.tsx` offers a signed-in player a choice
  of eligible matches and one-tap switching. A verified live match shows
  near the top of Home with teams, score, streamer and a watch link. The
  match page lists every perspective and loads one Twitch iframe on demand.
  Below 400 pixels of available width it offers the direct Twitch link.
  A saved link to a caster who moved points to the new series. A removed
  listing never embeds the old channel. The same rule applies to playoffs
  and finals. A saved league URL, a scheduled kickoff, a linked account or
  a live game result alone cannot put a watch link on a match.
  [Live streams](discord.md#live-streams) covers setup, timing and Discord.
- **The viewer controls playback.** `MatchStreamPlayer` creates its iframe
  when someone selects **Watch here**. It uses the verified channel login
  and the browser's hostname for Twitch's `parent` parameter. Removing the
  channel from the match removes the player on refresh.
- **A box score line is `BoxScoreLine`** (`box-score-line.tsx`, the page's
  one client piece of a box score): hero, player, K/D/A and the report letter
  on one line, two teams of five to a phone screen. The whole line is a button
  that opens the player's farm, items and report card; from `@lg` (each side
  is an `@container`) the line itself has room for more farm.
- **An opened line shows the player's items** (`ItemStrip`) when the game
  stored them; older games show none until the backfill reaches them.
- **The recorded net-worth bar sits between the two totals** at every width,
  with who leads and by how much over it.
- **The preview's Matchup and Scouting report stay full width, one above the
  other.** Each is split home | away inside, and their heights follow the
  data (check-ins, comfort picks), so side by side from `xl` left a hole
  under whichever was shorter. A team header lets its form strip wrap under
  a long name.
- **Everyone sees who makes the lobby, on the scoreboard.** Under the kickoff
  time, "Lobby host: <home captain> (<team> captain) · Backup: <away
  captain> (<team> captain)" names both captains, each linked to their
  profile and "you" for the viewer's own (`matchLobbyHosts`,
  `lobbyHostShown`: the active season's series until it is final). Before
  2026-11-21 only the two captains were told, at the page's bottom, and only
  the home team's name; Tim asked for the captain to be named for everyone.
- **Both captains always get a "How to host" line built from data**
  (`src/lib/match-hosting.ts`, tested): the home captain hosts, named
  (`hostCaptainName`),
  `LEAGUE_CONFIG.gameServerRegion`, `LEAGUE_GAME_MODE` (the mode the lobby bot
  also sets) and the match's own `bestOf` (`seriesLobbyRule`). A ticketed
  season makes it the first line of the lobby checklist; a ticketless one
  adds `NO_TICKET_RESULT_NOTE`, pointing at Report your result, whose subtitle
  says to send an admin the score if nothing finds the game (never "no admin
  needed", never "public match history is enough"). Each step is said once.
- **`DotaLobbyControls` takes an `audience`.** "host" (default: inhouse
  players and season captains) always renders, so the people who make the
  lobby hear that the bot is missing or failing. "player" (`lobby-panel.tsx`)
  renders only once the bot answers with a lobby (`lobbyPanelVisible`): those
  viewers can't fix the bot or the ticket, and the manual steps are not on
  their page.
- **The panel's seat list shows only while the bot reported seats, with the
  lobby ready or Dota starting the game (`lobbyListVisible`), and its invite
  copy and buttons only while it is ready, the invite and Start buttons only
  with no release pending** (`docs/DOTA-LOBBY-BOT.md#lobby-invites`;
  source guard `dota-lobby-controls.test.ts`). Otherwise, as from an older
  bot, the "Join through Dota → Play → Custom Lobbies" line stays. Its
  background reads never disable a button, and an action's failure toasts
  rather than showing inline, where the next read would clear it (the
  panel's rates and its action lock: [inhouse](inhouse.md#game-setup)). "Who's in
  the lobby" is a list of `lobbyPlayerRow` texts ("(you)" on the viewer's);
  "Re-invite missing players" and "Send me an invite" render only through
  `reinviteMissingOpen` and `selfInviteOpen`; invite results toast through
  `inviteResultToast`, and a lost answer through `inviteUnknownToast`. The
  browser sends only kind, id and action, never invite targets, and the
  panel shows the route's fixed messages, never a caught error's text. The
  list's names are plain text, an exception to "every name is a link": its
  row carries no user id.

## League TV (`/watch`)

Open the regional TV guide from the header, search, a live listing or a
Discord card. The count beside **TV** opens **Who’s live**, grouped by league
matches and player streams. A Watch click carries the selection across
in-app navigation once. TV verifies the match and channel before starting
the player. Copied links, new tabs and ordinary guide visits wait for a click.

TV has five tabs for people watching (`TvNav`, `src/app/watch/tv-nav.tsx`):
**Live** and **Upcoming** switch between the channels and schedule already
loaded in the guide, **Replays** opens full games, **Clips** the community
highlights and **Casters** lists the league's streamers. Replays and Clips
keep the team, player or series someone was looking at. Browser back and forward preserve the selected
tab. **Stream a match** is one button beside them: it opens the pages for
streamers, with two tabs of their own (`StreamNav`), **Go live** (the studio)
and **OBS graphics** (`/overlay`).
Browsing TV, including the channel directory, keeps the live players mounted.
Starting a replay or gallery clip replaces live playback.

- **Watch two series** opens the preferred angle of each of the first two
  games in the filtered list. **Watch two streams** also works for player
  streams. When several people cover one game, Home, Schedule and the
  match page offer a link to watch their angles together.
- The star follows a broadcaster ([Following](#following-mefollowing)).
  The **Following** filter includes followed channels, players and teams, and
  **My teams first** brings followed teams' games forward.
  Direct match invitations keep priority. Signed-in viewers can jump to
  followed broadcasters and still see the whole list. **Cast + POV** and
  **Two POVs** share ready-made pairs. **Rival POVs** requires two verified
  streams from opposing rosters. A shared invitation lists the games,
  broadcasters and available kickoff times in the recipient's time zone.
- **Add stream** searches the current live list without leaving theater or
  fullscreen. Add up to four streams or choose which one to replace.
  **Change** on a player switches just that feed. **Solo** in the guide
  replaces the grid. Extra feeds and replacements start muted.
- Two players share the full page width equally when they fit. Use
  **Swap sides** or drag a numbered handle onto another player. Clicking a
  handle moves it to the next position. Drag the divider or focus it and
  use the arrow keys to resize. Double-click it or press Enter for equal
  halves. **Stack** puts one stream above the other. TV stacks them
  automatically when two 400-pixel players won't fit side by side. Layout,
  divider position and the interactive player's volume stay in this browser.
- The viewer's tab remembers the last selection in session storage.
  Return to the guide or the original match link to resume verified feeds.
  If a broadcast ends and someone else is covering the same series,
  **Continue with** offers another angle without interrupting other feeds.
  Theater and fullscreen stay open with replay and highlight links.
  Narrow phones list the last selected channels with direct Twitch links.
  Rotate to landscape to resume when at least 400 pixels are available.
- **With nobody live, one card says "No live streams right now" and what
  comes next:** the next planned broadcast with its countdown and reminder,
  else the latest replay, else "Nothing planned yet" (`data-tv-next`,
  2026-12-28). The upcoming games follow it, when there are some.
- **TV has one spoiler switch.** Hide results sitewide is offered beside the
  "hidden here" line once Hide scores is on; while the whole site hides
  results, Reveal results is the switch.
- **Hide scores** hides scores and standings on TV. **Hide results sitewide**
  also conceals results in league pages and notifications in this browser.
  Use **Reveal results** in the header to turn that off. This preference
  leaves account-level score settings and Discord messages alone.
- **Player streams** lists verified Dota 2 broadcasts shared independently
  of a fixture. Open **Stream a match** to manage
  [personal streams](discord.md#streaming-pubs-and-ranked-games).
- `getTvGuide` supplies the current league tables, crests, and schedule.
  `loadTvCoverage` supplies live channels. Casters choose Player POV,
  Spectator or Commentary when they share and can update that choice.
- **Share multiview** copies the current channel order in up to four
  `view` parameters. Divider size and audio stay local. Opening a link
  checks each match and broadcaster against the current verified listings.
  A shared `?channel=` link can bring a verified channel to the front. Playback
  always requires a click. A switched or expired channel drops out of the
  viewer's selection on the next refresh. A score change leaves players
  running. TV compares the public stream digest rendered on the page with
  the existing read-only heartbeat, including its first response.
- `tv-selection.test.ts`, `tv-guide.test.ts`, `e2e-mid/tv.spec.ts`, `e2e-mid/tv-navigation.spec.ts`,
  `e2e-mid/player-streams.spec.ts` and `e2e-mid/match-stream.spec.ts` cover
  listing, playback and sharing.

### Watching a series

The live count, header menu, profile rings and team and playoff links reuse
the existing status heartbeat. The in-player picker filters the guide's
verified channels in memory. Moving and resizing change CSS positions
while each Twitch iframe stays in the same DOM slot. These controls add
no polling, database reads or writes. Each heartbeat checks the age of each cached Twitch
verification against TV’s five-minute limit. If the worker pauses, expired
channels disappear on the next poll even without a cache invalidation.
Where several people cover a series, the homepage and TV
group the perspectives together. Use `/watch?match=ID` to share a series.
An optional `&channel=login` prefers one camera. If that caster changes
games, the link keeps the original series. Personal streams are separate.

Use **Listen** for audio focus. After the viewer starts a stream, the
[Twitch player API](https://dev.twitch.tv/docs/embed/video-and-clips/)
can switch audio in place and read the local mute state. If the script
is blocked, the basic embed reloads affected frames to change focus.
**One video** keeps the listening feed and unloads the other players.
Switch feeds with the channel buttons or restore the grid.
**Chat** opens one [Twitch chat](https://dev.twitch.tv/docs/embed/chat/)
beside the players or below on narrower screens. Chat starts closed
and the league never receives its messages. On screens at
least 800 by 535 pixels, the primary feed can continue in a mini player
during in-app navigation. A reload ends playback. On a smaller screen use
the Twitch link when the embed would be too narrow. Spoiler preferences
apply to league controls. Video, player names and Twitch titles can reveal
results. Chat messages can also reveal results.

**Latest replay** uses a cached lookup
of at most four recent candidates. The archive checks sharing on arrival.

**Admin → System → TV and spectator feedback** shows approximate counts
since this server process started. Each player open, confirmed playback,
blocked start, offline or timed-out start, basic embed, multiview start,
guide visit, close back to the guide and optional survey response uses a
fixed event name. The same-origin endpoint receives no cookies, page URL,
channel or account identifiers from the client. It increments counters
in memory without a database call. Counts reset on restart. These events
measure actions and can include retries by the same viewer. A browser
with Do Not Track enabled can still send an explicit survey response
and skips all automatic TV events.

### My streaming studio

Open **Stream a match** on TV, in the account menu or in Settings → Streaming.
Sign in and connect Twitch once. A link from a match keeps that match
selected through sign-in and Twitch authorization. The broadcaster supplies
the video, audio, in-game camera and stream delay. Twitch delivers the video.

1. **My next cast** shows the next commitment and its perspective. A link
   from a specific game opens that game instead. **Find a match to cast**
   lists other fixtures with viewer demand, team preferences and existing
   coverage. Searching and filtering run locally on one batch of fixtures.
2. When sharing opens, choose **Share this match** and start your Dota 2
   broadcast on Twitch. **Check Twitch** refreshes an already-running stream.
   **Before you go live** shows the channel, category, perspective, TV
   listing and Discord status. Confirm the overlay and delay against the
   actual broadcast.
3. While sharing a match, copy a suggested title into Twitch. When verified,
   **Watch my stream** opens the listing and **Copy watch link** copies its
   spectator URL. Switching updates the listing and overlay. Switch the game
   feed in Dota too. Stopping match sharing leaves Twitch running.
4. To share personal Dota 2 games, choose **Show on TV** once. A selected
   match takes priority and personal listings resume when match sharing ends.
   Set automatic Discord announcements separately.

### Casters and replays

Offer to cast for 24 hours, 7 days or 30 days. Volunteers and previous
league broadcasters appear under **Casters**. The short note and preferred
team are public on a caster profile. Choose Off to stop volunteering.
Only the total number of thanks is public. Each account can give or
withdraw one thanks per other caster. Series milestones count distinct
fixtures, including when a caster restarts the encoder.

**Replays** shows playable full games; include broadcast history for past
coverage. **Clips** is its own tab, for community highlights.
Existing archive and highlight URLs still open the corresponding view.
Only the active format loads results, one page at a time.
Personal broadcasts and plans alone never count. Browse by season, team
or caster. A player profile links to their recorded appearances and the
match page links to its coverage. Disconnecting Twitch removes that
channel’s history, availability and thanks.

Replay sharing starts off. Enabling it includes matching public broadcasts
in the previous 90 days and future matches. Choose **Watch replay** to play
in the page or open Twitch directly. The starting offset reflects when
match sharing began.
With sharing enabled, owners can mark game starts and up to eight moments
from Studio. Live marks use the server clock and an ownership check.
Only the existing broadcast chapter field changes. Owners can correct
timestamps from the start of the video in the archive. Choose a perspective
and a numbered game or moment to jump to the relevant section without a
description giving away the result.
Hiding replays removes links from the league site. Twitch controls recording
and retention.

Public page views use the league database. The existing active worker can
check one opted-in channel per 15 minutes per process. It looks through
up to 100 recent public archives using both Twitch user and stream IDs.
Recent recordings are eligible for hourly rechecks, older ones daily.
Idle leagues do not wake to fetch videos. **Find my replays** requests a
manual refresh, limited to twice per minute per caster. The site stores
identifiers and timestamps and never downloads recordings.

### Planning a broadcast

On TV, filter **Upcoming** matches by **My plans** or **Planned casts**.
Switching filters updates the address without interrupting playback.
**My casts and reminders** on Following opens `/watch?plans=mine#tv-schedule`.
An early broadcast leaves saved plans accessible until the planning window closes.

Select **Volunteer to cast** on an upcoming game or open **Stream a match**
and find an available game in Studio. Choose a perspective and confirm
**Volunteer to cast**. Each caster can reserve one perspective per series
and edit or cancel it. The public listing shows the league name, perspective
and backup status. An overlap warning helps avoid duplicate commitments.
A backup can sign up while the series still needs a primary caster. Multiple
casters may cover the same series. **DM me when sharing opens** is a
separate opt-in for a caster.

Starting one hour before the match, **Share this match** defaults to the
planned perspective. A public listing requires an explicit selection and a
verified live Dota 2 stream. Changing or canceling a plan has no effect
on the current live selection or the OBS source.

**Ask for a stream** or **I’m interested** adds to the public count. A
signed-out viewer gets one sign-in line above TV's list, not one a game. On
Schedule each week says once how many of its matches need a streamer ("Ask or
volunteer"), which filters the list to them; the cards then offer the ask.
**Notify me when live** requests one private Discord alert on verified
coverage. Only the viewer can see their own selection and reminder status.
**Remind me at kickoff** also marks
interest and requests one private message at the scheduled start, even if
nobody streams. Cancel the reminder to keep your interest, or remove interest
to cancel both types of viewing alerts after confirmation. A reschedule before kickoff moves the
reminder. Changing or unlinking Discord cancels it.

The midseason cast test runs with a local database. Run it with
`MID_CAST_REMINDERS=1` to exercise the Discord controls against placeholder
credentials and a loopback endpoint. Delivery tests use a stub.

## Community highlights (`/highlights`)

A signed-in viewer can submit a clip from a live series on TV. Each
submission follows the same match and moderation checks. Select a week
to play up to five different approved moments from the current results.
The reel loads one clip at a time on demand. New approved clips matched
by Twitch broadcaster ID can also appear on that caster’s profile.

On a live or played series, sign in, go to **Match highlights** and open
**Submit a clip** (folded, so the clips lead). Paste a
Twitch clip URL, choose the game and optionally give the in-game clock and
featured player. Preview the clip before submitting. **Add angle** on an
existing play reuses its game and clock. The gallery links back to the
series. Sorting keeps the selected week. Open all angles to share a play
or see its newest clips first.
A linked Twitch channel is only needed to advertise a live broadcast. Anyone
signed into the league can submit an existing clip or upvote it.

Twitch verifies the clip and its Dota 2 category. The site stores its ID and
metadata. The embed opens on demand wherever it fits. Submitting a clip never
adds a live channel to a match. A voter can undo their vote. The most votes
win, with earlier submissions ahead on ties. Weekly and seasonal rankings
update until the season ends. Withdrawals and moderation can still remove clips.

- **Admin → Discord & news → Match highlights** lists pending submissions.
  Verify the actual game, player, audio and title before approving. The owner
  can withdraw a clip and admins can remove it. Five clips per submitter per
  match may be pending at once. Imported participants take priority over
  roster and standin lists when checking a player tag.
- Only approved clips appear in public galleries, player profiles, match
  pages, weekly top fives, league news and season awards. If any are approved
  when the weekly Discord recap goes out, it includes that week's gallery
  link. No clip title, user input or new mention goes to Discord.
- `e2e-mid/highlights.spec.ts` uses a loopback Twitch fixture. The integration
  tests exercise ranking, permissions, submission rules and the news link.

## Stream overlay (`/overlay/[id]`)

### Permanent source for casters

With Twitch connected, open **TV → Stream a match → Permanent OBS overlay**.
Choose Matchup bar, Player cards or Both together. For other layouts, use the fixed match links below. Copy the private link and
add a Browser source with the listed dimensions. Copy the link again after
changing its appearance. The layout is remembered locally on the device.
The private link is never saved to local storage. Once a matchup is visible,
right-click the OBS source, choose **Interact** and press **S** to swap its
sides. This reorders only the displayed snapshot. A new match starts with
the home team on the left.
**Share this match** selects the fixture even during
setup before the broadcaster goes live. **Switch to this match** changes the
graphics. The caster still changes games in Dota. Stopping, disconnecting,
an expired selection or replacing the link clears the source. No channel goes
on the public website until Twitch confirms a live Dota 2 broadcast.

The optional delay (0–600 whole seconds) applies to the entire snapshot
including the countdown and player data. It starts when OBS receives an
update. Changing the delay or match clears the graphics and starts a new
buffer. The first frame also waits the configured delay. OBS users already
delaying the entire feed should leave this at zero.

- `/overlay/channel` uses the same transparent shell as a fixed overlay.
  A private key in the URL fragment lets the embedded browser resolve
  `/api/overlay-source` with a bearer header and no cookies. Treat the
  complete OBS URL as private. A caster can replace a leaked link in
  Studio without affecting the Twitch connection. Link signatures bind the
  league, local channel, Twitch user and revision.
- The source checks the choice every ten seconds while visible. The private
  endpoint is rate limited, never cached, and returns only a selected match
  id or null and the delay. Revocation clears the picture at the next
  successful check. A hidden scene pauses checks and masks the graphics
  until the caster's selection is checked again. OBS hides setup messages
  even if a preview link is pasted. Losing contact clears the graphics
  within 45 seconds. While a match is selected, public data updates at the
  same rate as the fixed source.
- Tests include `e2e-mid/overlay-source.spec.ts`, `overlay-client.test.ts`
  and `test/integration/overlay-source.itest.ts`.

### Caster setup

Open **TV → Stream a match → OBS graphics** (`/overlay`).
No Twitch connection is needed for these links.

- Under **Match overlays**, use **Change match** to search the active
  season by either team. Refreshing keeps the chosen match. Jump straight to a series with **OBS graphics**
  on its match page or **OBS graphics for this match** in Studio.
- **General stream** (`/overlay?general=1`) offers starting, break and
  closing scenes, a crest and a watermark. It opens automatically when
  there are no matches. These sources (`/overlay/league?widget=…`) work
  year-round and skip all match and sync requests.

Pick **In game**, **Breaks**, **Corners** or **Team stats** for a match. Only
the selected graphic runs in the inline preview. Closing the match panel
stops it. Pick **Try your screenshot** on either game layout to check a
local 16:9 capture. **Full preview** opens a separate tab for testing.
Choose **Copy OBS link**, paste it into an OBS **Browser** source and
enter the width and height shown. Each match link stays on that series
and has no added delay. After changing matches or settings on the site,
copy the new link and replace the URL in OBS. Only the permanent source
follows a match switch in Studio.

### Switching sides

- **On the site**, check the teams against the Dota lobby. Home starts
  on Radiant (left). If the away team is Radiant, choose **Swap sides**.
  The tab remembers the order for that matchup across graphics and reloads.
  The copied link stores the starting order (`radiant=away` when reversed).
- **In OBS**, right-click a fixed match source, choose **Interact** and
  press **S** to swap that source. You can also click a scoreboard
  crest. Scores stay with their teams. Reloading restores the link's order.
- With both teams selected, player rotations start with Radiant. To follow
  one roster through swaps, use **Customize this graphic → Show players
  from** and pick the team by name. The game recap always keeps the
  recorded sides, even after teams switch for the next game.

### Fitting the game capture

**For a completely unobstructed 16∶9 picture, use Game frame.** Fit the
Browser source to the whole canvas. On the game capture, use Edit Transform
with top-left alignment and no crop. Scale uniformly to 92.5% of the canvas
and center horizontally at the top. The side ornaments and bottom bar fill
the remaining space. The frame includes its own scoreboard and rotating
cards, so no other overlay needs to sit over the game.

| OBS canvas | Game capture size | X | Y |
| --- | --- | --- | --- |
| 1280 × 720 | 1184 × 666 | 48 | 0 |
| 1920 × 1080 | 1776 × 999 | 72 | 0 |
| 2560 × 1440 | 2368 × 1332 | 96 | 0 |
| 3840 × 2160 | 3552 × 1998 | 144 | 0 |

**For full-size gameplay, use Game scoreboard.** New links start outside
the hero bar. On either game layout, choose **Full preview → Try your
screenshot** with a full-game 16∶9 PNG, JPEG or WebP up to 16 MB.
The image stays in the browser. Press
Esc to return. Check the clock, buybacks, kill counts, gold lead, team
crests and Fight Recap in your layout. Keep standalone corner cards away
from net worth, camera controls, minimap, inventory, notices and the shop.
Dynamic health bars, menus and tooltips can move through either scoreboard
or any corner. Use **H** in OBS Interact to clear that source immediately.

### Sources and controls

| Source | Browser size | What goes on air |
| --- | --- | --- |
| `widget=frame` | 1920 × 1080 | A clear inset game capture with a score, regional identity and rotating cards in a separate footer. |
| `widget=hud` | 1920 × 1080 | Two team logos and **series wins**. Fit the source to the full 16∶9 capture. `dock=wings` puts them outside the hero bars. Omit it for the lower position. |
| `widget=starting` | 1920 × 1080 | Full-screen pre-show with the scheduled kickoff and a countdown in the final hour. |
| `widget=recap` | 1920 × 1080 | Open on the last complete game with recorded sides, score, MVP and player stats. Fall back to the matchup while an import is pending. |
| `widget=break` | 1920 × 1080 | Full-screen intermission with a five-minute return timer. Set `minutes=0` to hide it or use 1–60. |
| `widget=ending` | 1920 × 1080 | Closing scene with the series result once final. |
| `widget=corner` | 360 × 76 | Rotate through player picks, MVP, team form, results and league stats. Hide between cards with `rest=30`. |
| `widget=mini` | 200 × 50 | Place the two crests and series score together in a free spot. |
| `widget=seal` | 96 × 80 | Regional league crest with a subtle glint. |
| `widget=strip` | 460 × 90 | A small rotating player nameplate, team crest and season KDA. |
| `widget=bug` | 320 × 90 | The regional emblem with a sliding website address. Click to keep just the emblem. |
| `widget=matchup` | 1620 × 250 | Crests, form, records, standing or seed, score, live status and earlier meetings. |
| `widget=players` | 1020 × 400 | Tonight's player cards with positions, medal, impact, MVPs or KDA and hero picks. |
| No widget | 1620 × 650 | Both the matchup bar and player cards, including on existing links. |

- For a different spectator layout, `gap` is the clear space between
  pennants and `top` is their distance from the top edge, in pixels at
  1080p. Defaults are 220 and 70, or 960 and 0 with the outside dock.
  Custom offsets change the clearance. Check them in **Full preview**.
- **H** hides or restores the HUD, mini scoreboard, corner, player strip,
  crest or watermark on air. Click the corner card to skip to the next one.
- Set `feed=auto|players|teams|league` on the corner or frame. The frame
  skips the extra score card. On a standalone corner, `rest=0` keeps it
  visible continuously. Set 1–120 seconds of transparency between cards
  for occasional appearances. **Space** during a gap restores the card
  and holds it.
- Full-screen match scenes rotate through matchup, lineups, player
  comparisons, season facts, most-played heroes, lineup leaders and a
  game recap when data is available. Click a scene name or a player in
  a lineup. **↑ / ↓** steps through the player pairs. **← / →** navigates
  the scenes or individual cards. **Space** holds or resumes rotation
  while the countdown continues. **R** restarts the break. **+ / −**
  adjusts the clock by a minute. A break starts fresh when shown and
  the timer resets on OBS activation, including a take from Studio Mode.
- `seconds=` sets the rotation from 4 to 60 seconds (scenes default to 12,
  cards to 9). `side=home|away` filters player cards, the spotlight and
  corner or frame rotations by team. `notes=0` hides the ticker. Copied
  links omit the preview guides.

### Implementation

- **It must cost the server next to nothing** (built for Vercel's Hobby
  plan, DECISIONS.md; the box shares one vCPU between both leagues).
  The caster's preview and OBS load the graphic. Twitch viewers receive
  it as part of the video. The `/overlay/[id]` page route reads no database
  and carries a day-long edge lifetime. The data route
  (`/api/overlay/[id]/[rev]`) carries its version in
  the path: the result cursor `/api/sync` publishes and, until the series is
  decided, a 10-minute bucket (`overlayRevision`) that catches a late standin
  or a retimed kickoff, so each version could be cached once for everyone.
  On the box no edge caches them (the zone has no Cache Rules), and an open
  overlay's few requests are cheap. Because a version is whatever the caller
  types, one address gets 60 data reads a minute
  (`PUBLIC_GET_LIMITS.overlay`, `src/lib/public-get-limit.ts`; a 429 before
  any database work, which the page treats like any failed read: it keeps
  what it shows and asks again on its next poll). The data route keeps no
  memo: keyed by version, a made-up version walks past it, and keyed by
  match, it could hand a new version the answer from before the result that
  moved it. The page reads `/api/sync` every 30
  seconds, asks for data only when the version moves, and asks for nothing
  while OBS hides the source. Never add a per-poll database read, a cookie, or
  anything that differs by viewer to either route.
- **It sits outside the site's layout on purpose.** A route handler returns
  the whole page (`overlayPageHtml` in `stream-overlay-page.ts`): no header,
  footer, analytics or session read, a transparent background, Oswald's latin
  file embedded, and the JS and CSS in `src/app/overlay/`
  inline, read by literal paths (`route.test.ts` checks they exist). They
  stay under `src/`, never `public/`: the release classifier reads a new
  `public/` HTML or JS file as an unknown path, a maintenance release.
- **Plain JavaScript for OBS's own Chromium**, which can trail Chrome by
  years: `overlay-client.js` is `// @ts-check` JavaScript (tsc checks it
  through its test) with nothing newer than Chromium 103, text set only
  through `textContent`, HTTPS images and validated local artwork (`safeImageUrl`) and one `fetch`
  with a timeout (`overlay-client.test.ts` pins all three). Every size is in
  rem off a root size that follows the source's viewport, so a source of the
  size in `OVERLAY_WIDGETS` fits its layout
  exactly; `stream-overlay-page.test.ts` reads `overlay.css` to keep them
  equal.
- **Public facts only, like a link picture:** no MMR, contact detail or
  check-in answer (`stream-overlay.test.ts` pins the player card's keys).
  Every rule is the site's own, in the pure `stream-overlay.ts`:
  `projectPlayoffField`, `seedsFromFirstRound`, `recentForm`,
  `seriesWinStreak`, `matchNightRoster` (who plays tonight; the overlay only
  orders them, a standin in the covered player's seat), `summarizePlayerGames`
  over complete box scores, `fantasyPoints` and `gameMvp`.
  `stream-overlay-service.ts` loads it, the season's games through
  `getPublicGameSnapshot`. The recap joins the last game by start time to
  its verified box score and recorded sides. Missing or inconsistent game
  data suppresses that panel. League totals use complete box scores and
  hero stats use known drafts, following `/meta`. The kickoff is on the league's clock with its zone
  named: a stream is watched from everywhere.
- **Tests:** the units above and both routes' `route.test.ts`,
  `test/integration/stream-overlay.itest.ts`, and
  `e2e-mid/stream-overlay.spec.ts` (the source builder, side changes,
  timer, player selection, transparent game area and bounded network
  reads). `e2e-mid/stream-hud-fit.spec.ts` checks rendered pixels during
  and after the entrance animation and verifies local screenshot fitting.

## Stats pages (`/leaders`, `/meta`, `/records`, `/hall-of-fame`, `/seasons/[id]`)

- **The season archive has a jump bar** (`SectionNav`: Standings, Playoffs,
  Tiebreakers, Awards, Results, Rosters, whichever exist, from three): it is
  the longest public page and had no way to reach a part of it on a phone.
  Its rosters start folded there (`AutoOpenDetails` with `sectionJump`, open
  from 40rem), and the Rosters tab opens them.

- **The stats tab bar is one row at every width** (`stats-nav.tsx` over
  `PageTabs`): Leaders, Heroes, Records, Careers (the Hall of Fame, once
  there is a champion) and Compare. The tabs share it as equal tracks (`grid-flow-col auto-cols-fr`) and a long label
  takes two short lines on a phone. A 2x2 grid spent a second 44px row on the
  same four links.
- **/leaders is one ranking any stat can sort, for players or teams**
  (`leaders-explorer.tsx`; rules in `stats-and-side-games.md`).
  - **One line of choices sits over the list** (`StatsBar`,
    `stats-bar.tsx`, 2026-12-28): Players or Teams, "Rank by", and the
    season. Heroes and Records use the same bar, so moving between them never
    moves the controls.
  - **"Who leads each stat" folds under the list:** a tile per stat names its
    leader and ranks the list (`aria-pressed`; a tie reads "3 tied"). The
    tiles used to open the page, ahead of the first player.
  - **A row is one grid** (`ROW_GRID`): rank, avatar, the name over "team ·
    hint" and the bar, the ranked stat, the card toggle. From `xl` every stat
    is a column (`--stat-cols`, set from the stat count) and the headings
    rank by their stat; below `xl` a ten-column table doesn't fit, so the
    other stats are `hidden xl:block` and live in the card. The name track
    is `minmax(0,1fr)`.
  - **The toggle opens the player's card:** every stat with their place in
    it ("#3 of 60", or "below the minimum"), their three most-played heroes
    and links to the profile and to Compare (with the viewer when they have
    league games, else with that player preset as A).
  - **Ten players, then "Show all"; a team filter, "My stats" and one "Find a
    player" box.** The viewer's row is pinned under the preview with its real
    rank. Players under the ranked stat's minimum follow the ranking under
    "Below this ranking's minimum", unplaced and dimmed, once the list is
    expanded or filtered: a search for one of them must not come back empty.
  - **`?stat=<key>` opens on that ranking, `?view=teams` on the teams,** and
    the address follows the choices (`history.replaceState`). An unknown key
    opens on the first.
  - **Weekly awards sit under the rankings** at `#weekly-honors`, where the
    Discord honors post and old links land, with a link to them at the top.
    Each week's own page tells that week's story.
- **The Record book is two views, Players and Matches** (`#player-records`,
  `#match-records`).
- **League news is a list of headlines** (2026-12-28), pinned first. A regular
  week's newsletter opens that week's page; an announcement or a playoff
  issue opens at `/news?post=<id>`. An old `/news#<id>` link still opens its
  post (`NewsHashLink`).
- **A week has one page** (`/seasons/<id>/weeks/<n>`): the story, the results,
  the awards and the clips. Leaders, news and the week cards all link it.
- **A running season's page is Schedule.** `/seasons/<active id>` redirects
  there (to the pool or the draft room before there are fixtures); the page
  takes over once the final is in.
- **`leader-board.tsx` is Fantasy's board now** (rank, avatar, the name over
  "team · hint", the value and the bar, about 64px a row; the "team · hint"
  line is split into one part per "·" segment so a wrapped part starts
  clean). As a child of a grid it is a two-row subgrid.
- **The season recap packs its long lists.** Award cards fill their rows
  (`flex-wrap`, each `flex-[1_1_16rem]`): however many awards a season
  produced, the last row has no empty cell. Rosters go four across from `xl`,
  one player per 36px line (a 24px avatar, so each name's 28px tap box keeps
  8px from the next), and the header names the captain only when they are not
  in the list. The head-to-head grid's chips are one line ("W 2–0").
- **Each hero links to its page** (`/meta/<hero>`, rules in
  `stats-and-side-games.md`): the table's hero names are `textLink`s, and a
  "Find a hero" box sits under the stats tab bar on /meta and every hero page.
  Its matches drop down over the page as plain links (no combobox), and it
  stays a form so Enter works before scripts load. A hero page is one column:
  the stat strip, "Most-built items" (two across on a phone, three from
  `lg`), the games (one `<li>` per game: result, player, matchup, week and
  date, with "Match" at the end of that line; then the item strip, K/D/A,
  GPM and length), then who plays it.
- **Item icons are `ItemIcon`** (`item-icon.tsx`): Valve's 88 × 64 art at any
  height, the neutral slot round, and an initials tile when the CDN fails or
  the catalogue doesn't know the item, like `HeroIcon`. A line's items are
  `ItemStrip` (empty slots as faint tiles so slots line up, backpack dimmed,
  neutral last), fed plain data from `itemStripData`: the match page's
  `BoxScoreLine` is a client component, and a server component element
  passed through its prop drew React key warnings.
- **The statistics pages open on their numbers.** The season is the last
  choice on the bar over the list. "Some imported games are incomplete" is
  one line at the foot (`StatsDataFootnote`); an admin gets the full notice at
  the top with its link (`StatsDataNotice`).
- **Hero meta lists the top 20 in the chosen order,** then "Show all N heroes"
  (`all=1` in the URL). Typing in "Find a hero" narrows all of them.
- **Hero meta draws the shape of the meta:** from `sm`, picks (against the
  most-picked hero) and win % each get a thin bar beside the figure, with the
  figure at a fixed width so the bars share a column. Decorative
  (`aria-hidden`): the figure beside it is the value.
- **Hero meta's headlines sit over each hero's portrait** (`heroPortrait`,
  fading in from the right behind the text; decoration, `aria-hidden`): Most
  picked, Best win rate and Signature pick, each naming its hero as a link to
  the hero's page. An auto-fit band, because the count follows the sample.
  The divider row for the win % sort comes AFTER its hero's row in the
  source: the colgroup guard reads the table's first `<tr>` for the cell
  layout.
- **A record row's toggle sits beside the row's grid, not in it**
  (`record-list.tsx`: a flex line of the four-cell grid and a 44px slot), so
  a record and the marks under it place their cells the same way on a phone
  (two lines) and from `sm` (one). Placing the toggle inside the grid with
  explicit rows pushed the holder onto a second line on a desktop. The
  viewer's own marks carry "You".
- **Hall of Fame boards use the Leaders shape:** the card header, then one
  ruled line per place. Its section links are the site's `SectionNav`. Each
  season's champions, their final and who played for them are on
  `/seasons` ("Seasons & champions"), which it links as "Every champion".

## My Team (`/my-team`)

One private page for everyone on a team (2026-12-28). It replaced two: a
captain's Captains page (2026-11-11, Tim: "every captain control" on it) and
the "Match prep" card players got on their team's public page. It draws the
controls the site already has, never copies of them, so each keeps its rule
and its server check (`src/lib/captains.test.ts` pins every one of them).
`/captains` is a redirect that keeps `?match=` and `?scrim=`; its anchors are
My Team's.

- **Tabs in one bar:** Match, Roster, Scrims, Manage (captains only) and Prep,
  which is the team room, a page of its own because it saves as people type
  (`PrepLink`, and `PrepBar` on that page). The bar sticks under the header.
- **Match is four steps in the order a week runs:** Check in, Lineup, Kickoff,
  then Lobby and result (`match-desk.tsx`). `teamMatchSteps`
  (`src/lib/my-team-steps.ts`, pure) opens at most one: the first that waits
  on this viewer; the lobby while the series is live or on match night; for a
  captain, the kickoff when none is agreed, or the check-ins when answers are
  missing. The rest fold to one line that says where they stand, and one that
  waits says "Needs you". A player gets the players' version of each: they
  read the lineup, the kickoff vote and the lobby, and answer for themselves.

- **Who gets it is one rule, `myTeamOpen`** (`src/lib/captains.ts`): a team
  the viewer is rostered on or captains, not withdrawn, in the active season,
  from SIGNUPS through PLAYOFFS. The header link, the phone tab, Home's
  "Waiting on you" card and the page all read it. `Team.captainId` decides
  who the captain is, never a roster row's `isCaptain`. Anyone else gets
  "You're not on a team this season" with the standin games and the inhouse
  queue, or before the draft "Teams form at the draft" with their signup (or
  the draft room); a finished season links the team page; a signed-out visitor goes to
  sign in and comes back.
- **Needs you** (above the steps, for the team's other matches) is
  `captainTodos` over every open match
  (`loadCaptainTodoRows`, `captains-service.ts`): a seat with nobody lined
  up (an OUT player with no cover, or an empty roster seat, with how many
  standins said they can play), the other captain's standin request, the
  other captain's ready check, a time to lock in. A standin line opens the
  game on the Standins page, where every standin control lives
  (`captainTodoHref`, Tim, 2026-11-17); a time change opens that match's
  controls here (`captainsMatchHref`: `/my-team?match=<id>#<card>`). The match page's
  "Waiting on you" list is the same function over one match, and both render
  through `<CaptainTodoItem>`. Before the auction is done it reads nothing
  and the page shows the draft card instead.
- **Needs you also lists missing check-ins** (`loadCaptainCheckins`,
  2026-12-27): "3 of 5 haven't checked in", their names and the Remind
  control, for the team's next match from `CHASE_CHECKINS_HOURS` (72) before
  kickoff (`nextCheckinFixture`, `captain-checkins.ts`). Any earlier it would
  sit there all week. "Can't make it" is an answer; that seat is the standin
  line's. It counts as one thing in the match's tile and Home's
  "Waiting on you" card (which leaves the captain's own answer out), but not in the match page's "Waiting on you", whose Matchup
  card already lists the answers. While Needs you draws Remind for a match,
  the match controls below don't (`nudgedMatchId`): one per match on the page.
- **Tiles pick one of the team's open matches** (`fixture-switcher.tsx`,
  `?match=`, read with `singleSearchParam`; live first, then week and
  kickoff; a bad value falls back to the next one). Each shows the round, the
  opponent, the kickoff and how many "Needs you" lines it has. Only one
  match's steps render at a time, so the match page's card ids stay unique.
  - The steps draw the match page's own cards: `<CheckinBanner>` with the
    side's names, Remind (`<CheckinNudgeControl>`, by `loadCaptainNudge`),
    the standins summary, the ready check (propose, answer, lock in,
    withdraw), then lobby setup and reporting.
  - Standins are booked on the Standins page (Tim, 2026-11-17: one place;
    [rosters-and-standins](rosters-and-standins.md#the-standins-page-standins)),
    so the Lineup step links the game there.
- **Scrims** (`scrim-desk.tsx`) draws `/scrims`' own controls from
  `src/components/scrims/scrim-controls.tsx`: Post availability, Cancel on
  the team's open or booked scrims (not once live, as the scrim page), and
  Join on other teams' open times by `scrimJoinCheck`. Posting a time is only
  here; `/scrims` links to it. A player's Scrims tab lists the team's scrims. The scrim actions
  revalidate `/my-team` too (they revalidate only named paths).
- **A booked scrim is run here, not on its own page** (`scrim-manager.tsx`,
  2026-11-13). One of the team's booked or live scrims is open at a time
  (`?scrim=`; the next one by default; a value that isn't the team's booking
  is ignored), and for it the page draws what `/scrims/<id>` gives a
  captain: "Your next step" (`scrimNextStep`), `<ScrimLobbyCard>` with the
  name, password and ticket, both lineups with the captain's casual guests
  (`<ScrimLineups>`), the games recorded so far, the fallback for a game
  that didn't record (`<ScrimResultTools>`), and "End series" on a live one
  (`<ScrimEndSeriesForm>`). Which of them a viewer gets is one pure rule for
  both pages, `scrimManageView` (`src/lib/scrim-view.ts`), and the controls
  live in `src/components/scrims/scrim-manage.tsx`. Cancel stays on the
  scrim's row in the list; box scores stay on the scrim's page.
- **Links inside the page keep what is open** (`captainsHref`,
  `src/lib/captains.ts`): picking a scrim keeps `?match=`, and picking a
  fixture keeps `?scrim=`.
- **Before the auction is done the draft card leads** (`draft-desk.tsx`):
  draft night, the team's budget (`draftBudgetsForDisplay`, the team page's
  number: projected until Start, money left after), seats to fill, the pool
  size, the season's clocks, the players bought so far and, while the
  auction runs, the bid allowance line. Bidding and nominating stay in the
  draft room, which is a live room.
- **Roster and Manage** (`team-desk.tsx`): Roster is where the team stands
  (Home's `standingSummary` and `playoffStatusLine`) and the players with
  Discord handles through `canViewLeagueContact`. Manage is the captain's:
  `<TeamIdentityForm>` under `canEditTeamIdentity` and `<TeamCoachesCard>`
  (add or remove coaches). Signing and releasing players stay with admins.
- **Tests:** `src/lib/my-team-steps.test.ts` for which step opens, and
  `e2e-mid/captains.spec.ts`, which drives every control above through its
  form and checks 390px.
- **What still leaves the page, on purpose:** the draft room, the full match
  page (scouting, box scores), standin booking, a scrim's box scores, the
  standings and the player pool. They are views or live rooms; every captain write the site
  has, outside the auction and standins, is on this page.
- **Not built:** a standin bench for the next match night, coach access to
  the page, and an admin "view as a team".

## Side games and account (`/scrims`, `/fantasy`, `/me`)

- **A signed-up player gets the invite ask on `/me` too** while signups are
  open ("Know anyone who'd fit?" with `<InviteLink>`), under the signup's next
  steps: it lived only in Home's hero panel, so a player who joined on /me
  with no steps left never saw it. The link unfurls into Home's preview,
  which during signups opens with the league pitch and its servers
  (`homePreview`), since it is often read by someone who has never heard of
  the league.
- **`/me` is two columns from `lg`:** the season (signup, away dates) on the
  left and a 24rem rail with the accounts it relies on (Discord, Streaming,
  Steam and Dota). Phones keep the same order. Copy says "the Discord card", never
  "below", because it is below on a phone and beside on a desktop. Short
  inputs keep a short width (MMR `sm:max-w-sm`; the Discord handle grows
  beside Save up to `max-w-xs`). The Streaming card (Connect Twitch,
  Studio shortcuts, Live Pings) renders only where the league has
  a Twitch app, from the database and the page's one Discord member lookup;
  its `?twitch=` note is scrubbed like `?discord=`
  ([discord](discord.md#live-streams)).
- **Your account pages share one tab bar** (Settings, Availability, Following,
  Alerts, Coach), so none needs its own way back.
- **Between seasons no page offers a signup that is closed.** The empty
  Standins board says no season is running (`registrationSeasonClosedError`),
  and My Team tells a player whose season is over that it has finished,
  instead of that they have no team.
- **My coach's stat cards go two to a row on a phone;** an open one takes the
  whole row.
- **Scrims says so when there are no teams yet:** a season before its draft
  gets one EmptyState ("Scrims open once teams exist") instead of a sign-in
  card and six empty lists; the season chips stay.
- **Scrims' captain controls are shared components**
  (`src/components/scrims/scrim-controls.tsx`: Post availability, Join,
  Cancel, the coaches card; `scrim-manage.tsx`: End series, the result
  fallback tools, the lineups with their guest forms), which My Team
  draws too. Change them there, not in either page. Who gets which
  control on a scrim is `scrimManageView` (`src/lib/scrim-view.ts`), read by
  the scrim's page and My Team.
- **Scrims is two tabs: Open games (booked and open to join) and Results**
  (history, team records and leaders; 2026-12-28). A captain's button to post
  a time goes to My Team. Results go three across from `xl` as two-row
  subgrids, so the lists start on one line whatever their subtitles wrap to.
  Empty lists are `EmptyState inline`.
- **Pick'em and Fantasy share one page top, "Side games"**
  (`side-games-bar.tsx`, 2026-12-28): both games side by side with your score
  in each (`side-game-scores.ts`), the open one filling the page. The menus
  list it once; league search still finds each by name. Before a new season's
  draft is done, both show the last season anyone played
  (`resolveSideGameSeason`) and say when this one opens.
- **A label around `LocalDatetimeField` is a flex column (`gap`), never
  `space-y`:** the field's hidden twin is the last child, so `space-y` put a
  margin under the visible box and lifted it off the row's baseline.
- **`LocalDatetimeField`'s hidden epoch input takes no `value` or
  `defaultValue` prop:** its native listeners own it, and a hidden input's
  value is its default value, so React wrote `defaultValue=""` back over the
  chosen instant on every redraw of the parent. The reschedule picker reads it
  on "+ Add time", so a captain who set the box and then tapped a quick pick
  or typed the note was refused with "Pick a date and time first." while the
  box still showed the time (`local-datetime-field.test.ts`; the order is
  driven in `e2e-mid/schedule.spec.ts`).
- **The fantasy scoring guide is one divided box** (rows on phones, three
  columns from `md`), not three padded cards.

### Availability (`/me/availability`)

Players opt in by saving local weekly blocks and optional date overrides.
An exception replaces that date's hours. An empty exception is a day off.
Times follow the selected IANA zone. Adjacent blocks can cover an overnight
series, including across clock changes. Only the owner can see the
schedule. It persists across seasons until the player deletes it. A
revision check protects saves and deletes across tabs. When another tab
has saved changes, review the differences. **Combine days** merges changes
to independent days for review before saving. A conflict on the same day
needs a choice. Preview up to three full series windows in personal and
league time before saving. The preview
runs locally. An expired one-off schedule no longer counts toward the
minimum number of schedules needed for a suggestion.

The existing reschedule picker on the match page and My Team gets up to
six ranked suggestions for the next 14 days. It allows two hours' notice
and estimates one hour per game plus 30 minutes. It uses the actual ready
check seats, including booked cover. At least four schedules and both sides
must contribute. Captains see combined counts only. Each suggestion needs
at least half of participants sharing hours and someone from each team.
These choices respect fixtures, scrims, deadlines and stand-in clashes.

A captain can select the top three in one click and then choose whether
to send the normal ready check. No calendar data goes into Discord. Saved
hours do not move matches, send votes or change match-night check-ins.

### Following (`/me/following`)

There is one way to keep up with someone: **Follow** (2026-12-28). It took
the place of team pins, saved players, bookmarks and channel favorites.

- **A star in a list follows** (`FollowStar`): Players, Teams, Casters and
  TV. It never turns alerts on.
- **The Follow button on a player's, team's or caster's own page follows with
  the usual alerts, in the bell only** (`FollowControl`). It then reads
  "Following" and opens that follow's settings in a dialog: which updates,
  Discord DMs, hiding scores, Unfollow.
- **Signed in, follows live in the database** and reach every device; a star
  writes a rule with no alert categories. **Signed out, they stay in the
  browser** (`ggd2l:follows:device`) and move to the account at sign-in. Pins
  and saves made before the change were carried over once, without alerts.
- `FollowsProvider` (`follows.tsx`) is the one client copy that Players,
  Teams, Compare, Schedule, Home, search and TV read
  (`src/lib/followed-ids.ts`). What you follow leads each of those lists.

Personal Dota 2 streams do not trigger match alerts.

The notifications bell includes shortcuts to your four most recently saved
follows. Series starts, live broadcasts and results name the followed players
whose rules matched that update. Read status is shared with Following.
Muting follow alerts in the bell keeps this feed, your follows and your
Discord delivery choices intact.

Open Following from your account menu or league search on any page. The
private feed and your follows sit side by side on desktop. On phones, use
My follows and Back to updates to jump between them. The feed shows up to
60 updates over the last seven days in the active season.
Filter by type or unread status in the browser. **Mark shown read** applies
only to visible unread entries.
Live and kickoff listings disappear when they no longer apply. Scores and
clip titles are hidden by default. If two follows match the same event the
stricter spoiler preference wins. Follow up to 50 people, teams or channels
and edit or remove them here, even after a broadcaster goes offline.
When a followed Twitch account has verified live coverage, the settings
link directly to that channel on TV. Following midstream gives immediate
access without sending the earlier live notification.

### Alerts (`/me/notifications`)

The "Phone alerts" box at the top of Alert settings has its own note:
[phone-alerts](phone-alerts.md).

Every signed-in page has a bell beside the avatar, even before you follow
anyone. A gold dot means there are unread items. The bell previews up to
four items, prioritizing unread ones and leaving room for both pending tasks
and recent updates. Opening it leaves read status unchanged. Each item links
to the relevant page. **View all** opens the private inbox with up to 60
items. Mark one or all as read, or refresh to check for changes. A task
stays visible until it is resolved or expires. Most news expires after a week.

**Alert settings** are on the same page, beside the list from `lg` and under
it on a phone (`#settings`; the old `/me/notifications/settings` redirects
there). The sliders in the bell and league search open them. Save individual choices, mute
everything or restore the defaults. Preferences apply to this account on
this league across devices. They control the website only.

- Match and team updates include check-in during the last day, kickoff
  during the last hour, rescheduling, roster additions and stand-in bookings.
  If check-in is still due in the last hour, the two reminders appear together.
  Eligible stand-in openings are optional.
- Captain duties include unavailable players, stand-in offers and approvals,
  overdue results and a fully checked-in team. Only the relevant captain
  receives them.
- **"Signups open for a new season" stays for as long as signups are open,**
  not the week other news gets, until the player signs up. Between signups
  `<SignupAlert>` says it is set (Home once the season is complete or in the
  offseason, and `/me` for anyone with no place this season), or offers "Tell
  me when signups open" to a player who muted it (`turnOnSignupAlert`, which
  leaves their other choices alone). Signed out, "Sign in to hear when
  signups open" sits beside the standin link. The bell only: no Discord ping.
- League and account updates cover registration, roll call, draft picks,
  the playoff bracket, match night voting, pinned news and medal reviews.
  Follow updates respect each rule's categories and spoiler choices.
- Personal highlights, inhouses, fantasy and Pick’em start off. Players
  can opt into awards, records, the top five in the MVP race, playoff
  qualification, achievements, clips and Season Wrapped. Inhouse alerts
  cover a nearly full queue, followed players queuing and an upcoming
  night you joined. Side games offer lineup and pick reminders and weekly
  fantasy wins.

The header loads a private, uncached preview from `/api/notifications`
and checks again every two minutes while visible. The inbox reuses its
server-rendered data to refresh the bell. The service derives notifications
from current league data and reads `NotificationPreference` for the viewer.
Website-only items use distinct keys in `FollowReceipt` for read status.
They never enqueue a Discord message.

## Checking UI against a fixture

- **One command per league state,** each with its own port, database and
  build folder, all runnable beside `npm run dev`:
  `npm run fixture:signups` (:3111), `fixture:regular` (last week open,
  :3116), `fixture:playoffs` (TBD final, :3117), `fixture:complete` (:3118).
  `scripts/fixture-server.ts` pushes the schema into
  `prisma/<state>-fixture.db`, reseeds, and serves with
  `NEXT_DIST_DIR=.next-fixture-<state>` and dev login (`/api/auth/dev`,
  `?admin=1`). Flags: `-- --no-seed`, `-- --dry-run`. Knobs pass through
  (`PLAYERS`/`CAPTAINS`; `FIXTURE_TEAMS=5` shows byes). `.claude/launch.json`
  has matching `<state>-fixture` entries.
- **Parallel servers work** because Next 16 locks inside the build folder and
  `next.config.ts` reads `distDir` from `NEXT_DIST_DIR` (`.next` or
  `.next-<name>` only; unset in deploys). `.next-*` is git- and ESLint-ignored;
  `tsconfig.json` lists each fixture folder's two `types` globs. For a new
  folder, add them on purpose (Next appends them on start) or keep that change
  out of your commit. `next-env.d.ts` (gitignored) follows whichever server
  started last; that is harmless. One-off server:
  `NEXT_DIST_DIR=.next-<name> DATABASE_URL=file:$PWD/prisma/<name>.db npx next dev -p <port>`.
- **Seeders refuse other databases:** `seed-fixture.ts` accepts only the files
  in `src/lib/fixture-database.ts`; `seed-signups-fixture.ts` needs "fixture"
  in `DATABASE_URL`. The Prisma client's baked `.env` can point at `dev.db`, so
  always set the URL. Never reseed `dev.db`; it may be another session's.
- **Fixture data covers the edges:** modern box scores except two legacy-shaped
  games (to show degradation), league-night `scheduledAt` on every match (so
  `/api/calendar` has events), and games on completed playoff matches.
- **Every page streams before it runs.** The root `loading.tsx` sends the
  shell first, so `notFound()` answers 200 and a page's `redirect()` is a
  client redirect inside a 200 (a one-second meta refresh plus
  `NEXT_REDIRECT` in the stream). In e2e, assert the not-found page itself
  (the noindex meta and the "Page not found" heading, as
  `e2e-mid/quality-of-life.spec.ts` does), never a 404 status. Read a
  redirecting page's server answer with `page.request.get`
  (`e2e-mid/import-progress.spec.ts`): Chrome drops the document's body once
  the browser follows the redirect.
- **A fresh `next dev` can 404 a route that exists.** Its router matches
  against a table the file watcher fills in asynchronously, and overlapping
  rebuilds can leave a partial table in place, so a request gets the global
  404 page in about 0.1s with no compile (CI, 2026-10-06: `POST
  /api/test/cache` at startup, then `/seasons/[id]/weeks/[week]` minutes into
  a run). Every suite's global setup calls `expireFixtureCache`
  (`e2e/fixture-cache.ts`), which first runs `waitForDevRoutes`
  (`e2e/dev-routes.ts`): it requests every route handler and dynamic page
  under `src/app` once, retries a 404, touches a file that stays unrouted so
  the watcher rebuilds its table, and fails naming any route that never
  matches. It leaves static pages alone on purpose: every compiled page slows
  each later page load's HMR exchange, and compiling all of them up front
  made a spec lose a click under load. Its log line lists the routes that
  weren't routed at first. Give a new suite the same call; don't mask the
  race with Playwright retries (they stay 0) or per-spec 404 retries.
- **Run the browser suites locally with CI's environment:** blank
  `NEXT_PUBLIC_APP_NAME` and the lobby-bot keys (`DOTA_LOBBY_BOT_URL`,
  `DOTA_LOBBY_BOT_SECRET`, `DOTA_SEASON_LOBBY_BOT_ENABLED`) on the command
  line. A local `.env` or `.env.local` that sets them fails
  `e2e-mid/boards.spec.ts` (it refuses the old league name) and the inhouse
  specs (they see a configured bot).
