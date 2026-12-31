// Seed one of the browser suites' dedicated SQLite databases (or a demo
// server's, see scripts/fixture-server.ts) into a mid-season or mid-playoffs
// state for UI verification. Every other target is refused.
// Modes: FIXTURE_MODE=regular (last week open, clinch/bye demo, 6 teams or
// FIXTURE_TEAMS=n) | complete (whole bracket played) | drafted (auction done,
// no schedule, 13 teams) | default (mid-playoffs).
// The playoff modes default to ten teams, which the season format plays as
// two groups of five (season-format.ts) with an eight-team crossover bracket.
// FIXTURE_FORMAT='{"v":1,...}' stores a season-builder layout and builds it.
import { prisma } from "@/lib/prisma";
import { SEASON_STATUS } from "@/lib/constants";
import { seedInhouseGames } from "./fixture-inhouse";
import { fixtureStory } from "./fixture-story";
import { assertExpectedFixtureDatabase } from "@/lib/fixture-database";
import { matchNightForWeek } from "@/lib/schedule";
import {
  SEASON_GROUP_KEYS,
  drawGroups,
  parseFormatConfig,
  plannedSeasonFormat,
  regularSeasonFixtures,
} from "@/lib/season-format";
import {
  createPlayoffBracket,
  advancePlayoffBracket,
} from "@/lib/playoff-service";
import {
  resetDb,
  makeSeason,
  makeTeam,
  makeUser,
  generateRegularSchedule,
  recordMatch,
  drivePlayoffsToChampion,
} from "../test/integration/factories";

const NAMES = [
  "Radiant Raccoons",
  "Dire Straits",
  "Roshan's Revenge",
  "Pudge Patrol",
  "Techies Anonymous",
  "The Couriers of Catastrophe With Very Long Name",
  "Smoke Gank City",
  "Feed & Seed",
  "Aegis Hoarders",
  "Ancient Defenders",
  "Glimmer Cape Club",
  "Bounty Hunters",
  "Rapier Rush",
  "Tango Traders",
];
/** The playoff modes' league: two groups of five (season-format.ts). */
const PLAYOFF_FIXTURE_TEAMS = 10;
/** The drafted mode's league: Recommended plays it as groups of 7 and 6. */
const DRAFTED_FIXTURE_TEAMS = 13;

async function main() {
  const url = process.env.DATABASE_URL ?? "";
  assertExpectedFixtureDatabase(
    url,
    ["midseason", "postseason", "demoRegular", "demoPlayoffs", "demoComplete"],
    "seed fixture data",
  );

  await resetDb();
  // FIXTURE_MODE=drafted: the auction is over and no schedule exists yet, so
  // /admin's season builder can lay the season out and generate it.
  if (process.env.FIXTURE_MODE === "drafted") {
    const drafted = await makeSeason({
      name: "Season 9 (fixture)",
      status: SEASON_STATUS.DRAFT,
      teamSize: 5,
    });
    await prisma.draft.create({ data: { seasonId: drafted.id, status: "COMPLETE" } });
    const count = Number(process.env.FIXTURE_TEAMS) || DRAFTED_FIXTURE_TEAMS;
    for (let i = 0; i < count; i++) {
      const team = await makeTeam(drafted.id, NAMES[i], i);
      for (let j = 0; j < 5; j++) {
        const user = await makeUser(`${team.name.split(" ")[0]} Player${j + 1}`);
        await prisma.teamMember.create({
          data: { seasonId: drafted.id, teamId: team.id, userId: user.id, isCaptain: j === 0, price: i },
        });
      }
    }
    return;
  }
  const season = await makeSeason({
    name: "Season 9 (fixture)",
    status: SEASON_STATUS.REGULAR_SEASON,
    teamSize: 5,
  });
  const firstNight = new Date("2026-06-06T18:00:00-07:00");
  await prisma.season.update({
    where: { id: season.id },
    data: { firstMatchNight: firstNight },
  });

  const teams = [];
  const teamCount =
    Number(process.env.FIXTURE_TEAMS) ||
    (process.env.FIXTURE_MODE === "regular" ? 6 : PLAYOFF_FIXTURE_TEAMS);
  for (let i = 0; i < teamCount; i++)
    teams.push(await makeTeam(season.id, NAMES[i], i));
  const strength = new Map(teams.map((t, i) => [t.id, i]));
  const strengthOf = (teamId: string) => strength.get(teamId)!;

  // FIXTURE_MODE=regular: 6 teams, last week left open — shows
  // clinched/eliminated marks. Default: 8 teams, mid-playoffs bracket.
  const regularMode = process.env.FIXTURE_MODE === "regular";
  // FIXTURE_FORMAT: a layout the season builder could save (its stored JSON,
  // e.g. {"v":1,"groups":2,"meet":1,"playoffs":4}). Unset, the Recommended
  // format for the team count, built exactly as before.
  const fixtureFormat = process.env.FIXTURE_FORMAT ?? null;
  if (fixtureFormat !== null) {
    if (parseFormatConfig(fixtureFormat).kind !== "CUSTOM") {
      throw new Error(`FIXTURE_FORMAT is not a layout this version reads: ${fixtureFormat}`);
    }
    await prisma.season.update({ where: { id: season.id }, data: { formatConfig: fixtureFormat } });
  }
  // The format the site would build: from ten teams, two groups drawn by
  // strength (team 0 strongest) and a round robin in each.
  const format = plannedSeasonFormat({ formatConfig: fixtureFormat }, teams.length);
  const fixtureRows = (groups: string[][]) =>
    regularSeasonFixtures(
      groups.map((ids) => [...ids].sort((a, b) => strengthOf(a) - strengthOf(b))),
      format?.doubleRound ?? false,
    ).map((fixture) => ({
      seasonId: season.id,
      week: fixture.week,
      phase: "REGULAR",
      homeTeamId: fixture.home,
      awayTeamId: fixture.away,
      bestOf: season.regularBestOf,
    }));
  if (format?.kind === "GROUPS") {
    const groups = drawGroups(
      teams.map((team, i) => ({ id: team.id, averageMmr: 10_000 - i })),
    );
    for (const [index, key] of SEASON_GROUP_KEYS.entries()) {
      await prisma.team.updateMany({
        where: { id: { in: groups[index] } },
        data: { groupKey: key },
      });
    }
    await prisma.match.createMany({ data: fixtureRows(groups) });
  } else if (fixtureFormat !== null) {
    // A chosen one-table layout (played twice, say) through the generator's
    // own round robin; the Recommended table keeps the factory's schedule.
    await prisma.match.createMany({ data: fixtureRows([teams.map((team) => team.id)]) });
  }
  const matches =
    format?.kind === "GROUPS" || fixtureFormat !== null
      ? await prisma.match.findMany({ where: { seasonId: season.id }, orderBy: { week: "asc" } })
      : await generateRegularSchedule(season.id);
  // Give every regular match its league-night time (playoff rounds get theirs
  // from the bracket services) — the calendar feed and match times are part
  // of what fixtures exist to verify.
  for (const m of matches) {
    await prisma.match.update({
      where: { id: m.id },
      data: { scheduledAt: matchNightForWeek(firstNight, m.week) },
    });
  }
  const lastWeek = Math.max(...matches.map((m) => m.week));
  for (const m of matches) {
    if (regularMode && m.week === lastWeek) continue;
    const homeStronger =
      strength.get(m.homeTeamId)! < strength.get(m.awayTeamId)!;
    // A couple of draws for standings variety. A chosen layout plays none:
    // a draw on its cut would leave the playoff modes needing a tiebreaker
    // week (season-builder-lifecycle.itest.ts plays those).
    const draw = fixtureFormat === null && m.week === 3 && Math.random() < 0.25;
    await recordMatch(
      m.id,
      draw ? 1 : homeStronger ? 2 : 0,
      draw ? 1 : homeStronger ? 0 : 2,
    );
  }

  // Full 5-player rosters + imported game box scores so /leaders,
  // honors, and fantasy have data. Deterministic stats — no RNG.
  const roster = new Map<string, { id: string; name: string }[]>();
  for (const [ti, t] of teams.entries()) {
    const members = [];
    for (let j = 0; j < 5; j++) {
      const u = await makeUser(t.name.split(" ")[0] + " Player" + (j + 1));
      await prisma.teamMember.create({
        data: {
          seasonId: season.id,
          teamId: t.id,
          userId: u.id,
          isCaptain: j === 0,
          price: ti,
        },
      });
      members.push(u);
    }
    roster.set(t.id, members);
  }
  let dotaId = 8000000000;
  let gameIndex = 0;
  // Real item ids (src/lib/item-catalogue.ts) for the fixture's end-of-game
  // items: shop items, a few neutral items, and one enchantment.
  const ITEM_POOL = [1, 36, 41, 50, 63, 102, 108, 116, 139, 141, 145, 147, 156, 168, 180, 254];
  const NEUTRAL_POOL = [326, 359, 371, 377];
  const fixtureItems = (seed: number) => ({
    // Slot steps of 5 over 16 ids never repeat an item within a line; the
    // last slot is sometimes empty and sometimes a ward (a consumable).
    items: [0, 1, 2, 3, 4, 5].map((slot) =>
      slot < 5 ? ITEM_POOL[(seed + slot * 5) % ITEM_POOL.length] : seed % 3 === 0 ? 42 : 0,
    ),
    backpack: [seed % 4 === 0 ? 36 : 0, 0, 0],
    neutral: NEUTRAL_POOL[seed % NEUTRAL_POOL.length],
    neutralEnchantment: seed % 2 === 0 ? 1583 : null,
  });
  // Box scores for every COMPLETED match that doesn't have them yet —
  // callable again after playoff rounds resolve so the bracket's matches get
  // real games too. The first two games ever stay "legacy" (no benchmarks /
  // extended fields) so report-card degradation is always verifiable.
  const seedBoxScores = async () => {
    const done = await prisma.match.findMany({
      where: { seasonId: season.id, status: "COMPLETED", games: { none: {} } },
    });
    for (const [mi, m] of done.entries()) {
      const total = Math.max(1, m.homeScore + m.awayScore);
      for (let g = 0; g < total; g++) {
        const homeWon = g < m.homeScore;
        const winner = homeWon ? m.homeTeamId : m.awayTeamId;
        const legacy = gameIndex < 2;
        const gi = gameIndex++;
        const lines = [];
        for (const [side, teamId] of [
          [true, m.homeTeamId],
          [false, m.awayTeamId],
        ] as const) {
          const won = winner === teamId;
          for (const [pi, u] of roster.get(teamId)!.entries()) {
            const seed = mi * 7 + g * 3 + pi * 11 + (side ? 0 : 5);
            const pct = (offset: number) =>
              ((gi * 13 + pi * 7 + offset) % 20) / 20 + 0.025;
            lines.push({
              accountId: 100000 + seed,
              heroId: 1 + (seed % 30),
              isRadiant: side,
              kills: (won ? 6 : 2) + (seed % 9),
              deaths: (won ? 1 : 4) + (seed % 5),
              assists: 4 + (seed % 14),
              personaname: u.name,
              netWorth: 9000 + (seed % 40) * 450 + (won ? 4000 : 0),
              gpm: 320 + (seed % 50) * 6 + (won ? 60 : 0),
              lastHits: 80 + (seed % 120),
              userId: u.id,
              teamId,
              // Report-card fields (what a modern import stores) — spread of
              // deterministic percentiles so every grade S..D shows up.
              ...(legacy
                ? {}
                : {
                    xpm: 380 + ((seed * 3) % 300),
                    denies: seed % 25,
                    level: 18 + (seed % 8),
                    heroDamage: 9000 + (seed % 40) * 700,
                    towerDamage: 800 + (seed % 30) * 350,
                    heroHealing: pi % 3 === 2 ? 4000 + (seed % 20) * 400 : 0,
                    ...fixtureItems(seed),
                    benchmarks: {
                      gold_per_min: { raw: 320 + (seed % 50) * 6, pct: pct(0) },
                      xp_per_min: {
                        raw: 380 + ((seed * 3) % 300),
                        pct: pct(5),
                      },
                      kills_per_min: {
                        raw: 0.2 + (seed % 10) / 20,
                        pct: pct(9),
                      },
                      last_hits_per_min: {
                        raw: 2 + (seed % 30) / 5,
                        pct: pct(13),
                      },
                      hero_damage_per_min: {
                        raw: 300 + (seed % 40) * 20,
                        pct: pct(3),
                      },
                      tower_damage: {
                        raw: 800 + (seed % 30) * 350,
                        pct: pct(11),
                      },
                    },
                  }),
            });
          }
        }
        const durationSecs = 1500 + ((gi * 97) % 1800);
        await prisma.game.create({
          data: {
            matchId: m.id,
            dotaMatchId: String(dotaId),
            radiantWin: homeWon,
            radiantTeamId: m.homeTeamId,
            direTeamId: m.awayTeamId,
            winnerTeamId: winner,
            durationSecs,
            startTime:
              Math.floor(
                matchNightForWeek(firstNight, m.week).getTime() / 1000,
              ) +
              g * 3600,
            radiantScore: homeWon ? 30 + (gi % 15) : 18 + (gi % 10),
            direScore: homeWon ? 18 + (gi % 10) : 30 + (gi % 15),
            players: JSON.stringify(lines),
          },
        });
        // Games from before full stats have no replay either.
        if (!legacy) {
          await prisma.gameStory.create({
            data: {
              dotaMatchId: String(dotaId),
              data: JSON.stringify(fixtureStory(lines, homeWon, durationSecs, gi)),
              parsed: true,
            },
          });
        }
        dotaId++;
      }
    }
    return done.length;
  };
  const seededMatches = await seedBoxScores();
  console.log("Rosters + " + seededMatches + " matches of box scores seeded.");

  await seedInhouseGames(Number(process.env.INHOUSE_GAMES ?? 0));

  if (regularMode) {
    const anyUser = roster.get(teams[2].id)![1];
    const steam = await prisma.user.findUnique({ where: { id: anyUser.id } });
    console.log("Viewer candidate:", anyUser.name, steam!.steamId);
    console.log("Regular-season fixture ready (last week open).");
    return;
  }
  await prisma.season.update({
    where: { id: season.id },
    data: { status: SEASON_STATUS.PLAYOFFS },
  });
  await createPlayoffBracket(season.id);

  // Play all quarterfinals (home = higher seed wins), then one semifinal.
  const qfs = await prisma.match.findMany({
    where: { seasonId: season.id, phase: { in: ["PLAYOFF", "FINAL"] } },
  });
  for (const m of qfs) {
    await recordMatch(m.id, 2, 1);
    await advancePlayoffBracket(season.id);
  }
  const semis = await prisma.match.findMany({
    where: {
      seasonId: season.id,
      phase: { in: ["PLAYOFF", "FINAL"] },
      status: { not: "COMPLETED" },
    },
    orderBy: { bracketSlot: "asc" },
  });
  if (semis[0]) {
    await recordMatch(semis[0].id, 2, 0);
    await advancePlayoffBracket(season.id);
  }

  // FIXTURE_MODE=complete: play out the whole bracket and crown a champion.
  if (process.env.FIXTURE_MODE === "complete") {
    const final = await drivePlayoffsToChampion(season.id);
    console.log("Season complete, champion:", final.championTeamId);
  }

  // Completed playoff matches deserve box scores too — a finished semi that
  // says "no games recorded" makes the fixture look broken.
  await seedBoxScores();

  const all = await prisma.match.findMany({
    where: { seasonId: season.id, phase: { in: ["PLAYOFF", "FINAL"] } },
    orderBy: { bracketSlot: "asc" },
  });
  console.log(
    all.map(
      (m) => `${m.bracketSlot} ${m.status} ${m.homeScore}-${m.awayScore}`,
    ),
  );
  console.log("Fixture ready.");
}

main().finally(() => prisma.$disconnect());
