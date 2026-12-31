# Phone alerts

Notifications on a player's phone without Discord (Web Push; DECISIONS.md,
2026-12-28): inhouse match found, a player's own matches (check-in, kickoff, a
new time, a standin booking), results, and people they follow. Off until a player turns a phone on, one phone at a time. Discord
stays the main way to reach people and posts exactly what it did.

Rules and wording: `src/lib/phone-alerts.ts` (pure). Who is sent what:
`phone-alert-service.ts`. Encryption and the push services: `web-push.ts`.
The box on Alerts: `src/app/me/notifications/phone-alerts.tsx` over
`src/app/actions/phone-alerts.ts`. What the phone runs: `public/sw.js`. Model:
`PhoneAlert`. Tests: the `.test.ts` files beside them (`phone-worker.test.ts`
runs `sw.js`), `test/integration/phone-alerts.itest.ts` (decrypts what is
sent), `test/integration/checkin-route.itest.ts` and
`e2e-mid/zz-phone-alerts.spec.ts`.

## Turning a phone on

- **An iPhone or iPad needs the site on its Home Screen first** (iOS 16.4 or
  later); Safari has no push for an ordinary tab. `phoneKind` decides, and the
  box gives the steps instead of a button. The Home Screen app keeps its own
  sign-in. Android's Chrome needs nothing.
- **A computer gets no button,** only "Open this page on your phone". The
  inhouse room's desktop alerts are a separate thing
  ([inhouse](inhouse.md#the-room-client)).
- **The browser asks straight from the tap.** Safari refuses a permission
  prompt that comes after any other wait, so `requestPermission` runs before
  the service worker or the server is touched.
- **The first alert is the test.** Turning on sends "Phone alerts are on"
  through the real push service; if that fails the phone isn't kept and the
  player is told.
- **A phone belongs to one account,** the last that turned it on
  (`endpoint` is unique), with the usual choices again (`FIRST_CHOICES`):
  match found and matches on, results and follows off. The `ggd2l_phone` cookie only says which row this
  browser is; every read and write also checks the account. Signing out
  removes the row (`forgetThisPhone`), so a phone passed on stops ringing.
- **At most `MAX_PHONES` (5) an account,** the oldest making room. The box
  lists the others with Remove, for a lost phone.

## What is sent, and when

- **Match found** goes to the ten (or a 1v1's two) as soon as the lobby
  commits, beside the Discord ping and never behind it. It carries the accept
  deadline: the phone works out the seconds left when it arrives, and the push
  service drops it once the clock has run out.
- **Check-in** a day before kickoff, only to players who haven't answered;
  **kickoff** an hour before, to everyone but those who are out, saying when
  they still haven't checked in. The players are `loadSidePlayerIds`:
  standins in, covered players out.
- **Follows** use the player's own follow rules: "Series start" at kickoff
  and "Live broadcasts" when a verified stream starts. A star alone sends
  nothing, "hide scores" keeps the safe title, and someone playing in the
  series gets only their own kickoff alert.
- **Each is sent once per player,** claimed in `FollowReceipt` under a `push:`
  key (`claimFollowDelivery`), with the kickoff's `scheduleRevision` in it so
  a moved series alerts again. A claim comes before its send: a phone may
  miss one, never get two.
- **News is a new time, a standin booking or a result,** read from the row's
  own clock: `Match.kickoffChangedAt` (written by every update that bumps
  `scheduleRevision` with a new kickoff; keep it that way),
  `StandinAssignment.createdAt` and the three `completedAt`s. It waits
  `NEWS_SETTLE_MS` (10 s) first: those clocks are read before their
  transaction commits, and a pass in between would step past them.
- **One alert when many series move.** A night off or a moved week moves
  several: each player hears about their next one, with a count of the rest.
  A series moved into the past is an admin tidying up and says nothing.
- **A time moved to less than an hour away has no kickoff alert.** Its moment
  is already past, and the new-time alert has just said it.
- **Results are asked for, never on by default,** and forfeits have none. A
  series says the score from that player's side; an inhouse gives their grade,
  MVP and stored Elo change, leaving out what isn't known. They work between
  seasons, because inhouse does.

## Answering a check-in from the alert

- **Any alert about a match the player hasn't answered carries `checkin`,** and
  Android shows "I'm in" and "Can't play" under it. An iPhone shows no buttons
  on a web notification, so there a tap opens the match, as it always did.
- **`POST /api/checkin` saves it through `answerCheckin`**
  (`checkin-service.ts`), the same service as the site's own buttons, with the
  same captain ping. A service worker can't call a server action. It is
  same-origin JSON only, for the kickoff in the alert (`revision`) and only for
  the account it was sent to.
- **A standin has no "Can't play" button.** It gives their seat back, which the
  site asks them to confirm, and an alert can't ask.
- **The phone says what was saved,** or that it wasn't, in the same place.

## Running it

- **The worker's step is `sendDuePhoneAlerts`, and `nextPhoneAlertAt` wakes
  it** for the next moment of the active season's open series. No phone, no
  wake. The streams it reads are the ones the Twitch step keeps.
- **The key makes itself.** The first visit to Alerts creates the league's
  key pair in the `phoneAlertKeys` Setting row, so nobody sets one up. It is a
  credential: only the public half reaches a browser. Never replace or delete
  it: every phone signed up for the old one goes silent. An unreadable value
  is an error for that reason, not a cue to make another.
- **A phone's endpoint and keys are credentials too.** Never render or log
  them; `sendPush` swallows errors because they can carry the endpoint.
- **The server only posts to real push services** (`pushTarget`: Google,
  Mozilla, Apple, Microsoft, https, default port). The address comes from the
  browser, so without that list anyone signed in could aim the box anywhere.
- **404 and 410 mean the phone is gone,** and delete its row. Anything else is
  the service having a bad moment and changes nothing.
- **Only production sends** (`phoneAlertsAllowed`: the Discord rule, plus an
  https site address). A local server signs a phone up and sends nothing.
- **`public/sw.js` must never handle `fetch`.** It shows notifications, opens
  their page and posts an answer; a worker that answered page loads could serve an old
  release.
