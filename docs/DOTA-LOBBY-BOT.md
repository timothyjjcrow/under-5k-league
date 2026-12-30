# Steam / Dota lobby bot

The default rollout is **one bot for the league's in-house games**, using **Captains Mode (2)** and **US East (2)**. The same bot can also serve Europe West (3) through the explicit shared-region setup below; it still hosts only one Dota lobby at a time across both leagues. **One bot sets up one lobby at a time, and leaves each game once it is under way** ([Early leave](#early-leave), on for 1v1 and in-house games since 2026-10-28), so two games can play side by side. A leave Dota doesn't confirm leaves the bot in the lobby (in the unassigned pool, never on a side) until Dota shows the game's end, as before 2026-10-28; another game's **Create Dota lobby** answers `BUSY` until then, and that game can still be hosted by hand. Captains/admins create and start the lobby from the in-house room. Once the lobby is ready the bot invites the players in Dota ([Lobby invites](#lobby-invites)) and, in an in-house lobby, helps them onto their sides and says where to go in the lobby's chat ([Seat help](#seat-help)); participants see who is in the lobby, its status, and its name and password for anyone the invite misses. Draft completion alone does not create or launch a Dota lobby. Season support is implemented but its UI and API stay disabled unless the server explicitly sets `DOTA_SEASON_LOBBY_BOT_ENABLED="true"`. Since 2026-10-27 the bot also hosts **1v1 mid duels** (1v1 Solo Mid, one player a side; [1v1 mid duels](#1v1-mid-duels)) under the same one-lobby-at-a-time rule, and leaves those games early too ([Early leave](#early-leave)).

## Architecture and research

Lobby creation uses a Steam client session and the Dota Game Coordinator (GC). The existing Steam Web API key/OpenID login cannot supply that session, and signing into the desktop Steam app does not sign in the worker. The web app sends authenticated requests to the separate Node 22 service in `ops/dota-lobby-bot`. The bot runs on the league's box, beside both sites, and the sites call it directly on `http://127.0.0.1:8090` ([On the box](#on-the-box)). It still opens an outbound WebSocket to `ops/dota-lobby-relay` on Cloudflare, the path the sites used while it ran on Tim's Mac (no public IP, inbound port, domain or tunnel needed); that path stays as the rollback until the relay is retired. Either way the bot stays logged in to Steam.

The worker runs on macOS or Linux with Node 22 and persistent private storage. It has run on the box since 2026-10-18 13:42Z ([On the box](#on-the-box)); the Mac's LaunchAgent is stopped and kept only as a fallback. It does not need the Steam desktop app, the Dota download, a GPU, or ChatGPT to remain open. A Mac running the bot can coexist with a PC playing Dota on a different Steam account. Windows would require a Linux environment such as WSL; that path has not been tested.

```mermaid
flowchart LR
  Captain[Captain or admin] --> Site["GGD2L site (the box)"]
  Site -->|"http://127.0.0.1:8090"| Box["Lobby bot on the box"]
  Box -->|"Outbound authenticated WSS (rollback path)"| Relay[Cloudflare relay]
  Box --> Steam[Steam / Dota coordinator]
```

Primary sources inspected September 4, 2026:

- [SteamUser documentation](https://github.com/DoctorMcKay/node-steam-user): login, Steam Guard, persistent login data, and `gamesPlayed`.
- [Steam Session documentation](https://github.com/DoctorMcKay/node-steam-session): QR/password sign-in and SteamClient refresh tokens.
- [Dota2User setup](https://github.com/itsjfx/node-dota2-user/blob/master/docs/setup.md): attach the GC adapter to SteamUser and wait for the GC connection.
- [Dota lobby request protobufs](https://github.com/SteamDatabase/Protobufs/blob/master/dota2/dota_gcmessages_client_match_management.proto): `CMsgPracticeLobbyCreate`, nested lobby details, `leagueid`, game mode, region, launch and leave messages. SteamDatabase tracks Valve's shipped protocol definitions.
- [Dota shared lobby protobufs](https://github.com/SteamDatabase/Protobufs/blob/master/dota2/dota_gcmessages_common_lobby.proto): authoritative lobby snapshots and current member indices.
- [Node Dota lobby API documentation](https://github.com/dotabod/node-dota2-fork): the hosting account needs league admin permission to select a league ticket.

The published `dota2-user` package omits lobby request encoders. `lobby.proto` contains the small wire-compatible request subset; the installed adapter supplies the handshake and shared-object decoders. These are community libraries using Valve's protocol, so a Dota update can require adapter changes. The worker is isolated from the web bundle; its dependency licenses (including `dota2-user`'s GPL-3.0 license) remain in its dependency tree.

## Account and ticket setup

1. Create/use a **dedicated Steam account** with Dota 2 available. Log into Dota once and complete any account prompts. Do not also play from that account while the service is running.
2. Give that account permission to host under the in-house ticket through [Dota league administration](https://www.dota2.com/league/). Confirm that this account can actually select the ticket when testing a lobby.
3. Put the numeric ID of **Under 5k inhouse league** in the web app's `DOTA_INHOUSE_LEAGUE_ID`. The [OpenDota league list](https://api.opendota.com/api/leagues) lists this as **20004** (checked September 4, 2026). The separate **Under 5k** league is 20001. Season support, if enabled later, reads `Season.dotaLeagueId`.
4. Keep the worker host online during games. One configured service/account sets up **one lobby at a time**, and holds a game until it leaves it ([Early leave](#early-leave)) or, where that isn't confirmed, until its postgame; another game's Create gets `BUSY` meanwhile. A second Steam bot account (its own Dota account, ticket permission and routing) is what two bot-hosted games at once would take; multiple-account routing is not implemented. See [hosting options and costs](DOTA-BOT-HOSTING.md).

## Run the worker

From `ops/dota-lobby-bot`:

```sh
npm ci
cp .env.example .env
```

Fill the local `.env` with a fresh random `DOTA_LOBBY_BOT_SECRET` (generate with `openssl rand -hex 32`). Keep it out of Git and browser variables. Sign in once:

```sh
npm run login
```

Scan the QR code the helper draws in the terminal (or open the printed `state/steam-login.png`) using Steam Guard on your phone while signed into the **dedicated bot account**, then approve “GGD2L in-house lobby bot”. The terminal code is what makes a sign-in over ssh possible; it prints only to a terminal, never into a log. The QR code expires after five minutes and the image is deleted after approval/cancellation. If that account does not have mobile Steam Guard, enter its credentials directly in your own terminal instead:

```sh
npm run login -- --password
```

The password and any Steam Guard code are hidden and not saved. The helper supports email codes and mobile approval; append `--code` to prefer a code. Do not paste account credentials or codes into chat. A private `state/steam-auth.json` stores the renewable Steam session; the worker saves rotated tokens automatically. The helper and worker refuse overlapping sign-in processes for the same state. Start the worker after successful sign-in:

```sh
npm start
```

Retain the entire private state directory, including `steam-auth.json`, `steam/`, and the lobby JSON. Steam may require a new `npm run login` after account/security changes or token expiry. Stop the worker before signing in again. Username/password environment variables remain an optional fallback when no saved session exists; saved sessions take priority. Do not enable verbose `DEBUG` logs in production: upstream debug output can contain session/lobby data. The bot's own [logs](#logs) are timestamped and carry no secrets.

On the league's box the bot is `ggd2l-bot.service` ([On the box](#on-the-box)). For another Linux host, adapt `ld2l-dota-bot.service` to your checkout and Node 22 binary. Create the `ld2l-bot` OS user, `/var/lib/ld2l-dota-bot` owned by that user, and a private `/etc/ld2l-dota-bot.env` containing the worker variables with `DOTA_BOT_STATE_DIR=/var/lib/ld2l-dota-bot`. Perform the interactive first login as that OS user with those same variables. Install and enable the unit only after login works.

The control server binds to `127.0.0.1:8090` and answers only `POST /lobby` with `Authorization: Bearer <DOTA_LOBBY_BOT_SECRET>`, bodies of at most 8 KiB. On the box the sites call it there. Before the move (2026-10-18) the deployed sites reached it through the [relay](../ops/dota-lobby-relay/README.md), deployed at `https://ggd2l-dota-lobby-relay.ggd2l.workers.dev`, which stays as the rollback path. The relay's two separate secrets authorize site requests and bot connections. Steam session tokens stay on the bot host. Relay requests expire after ten seconds and are never replayed; the controller keeps its own durable idempotency checks either way. An idle relay connection uses Cloudflare WebSocket hibernation.

Worker-only configuration while the relay is in the path:

```dotenv
DOTA_LOBBY_RELAY_URL="https://ggd2l-dota-lobby-relay.ggd2l.workers.dev"
DOTA_RELAY_WORKER_SECRET="<relay worker-connection secret>"
```

The relay connection turns itself off when both are unset. An independently managed HTTPS reverse proxy remains an alternative: forward only `/lobby` to the loopback service, preserve Authorization, cap bodies at 8 KiB, and apply request limits. No unauthenticated health endpoint discloses account or lobby details.

In the **web app** environment, configure:

```dotenv
# The bot on the box (since 2026-10-18); the relay's origin is the rollback.
DOTA_LOBBY_BOT_URL="http://127.0.0.1:8090"
DOTA_LOBBY_BOT_SECRET="<same random secret as worker>"
DOTA_INHOUSE_LEAGUE_ID="<numeric in-house ticket ID>"
DOTA_SEASON_LOBBY_BOT_ENABLED="false"
```

Do not put `STEAM_BOT_USERNAME` or `STEAM_BOT_PASSWORD` in the web app's environment (`/etc/ggd2l/<lg>.env` on the box). From the site release that ships with this bot version (`lobbyBotConnection` in `src/lib/dota-lobby-service.ts`), production accepts plain `http` only for exactly `http://127.0.0.1:<port>` or `http://[::1]:<port>` (the bot on the same box; never `localhost` or any other host), and HTTPS for everything else; an older site refuses plain `http` in production. Local web development can use `http://127.0.0.1:8090` too. Restart the league's live slot or release again after changing its environment. No database migration is needed.

## Sharing the existing bot between US and Europe

The approved shared setup keeps the existing Steam account, worker process,
private state directory, LaunchAgent and relay. Both web projects use the
same `DOTA_LOBBY_BOT_URL` and its matching `DOTA_LOBBY_BOT_SECRET`.
Set this explicit allowlist in the existing worker's private configuration:

```dotenv
DOTA_GAME_SERVER_REGIONS="2,3"
```

This overrides the singular `DOTA_GAME_SERVER_REGION` when present. Omitting
it preserves the existing single-region setting, defaulting to US East (2).
Only region IDs 2 and 3 are supported; malformed, duplicate or unknown entries
stop startup before Steam login. Do not start the separate `.env.eu` worker
or a second process with this Steam account.

The EU app generates `eu:inhouse:<id>:1` and `eu:season:<id>:<game>` keys.
US keys remain `inhouse:<id>:1` and `season:<id>:<game>`, preserving its existing
active jobs and history. In shared mode the worker accepts EU keys only with
region 3 and US keys only with region 2. Equal record IDs in the independent
databases therefore cannot select or release the other league's job. The
single durable active claim returns `BUSY` to either league while the other
owns a lobby, including during creation, the whole game, reconnection and
departure.

Each request retains its own app-selected ticket, region and roster. The bot
checks the actual lobby against both the original ticket/region and the
current request before launch. A shared Steam account needs permission for
each league's ticket: configure Europe's own numeric `DOTA_INHOUSE_LEAGUE_ID`,
ticket name and any season `dotaLeagueId` separately. Sharing the account
does not obtain or grant access to a Europe ticket. While a league's
`DOTA_INHOUSE_LEAGUE_ID` is unset, its in-house panel reads to players like a
bot that isn't set up (hidden; they get the by-hand steps), and an admin's
panel names the missing setting
([inhouse: Game setup](features/inhouse.md#game-setup)).

Activation order:

1. Deploy the updated **existing** relay, using `npm run deploy` from
   `ops/dota-lobby-relay`; the protocol update preserves US keys and adds EU
   keys. The separate `deploy:europe` relay is unused for this shared path.
2. Finish/release any active bot lobby. Stop the existing service, deploy its
   reviewed worker code, add the allowlist, and start the same service with
   its existing state and credentials. Do not delete its saved job history.
3. Deploy the app namespace changes and point Europe at the shared relay.
   Keep season bot controls disabled until their own rehearsal is complete.
4. Verify US and EU create/release in sequence with their correct tickets and
   regions. While one owns the bot, verify the other receives `BUSY`. Complete
   a real game/result-import rehearsal before announcing automated hosting.

Relay requests receive fresh random correlation IDs. The worker only reuses
a cached result for an identical request; a conflicting request with the same
correlation ID fails without running another command or returning the earlier
request's result. There is no automatic queue or preemption between leagues.

## Mac background service

After sign-in, stop any foreground worker and run from `ops/dota-lobby-bot`:

```sh
node macos-service.mjs install --keep-awake
node macos-service.mjs status
```

The installed LaunchAgent `com.ggd2l.dota-lobby-bot` starts at Mac user login and restarts after a failure (`KeepAlive`), which is also how a [resync](#leaving-and-resyncs) that gets no welcome ends: the bot exits and launchd starts a fresh one. It continues after ChatGPT or the terminal closes. `--keep-awake` prevents idle system sleep while running; keep the Mac powered and its lid open. Locking the screen or turning off the display is fine. Logout, shutdown, network loss, or lid sleep makes the bot unavailable.

Use `node macos-service.mjs stop` before signing in again or moving the bot to another host; `start` brings it back. `stop` returns only once launchd has unloaded the bot, so `start` can follow it straight away ([details](DOTA-BOT-HOSTING.md#running-on-this-mac)). `uninstall` removes the LaunchAgent without deleting private Steam state. Logs are private files under `state/logs/` (`stdout.log`, `stderr.log`), one timestamped line per event ([Logs](#logs)). A Node runtime upgrade that removes the installed Node path requires reinstalling the service.

## On the box

**Status: done.** The bot moved to the league's box on 2026-10-18 (Tim's call): `ggd2l-bot.service` from 13:42:56Z, Steam accepted the Mac's saved session with no new sign-in, and both leagues have called it over loopback since their live slots restarted at 13:44Z. The Mac's LaunchAgent is stopped (not uninstalled) and its `steam-auth.json` moved aside. The steps below are the runbook for a re-move or a rollback; the box runbook is `ops/selfhost/README.md`.

`ggd2l-bot.service` runs the worker as the `ggd2l-bot` user from `/srv/ggd2l/bot/current/ops/dota-lobby-bot`, with its environment in `/etc/ggd2l/bot.env` (0600) and its private state in `/var/lib/ggd2l-bot` (0700), on `127.0.0.1:8090`. The box's daily encrypted config archive keeps both (the state without `worker.lock`, `worker.os-lock`, logs, `steam-login.png` or `*.tmp` files), so a box rebuilt from zero gets the Steam session and `lobbies.json` back; its rebuild steps deploy, restore and enable the bot, with the sign-in below as the fallback (`ops/selfhost/README.md`, Rebuild from zero). A new state file the bot must keep needs no change there; a temporary one must end in `.tmp`. The unit itself sets `NODE_ENV`, `HOST`, `PORT` and the state directory. It restarts on failure after 30 seconds, under a 300 MB memory cap; once it is enabled, the box's heartbeat posts to the admin Discord channel when it has been inactive for four beats, about 20 minutes (alerts in `ops/selfhost/README.md`), and pings the healthchecks `bot` check while it runs, if that is configured. Its logs are `journalctl -u ggd2l-bot`.

**`bot.env` is built from a key whitelist, never by copying the Mac's `.env`.** systemd lets `EnvironmentFile=` override the unit's `Environment=`, so a copied `DOTA_BOT_STATE_DIR="./state"`, `HOST` or `PORT` would point the bot at the read-only release folder or another port. From the Mac's `ops/dota-lobby-bot`, with nothing printed:

```sh
{ grep -E '^(DOTA_LOBBY_BOT_SECRET|DOTA_RELAY_WORKER_SECRET|DOTA_LOBBY_RELAY_URL|DOTA_GAME_SERVER_REGIONS)=' .env
  echo 'DOTA_BOT_STATE_DIR=/var/lib/ggd2l-bot'
} | ssh ggd2l-1 'sudo install -m 0600 -o root -g root /dev/stdin /etc/ggd2l/bot.env'
```

`DOTA_BOT_STATE_DIR=/var/lib/ggd2l-bot` belongs in the file as well as the unit, because the `systemd-run` login below reads only the file. Never put `HOST`, `PORT`, `NODE_ENV` or `STEAM_BOT_*` in it. Check it by key names only (`sudo cut -d= -f1 /etc/ggd2l/bot.env`). The relay keys stay in it through the move, so the relay path keeps working whichever URL a league uses; they come out only when the relay is retired. `DOTA_BOT_GC_LOG=1` ([Logs](#logs)) may be added the same way.

The move, in order:

1. **Ship the code first.** The bot code is merged to `main` (`bot-deploy` refuses any other commit), and the sites run a release that accepts the loopback URL, with their environment still on the relay.
2. **Prepare** (any time): `box_agent bot-deploy <sha>` installs the bot code at that commit (`npm ci --omit=dev`) and links `current`; the unit is installed disabled. Write `bot.env` from the whitelist above.
3. **Check** that the Mac's `lobbies.json` shows `active` null and no inhouse game is live on either site.
4. **Stop the Mac bot** (Tim's yes): `node macos-service.mjs stop`, and confirm with `status` and `pgrep -f dota-lobby-bot/server.mjs` that it's gone. One Steam account must never run in two places.
5. **Copy the state**: `steam-auth.json`, `lobbies.json` and `steam/` into `/var/lib/ggd2l-bot/` (files 0600, owned by `ggd2l-bot`), for example as one `tar` stream over ssh, then compare checksums by match/mismatch only. **Never copy `worker.lock`, `worker.os-lock` or the logs.** Then move the Mac's `steam-auth.json` aside (0600, outside the repo), so an accidental Mac start fails closed with "Sign in first".
6. **Start it**: `sudo systemctl enable --now ggd2l-bot`, then watch `journalctl -u ggd2l-bot -f` for two minutes for "Control service listening", "Website relay connected" and "Game Coordinator connected".
7. **If the saved session is refused**, the journal shows `[dota-bot] Steam login/connection failed; check the bot account and Steam Guard.` with the unit still active and offline. A refresh-token logon never asks for Steam Guard, so don't wait for a prompt. Stop the unit at once. Tim, in his own terminal, signs the bot in as its own user with its own environment, using the QR code the helper draws in the terminal: `ssh -t ggd2l-1 'sudo systemd-run --pty --wait -p User=ggd2l-bot -p EnvironmentFile=/etc/ggd2l/bot.env -p WorkingDirectory=/srv/ggd2l/bot/current/ops/dota-lobby-bot /usr/bin/node login.mjs'` (append `--password` for the bot account's credentials and an email code instead), approves with the bot account's Steam Guard, and starts the unit again. Nobody else sees or types any part of the login.
8. **Verify through the relay**: **Check bot connection** on /inhouse (shown to admins) reads online, then (Tim's yes) a private create and release, which briefly makes a real Dota lobby.
9. **Switch each league to loopback** (Tim's yes): set `DOTA_LOBBY_BOT_URL="http://127.0.0.1:8090"` in `/etc/ggd2l/<lg>.env`, changed the way [PRODUCTION-OPERATIONS](PRODUCTION-OPERATIONS.md#secret-compromise) changes any value there, check it with `box_agent envcheck <lg>` (and stop until it answers ok), restart the league's live slot or release again, then **Check bot connection** again. US first, then Europe (health only until Europe has a ticket). Putting the relay URL back the same way is that league's rollback; the bot stays connected to the relay meanwhile. A rollback to a release older than the loopback-aware one also needs the relay URL back first, since an older site refuses plain `http` in production.
10. **Roll back** until a real game has run on the box: put every league on loopback back on the relay URL first, then stop and disable the unit, copy `/var/lib/ggd2l-bot/steam-auth.json` **and** `lobbies.json` back to the Mac's `state/` (the box may have renewed the session, and games on the box wrote the job history, match ids and any active claim the site reads), then `node macos-service.mjs start`.
11. After one real inhouse night on the box (Tim's yes): `node macos-service.mjs uninstall` on the Mac. Retiring the relay (and its keys in `bot.env`) is a later step of its own.

## Match-night flow

1. In-house controls appear once teams are drafted, and since 2026-11-09 the site asks the bot for the lobby itself as the teams lock (once, after the commit: [inhouse](features/inhouse.md#game-setup)); **Create Dota lobby** stays on the captains' and admins' panel for when that ask found the bot busy or didn't land. Any live in-house game with locked teams can create/start a lobby; with two live, the second's Create answers `BUSY` until the first game ends (it can be hosted by hand meanwhile). The bot applies that league's in-house ticket, Captains Mode, its configured server region, a password, no cheats, no AI players, and a two-minute DotaTV delay. Each game has a unique name suffix.
2. When Dota confirms the configured settings, the panel shows **Lobby ready**. The bot removes itself from a playing slot and invites every roster player not already in the lobby, once ([Lobby invites](#lobby-invites)). A player accepts the popup in Dota and joins without the password, but lands on neither side: they take their own slot. In an in-house lobby the bot sends anyone who sits on the wrong side, or a stranger on a side, back to unassigned and says in the lobby's chat where to go ([Seat help](#seat-help)). Anyone the invite misses joins through Dota's Custom Lobbies browser with the panel's name/password. Season home team plays Radiant and away team Dire; in-house sides follow the draft's existing Radiant assignment. The panel shows both sides and, from a bot that invites, who of the roster is where.
3. **Start game with bot** verifies five current roster members on each assigned side, including approved stand-ins and linked Dota account overrides. A player who accepted an invite but has not taken a slot is not on a side yet. It does not auto-launch when the tenth player joins.
4. Once the GC reports the game running, the bot reports the job `started` with its match id, and the site marks the game In Progress. Recording does not wait for that: the scheduled worker reads the bot's status itself and, once the bot reports the launched game's match ID, looks that one match up on OpenDota instead of scanning ten players' histories. The match must pass the same checks as a pasted match ID — it started after the lobby formed, and at least two linked players from each drafted team are in it, on opposite sides — or nothing is recorded from it and the history scan takes over. The history scan also resumes if OpenDota still lacks the bot's match two hours after the lobby formed or was marked started (`INHOUSE.DETECT_BOT_MATCH_WAIT_MINUTES`). The bot never invents a result from lobby state; OpenDota's copy of the ticketed game is the result.
5. **The bot stays in the lobby while the game runs and leaves at its end.** When Dota shows the postgame of a played game, the bot leaves, and once Dota names the winner its status reads `over` ([Protocol](#protocol)). The site release that ships with this bot version then ends the game as if **Game over — queue again** had been pressed, requeuing nobody: its ten and its slot are free, and the result still records itself from OpenDota (Tim's call, 2026-10-18; [inhouse: Game over](features/inhouse.md#game-over-result-pending)). **Game over — queue again** stays the fallback for a game whose end the bot didn't see, and still queues the presser. That press is refused while this game's bot lobby is still unlaunched and the bot is online (creating, ready or starting): a captain starts it with **Start game with bot** or frees it with **Release bot…** first. A blocked bot (which is also what an offline one reports) never holds the press back. A launch that comes back to Dota's lobby screen without a played game (someone fails to load, or the server never starts), or that Dota ends as not scored, releases the bot instead: the job reads `released` and drops the dead attempt's match id, so a captain can press **Create Dota lobby** again for a fresh lobby and fresh invites, or anyone in the game presses **Game over — queue again** ([Failed launches](#failed-launches)). **Release bot** during a running game doesn't interrupt it: the release waits for the game's end (`releasing`), and the bot checks with the Game Coordinator once that the lobby still exists, so a game whose end never reached the bot frees it within seconds ([Leaving and resyncs](#leaving-and-resyncs)). If season support is enabled later, season captains get the same controls, with a new key/password after each imported game. Each Dota lobby is a separate Bo1 while the site's series score remains authoritative.

Manual hosting instructions remain available if the integration is disabled/offline. When using the bot, use its unique lobby name rather than the manual in-house lobby name. Release an existing bot lobby before switching to manual hosting.

## 1v1 mid duels

Since 2026-10-27 ([inhouse duels](features/inhouse-duels.md)). The site asks for a duel's lobby only once both players accepted the pairing (since 2026-10-28), so an away player never costs the bot a lobby. It sends a duel's lobby under the key `duel:<duelId>:1`, or `eu:duel:<duelId>:1` for Europe (`lobby-kind.mjs`; the relay's `protocol.mjs` keeps the same pattern, and `lobby-kind.test.mjs` pins the two equal). Everything else about the job is the in-house one: the same one active claim and `BUSY`, the same ticket rules (`leagueId` above 0), region binding, invites, failed-launch release, postgame leave, resyncs and backstop, none of which reads the key's kind.

- **The spec.** `gameMode` must be 21 (1v1 Solo Mid) for a duel key and 2 (Captains Mode) for a season or in-house key; anything else is `INVALID`. A duel's `radiant` and `dire` hold exactly one Steam64 ID each, two different players (same field names as an in-house spec). The bot creates the lobby with the spec's game mode, and `settingsMatch` checks it as before, so a lobby in another mode reads blocked.
- **Start** needs both players, each on their own side, and nobody else on a side (`rosterMatches` takes the side size from the key: one for a duel, five otherwise).
- **Seat help** works as in an in-house lobby ([Seat help](#seat-help)): a player on the wrong side goes back to unassigned, two players sitting swapped get the one swap, a stranger on a side is moved. The chat greeting names both: `1v1 mid: Sam on Radiant, Lee on Dire. Take your side.` (the plain `1v1 mid: take the side the site shows you, Radiant or Dire.` when a name is missing or the two don't fit one line), sent to each player once they are in the lobby. A stranger hears `That seat is for a player in this 1v1, so you were moved to unassigned.`, and a swap `Both players sat on the wrong sides, so I swapped Radiant and Dire.`
- **Idle release** is 10 minutes for a duel lobby (`DUEL_IDLE_RELEASE_MS`): two players either turn up within minutes or not at all. Season and in-house lobbies keep 30 (`IDLE_RELEASE_MS`).
- **Logs** name the key (`duel:<id>:1`) as for any job; nothing else changes.

## Leaving and resyncs

Two facts from the logs and `lobbies.json` of every bot-hosted game through 2026-10-18 shape this:

- **The Game Coordinator ignores a Leave while a game runs** (lobby state RUN). The bot used to leave once Dota gave the running game a match id, so it could set up the next one; in every played game it was still in the lobby at the postgame, and two bot-hosted games at once never happened. It acts on a Leave on the lobby screen and at the postgame.
- **The bot's picture of its lobby can go stale.** On 2026-10-18 (02:10 to 03:38 UTC) match 9050201642's end never reached the bot while its GC session stayed up. Its last snapshot still read RUN, every Create answered `BUSY`, and a Release sent a Leave into a lobby the bot had already lost. Only a restart's complete GC welcome ("Reconnected in no lobby") freed it.

So:

- **No Leave during RUN.** The bot leaves at the game's end: its postgame (lobby state 3), or a RUN snapshot whose `matchOutcome` names a winner (2 to 13) or whose game state is post-game. It also leaves on the lobby screen when allowed, after a failed launch, an idle lobby, and a finished job's leftover lobby. A Release on a started game at RUN marks the release pending (`releasing`), so the bot leaves the moment the game ends, and asks for one resync. A finished job's leftover lobby is left only on the lobby screen or at its end, never at RUN or during server allocation.
- **Leaving is not the result.** The post-game game state at RUN, with no outcome yet, makes the bot leave but records nothing: a launch Dota then calls not scored (64 to 69), or sends back to the lobby screen, still reads as failed. The game's end is recorded from its postgame (lobby state 3) or a winner, and `over` needs the winner (2 to 13): an outcome Dota hasn't named yet can still turn out not scored. A later outcome replaces an unknown or not-scored one; a winner is never replaced.
- **Every Leave has 20 seconds to be confirmed** (`LEAVE_CONFIRM_MS`): a Destroy, a removal in an update, a CacheUnsubscribed for the lobby, or a complete welcome with no lobby. A repeated Leave in the same lobby state doesn't move the deadline; one sent in another state gets its own 20 seconds (the postgame's Leave after one sent at RUN, which Dota may ignore). No confirmation by then means a **resync**.
- **A resync asks the Game Coordinator again** (`gc-resync.mjs`). The bot "quits" Dota and "launches" it again two seconds later (`gamesPlayed([])`, then `gamesPlayed([570])`); dota2-user's hello then brings a complete welcome that resends every cache, which the bot replays exactly like a reconnect. No lobby in it frees the claim; a lobby still there is followed as usual, and a Leave still due goes out again with a fresh deadline. The bot reads offline in between (a few seconds). No welcome within 30 seconds makes the bot exit non-zero, so launchd (Mac) or systemd (box) starts a fresh process, whose welcome settles it; never after a deliberate Steam stop, which needs an operator. A resync sends no create, start or leave of its own and never touches a foreign lobby.
- **One check per 15 minutes.** Once a resync's welcome has shown a game's lobby still there, a later Release only marks the release pending for the next `RECHECK_AFTER_MS` (15 minutes): the site sends one on every close and on a `BUSY`. After that the next Release or `BUSY` Create checks again, within the limits below, so an end Dota showed but the bot never got holds the bot about 15 minutes past the last check, not until the three-hour backstop. A live game's session is cycled at most three times in all. An ordinary reconnect's welcome is no such check, and a lobby the bot can't see is always checked.
- **Also resynced:** a Release on a started game whose lobby the bot can't see (its welcome left the lobby's cache out); a Create that finds the bot with no claim but still in a finished game's lobby that reads running (once, `busy`), since only that game's postgame would otherwise bring a Leave; and, once, a started game with no end seen three hours after Start (`STARTED_BACKSTOP_MS`), whether it still holds the claim or is such a leftover lobby.
- **Limits.** At least a minute between resyncs and at most three per job (`RESYNC_MIN_INTERVAL_MS`, `MAX_RESYNCS_PER_JOB`), both saved in `lobbies.json`, so a lobby the GC keeps replaying can't cause a loop and a restart doesn't reset them. A release asked for inside the minute waits for it. Past three the bot logs `leave-not-confirmed` once and stops; the next postgame or welcome (a restart always brings one) settles it.
- **Never during setup or allocation.** No resync while a job is creating, ready or starting, while its server is being assigned or set up (lobby states 1, 4, 5, 6), or while the bot is offline: a reconnect's welcome is the same check. The one exception is a job being released (an idle or captain release of a ready lobby, or of a launch that is over): its Leave on the lobby screen should already have worked, and without a resync an unanswered one would hold `BUSY` until a restart.

With [early leave](#early-leave) turned on for a kind, that kind's games can leave before the postgame; everything in this section still applies whenever an early leave isn't confirmed, and to every kind it is off for.

Not yet live-tested: how quickly the GC answers the session cycle, and that a running game and its players are untouched by it. The bot is no player (it sits in the unassigned pool), the logs show many mid-session welcomes handled without harm, and the 2026-10-18 restart proved the welcome frees a phantom claim. Watch the first resyncs' `resync-done` lines ([Logs](#logs)).

## Early leave

Tim's call on 2026-10-27: the bot's job is to create the game, invite the players and start it, and then be free for the next one. Today it stays in every running game's lobby until the postgame, because the Game Coordinator ignores a Leave (7040) at RUN ([Leaving and resyncs](#leaving-and-resyncs)). It has never tried `k_EMsgGCAbandonCurrentGame` (7035, `CMsgAbandonCurrentGame`, no fields), which community bots send before a Leave with mixed reports. Early leave tries exactly that.

**It is on for `duel,inhouse`** (Tim's call, 2026-10-28: two games side by side, a 1v1 beside a 5v5 or two 5v5s). Season stays off: its bot is opt-in and off. The first real games of each kind are the [live test](#early-leave-live-test). What others found: a plain Leave mid-game fails, and abandon-then-leave has mixed reports ([node-dota2 #179](https://github.com/Arcana/node-dota2/issues/179)); [Dota2SentinelBot](https://github.com/ErkoKnoll/Dota2SentinelBot) avoids the question with a pool of bot accounts, one lobby each, and checks results by match details. A second account is this bot's fallback if the leave doesn't hold.

`DOTA_BOT_EARLY_LEAVE` in the bot's environment lists the kinds it is on for: `duel`, or `duel,inhouse,season`. Unset or empty is off for all of them, and the bot then behaves exactly as before (`controller.test.mjs` replays a whole game with it unset, with it empty and with it on for other kinds only, and compares commands, `lobbies.json` and replies). An unknown kind stops startup, like a bad region. Turn it on one kind at a time, and only after that kind's [live test](#early-leave-live-test).

- **When.** Only the active claim's own launched game, only while the bot sits on neither side, and only once the game is under way: lobby state RUN with the GC's match id known and a game state from the hero draft on (`EARLY_LEAVE_GAME_STATES`: `HERO_SELECTION` 2, `STRATEGY_TIME` 3, `PRE_GAME` 4, `GAME_IN_PROGRESS` 5, `TEAM_SHOWCASE` 8). Until 2026-10-30 it waited for `GAME_IN_PROGRESS`, the horn, which kept a second game's lobby waiting through the whole draft, 10 to 15 minutes; Tim's call that day: leave at picks. Every player has loaded by the hero draft, so a failed load (`WAIT_FOR_PLAYERS_TO_LOAD` 1) and a server that never started (which come back to the lobby screen and [release the bot](#failed-launches)) are past. A snapshot with no game state (it decodes as 0) never qualifies, nor one at the post-game state, a custom-game state or with a winner. **Dota never sends those states by itself:** after `WAIT_FOR_PLAYERS_TO_LOAD` (1) the next lobby update is the postgame (every game from 2026-10-18 to 2026-10-30 logged 1 and then 6; the hero draft only ever showed in a resync's welcome, so until 2026-10-30 an early leave went out only after a Release's resync). So a game still reading loading 2 minutes after Start gets an **early check**: a resync (`resync reason=early-check`), whose complete welcome replays the lobby's real state, and the next 30-second tick sends the leave from the hero draft on. At most two checks a game (`EARLY_CHECKS_MAX`), 2 minutes apart, never once a leave went out or while the game is being released, and always one of the job's three resyncs to spare; a game still loading after both stays to its postgame as before.
- **What.** AbandonCurrentGame, then a Leave, recorded on the job (`earlyLeaves`, `earlyLeaveSentAt`) and saved first, at most twice a job and a minute apart (`EARLY_LEAVE_MAX_TRIES`, `EARLY_LEAVE_GAP_MS`), counted across restarts.
- **Confirmed** (a Destroy, a removal, a CacheUnsubscribed, or a complete welcome with no lobby, within `LEAVE_CONFIRM_MS`): the claim is freed at once, so the next Create works. The job stays `started` with its match id and gains `left: true` (and `leftAt`); a status read asking `withLifecycle` says `left: true` beside `started` and `matchId`. A Create or Release for that same key changes nothing: the game goes on.
- **Not confirmed in 20 seconds:** the try just ends (`early-leave result=unconfirmed`). It is no resync, and no Leave clock starts: the bot stays as before, leaves at the postgame, reads `over` from it, and a not-scored end is still a failed launch. After the second try, nothing more.
- **The end signal.** Gone from the lobby, the bot can't see the postgame that `over` comes from. So for each `left` game it asks the Game Coordinator for the match's details (`k_EMsgGCMatchDetailsRequest` 7095, answered by 7096): first 8 minutes after the leave, then once a minute, one request in flight (dropped after 30 seconds), only online, never blocking a Create, for at most 3 hours (`DETAILS_AFTER_MS`, `DETAILS_EVERY_MS`, `DETAILS_TIMEOUT_MS`, `DETAILS_FOR_MS`). An answer naming a winner (2 to 13) records the end exactly as the postgame would (`postgameSeen`, `postgameOutcome`, `postgameAt`, plus `endBy: "match-details"`), so status reads `over` as today. A not-scored outcome (64 to 69) is a failed launch, as today: the job reads `released`, its match id moves to `failedMatchId`, and the same game may be created again. Anything else (still running, not found) waits for the next ask. After 3 hours it stops (`match-details result=gave-up`); the site's OpenDota result and **Game over — queue again** still work.
- **The old lobby again.** If a welcome or update puts the bot back in a lobby it left early, that lobby is handled like any finished job's leftover ([Recovery and limits](#recovery-and-limits)): never claimed back (not even once the match details called it not scored, which otherwise reads like a failed launch a reconnect gave up on: `done.left` wins), never a second early leave, left only on the lobby screen or at its end, a `BUSY` Create checks it once with a resync, and the 3-hour backstop stands; an end seen there still reads `over`. If a new claim already holds the bot, that new job reads blocked as with any foreign lobby, no Leave goes out (it would leave whichever lobby the bot is really in), and the old game's end seen there still counts.
- **What a crash costs.** A game that fails after the bot left (from the hero draft on) can't be retried with **Create Dota lobby** under the same key until the match details say not scored; players use **Game over — queue again** (or a duel's own close) as they would for a game the bot didn't host.

### Early leave live test

Run on the first real game of each kind after `DOTA_BOT_EARLY_LEAVE` is set in `/etc/ggd2l/bot.env` (added the way `DOTA_BOT_GC_LOG` is, [On the box](#on-the-box)) and the bot restarted while it holds no lobby (2026-10-28: `duel,inhouse`, Tim's call), with the bot's log open (`journalctl -u ggd2l-bot -f`):

1. Start a game with the bot. About 2 minutes after Start (4 if a player loads slowly) the log shows `resync reason=early-check`, and within 30 seconds of its welcome, with the hero draft on, `leave-sent reason=early lobbyState=2 n=1`, then either `departed` and `early-leave result=confirmed` (it worked) or `early-leave result=unconfirmed` (Dota ignored it; a second try a minute later).
2. **If confirmed:** every player is still in the game and nobody got an abandon or a penalty; the bot account got no low-priority or abandon mark (check its Dota profile); `health`/**Check bot connection** shows no active key; a second game's **Create Dota lobby** works while the first runs.
3. About 8 minutes after the leave, `match-details result=asked` lines, one a minute; at the game's end `match-details result=over outcome=<2 or 3>`, and the site ends the game as it does from a postgame.
4. **If unconfirmed twice:** the bot stays and leaves at the postgame exactly as before (`leave-sent reason=postgame`), with no `resync` line after the leave.
5. Any surprise (a player dropped, a game ended, the lobby gone for everyone): unset `DOTA_BOT_EARLY_LEAVE`, restart the bot while it holds no lobby, and report it.

## Game over checks Dota first

Tim's call on 2026-11-01 ([inhouse: Game over](features/inhouse.md#game-over-result-pending)): a player's **Game over — queue again** on a game the bot launched is only accepted once Dota shows the game over, so nobody frees their ten mid-game. The site asks the bot with the action **`check`** (a usual spec), over the loopback HTTP only: the answer waits on the Game Coordinator, so the relay's synchronous path refuses it (`INVALID`), and the site treats that as unknown.

- **What it asks.** For a job that is `started` with a match id and whose end the bot hasn't seen, the bot asks the Game Coordinator for the match's details (7095) at once, through the same one request in flight as the scheduled asks of [early leave](#early-leave) (Dota may answer without the match id, which then answers the request out). A check of a match already asked about waits on that answer; a check of another match takes the slot when it frees. The reply waits up to `CHECK_WAIT_MS` (5 seconds).
- **The reply** is the usual status plus `check`: `over` (a winner, 2 to 13), `not-scored` (64 to 69), `no-result` (Dota answered with neither: the game still runs, Dota hasn't posted its result yet, or the request failed), `unknown` (no answer in time, or the ask couldn't go out) or `none` (nothing launched to check: no job, a lobby not started, a released launch). A game the bot already saw end answers `over` without asking.
- **It records only what a scheduled ask would.** For a game the bot left early, the answer goes through `matchDetails` as always: a winner reads `over`, a not-scored end is a failed launch. So a check can bring a game's end sooner, never make one up. For a game the bot is still in, only its own lobby records the end; the check just answers.
- **The site** (`checkInhouseBotGame`) asks only when its status read shows the game launched and not over, and only a `no-result` refuses the press; everything else, a relay connection and an older bot included, never blocks it. A press Dota can't confirm yet keeps asking from the room every 10 seconds for up to 3 minutes, since Dota can post a result a minute or so after the game ends.
- **Deploy order:** bot first, then the site. Either order is safe (an older bot refuses the action, which the site treats as unknown, so the press works as before), but only the new bot makes the check work.

## Logs

Every line the bot writes starts with an ISO timestamp: `2026-10-18T02:10:43.277Z [dota-bot] <event> key=value ...` (`event-log.mjs`). The fixed operator messages ("Game Coordinator connected", "Website relay connected", the restart warnings) carry the same prefix. On the Mac they are in `state/logs/`; on the box, `journalctl -u ggd2l-bot`.

| Event | Fields |
| --- | --- |
| `lobby` | A change in the bot's lobby: `key`, `mine` (this job's lobby by name and password), `lobbyId`, `lobbyState`, `gameState`, `outcome`, `matchId`, `members` (a count) |
| `job` | A job's state change: `from`, `to`, `reason` |
| `create-sent`, `start-sent` | The command went out, saved first |
| `leave-sent` | `reason` (`postgame`, `release`, `failed-launch`, `back-on-lobby-screen`, `idle`, `orphan`, or `early` with `n`, the try), `lobbyState` |
| `early-leave` | `result` (`confirmed`, `left` (a departure after an unconfirmed try), `unconfirmed`, `send-failed`), `n` (the job's tries) ([Early leave](#early-leave)) |
| `match-details` | A game left early: `result` (`asked` with `matchId` and `n`, `over` or `not-scored` with `outcome`, `send-failed`, `gave-up`) |
| `match-check` | A site's [check](#game-over-checks-dota-first) asking Dota: `result` (`asked` or `send-failed`), `matchId`; its answer is the `request` line (`action=check`, `check`) |
| `departed` | `source` (`destroy`, `removed`, `unsubscribed`, `welcome`, `release-no-lobby`, `gone`, `never-came`, or `unknown`) |
| `claim-freed` | The bot is free: `key`, `reason` |
| `welcome` | `complete`, `lobby` (one was replayed), `key` |
| `resync`, `resync-done` | `reason` (`release`, `busy`, `leave-unconfirmed`, `backstop`, `early-check`), `n` (this job's count); `result` (`freed`, `lobby-present`, `no-lobby`, `unproven`), `ms` |
| `resync-failed` | `key`, `reason`: the session cycle threw; the no-welcome deadline still restarts the worker |
| `leave-not-confirmed` | The job's three resyncs are spent |
| `release-pending`, `launch-undone`, `claim-back`, `invites-sent` | A release waiting on a running game; a failed launch Dota then showed played; a finished job's lobby reclaimed; invite counts (never who) |
| `request` | Each answer: `action`, `key`, `result` or `code`, `check` (a [check](#game-over-checks-dota-first)'s answer), `releasing`, `over`, `players` (a count), `invited`, `ms`. A `BUSY` adds the claim holding the bot: `activeKey`, `activeState`, `releasing`, `lobbyState`. Reads (`status`, `health`, `active`) are logged when their answer changes, so a poll doesn't flood the log |
| `seat-kick` | A round of seat moves ([Seat help](#seat-help)): `reason` (`side`, `stranger`), `count` (sent), `n` (sends that threw). Never who |
| `seat-flip` | A swap of the sides: `result` (`sent`, `failed`, `confirmed`), `n` (this game's swaps) |
| `seat-unknown` | `count`: members whose team Dota left out of the update (never moved), logged when it changes |
| `chat`, `chat-line` | The lobby chat: `result` (`joining`, `joined`, `echoed`, or `unavailable` with its `reason`, `refused`, `no-answer` or `send-failed`, and a refusal's Dota code as `n`); a line sent, by `reason` (`greet`, `side`, `stranger`, `flip`). Never its text or a name |
| `account` | `limited`: whether Steam limits the bot account (it may then be unable to chat), at the first sign-in and on any change |
| `lobby-refused` | The Game Coordinator's answer to a host command (7055) that wasn't OK: its `result` |
| `unsubscribed-other` | A CacheUnsubscribed for something else: its `owner` type only |

**Never logged:** a lobby's name or password, a spec, anyone's Steam ID (players' or the bot's), tokens or secrets. The logger writes only the field names it lists, as booleans, numbers or plain tokens, and drops or masks everything else, so a careless call site can't leak one; a test replays a whole night and checks.

`DOTA_BOT_GC_LOG=1` in the worker's environment adds a `gc-message` line (`dir` in or out, `type`) for every Dota GC message, filtered from steam-user's own debug lines to the message type alone. It is off by default; turn it on to diagnose the next stale lobby.

Each job in `lobbies.json` is its own postmortem record: `leaveSentAt` and `leaveReason` (the last Leave), `leavePendingAt` and `leavePendingState` (an unconfirmed one's clock, and the lobby state it started in), `departedAt` and `departedBy`, `resyncs`, `lastResyncAt`, `resyncWanted`, `resyncGaveUpAt`, `verifiedAt` (a resync's welcome showed the lobby), `backstopAt`, `startedAt`, `postgameAt`, `freedAt` and `freedBy`; for [early leave](#early-leave) `earlyChecks`, `earlyLeaves`, `earlyLeaveSentAt`, `earlyLeavePendingAt`, `earlyLeaveUnconfirmedAt`, `left`, `leftAt`, `detailsAskedAt`, `detailsAsks`, `detailsGaveUpAt` and `endBy`; and for seat help `seatKicks` (per player: when last moved, how many times), `seatFlips` (`count`, `at`, `confirmedAt`) and `chat` (`joins`, `at`, `greeted` (per drafted player: when told their side), `unavailable` and Dota's `code`); the file's top-level `lastResyncAt` holds the minute between resyncs.

## Lobby invites

The bot invites the players into its lobby so they needn't search Custom Lobbies for it. The lobby name and password stay on the panel as the fallback, and the password is the same fixed one as before. The bot never removes anyone from the lobby and never moves anyone onto a side (Dota can't: [Seat help](#seat-help)): an invited player lands unassigned and takes their own slot. In an in-house lobby the bot sends a player who sits on the wrong side, or a stranger on a side, back to unassigned and says in the lobby's chat where to go ([Seat help](#seat-help), since 2026-10-18). In a season lobby it moves nobody, and a stranger who takes a slot holds Start back (`ROSTER`) until they move. Tim's calls are in [DECISIONS](DECISIONS.md).

- **Automatic, once per job.** On the job's first ready snapshot (its own lobby, settings confirmed, the bot as leader, not releasing), the bot invites every player on the job's roster who is not already in the lobby, and stamps `autoInvitedAt` on the job in `lobbies.json`. Each invite is recorded there before it is sent, so a reconnect or restart never sends that round again. The Game Coordinator's answer then marks an invite `offline` if the player's Dota is closed. A send that throws (Steam dropped) is marked `failed` and never retried on its own; a re-invite sends it again. The bot never invites itself.
- **Re-invite missing players** (captains and admins) and **Send me an invite** (any other rostered player: an in-house game's drafted players, a season match's night roster including booked stand-ins). Re-invite shows only while the lobby is ready and someone on the roster is absent, and Send me an invite only while it is ready and the viewer is absent (`reinviteMissingOpen`, `selfInviteOpen` in `src/lib/dota-lobby.ts`). Both build on `lobbyInviteScope`, which is also what `POST /api/dota-lobby` accepts an `invite` by. A captain's or admin's invite names no targets, so the bot invites everyone on the fresh roster who is not in the lobby, a stand-in booked after create included. A player's names only their own playing Steam ID, the same one the spec's side carries (a linked Dota account override wins over the login). Anyone else gets 403, and a game that is not playable is refused before the bot is called. The route leaves "is the lobby ready" and "who is missing" to the bot rather than reading its status first, and an invite counts against the route's write limit.
- **Resend limits.** Every invite, automatic or pressed, skips anyone already in the lobby, anyone invited in the last 30 seconds (`INVITE_RESEND_MS`) and anyone invited five times in this job (`INVITE_MAX_PER_PLAYER`), so a repeated or retried press can't flood a player. The reply's `invited` count says how many went out; a press that sent none gets a toast saying whether everyone is already in or the limits held the resend back. A lost or timed-out answer is "may have gone out", never failed: on either leg, including the relay's `OFFLINE`, which it also answers for a reply it lost after delivering the command (`InviteOutcomeUnknownError`, which the route marks `unknown` for the panel's neutral toast).
- **Who's in the lobby.** While the lobby is set up (ready, or starting until Dota leaves the lobby screen), the panel shows a seat board, two columns by the side each player belongs on with a count per side, under the status line and the buttons (2026-11-09; a row not on its own side is tinted). On an inhouse game's set-up screen the rosters beside the panel carry each player's seat instead (2026-12-30), so the ten are listed once. It lists each roster player against the side they belong on: on it, on the other side, in the lobby but on neither side ("In the lobby: needs a Radiant slot"), or absent with what became of their invite. Rows use Dota's side names, Radiant and Dire, because that is what the lobby shows; the panel above the list says which team is which. The browser gets site user ids (already in the room's own state), names, sides, seats and invite results only; Steam IDs stay on the server (`lobbyPlayerViews`). The players' copy says to accept the invite (no password needed) and take a slot, and, for a player who sees no popup, to untick "Block party invites from non-friends" in Dota's settings and then get a new invite (the line names the viewer's own button, **Send me an invite** or **Re-invite missing players**, or says to ask a captain: `noPopupHelp`), or join with the name and password. Players are not asked to friend the bot.

What the bot reports for an absent player's invite, and what it means:

| `invite` | Meaning | Row |
| --- | --- | --- |
| `none` | No invite yet | Not invited yet |
| `sent` | The Game Coordinator accepted it. It may still be blocked by the player's Dota setting: a blocked invite looks exactly like a delivered one to the bot | Invite sent |
| `offline` | The player's Dota was closed. The invite pops up when they open Dota | Invite waiting: pops up when they open Dota |
| `failed` | The send threw because Steam dropped | Invite didn't send |

### Protocol

The full request and reply shapes are in the [relay README](../ops/dota-lobby-relay/README.md#protocol); the bot's loopback `POST /lobby` takes and answers the same bodies. In short:

- **`invite`** is a lobby action with the usual full spec, plus optional `invite` (1 to 20 unique Steam64 IDs, each on that request's own `radiant` or `dire`). Without `invite` the bot targets the whole fresh roster. The bot accepts it only for its active job in state `ready`, with its lobby in the UI state, the bot as leader, matching settings, and no launch or release under way; otherwise `409 STATE` or `409 SETTINGS`. Bad targets are `INVALID`, and an offline bot is `OFFLINE`. A 200 reply is the usual status plus `invited`, the number sent (0 to 20).
- **`withPlayers: true`** on any lobby action's spec adds `players` to a 200 reply while the job is ready or starting with its lobby in the UI state: one `{id, seat, invite}` per distinct roster ID, Radiant then Dire, at most 20, where `seat` is `radiant`, `dire`, `unassigned` or `absent`. Without `withPlayers` the reply is exactly what it was before invites.
- **`withLifecycle: true`** on any lobby action's spec adds two flags to a 200 reply, each only ever `true` and otherwise absent:
  - `releasing`: this key is the bot's active claim and its release is pending (a running game's release waiting for its end, or a Leave not yet confirmed). A started game's pending release still reads `started`, never `blocked`.
  - `over`: this job's game was played and Dota showed its end with a winner (2 to 13): its postgame, or a RUN snapshot with a winner. Never for a failed launch, a not-scored end, or an end whose outcome Dota hasn't named yet (the post-game game state alone makes the bot leave, nothing more). It stays `true` after the bot has left, even when the end arrived after a welcome had freed the claim, so the site can end the game late.
- **`left`** (with `withLifecycle: true`, only ever `true`, since 2026-10-27): this job's game is `started` and the bot [left it early](#early-leave) while it ran. The bot is free (the claim is gone) and the game goes on; `matchId` is the game's. It may come with `over` once the match details name a winner. Never sent while early leave is off.
- **Keys** may also be `duel:<duelId>:1` and `eu:duel:<duelId>:1`, with `gameMode` 21 and one player a side ([1v1 mid duels](#1v1-mid-duels)).
- **`check`** (since 2026-11-01) is the one action the relay never carries: the bot answers it on its loopback `POST /lobby` only, after waiting up to 5 seconds on Dota, with the usual status plus `check` ([Game over checks Dota first](#game-over-checks-dota-first)). Through the relay it is `INVALID`.
- **`names`**, or **`radiantNames`** and **`direNames`**, on an in-house `create` spec: the players' display names for the bot's lobby chat ([Seat help](#seat-help)). `names` maps a roster Steam64 ID to a name; the two lists hold one name per ID of that side, in the side's order, and a list of another length is ignored. Both are optional, a bot without seat help ignores them, and they change no reply. The bot keeps them with the job's spec in `lobbies.json` only until the job's claim is freed.
- **The site** asks for `withPlayers` on every browser read and action, and `withLifecycle` on every request, and reads the list strictly: anything malformed, or a list that doesn't match the roster ID for ID, is unknown and shows no list. The scheduled worker's status read never asks for `players`. A bot without these features ignores the keys (its spec check reads only the keys it knows) and sends neither field.

### Deploy order

While the relay is in the path, ship the three parts in this order, each only once the one before it is live:

1. **Relay** (`npm run deploy` from `ops/dota-lobby-relay`, the shared relay both leagues use). An older relay rejects `invite` with `400 INVALID` and turns any reply carrying `players`, `invited`, `releasing` or `over` into `409 STATE`, so nothing that sends one may go first.
2. **Bot**: update the worker code and restart it while it holds no lobby: on the Mac, in the service's checkout, `node macos-service.mjs stop`, then `start`; on the box `box_agent bot-deploy <sha>`, then `sudo systemctl restart ggd2l-bot` ([On the box](#on-the-box)). A lobby an older bot set up has no `autoInvitedAt`, so the restarted bot sends it one automatic round when it next sees it ready.
3. **Site**, through [RELEASING](RELEASING.md) to both leagues. It is the only part that sends `withPlayers`, `withLifecycle` or `invite`. Since 2026-10-18 its in-house copy also says the bot moves players to their sides and may post in lobby chat, which only a bot with seat help does, so that release goes out after the bot's ([inhouse](features/inhouse.md), "Getting the ten on their sides").

**Duels and `left` (2026-10-27)** keep the same order: **relay** first (an older one turns a `left` reply, or an `active`/`health` reply naming a duel key, into `409 STATE`), **then the bot** (an older one answers every duel key `INVALID`), **then the site**, the only part that sends duel keys. `left` appears only once `DOTA_BOT_EARLY_LEAVE` lists a kind, which is a separate step after all three are live and that kind's live test passed.

Roll back in reverse: site first, then bot, then relay. Rolling back the site or the bot alone is safe for the protocol (an older bot ignores the spec keys; an older site never sends them; for seat help's copy, see below). Never run an older relay while the new site and the new bot are both live: the bot's new fields would turn every panel read and action into `409 STATE`, and a Start that really launched would read as failed. Once a league calls the bot over loopback, the relay is out of its path and only the bot-before-site order remains.

[Seat help](#seat-help) adds no reply field or seat value, so it needs no relay deploy, but it keeps the bot-before-site order: **restart the bot first** (while it holds no lobby, as in step 2), **then release the site**. The site's panel and setup card say the bot moves anyone on the wrong side back to unassigned and may post in lobby chat, which only a seat-help bot does. Rolling back the site alone stays safe (an older site sends no names, and a seat-help bot without them says the plain lines). Rolling back the bot alone leaves that copy promising moves and chat nobody makes, so roll the site back first.

## Seat help

Tim's call on 2026-10-18 ([DECISIONS](DECISIONS.md)): getting the ten onto the right side of an in-house lobby should be as smooth as it can be, and the bot should say in the lobby where people go. The lobby password stays the fixed `INHOUSE.LOBBY_PASSWORD`, and the lobby's visibility is unchanged. In-house lobbies and duels only (keys `inhouse:`, `duel:` and their `eu:` forms; a duel's lines are in [1v1 mid duels](#1v1-mid-duels)): seat help works from the roster the lobby was created with, which an in-house game never changes once drafted, but a season lobby's late stand-in isn't on it, so the bot moves nobody there.

Dota can't seat a player for the host: `CMsgPracticeLobbySetTeamSlot` (7047) is `{team, slot, bot_difficulty}`, with no account id, so it only ever moves its sender. Players click their own slot, and the right slot means the right side (in-house games assign no positions). The site tells each player their side; what the host can do, the bot does (`seat-help.mjs`, `seatHelp` in `controller.mjs`):

- **A mirrored roster is swapped once.** When all ten drafted players are seated, every one on the other side, with nobody else on a side, the bot sends `FlipLobbyTeams` (7320, no fields). At most two swaps a game, 30 seconds apart (`SEAT_FLIP_MAX_PER_JOB`, `SEAT_FIX_GAP_MS`). Dota may not answer a swap, so the next lobby update with everyone where they belong confirms it (`seat-flip result=confirmed`), and for 30 seconds after a swap the bot moves nobody: the update in hand may predate it. A roster still mirrored after both swaps is moved player by player. The swap will rarely fire: a drafted player on the wrong side is moved the moment they sit, so ten only end up mirrored when the lobby filled while the bot wasn't helping (a restart or a Game Coordinator reconnect while players sat down), or after players used up their three moves.
- **Otherwise a drafted player on the wrong side goes back to unassigned** with `KickFromTeam` (8047, their Dota account id, the low 32 bits of their Steam64 ID): back to the unassigned pool, never out of the lobby. They then take a slot on their own side. At most three times a player a game, 30 seconds apart (`SEAT_KICK_MAX_PER_PLAYER`), so a player who keeps sitting on the wrong side is never moved in a loop; Start still waits for them (`ROSTER`).
- **A stranger on a side goes back to unassigned too,** with the same limits: the backstop for anyone not on the roster. A drafted player on another Dota account than the one the site knows reads as a stranger, so they are moved at most three times, and Start waits for the account on the roster.
- **Never moved:** the bot itself (it still removes itself from a slot as before), coaches, spectators and casters, the unassigned pool, and a member whose team Dota left out of the update. Dota2User's decoder reads a missing team as Radiant (0), so `markWireTeams` (`lobby-wire.mjs`) marks which members' team was on the wire, and an unknown one is never moved and blocks a swap (`seat-unknown` logs the count). The bot never sends `Kick` (7081), `BalancedShuffle` (7188) or `SetTeamSlot` (`protocol.test.mjs` pins the list of commands `server.mjs` sends).
- **When.** Only while the job's lobby is being set up: online, on Dota's lobby screen, `ready` (its own lobby, led by the bot with the job's settings, no launch asked for), and not being released. Never while starting, launching or releasing, or while the bot reads offline (a reconnect or resync before its welcome settles). It runs on every lobby update and on the 30-second clock, so a player who sat back down on the wrong side inside the 30 seconds is moved again once they have passed, even if nothing else changes. Each move and swap is recorded in `lobbies.json` (`seatKicks` per player, `seatFlips`) and saved before it goes out, like an invite, so a reconnect or restart never repeats one inside its limits. A send that throws counts against the limits all the same.
- **The site** reads the seat report as before (`radiant`, `dire`, `unassigned`, `absent`) and works out who is on the wrong side and who was just moved from it. Seat help adds no reply field and no seat value: a moved player reads `unassigned`.

### Lobby chat

- **Joining.** On the lobby's first ready update the bot joins its chat channel: `CMsgDOTAJoinChatChannel` (7009) with the name `Lobby_<lobby id>` and type 3 (`DOTAChannelType_Lobby`), the name ValvePython's dota2 library builds. It catches Dota's answer (7010) like the invite answers; an answer for another lobby's channel or another channel type is ignored.
- **Greetings.** Dota's lobby chat keeps no history (its join answer carries none), so a line said before a player is in the lobby never reaches them, and the bot says nothing while only it is there. It greets each drafted player once a game, after they have been in the lobby 3 seconds (`CHAT_GREET_SETTLE_MS`, so their Dota has joined the chat), while they are off the sides (unassigned, or in a spectator or caster slot): `Sam: you're on Radiant. Take a Radiant slot.` Players of one side who arrive together share one line, `Radiant: Sam, Lee. Take a Radiant slot.`, the side whose player has waited longest first. Without names from the site: `Radiant players: take a Radiant slot.` A player already seated on their side gets no line; one who stands up into the pool later gets it then. A player who leaves before their turn and comes back waits the 3 seconds again. Each greeting is recorded in `lobbies.json` (`chat.greeted`) and saved before it goes out, so a reconnect or restart never repeats one, and players already in when Dota answers the join are greeted then.
- **Moves.** One line per move: `Sam: you're on Radiant. Take a Radiant slot.` (with no name, `Moved a Radiant player to unassigned. Take a Radiant slot.`), which counts as Sam's greeting; `That seat is for a drafted player, so you were moved to unassigned.` for a stranger; and `Both teams sat on the wrong sides, so I swapped Radiant and Dire.` for a swap. A move's line goes before any greeting. Lines go out as `CMsgDOTAChatMessage` (7273).
- **Limits.** One line every 5 seconds at most (`CHAT_LINE_GAP_MS`), eight move lines waiting at most, and a move's line not sent within 30 seconds is dropped (a greeting is worked out when its turn comes, so it never goes stale). A line about a player comes only with their one greeting or with a move of theirs (at most one every 30 seconds). Nothing more is said once the lobby is no longer being set up.
- **Names** come from the site's optional `create` spec fields ([Protocol](#protocol)). The bot keeps roster IDs only, turns any whitespace (newlines and tabs too) into one space, and strips control and format characters (zero-width spaces, bidi marks, overrides and isolates) except the joiners a name needs to show as typed (U+200D in an emoji sequence, U+200C in a Persian or Indic name, a flag's tag characters). It keeps at most 32 characters as they show (the site's limit, a Steam name's length), cutting between two of them, never inside an emoji, a flag or a skin tone, and at most 64 UTF-16 units in all. Each line fits in 127 characters, ending with "+2 more" for names that don't fit. The names stay in `lobbies.json` with the job's spec until its claim is freed, and never reach the log.
- **Chat never blocks anything.** A join Dota refuses (a `result` other than 0, or no channel id), or a join or line whose send throws, leaves the game's chat unavailable (`chat result=unavailable`, saved): no more joins or lines for that game, while the seat help goes on. A join Dota doesn't answer within 30 seconds is tried once more, and after the second the game goes quiet. A Game Coordinator reconnect or a restart leaves the channel, so the bot joins again, within the same two joins a game and never inside 30 seconds of the last. When the bot's own line comes back on the channel it logs `chat result=echoed`, once a game: proof the lobby sees its lines.
- **Limited Steam accounts.** Steam limits an account that has spent less than US$5, and a limited account may be unable to chat. The bot logs `account limited=true` or `limited=false` at its first sign-in, and again if that changes. On a limited account expect a refused join, or `joined` with no `echoed`: the fix is the account, not the bot.

### Live test

Everything above has run only against a simulated Game Coordinator. Before relying on it, Tim checks in one real in-house lobby, with the log open (`journalctl -u ggd2l-bot -f` on the box):

1. **A move.** A drafted player sits on the wrong side: within seconds they are back in the unassigned pool, still in the lobby, and the log shows `seat-kick reason=side count=1 n=0`. Sitting on the wrong side again straight away is moved again within a minute of the first move. No `lobby-refused` line follows.
2. **A stranger.** An account not on the roster takes a slot and lands unassigned (`seat-kick reason=stranger`).
3. **Unknown teams.** No `seat-unknown` line while players sit on Radiant. If one appears with a count while everyone is seated, Dota leaves out the Radiant team value and the bot will never move a Radiant player or swap: report it.
4. **The chat.** The log shows `chat result=joining`, then `joined`, and nothing is said while the bot is alone. A few seconds after the first drafted player arrives, their greeting appears in the lobby's chat in Dota (`chat-line reason=greet`, then `echoed`), with a long or emoji name intact. **A player who joins after earlier lines sees the line meant for them**: if a player who just arrived sees no greeting, Dota's chat needed longer than 3 seconds to take them in, so report it. A move's line follows the move. If the log says `unavailable` or never `echoed`, check `account limited=` and whether the lines show in Dota.
5. **The swap,** if ten are ever seated mirrored: one `seat-flip result=sent`, then `confirmed`, and everyone on their own side. A live night may never show it (see the swap above).
6. **Nothing else:** no move or chat in a season lobby, after **Start game with bot**, or after **Release bot**.

## Failed launches

Tim's call after the night of October 14, 2026, when one player failed to connect, the game crashed for others, and the bot then held the dead lobby for two hours: whatever goes wrong at launch, the bot must never stay stuck, and the game's own players must be able to try again or scrap it and requeue.

A launch that ends without a played game releases the bot: the job reads `released` once Dota confirms the departure, and the dead attempt's match id moves to `failedMatchId`, so the site never waits two hours on it. A launch counts as over without a game when:

- **It comes back to the lobby screen** after Dota showed it (the lobby left the lobby screen after Start, or the lobby-screen snapshot carries the launch's match id). That covers a failed load (Dota runs the game, then puts the lobby back) and a server that never starts.
- **Dota ends it as not scored** (`matchOutcome` 64 to 69: poor network, a leaver, a server crash, never started, cancelled), at the postgame or on a RUN snapshot at the post-game state.
- **It never shows:** still on the lobby screen two minutes after Start (`LAUNCH_SETTLE_MS`), or its lobby gone and the bot provably in none by then.
- **It stalls:** still assigning or setting up a server ten minutes after Start (`LAUNCH_STALL_MS`), or ten minutes after the lobby left the lobby screen when a player who took the lead after a reconnect launched it. Dota does either in seconds.

**Release bot** works in every one of those cases, as soon as it counts as over. The stale lobby-screen snapshot right after Start still authorizes nothing.

**Played games are kept:** when Dota names a winner (`matchOutcome` 2 to 13), or showed the postgame without calling it not scored, the bot leaves with the job `started` and its match id kept for the result, even if a drop hid everything until the lobby was back on the lobby screen. A launch given up too soon (a Dota update arriving after the settle clock, or a Leave Dota ignored) becomes a game again if Dota then shows it running, at a scored postgame, or with a winner, and goes back to the normal path with its match id. That includes one a reconnect gave up on before the lobby's own details arrived: the bot claims it back and follows it as usual.

**A lobby nobody starts** (ready, or blocked before any launch) is released after 30 minutes (10 for a [duel](#1v1-mid-duels)) on the lobby screen with nobody joining, leaving or changing sides (`IDLE_RELEASE_MS`). So a game given up during setup, or cancelled on the site, can't hold the one bot for good, and a lobby still filling never times out. **A lobby that never comes** (Dota never answers the Create) or **vanishes before any launch** (Dota removed it, so the bot is provably in none) is freed two minutes after Create, with nothing to leave.

The clocks run in `tick()` every 30 seconds, and again just past each Leave's confirmation deadline, only online and only on the job's own lobby. A throw there is logged and never stops the worker. Every release is logged ([Logs](#logs)).

What the players do then, all with the site already live:

- **Try again:** the captains' panel shows **Create Dota lobby** again once it reads `released`. The bot makes a fresh lobby and invites the ten; **Start game with bot** launches it, and the result is read from the new match id. The game keeps its slot and its teams.
- **Scrap it and requeue:** **Game over — queue again** (any of its players) frees the ten, since a released or blocked bot never holds that press back. It opens with the result scan's window, at most 15 minutes after the game formed. The game records nothing and is given up on after six hours, or an admin gives up on it, or cancels it (which requeues everyone).

Since the bot stays through the whole game, a game Dota ends as not scored at any point (a crash, a leaver) is a failed launch too, so **Try again** works for it.

## Recovery and limits

- Duplicate Create/Start requests are idempotent per fixture/game. Intent is written before sending to Steam. A lost HTTP response never triggers an automatic second lobby or launch, and neither does a resync.
- The worker stores `lobbies.json` atomically with private permissions. Keep this file across restarts and moves: it holds active ownership, completed request IDs, each job's spec (with its players' Steam IDs, and for an in-house job the players' display names until its claim is freed), its invite records (when each player was last invited, how many times, and the result), its seat moves and greetings, and its leave, departure and resync history ([Logs](#logs)). Do not rotate the shared secret mid-lobby; season passwords derive from it.
- A status read never writes: a create or launch Dota hasn't confirmed reads **Lobby needs attention** after 30 seconds at once, and the clock saves that.
- On reconnect, the worker reconciles the account's actual GC lobby by its unique name/password. Wrong tickets/settings block launch. Check the bot account's ticket permissions rather than repeatedly clicking Create.
- A Steam or GC drop can swallow the departure from a launched game or a released lobby, which would leave its claim answering `BUSY` to every next Create. The next GC welcome that resends every cache and holds no lobby counts as that departure (`welcomed` in `controller.mjs`), just as a second **Release bot** would: the claim frees, a launched game's job keeps its match id, a released one reads released, and the log reads "Reconnected in no lobby". This also covers a worker restarted before the departure arrived, and a resync forces such a welcome when a Leave goes unconfirmed ([Leaving and resyncs](#leaving-and-resyncs)). A welcome that still holds the lobby makes the bot leave it again if leaving is due. A welcome never frees a creating, ready, starting or blocked job that nobody released: those still need a deliberate release.
- Lobby names come from `src/lib/dota-lobby-service.ts`: `<INHOUSE.LOBBY_NAME> <id>` for in-house games and `<LEAGUE_CONFIG.name> <home> vs <away> G<n> <id>` for season games, so they read "GGD2L" (or "GGD2L Europe"), never "LD2L". The name is part of what the bot checks before starting, so a deploy that changes the format leaves any lobby still open unable to start: release it and create it again.
- A create/launch with no confirmation becomes **Lobby needs attention** after 30 seconds. A create Dota never answers frees the bot two minutes after Create, and a launch Dota never shows two minutes after Start ([Failed launches](#failed-launches)); neither is ever replayed on its own, and the captains press Create again.
- If Steam or the Game Coordinator drops and the worker stays offline for five minutes after having connected, it logs the drop and exits non-zero so launchd/systemd start a fresh process. It never does this before its first connection or after a deliberate stop (wrong account, unsaved session, account playing elsewhere); those need an operator. A resync that gets no welcome in 30 seconds exits the same way, and never after a deliberate stop either.
- **Before its first connection**, a worker with no Steam session for 15 minutes, counted from its start or from a Steam drop before its first Game Coordinator welcome, logs `Not signed in to Steam for 15 minutes and never connected; exiting so the service restarts.` and exits the same way (`signInWatchdog` in `watchdog.mjs`). On 2026-11-17 a worker the five-minute rule restarted during Steam's weekly Tuesday maintenance got no sign-in, error or disconnect at all (steam-user's own connect retries stopped, with no socket to any Steam server), and sat offline for 14.6 hours until a restart by hand. 15 minutes outlasts a slow sign-in through that maintenance (about 9 minutes on 2026-11-10). It never fires while the worker is signed in to Steam and waiting for the Game Coordinator (a fresh login would not end a GC outage), after a deliberate stop, or once steam-user has reported an error (`Steam login/connection failed`) or asked for a Steam Guard code: a refused session needs an operator, and a restart would only repeat it. Through a long Steam outage it restarts the worker at most once every 15.5 minutes (with the unit's 30-second restart delay), about four sign-ins an hour, so `ggd2l-bot.service`'s start limit (five starts in ten minutes) is never reached and the unit keeps trying.
- A kernel lock on `worker.os-lock` prevents overlapping bot/login processes on a host and releases automatically on crash/reboot. **Never delete `worker.os-lock`**; keeping its inode preserves mutual exclusion. `worker.lock` is an informational PID marker and can be replaced safely by the next kernel-lock holder after a crash. Upgrading an old empty marker requires stopping the old worker first. Never run two hosts with the same Steam account. Keep state on a persistent local volume; Linux requires `util-linux`'s `flock`.
- A launch that ends back on the lobby screen without a played game releases the bot on its own ([Failed launches](#failed-launches)), and a lobby nobody starts is released 30 minutes after Create. Before October 15, 2026 the bot held a failed launch's lobby for good: every Release answered `STATE`, a restart rejoined it, and the next game's Create answered `BUSY`.
- A lobby the bot finds itself in with no claim, whose name and password match a job it has finished (launched or released), is left too, on the lobby screen or at its end (never while it runs or its server is being set up): that is a departure a reconnect settled before the lobby's cache arrived, and staying would answer `BUSY` with nothing left to release. While it still reads running, the first Create that gets `BUSY` makes the bot check it once with a resync, and the three-hour backstop covers it too. A played game's end seen there still reads `over`. Any other lobby is never touched.
- **Release bot** leaves the existing lobby; it does not destroy it or abandon a running match, and during a running game it waits for the game's end. Players may remain in that lobby. A release waits for GC departure, or a welcome that finds the bot in no lobby, before the service accepts another fixture. Check the old lobby before deliberately recreating one.
- From the site release that ships with this bot version, the site sends `release` for a bot-hosted in-house game itself once it closes the game (Game over, the bot's `over`, a cancel, a give-up, a void or a recorded result), and when a Create answers `BUSY` for a game of its own league that it has already closed; a release only makes the bot leave. Admins also see recovery controls on `/inhouse` and can use **Check bot connection**. Discovery returns only a closed in-house ID, and its controls allow an explicit release with no create/start. Captains can also use the scoped `release` API for their own historical lobby. If a season's game counter has already advanced, the operator can release the old request through the worker's authenticated `/lobby` endpoint using its original spec from private `lobbies.json`. The website never destroys a live Dota lobby.
- Automated verification covers simulated GC events, the resync's session cycle against the installed adapters, and the installed wire encoder/decoder. **A real Steam lobby, a ticketed completed game, a live resync and the seat help's moves, swap and chat ([Live test](#live-test)) must still be tested before relying on them.**

## Verification

```sh
npm test --prefix ops/dota-lobby-bot
npm test --prefix ops/dota-lobby-relay
npx vitest run src/lib/dota-lobby.test.ts src/components/dota-lobby-controls.test.ts
npx vitest run --config vitest.integration.config.mts test/integration/dota-lobby.itest.ts test/integration/dota-lobby-recovery.itest.ts
npx tsc --noEmit
```

CI runs the bot's and the relay's suites in its test job ("Lobby bot and relay tests"). The worker lockfile pins its dependencies. Overrides update vulnerable transitive `steam-appticket` protobufjs and `steam-user` adm-zip versions; the adapter smoke test checks the resulting installed packages. Run `npm audit --prefix ops/dota-lobby-bot` when updating them.

Local verification for the original implementation: 2,252 existing unit tests passed. The production build, TypeScript, and scoped ESLint checks passed. Browser checks exercised season create/start/release and in-house create/start against an isolated fixture database and a simulated GC transport. The in-house row advanced to `IN_PROGRESS`; the 375px layout had no horizontal overflow or page errors. After restricting rollout to in-house and adding admin recovery, 38 database/API integration tests, TypeScript, and scoped ESLint passed. The worker then had 25 passing tests covering Steam-session storage, controller races and installed protocol compatibility. A terminal check verified hidden password input and Ctrl+C cleanup without submitting credentials. The worker dependency audit reported no known vulnerabilities. These automated checks did not log in to Steam.

For live acceptance: create an in-house lobby, verify Captains Mode/US East/ticket 20004 in Dota, populate the drafted sides, start it, and confirm the result imports. Test a restart while the lobby is open and confirm there is still exactly one lobby. Season-ticket and successive-series-game acceptance are deferred until that rollout is enabled.

Live verification on September 4, 2026: Steam Guard sign-in succeeded; the Mac LaunchAgent connected to Steam, Dota and the deployed Cloudflare relay. Through the authenticated HTTPS relay, the bot created Dota lobby `30007027938516500`; the GC confirmed Captains Mode (2), US East (2), and league 20004. The bot released that test lobby and returned to available. Authenticated control returned HTTP 200 and unauthenticated control returned HTTP 401. No players were invited and no game was launched. A complete ten-player start and result import still require a real in-house game.

The Vercel production deployment `dpl_EkWgUF7sQm5xJihbZAa1VVa8SsKT` was built from commit `a218bfa` and promoted to the US site. Its build and production schema attestation passed without database changes. The signed-in admin browser on `/inhouse` displayed **Bot online** and the connected Steam account; the manual connection check used the live site API and relay. Anonymous recovery requests returned HTTP 401. Final focused verification passed 40 site/API integration tests, 33 worker tests and 12 relay tests, plus TypeScript and scoped ESLint.

Shared-worker activation on September 5, 2026: the existing relay was deployed
as version `1445c2cb-19a4-4852-9d09-09e2c027c8b0`, retaining its encrypted
secrets. At 09:34:52 UTC the bot was verified online with no active key or Dota
lobby immediately before stopping the existing LaunchAgent. Its private
configuration was backed up outside the repository and only
`DOTA_GAME_SERVER_REGIONS="2,3"` was added; its Steam session, existing state,
relay and service identity were retained. After the same service restarted,
authenticated health returned online for Steam account `76561198148555134`.
At 09:36:45 UTC both US and namespaced EU read-only status probes returned
HTTP 200/idle, an EU key with the US region was rejected, and the bot still
had no active lobby. These probes did not create, launch or select a ticket
in Dota. Europe still requires its ticket configuration/permission and a real
game rehearsal. No US Vercel deployment was performed during this activation.

The private backup includes rollback instructions. To return the worker to
US-only operation, first disconnect Europe's bot controls and confirm the
shared bot is idle. Stop the existing service, restore the original private
environment file with mode 0600, then start the same service. Keep its current
namespace-compatible relay and saved Steam/lobby state; do not start a second
instance or delete lock files.

Invite live test on October 10, 2026, 16:21 to 16:28 UTC, with the real bot
account and Tim's Steam account. It checked the bot's invite path; the site's
list and invite buttons were checked against a fixture database and a
simulated bot only.

- The invite popup appeared in Dota within seconds. Accepting it joined the
  lobby without the password, and the player landed unassigned (on neither
  side) and had to take their own slot.
- A repeat invite to the same account arrived again.
- A player who is not Steam friends with the bot received it, with the block
  setting off.
- With Dota's "Block party invites from non-friends" ticked, nothing appeared,
  yet the Game Coordinator still answered "invite created" (not offline). The
  bot cannot tell a blocked invite from a delivered one, so `sent` never
  proves delivery and the panel names the setting.
- With Dota closed, the Game Coordinator answered "player offline"; the invite
  popped up when the player later opened Dota.
