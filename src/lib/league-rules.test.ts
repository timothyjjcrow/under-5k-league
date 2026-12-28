import ts from "typescript";
import { describe, expect, it } from "vitest";
import {
  sourceFile,
  sourceFiles,
  stripLineComments,
  type SourceFile,
} from "../../test/support/source-files";
import {
  AUTO_SYNC,
  DEFAULTS,
  DRAFT_STATUS,
  MATCH_PHASE,
  MATCH_STATUS,
  REGISTRATION_TYPE,
  SEASON_STATUS,
} from "./constants";
import { canBid, maxBid, nextNominatorIndex } from "./draft";
import { eligibilityText, resultsCopy, standinSignupOpen } from "./how-it-works";
import { createLeagueConfig } from "./league-config";
import {
  matchCheckinOpen,
  matchLogisticsOpen,
  standinAssignmentOpen,
} from "./league-lifecycle";
import {
  RULES_CLOSING,
  WRITTEN_RULES,
  leagueRules,
  regularScheduleMade,
  rulesSeasonFormat,
  type LeagueRules,
  type LeagueRulesInput,
  type RulesSeason,
} from "./league-rules";
import { NO_TICKET_RESULT_LEAD } from "./match-hosting";
import { MAX_RESCHEDULE_OPTIONS } from "./reschedule-ready-check";
import { projectPlayoffField } from "./playoff-field";
import { registrationGate } from "./registration";
import { nextRoundPairings } from "./schedule";
import { seasonFormat } from "./season-format";
import { carriedSeasonSettings } from "./season-handoff";
import { computeStandings, type MatchLike } from "./standings";
import {
  coverBaselineMmr,
  namedCoverBaseline,
  standinNeedsApproval,
} from "./standin";
import {
  freeAgentBaseline,
  freeAgentOverRule,
  unrefilledDeparture,
} from "./free-agent-rule";

const US = createLeagueConfig({});
const EU = createLeagueConfig({ NEXT_PUBLIC_LEAGUE_REGION: "eu" });
const HOUR_MS = 60 * 60 * 1000;

function season(overrides: Partial<RulesSeason> = {}): RulesSeason {
  return {
    ...carriedSeasonSettings(null),
    name: "Season 9",
    status: SEASON_STATUS.REGULAR_SEASON,
    isActive: true,
    dotaLeagueId: "17119",
    ...overrides,
  };
}

function build(input: Partial<LeagueRulesInput> = {}): LeagueRules {
  return leagueRules({
    season: season(),
    matchNight: "Sundays at 6:00 PM Pacific time",
    teamCount: 6,
    config: US,
    ...input,
  });
}

function section(rules: LeagueRules, id: string): string {
  const found = rules.sections.find((s) => s.id === id);
  expect(found, `section ${id}`).toBeDefined();
  return found!.rules.join("\n");
}

function everything(rules: LeagueRules): string {
  return [
    rules.basis,
    ...rules.sections.flatMap((s) => [s.title, ...s.rules]),
    rules.closing,
  ].join("\n");
}

describe("leagueRules", () => {
  it("covers the sections in reading order and ends on the closing line", () => {
    const rules = build();
    expect(rules.sections.map((s) => s.id)).toEqual([
      "in-game-conduct",
      "format",
      "series",
      "standings",
      "playoffs",
      "forfeits",
      "rosters",
      "match-night",
      "hosting",
      "match-day",
      "pauses",
      "signups",
      "draft",
      "results",
      "fair-play",
      "conduct",
    ]);
    const titles = rules.sections.map((s) => s.title);
    expect(new Set(titles).size).toBe(titles.length);
    for (const s of rules.sections) {
      expect(s.rules.length, s.id).toBeGreaterThan(0);
      for (const rule of s.rules) expect(rule.trim(), s.id).not.toBe("");
    }
    expect(rules.closing).toBe("Admins rule on anything not written here.");
    expect(RULES_CLOSING).toBe(rules.closing);
  });

  it("leaves the choice of a warning or an immediate ban to admins in both leagues", () => {
    for (const config of [US, EU]) {
      const conduct = section(build({ config }), "in-game-conduct");
      expect(conduct).toContain("come back to season after season");
      expect(conduct).toContain("If you make games toxic for others, you're not welcome here.");
      expect(conduct).toContain("insulting players in all-chat");
      expect(conduct).toContain("taunting teammates or opponents");
      expect(conduct).toContain("pausing the game to mock another player (a BM pause)");
      expect(conduct).toContain("admins don't have time to review every game");
      expect(conduct).toContain(
        "they decide whether to warn you or ban you from the community",
      );
      expect(conduct).toContain(
        "You can be banned without warning, even on your first offense.",
      );
      expect(section(build({ config, season: null }), "in-game-conduct")).toBe(conduct);
    }
  });

  it("quotes the active season's settings", () => {
    const rules = build();
    expect(rules.defaults).toBe(false);
    expect(rules.basis).toBe("How GGD2L plays Season 9.");
    expect(section(rules, "series")).toContain(
      "Regular season: best of 2. Playoffs: best of 3. Grand final: best of 5.",
    );
    expect(section(rules, "series")).toContain("Bo2 = two separate lobbies.");
    expect(section(rules, "series")).toContain(
      "Bo3 = one lobby per game, first to 2 wins.",
    );
    expect(section(rules, "series")).toContain(
      "Bo5 = one lobby per game, first to 3 wins.",
    );
    // Read off computeStandings, whose points are literals.
    expect(section(rules, "standings")).toContain(
      "A series win is worth 3 points, a draw 1 and a loss 0.",
    );
    expect(section(rules, "standings")).toContain(
      "A regular-season series that ends level is a draw (a best of 2 that ends 1–1).",
    );
    expect(section(rules, "forfeits")).toContain(
      "each opponent wins 2–0 in a best of 2",
    );
    expect(section(rules, "rosters")).toContain(
      "Teams have 5 players, the captain included.",
    );
    expect(section(rules, "draft")).toContain(
      "buy their other 4 players in a live auction",
    );
    expect(section(rules, "draft")).toContain("Each captain has $100 to spend.");
    expect(section(rules, "draft")).toContain(
      "the lowest-rated captain gets up to 20% more and the highest up to 20% less, in full once the captains are 1,000 MMR apart",
    );
    expect(section(rules, "signups")).toContain(eligibilityText(4500));
    expect(section(rules, "signups")).toContain(
      "Signups are uncapped; the season's target is at least 4 teams.",
    );
    expect(section(rules, "results")).toContain(
      "at least 3 of each team's players",
    );
  });

  it("changes with the season's settings", () => {
    const rules = build({
      season: season({
        regularBestOf: 3,
        playoffBestOf: 5,
        finalBestOf: 7,
        teamSize: 2,
        minTeams: 6,
        draftBudget: 250,
        budgetMmrWeight: 0,
        maxMmr: 0,
      }),
    });
    expect(section(rules, "series")).toContain(
      "Regular season: best of 3. Playoffs: best of 5. Grand final: best of 7.",
    );
    expect(section(rules, "series")).toContain(
      "Bo7 = one lobby per game, first to 4 wins.",
    );
    expect(section(rules, "series")).not.toContain("Bo2");
    // An odd regular series only ends level by a ruling: no Bo-split example.
    expect(section(rules, "standings")).toContain(
      "A regular-season series that ends level is a draw.",
    );
    expect(section(rules, "forfeits")).toContain(
      "each opponent wins 2–0 in a best of 3",
    );
    expect(section(rules, "rosters")).toContain("Teams have 2 players");
    expect(section(rules, "draft")).toContain("buy their other 1 player in");
    expect(section(rules, "draft")).toContain("Each captain has $250 to spend.");
    expect(section(rules, "draft")).not.toContain("weighted");
    expect(section(rules, "signups")).toContain(eligibilityText(0));
    expect(section(rules, "signups")).not.toContain("looks over your signup");
    expect(section(rules, "signups")).toContain("at least 6 teams");
    // A two-a-side team needs both its players in the game.
    expect(section(rules, "results")).toContain(
      "at least 2 of each team's players",
    );

    const bo5 = build({ season: season({ regularBestOf: 5 }) });
    expect(section(bo5, "forfeits")).toContain(
      "each opponent wins 3–0 in a best of 5",
    );
  });

  it("quotes the first-season defaults, labelled as defaults, before any season", () => {
    const rules = build({ season: null, matchNight: null, teamCount: 6 });
    expect(rules.defaults).toBe(true);
    expect(rules.basis).toBe(
      "GGD2L hasn't started a season yet, so these are the settings a first season starts with. The admins can change them before it does.",
    );
    const first = carriedSeasonSettings(null);
    expect(section(rules, "series")).toContain(
      `Regular season: best of ${first.regularBestOf}. Playoffs: best of ${first.playoffBestOf}. Grand final: best of ${first.finalBestOf}.`,
    );
    expect(section(rules, "draft")).toContain(
      `Each captain has $${first.draftBudget} to spend.`,
    );
    expect(section(rules, "signups")).toContain(eligibilityText(first.maxMmr));
    // No season, so no field to size and no ticket to promise.
    expect(section(rules, "playoffs")).not.toContain("This season has");
    expect(section(rules, "hosting")).not.toContain("set League");
    expect(section(rules, "results")).toContain(resultsCopy(null).faq);
    expect(section(rules, "match-night")).toContain(
      "Match night is to be announced.",
    );
  });

  it("quotes the latest season between seasons, for the next one", () => {
    const rules = build({
      season: season({ isActive: false, status: SEASON_STATUS.COMPLETE }),
    });
    expect(rules.defaults).toBe(false);
    expect(rules.basis).toBe(
      "As GGD2L played Season 9. The next season starts with the same settings unless the admins change them.",
    );
    // The next season's ticket and field aren't known yet.
    expect(section(rules, "hosting")).not.toContain("set League");
    expect(section(rules, "results")).toContain(resultsCopy(null).faq);
    expect(section(rules, "playoffs")).not.toContain("This season has");

    const resting = build({ season: season({ status: SEASON_STATUS.COMPLETE }) });
    expect(resting.basis).toContain("The next season starts with the same settings");
  });

  it("names Europe and says its match night is to be announced", () => {
    const rules = build({ config: EU, matchNight: null });
    expect(rules.basis).toBe("How GGD2L Europe plays Season 9.");
    expect(section(rules, "match-night")).toContain(
      "Match night is to be announced. Kickoff times show in your own time zone.",
    );
    expect(section(rules, "hosting")).toContain(
      "Lobbies are Captains Mode on Europe West servers.",
    );
    expect(section(build(), "hosting")).toContain(
      "Lobbies are Captains Mode on US East servers.",
    );
  });

  it("names the announced match night", () => {
    expect(section(build(), "match-night")).toContain(
      "Match night: Sundays at 6:00 PM Pacific time. Kickoff times show in your own time zone.",
    );
  });

  it("says an open match-night poll is deciding the night, in Home's words", () => {
    const sentence =
      "Match night: being decided in a player poll. Kickoff times show in your own time zone.";
    const polled = section(build({ matchNightPoll: true }), "match-night");
    expect(polled).toContain(sentence);
    // Never the time the vote may change.
    expect(polled).not.toContain("Sundays at 6:00 PM");
    // Nothing announced yet (Europe) still says the poll is deciding it.
    const unannounced = build({
      config: EU,
      matchNight: null,
      matchNightPoll: true,
    });
    expect(section(unannounced, "match-night")).toContain(sentence);
    expect(section(build({ matchNightPoll: false }), "match-night")).toContain(
      "Match night: Sundays at 6:00 PM Pacific time.",
    );
  });

  it("follows the active season's league ticket", () => {
    const ticketed = build();
    expect(section(ticketed, "hosting")).toContain(
      "In every lobby, set League to the season's league id (the match page shows it), so each result imports by itself.",
    );
    expect(section(ticketed, "results")).toContain(resultsCopy(true).faq);
    // The id itself is the captains' business, on the match page.
    expect(everything(ticketed)).not.toContain("17119");

    const ticketless = build({ season: season({ dotaLeagueId: null }) });
    expect(section(ticketless, "hosting")).not.toContain("set League");
    expect(section(ticketless, "results")).toContain(resultsCopy(false).faq);
    expect(section(ticketless, "results")).toContain(NO_TICKET_RESULT_LEAD);
  });

  it("sizes the playoff field from the teams still in the season", () => {
    const six = section(build({ teamCount: 6 }), "playoffs");
    expect(six).toContain(
      "the top 2 of a table of 2–3 teams, the top 4 of a table of 4–9 teams and the top 4 of each group from 10 teams",
    );
    expect(six).toContain(
      "This season has 6 teams in it, so the top 4 make the playoffs.",
    );
    expect(six).toContain("Round one: 1 v 4, 2 v 3; the higher seed hosts.");
    expect(six).toContain("Round one is played on the match night after the tiebreaker week");

    // Eight teams play one table and send four.
    expect(section(build({ teamCount: 8 }), "playoffs")).toContain(
      "This season has 8 teams in it, so the top 4 make the playoffs.",
    );
    const three = section(build({ teamCount: 3 }), "playoffs");
    expect(three).toContain("so the top 2 make the playoffs");
    expect(three).toContain("The top two play the grand final, and seed 1 hosts.");

    for (const teamCount of [null, 0, 1]) {
      const unsized = section(build({ teamCount }), "playoffs");
      expect(unsized).not.toContain("This season has");
      expect(unsized).toContain(
        "Round one pairs the top seed with the lowest, the second with the second lowest, and so on; the higher seed hosts.",
      );
    }
  });

  it("crosses a group season's bracket and says the season's format", () => {
    const twelve = build({ teamCount: 12 });
    const playoffs = section(twelve, "playoffs");
    expect(playoffs).toContain("This season plays two groups, so the top 4 of each group make the playoffs.");
    expect(playoffs).toContain(
      "Round one crosses the groups: A1 v B4, B2 v A3, B1 v A4, A2 v B3, so the two group winners can only meet in the final; the higher seed hosts.",
    );
    const format = section(twelve, "format");
    expect(format).toContain("10 or more teams play two groups");
    expect(format).toContain(
      "This season has 12 teams: two groups of 6. Each group plays a round robin over 5 weeks, then the top 4 of each group play the quarterfinals, the semifinals and the grand final. That's 9 weeks in all: 5 group weeks, the tiebreaker week and 3 playoff weeks.",
    );
    expect(format).toContain("The week after the regular season is kept for tiebreakers");
    // A withdrawal leaves the format as the schedule made it.
    expect(
      section(build({ teamCount: 9, format: seasonFormat(10) }), "playoffs"),
    ).toContain("This season plays two groups");
  });

  it("says the admins choose the format, and marks it a plan until the schedule exists", () => {
    const planned = section(build({ teamCount: 12 }), "format");
    expect(planned).toContain(
      "The admins choose each season's format before its schedule is made. Unless they choose otherwise, the number of teams sets it:",
    );
    expect(planned).not.toContain("nobody designs");
    expect(planned).toContain(
      "3 playoff weeks. It's the plan until the schedule is made, so the admins can still change it.",
    );
    const settled = section(build({ teamCount: 12, formatFinal: true }), "format");
    expect(settled).toContain("3 playoff weeks.");
    expect(settled).not.toContain("the plan until the schedule is made");
    expect(regularScheduleMade([{ phase: "PLAYOFF" }])).toBe(false);
    expect(regularScheduleMade([{ phase: "REGULAR" }])).toBe(true);
  });

  it("prints no plan for a saved layout today's captains can't fill", () => {
    // A top 8 saved during signups with 6 captains: the builder says it
    // can't be generated yet, so /rules makes no claim about this season.
    const stored = { formatConfig: '{"v":1,"groups":1,"meet":1,"playoffs":8}' };
    const six = Array.from({ length: 6 }, () => ({ groupKey: null }));
    expect(rulesSeasonFormat(stored, six, [])).toBeNull();
    const rules = build({ teamCount: 6, format: rulesSeasonFormat(stored, six, []) });
    expect(section(rules, "format")).not.toContain("This season has");
    expect(section(rules, "playoffs")).not.toContain("This season");
    // With eight captains it fits, and is the plan.
    const eight = Array.from({ length: 8 }, () => ({ groupKey: null }));
    expect(rulesSeasonFormat(stored, eight, [])?.playoffSpots).toBe(8);
  });

  it("prints the rounds a bracket shrunk by withdrawals will play", () => {
    const topEight = rulesSeasonFormat(
      { formatConfig: '{"v":1,"groups":1,"meet":1,"playoffs":8}' },
      Array.from({ length: 9 }, () => ({ groupKey: null })),
      [{ phase: "REGULAR" }],
    );
    // Two of nine withdrawn: seven teams still in seed a bracket of 4.
    const format = section(build({ teamCount: 7, format: topEight, formatFinal: true }), "format");
    expect(format).toContain("the top 4 play the semifinals and the grand final");
    expect(format).toContain("That's 12 weeks in all: 9 regular weeks, the tiebreaker week and 2 playoff weeks.");
    // The general rule names quarterfinals for 10+ teams; this season's
    // own sentence doesn't.
    expect(format.slice(format.indexOf("This season has"))).not.toContain("quarterfinals");
  });

  it("states an admin's chosen cut instead of crediting the team count", () => {
    const topEight = rulesSeasonFormat(
      { formatConfig: '{"v":1,"groups":1,"meet":1,"playoffs":8}' },
      Array.from({ length: 9 }, () => ({ groupKey: null })),
      [{ phase: "REGULAR" }],
    );
    const playoffs = section(build({ teamCount: 9, format: topEight }), "playoffs");
    expect(playoffs).toContain("This season's top 8 make the playoffs.");
    expect(playoffs).not.toContain("so the top 8");
    expect(playoffs).toContain(
      "The playoffs are a single-elimination bracket. Unless the admins choose otherwise, they take the top 2",
    );
    // A withdrawal shrinking the chosen bracket is the team count's doing.
    expect(section(build({ teamCount: 7, format: topEight }), "playoffs")).toContain(
      "This season has 7 teams in it, so the top 4 make the playoffs.",
    );
  });

  it("describes a stored format whose group winners play the final", () => {
    const winners = rulesSeasonFormat(
      { formatConfig: '{"v":1,"groups":2,"meet":1,"playoffs":2}' },
      Array.from({ length: 13 }, (_, index) => ({ groupKey: index < 7 ? "A" : "B" })),
      [{ phase: "REGULAR" }],
    );
    const rules = build({ teamCount: 13, format: winners });
    const playoffs = section(rules, "playoffs");
    // An admin chose that cut: stated, not explained by the team count.
    expect(playoffs).toContain("This season plays two groups, and the group winners make the playoffs.");
    expect(playoffs).toContain("The two group winners play the grand final, and Group A's winner hosts.");
    expect(playoffs).not.toContain("The top two play the grand final");
    expect(section(rules, "format")).toContain(
      "This season has 13 teams: two groups of 7 and 6. Each group plays a round robin over 7 weeks, then the group winners play the grand final. That's 9 weeks in all: 7 group weeks, the tiebreaker week and 1 playoff week.",
    );
  });

  it("takes the season's format from every team and its regular fixtures", () => {
    const team = (groupKey: string | null, withdrawn = false) => ({ groupKey, withdrawn });
    const regular = [{ phase: "REGULAR" }, { phase: "PLAYOFF" }];
    // Ten teams in two groups, one withdrawn: still two groups of 5.
    const grouped = [
      ...Array.from({ length: 5 }, () => team("A")),
      ...Array.from({ length: 4 }, () => team("B")),
      team("B", true),
    ];
    expect(rulesSeasonFormat({ formatConfig: null }, grouped, regular)).toEqual(seasonFormat(10));
    // Twelve teams with fixtures and no groups were generated as one table.
    const legacy = Array.from({ length: 12 }, () => team(null));
    expect(rulesSeasonFormat({ formatConfig: null }, legacy, regular)).toMatchObject({ kind: "TABLE", playoffSpots: 8 });
    // Until the regular season's fixtures exist, it is the planned format.
    expect(rulesSeasonFormat({ formatConfig: null }, legacy, [{ phase: "TIEBREAKER" }])).toEqual(seasonFormat(12));
    expect(rulesSeasonFormat({ formatConfig: null }, legacy, [])).toEqual(seasonFormat(12));
  });

  it("writes durations and clocks in words", () => {
    const rules = build();
    expect(section(rules, "match-night")).toContain(
      "A proposed time can't be within 4 hours of either team's other league matches or booked scrims.",
    );
    expect(section(rules, "match-night")).toContain(
      `It stays open until ${AUTO_SYNC.WINDOW_HOURS} hours after kickoff.`,
    );
    expect(section(rules, "rosters")).toContain(
      "A standin can't be booked for two matches within 4 hours of each other.",
    );
    expect(section(rules, "rosters")).toContain(
      "A standin can be at most 100 MMR above the player they cover, by signup MMR.",
    );
    expect(section(rules, "rosters")).toContain(
      "A standin more than 100 MMR above needs the other captain to agree on the Standins page.",
    );
    expect(section(rules, "rosters")).toContain(
      "A booked standin who says they can't make it before the match gives the seat back",
    );
    expect(section(rules, "results")).toContain(
      "it started between 3 days before and 6 days after the scheduled kickoff",
    );
    expect(section(rules, "draft")).toContain(
      `Bids are whole dollars from $${DEFAULTS.MIN_BID}. Each bid resets the clock to ${DEFAULTS.BID_TIMER_SECONDS} seconds, or ${DEFAULTS.UNCONTESTED_BID_TIMER_SECONDS} seconds when no other team can top it.`,
    );
    expect(section(rules, "draft")).toContain(
      `within ${DEFAULTS.NOMINATION_TIMER_SECONDS} seconds`,
    );
  });

  it("states the season's own draft clocks", () => {
    const rules = build({
      season: season({
        draftBidSeconds: 45,
        draftUncontestedBidSeconds: 8,
        draftNominationSeconds: 120,
      }),
    });
    expect(section(rules, "draft")).toContain(
      "Each bid resets the clock to 45 seconds, or 8 seconds when no other team can top it.",
    );
    expect(section(rules, "draft")).toContain("within 120 seconds");
  });

  it("says where admins aren't held to the captains' limits", () => {
    const rules = build();
    // Captains' proposals are checked (reschedule-service.ts); an admin's
    // Set time is not, so the limits name the proposal.
    expect(section(rules, "match-night")).not.toContain("A new time can't");
    // A withdrawal rules a series under way too, over any game played
    // (withdrawTeam), unlike a forfeit an admin enters on one match.
    expect(section(rules, "forfeits")).toContain(
      "forfeits every series it hasn't finished, one under way included: each opponent wins 2–0 in a best of 2, whatever was already played.",
    );
    // withdrawGateError refuses a booked standin as well as a roster spot.
    expect(section(rules, "signups")).toContain(
      "unless you're on a roster or booked to stand in for a match not yet played",
    );
    // An admin's Add game skips the result window (no enforceFixtureWindow).
    expect(section(rules, "results")).toContain(
      "after the scheduled kickoff. Admins can add a game from outside that window.",
    );
  });

  it("writes the admin-ruled rules from WRITTEN_RULES, in words", () => {
    const sections = build().sections;
    const text = (id: string) =>
      sections.find((s) => s.id === id)!.rules.join(" ");
    expect(WRITTEN_RULES).toEqual({
      ARRIVE_EARLY_MINUTES: 15,
      LATE_GAME_FORFEIT_MINUTES: 15,
      LATE_SERIES_FORFEIT_MINUTES: 30,
      NEXT_GAME_MINUTES: 15,
      PAUSE_MINUTES_PER_TEAM: 15,
      STREAM_DELAY_MINUTES: 2,
      MAX_MISSED_NIGHTS: 3,
    });
    expect(text("match-day")).toContain(
      "A team that isn't ready 15 minutes after kickoff loses game 1. At 30 minutes it forfeits the series.",
    );
    expect(text("match-day")).toContain("Only admins record forfeits.");
    expect(text("pauses")).toContain(
      "Each team gets 15 minutes of pause time per game, or more if both teams agree.",
    );
    expect(text("fair-play")).toContain("at least 2 minutes of delay");
    expect(text("conduct")).toContain("more than about 3 match nights");
  });

  it("keeps the league's copy rules", () => {
    for (const rules of [build(), build({ season: null }), build({ config: EU })]) {
      const text = everything(rules);
      // The soft MMR limit is a review threshold, never a block or a cap.
      expect(text).not.toContain("MMR are refused");
      expect(text).not.toContain("are reviewed before joining");
      expect(text).toContain("Signups are uncapped");
      expect(text).not.toMatch(/(?<!GG)LD2L/);
      expect(text).not.toMatch(/\bundefined\b|\bNaN\b|\[object/);
    }
  });
});

// Sentences that state what a function decides, not a number. Each is pinned
// to that function, so the page can't keep a claim the code has dropped.
describe("the rules page's claims hold in the code", () => {
  const done = { status: MATCH_STATUS.COMPLETED, phase: MATCH_PHASE.REGULAR };
  const game = (
    home: string,
    away: string,
    homeScore: number,
    awayScore: number,
  ): MatchLike => ({
    ...done,
    homeTeamId: home,
    awayTeamId: away,
    homeScore,
    awayScore,
    winnerTeamId:
      homeScore > awayScore ? home : awayScore > homeScore ? away : null,
  });
  const order = (teams: string[], matches: MatchLike[]) =>
    computeStandings(teams, matches)
      .map((row) => row.teamId)
      .filter((id) => id === "x" || id === "y");

  it("splits level teams on game difference, then series wins, then head-to-head", () => {
    // Points: 3 each. y won a series but has the worse game difference.
    expect(
      order(
        ["x", "y", "p", "q", "r", "s", "t"],
        [
          game("x", "p", 1, 1),
          game("x", "q", 1, 1),
          game("x", "r", 1, 1),
          game("y", "s", 1, 0),
          game("y", "t", 0, 2),
        ],
      ),
    ).toEqual(["x", "y"]);
    // Points 6 and game difference +1 each; x won the meeting, y has more wins.
    expect(
      order(
        ["x", "y", "p", "q", "r", "s", "t"],
        [
          game("x", "y", 1, 0),
          game("x", "p", 1, 1),
          game("x", "q", 1, 1),
          game("x", "r", 1, 1),
          game("y", "s", 1, 0),
          game("y", "t", 1, 0),
        ],
      ),
    ).toEqual(["y", "x"]);
    // Level on everything above; y won the meeting.
    expect(
      order(
        ["x", "y", "p", "q"],
        [game("y", "x", 1, 0), game("x", "p", 1, 0), game("q", "y", 1, 0)],
      ),
    ).toEqual(["y", "x"]);
  });

  it("asks the other captain for a standin more than the allowance above", () => {
    const rules = section(build(), "rosters");
    expect(rules).toContain(
      "An empty roster seat counts as covering the team's lowest-MMR player. When the site doesn't know one of the two MMRs, the other captain decides.",
    );
    expect(rules).toContain(
      "Admins can book any standin themselves, and can agree, decline or withdraw a request in a captain's place.",
    );
    // "at most 100 MMR above … books straight away", "more than 100 … agree".
    expect(standinNeedsApproval(2500, 2400)).toBe(false);
    expect(standinNeedsApproval(2501, 2400)).toBe(true);
    // "An empty roster seat counts as covering the team's lowest-MMR player."
    expect(coverBaselineMmr({ rosterMmrs: [3000, 2400, 2800] })).toBe(2400);
    // "When the site doesn't know one of the two MMRs, the other captain decides."
    expect(standinNeedsApproval(0, 2400)).toBe(true);
    expect(standinNeedsApproval(2400, null)).toBe(true);
    // "Admins can book any standin themselves": the admin panel books over
    // the rule, the captain's card always asks.
    expect(
      stripLineComments(sourceFile("src/app/actions/admin-roster.ts").text),
    ).toMatch(/assignStandinGuarded\(\{[^}]*overLimit: "book"/);
    expect(
      stripLineComments(sourceFile("src/app/actions/standins.ts").text),
    ).toMatch(/assignStandinGuarded\(\{[^}]*overLimit: "ask"/);
  });

  it("measures a standin against a lower teammate who said they can't make it", () => {
    const rules = section(build(), "rosters");
    expect(rules).toContain(
      "If a teammate with a lower MMR has said they can't make the match and has no cover yet, the standin is measured against them instead of the player they cover.",
    );
    const teammates = [
      { userId: "high", name: "High", mmr: 3200 },
      { userId: "low", name: "Low", mmr: 2000 },
    ];
    const judged = (out: string[], covered: string[] = []) =>
      namedCoverBaseline({
        replaced: { userId: "high", mmr: 3200 },
        teammates,
        outUserIds: new Set(out),
        coveredUserIds: new Set(covered),
      }).baselineMmr;
    // "a lower MMR … said they can't make the match … no cover yet".
    expect(judged(["low"])).toBe(2000);
    expect(judged([])).toBe(3200);
    expect(judged(["low"], ["low"])).toBe(3200);
  });

  it("states the declined and own-request refusals the server gives", () => {
    const rules = section(build(), "rosters");
    expect(rules).toContain(
      "Once a standin is declined for a team, that team's captain can't book or ask for them again for the same match.",
    );
    expect(rules).toContain(
      "An admin can't agree to a request from a team they captain or that they made themselves.",
    );
    const service = stripLineComments(sourceFile("src/lib/standin-service.ts").text);
    // The ask path refuses a standin already DECLINED for the team here…
    expect(service).toMatch(
      /status: STANDIN_REQUEST_STATUS\.DECLINED,[\s\S]*?standinDeclinedError\(/,
    );
    // …and agreeing refuses the asking team's captain and the requester.
    expect(service).toMatch(
      /asking\?\.captainId === actorId[\s\S]*?request\.requestedById === actorId/,
    );
  });

  it("holds a free-agent signing to the same allowance over the player it replaces", () => {
    expect(section(build(), "rosters")).toContain(
      "A signed player can be at most 100 MMR above the player they replace (the latest player released from that team whose seat is still open). When the site doesn't know one of the two MMRs, it counts as over. An admin can sign them over that, and the announcement shows both MMRs.",
    );
    const replaced = { kind: "replaced" as const, name: "Bob", mmr: 2000 };
    // "at most 100 MMR above the player they replace"
    expect(freeAgentOverRule(2100, replaced)).toBe(false);
    expect(freeAgentOverRule(2101, replaced)).toBe(true);
    // "the latest player released from that team whose seat is still open":
    // A and B were released, C was signed into B's seat.
    const at = (minute: number) => new Date(Date.UTC(2026, 9, 1, 0, minute));
    const left = { endReason: "RELEASE", acquisitionKind: "AUCTION" };
    expect(
      unrefilledDeparture([
        { id: "a", userId: "a", name: "A", joinedAt: at(0), endedAt: at(10), acquisitionMmr: 2000, ...left },
        { id: "b", userId: "b", name: "B", joinedAt: at(0), endedAt: at(20), acquisitionMmr: 3000, ...left },
        { id: "c", userId: "c", name: "C", joinedAt: at(30), endedAt: null, acquisitionMmr: 3050, endReason: null, acquisitionKind: "FREE_AGENT" },
      ])?.name,
    ).toBe("A");
    // Not spelled out in the rule: a team nobody has left (short from the
    // draft) is still judged, by its lowest MMR.
    expect(
      freeAgentBaseline({
        teamName: "T",
        tenures: [],
        rosterUserIds: ["x", "y"],
        signupMmr: new Map([["x", 2600], ["y", 2100]]),
      }),
    ).toEqual({ kind: "lowest", teamName: "T", mmr: 2100 });
    // "An admin can sign them over that": the action reads the box.
    expect(
      stripLineComments(sourceFile("src/app/actions/admin-roster.ts").text),
    ).toContain("bool(formData, FREE_AGENT_OVER_RULE_FIELD)");
  });

  it("counts only regular-season series toward the table", () => {
    const table = computeStandings(
      ["x", "y"],
      [{ ...game("x", "y", 2, 0), phase: MATCH_PHASE.PLAYOFF }],
    );
    expect(table.every((row) => row.points === 0 && row.played === 0)).toBe(true);
  });

  it("refuses a drawn tiebreaker or playoff series", () => {
    const action = stripLineComments(
      sourceFile("src/app/actions/admin-schedule-results.ts").text,
    );
    expect(action).toContain("A tiebreaker series cannot end in a draw");
    expect(action).toContain("A playoff series can't end in a draw");
  });

  it("keeps withdrawn teams' results but not the teams in the bracket", () => {
    const field = projectPlayoffField(
      [{ id: "a", groupKey: null }, { id: "b", groupKey: null }, { id: "c", groupKey: null }, { id: "d", groupKey: null, withdrawn: true }],
      [game("a", "d", 2, 0), game("b", "c", 2, 0)], { formatConfig: null },
    );
    expect(field.seededTeamIds).not.toContain("d");
    expect(field.standings.find((row) => row.teamId === "a")?.points).toBe(3);
  });

  it("advances winners through a fixed bracket", () => {
    expect(nextRoundPairings(["w1", "w2", "w3", "w4"])).toEqual([
      { home: "w1", away: "w2" },
      { home: "w3", away: "w4" },
    ]);
  });

  it("opens check-ins with a kickoff, until the result window closes", () => {
    const kickoff = Date.UTC(2026, 9, 4, 1);
    const open = (status: string, nowMs: number) =>
      matchCheckinOpen(
        SEASON_STATUS.REGULAR_SEASON,
        DRAFT_STATUS.COMPLETE,
        status,
        new Date(kickoff),
        nowMs,
      );
    expect(open(MATCH_STATUS.SCHEDULED, kickoff + AUTO_SYNC.WINDOW_HOURS * HOUR_MS)).toBe(true);
    expect(open(MATCH_STATUS.SCHEDULED, kickoff + AUTO_SYNC.WINDOW_HOURS * HOUR_MS + 1)).toBe(false);
    expect(
      matchCheckinOpen(
        SEASON_STATUS.REGULAR_SEASON,
        DRAFT_STATUS.COMPLETE,
        MATCH_STATUS.SCHEDULED,
        null,
        kickoff,
      ),
    ).toBe(false);
  });

  it("lets only an unstarted series move, and books cover from the auction to the result", () => {
    const moves = (status: string) =>
      matchLogisticsOpen(SEASON_STATUS.REGULAR_SEASON, null, status);
    expect(moves(MATCH_STATUS.SCHEDULED)).toBe(true);
    expect(moves(MATCH_STATUS.LIVE)).toBe(false);
    expect(moves(MATCH_STATUS.COMPLETED)).toBe(false);

    expect(
      standinAssignmentOpen(SEASON_STATUS.DRAFT, DRAFT_STATUS.IN_PROGRESS, MATCH_STATUS.SCHEDULED),
    ).toBe(false);
    expect(
      standinAssignmentOpen(SEASON_STATUS.DRAFT, DRAFT_STATUS.COMPLETE, MATCH_STATUS.LIVE),
    ).toBe(true);
    expect(
      standinAssignmentOpen(SEASON_STATUS.PLAYOFFS, null, MATCH_STATUS.COMPLETED),
    ).toBe(false);
    const service = stripLineComments(sourceFile("src/lib/standin-service.ts").text);
    expect(service).toContain(
      "Only that team's captain (or an admin) can assign this standin",
    );
    // Removal: refused on a played match, and mid-series only for a standin
    // who played one of its games (standinSeriesPlay, read in the transaction).
    expect(service).toContain(
      "This match is already played — the assignment is history",
    );
    expect(service).toMatch(
      /const play = standinSeriesPlay\(games, \{[\s\S]*?if \(play !== "not_played"\) \{\s*throw new StandinRaceError\(\s*standinRemoveRefusal\(/,
    );
  });

  it("takes player signups only during signups, and standins until the playoffs end", () => {
    const gate = (status: string, type: typeof REGISTRATION_TYPE.PLAYER | typeof REGISTRATION_TYPE.STANDIN) =>
      registrationGate({
        season: { maxMmr: 4500, status },
        type,
        mmr: 3000,
        hasExisting: false,
      });
    expect(gate(SEASON_STATUS.SIGNUPS, REGISTRATION_TYPE.PLAYER)).toBeNull();
    expect(gate(SEASON_STATUS.REGULAR_SEASON, REGISTRATION_TYPE.PLAYER)).toBe(
      "Player signups are closed for this season",
    );
    expect(gate(SEASON_STATUS.PLAYOFFS, REGISTRATION_TYPE.STANDIN)).toBeNull();
    // Above the soft limit is never a refusal.
    expect(
      registrationGate({
        season: { maxMmr: 4500, status: SEASON_STATUS.SIGNUPS },
        type: REGISTRATION_TYPE.PLAYER,
        mmr: 4900,
        hasExisting: false,
      }),
    ).toBeNull();
    expect(
      standinSignupOpen({ phase: SEASON_STATUS.PLAYOFFS, registrationStatus: null }),
    ).toBe(true);
    expect(
      standinSignupOpen({ phase: SEASON_STATUS.COMPLETE, registrationStatus: null }),
    ).toBe(false);
  });

  it("runs the auction the way the draft section says", () => {
    const team = { id: "t", budget: 100, rosterCount: 1 };
    // Whole dollars from the minimum, and room left for every open seat.
    expect(canBid(team, 5, DEFAULTS.MIN_BID, 0)).toBe(true);
    expect(canBid(team, 5, 1.5, 0)).toBe(false);
    expect(maxBid(team, 5)).toBe(100 - 3 * DEFAULTS.MIN_BID);
    // A rotation that skips full and broke teams.
    const teams = [
      { id: "a", budget: 50, rosterCount: 2 },
      { id: "full", budget: 50, rosterCount: 5 },
      { id: "broke", budget: 0, rosterCount: 2 },
      { id: "d", budget: 50, rosterCount: 2 },
    ];
    expect(nextNominatorIndex(teams, 5, 0)).toBe(3);
    expect(nextNominatorIndex(teams, 5, 3)).toBe(0);
    // A stalled clock nominates the top-MMR player left at the minimum bid;
    // a dry pool ends the auction.
    const service = stripLineComments(sourceFile("src/lib/draft-service.ts").text);
    const stalled = service.slice(
      service.indexOf("export async function resolveStalledNomination("),
    );
    expect(stalled).toContain('orderBy: { mmr: "desc" }');
    expect(stalled).toContain("const amount = DEFAULTS.MIN_BID;");
    expect(stalled).toContain('type: "PLAYER"');
  });
});

/**
 * Every string a file shows: string literals, template literal text and JSX
 * text, leaving out class names and import paths. Numeric literals are listed
 * with the JSX attribute they sit in, if any.
 */
function shownText(file: SourceFile): {
  texts: string[];
  numbers: { text: string; attribute: string | null }[];
  imports: string[];
} {
  const source = ts.createSourceFile(
    file.path,
    file.text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const texts: string[] = [];
  const numbers: { text: string; attribute: string | null }[] = [];
  const imports: string[] = [];
  const attributeOf = (node: ts.Node): string | null => {
    for (let parent = node.parent; parent; parent = parent.parent) {
      if (ts.isJsxAttribute(parent)) return parent.name.getText(source);
    }
    return null;
  };
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) {
      imports.push((node.moduleSpecifier as ts.StringLiteral).text);
      return;
    }
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      if (attributeOf(node) !== "className") texts.push(node.text);
    } else if (ts.isJsxText(node)) {
      texts.push(node.text);
    } else if (ts.isNumericLiteral(node)) {
      numbers.push({ text: node.text, attribute: attributeOf(node) });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { texts, numbers, imports };
}

// The page renders leagueRules and nothing else that could hold a rule: no
// digit in anything it shows, no number but a heading level, and no import
// that carries a rule constant.
describe("the /rules page", () => {
  const files = sourceFiles("src/app/rules/**/*.tsx", 1);
  const page = files.find((f) => f.path === "src/app/rules/page.tsx");

  it("builds every section from leagueRules", () => {
    expect(page).toBeDefined();
    const text = stripLineComments(page!.text);
    expect(text.match(/\bleagueRules\(/g)).toHaveLength(1);
    expect(text).toContain("rules.sections.map(");
    expect(text).toContain("section.rules.map(");
    expect(text).toContain("{rules.closing}");
    expect(text).toContain("export const dynamic = \"force-dynamic\"");
    // One page heading and an h2 per section.
    expect(text.match(/<(?:LandscapeHeader|PageTitle|h1)\b/g)).toHaveLength(1);
    expect(text).toContain("<FinderSection id={section.id} title={section.title}");
    expect(sourceFile("src/components/list-finder.tsx").text).toContain("headingLevel={2}");
  });

  it("reads the season's format from its whole field and its fixtures", () => {
    // Without it leagueRules falls back to the teams still in, and a
    // withdrawal in a group season would print one table.
    const text = stripLineComments(page!.text);
    expect(text).toContain(
      "format: active && teams ? rulesSeasonFormat(active, teams, fixtures) : null",
    );
    // The format reads as settled only once its schedule exists.
    expect(text).toContain("formatFinal: regularScheduleMade(fixtures)");
    const teamQuery = text.slice(text.indexOf("prisma.team.findMany("));
    expect(teamQuery.slice(0, teamQuery.indexOf("})"))).not.toContain("withdrawn: false");
  });

  it("is linked from How it works and from every How to host line", () => {
    const howItWorks = sourceFiles("src/app/how-it-works/**/*.tsx", 1);
    // The tab bar both pages share.
    expect(howItWorks.some((f) => f.text.includes('href: "/rules"'))).toBe(true);
    expect(page!.text).toContain('<GuideTabs active="rules" />');
    // Both places the match page prints the host line: on its own for a
    // ticketless season, and atop the official lobby checklist.
    const hostLines = sourceFiles(["src/app/**/*.tsx", "src/components/**/*.tsx"], 80)
      .filter((f) => f.text.includes("How to host:</b>"));
    expect(hostLines.length).toBeGreaterThanOrEqual(2);
    for (const file of hostLines) {
      const line = file.text.slice(file.text.indexOf("How to host:</b>"));
      expect(line.slice(0, line.indexOf("</p>")), file.path).toContain(
        'href="/rules#hosting"',
      );
    }
  });

  it("holds no rule numbers of its own", () => {
    const allowedImports = new Set([
      "@/lib/prisma",
      "@/lib/season",
      "@/lib/season-scope",
      "@/lib/match-night",
      // Only whether a match-night poll is open (matchNightPollOpen).
      "@/lib/match-night-poll-service",
      "@/lib/league-rules",
      "@/lib/share-metadata",
      "@/components/ui",
      "@/components/list-finder",
      "@/components/landscape/landscape-header",
      "@/app/how-it-works/guide-tabs",
    ]);
    for (const file of files) {
      const { texts, numbers, imports } = shownText(file);
      expect(texts.length, file.path).toBeGreaterThan(5);
      for (const text of texts) {
        expect(text, `${file.path} shows a number`).not.toMatch(/\d/);
      }
      for (const number of numbers) {
        expect(number.attribute, `${file.path}: ${number.text}`).toBe(
          "headingLevel",
        );
      }
      for (const specifier of imports) {
        expect(allowedImports.has(specifier), `${file.path} imports ${specifier}`).toBe(true);
      }
    }
  });
});

// The page kept describing the old propose / accept-or-decline flow for weeks
// after the ready check shipped (#27), because nothing pinned it.
describe("the reschedule rules", () => {
  it("describe the ready check, not a propose-and-accept", () => {
    const rules = section(build(), "match-night");
    expect(rules).toContain("ready check");
    expect(rules).toContain(`up to ${MAX_RESCHEDULE_OPTIONS} times`);
    expect(rules).toContain("lock in a time the other captain said yes to");
    expect(rules).toContain("becomes their check-in");
    expect(rules).not.toMatch(/accepts or declines|clears every check-in/);
  });

  // The 1-hour-past and 180-day-ahead bounds (reschedule-service.ts) catch a
  // mistyped date. Quoted as rules they read as if a league ran half a year.
  it("leave out the typo guards on a proposed time", () => {
    const rules = section(build(), "match-night");
    expect(rules).not.toMatch(/180|days ahead|in the past/);
    expect(rules).toContain(
      "Admins can also move a match or a whole week. That clears its check-ins, so everyone answers again.",
    );
  });
});
