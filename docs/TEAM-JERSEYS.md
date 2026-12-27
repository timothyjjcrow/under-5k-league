# Team jerseys

Each league sells its own season's jerseys on Fourthwall. The US league's
Season 2 has one shop per group, each with its six teams' 30 personalized
jerseys (a player's name and position on the back). Europe has one shop for
its whole Season 1: 39 player jerseys for its eight teams, and four league
shirts with no player on them.

| League | Shop |
| --- | --- |
| US, Group A | <https://ggd2l-shop.fourthwall.com/> |
| US, Group B | <https://ggd2l-group-b-shop.fourthwall.com/> |
| Europe | <https://ggd2l-europe-shop.fourthwall.com/> |

The addresses live in `MERCH_SHOP_URLS` (`src/lib/league-config.ts`).
`LEAGUE_CONFIG.merch.shops` is the list every Merch link on the site renders:
the header's Merch menu, the phone menu and the footer. Each league lists only
its own shops.

## How a team gets its jerseys

`getTeamJersey` (`src/lib/team-jerseys.ts`) links a jersey set to a team by
the team's ID, never by its name. Each set in `JERSEYS` carries its league
(`region`) and that league's production `Team.id` it was made for (read from
us.ggd2l.com/teams on 2026-11-16 and eu.ggd2l.com/teams on 2026-12-27), so a
rename by a captain or admin or a new logo never drops it. A league only ever
sees its own sets. Several teams already go by another name on the site than
in their shop.

A US set is the team's group and five products, position 1 first. A product's
address is `<team>-<slug>-position-<n>-ggd2l-season-2-jersey` under its
shop's `/products/`. A listing keeps the address it was created with when its
player changes, so a slug can name the player who had it first; an address
that no longer fits the pattern (First Blood's position 5, and Rejects'
moon and Bóbr Kurwa, who swapped positions) is written out in full. All 60
addresses answered 200 on 2026-11-16 and again on 2026-12-06, when six
listings had changed player or position after the restyle. If a product is
renamed or replaced in Fourthwall, change its player or address in `JERSEYS`:
nothing on the site checks the shops.

A team's page (`/teams/[id]`) shows the set only while its season is the
active one (`TeamJerseyLinks`): the front its players share, then each
player's back, each a link to that player's product, then "All Group A
jerseys" ("All Season 1 jerseys" in Europe). `/teams` links each such team's
card to that section.

A Europe set (`europeJersey`) writes each position out, because a team can
lack one: Void Vanguards signed no position 4, so it has four backs. A
product's address is `<team>-<slug>-<position>-<design>`, the design being the
name the team's shirt has in the shop (`breakaway`, `laurel`, …). The numbers
are the players' week 1 positions. The four league shirts are only in the
shop, never on a team page.

## The jersey pictures

The pictures are `public/merch/season-2/<team>/` (US) and
`public/merch/europe-season-1/<team>/`, `front.webp` and `<position>.webp`
(`jerseyImage` builds the paths). Each is Fourthwall's flat
view of the listed jersey, the shirt on its own with no model: 600 × 600,
transparent WebP, about 20-55 KB. The US ones were made from the reviewed flats in
`output/merch/na-store-replacement/individual-proofs/` (800 × 800) and checked
against every listing's live photos on 2026-12-06: the same design, name,
number and role on all 60 backs and the same front on each team's five
listings. The Europe ones were cut from the listings' own flat shop photos on
2026-12-27. When a listing changes hands, replace that position's file (same
name) and the player in `JERSEYS`. When a picture that is already live changes,
raise its season's `PICTURE_VERSION` too, or browsers and Cloudflare show the
old one for up to a day. The page loads them lazily as plain
`<img>` (no `/_next/image` resizing on the box), and `next.config.ts` keeps
`/merch/` a day fresh like `/brand/`. `team-jerseys.test.ts` fails if any of
the 119 files (72 US, 47 Europe) is missing, not a 600 × 600 WebP, or over 120 KB.

Where the Team rows are not the production ones (fixtures, a restored copy),
the fallback is the roster: a team shows a set when at least three of its
current players are players the set was made for, ignoring case, accents and
surrounding spaces in Steam names. Three is a majority of a set, so no two
teams in one season can claim the same set. If a set is ever made for a new
team, add that team's production id.

## The Season 1 preview images

The ten files in `public/merch/jerseys/` are the Season 1 front and back
mockups (800 × 800, byte-for-byte copies of Fourthwall's model-free mockups,
copied on 24 September 2026). No page shows them any more: the Season 1
products left the shop when it was restocked for Season 2, and no Season 2
mockups are in the repo.

Keep the folder. The release smoke resizes its first PNG through
`/_next/image` to prove the image optimizer works on the box
(`ops/selfhost/smoke/smoke.mjs`), and the release agent's build lists
`public/merch/jerseys` (`ops/selfhost/agent/build.mjs`).
