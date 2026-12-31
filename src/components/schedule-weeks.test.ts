import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

let params = new URLSearchParams();
vi.mock("next/navigation", () => ({
  useSearchParams: () => params,
}));

import { ScheduleWeeks, type MatchView, type WeekView } from "./schedule-weeks";
import { castPlanSummary } from "@/lib/tv-plans";
import { sourceFile, stripLineComments } from "../../test/support/source-files";

const baseMatch: MatchView = {
  id: "m1",
  homeTeamId: "home",
  awayTeamId: "away",
  homeName: "Radiant Raiders",
  awayName: "Dire Wolves",
  homeScore: 0,
  awayScore: 0,
  done: false,
  forfeit: false,
  live: false,
  homeWin: false,
  awayWin: false,
  whenDate: "Sun, Sep 6",
  whenFull: "Sun, Sep 6, 6:00 PM",
  whenShort: "Sep 6, 6:00 PM",
  whenTs: Date.parse("2026-09-07T01:00:00Z"),
  isFinalPhase: false,
  standins: [],
  reschedulePending: null,
};

const weekOf = (
  matches: Partial<MatchView>[],
  overrides: Partial<WeekView> = {},
): WeekView => ({
  week: 3,
  completed: 0,
  total: matches.length,
  isCurrent: true,
  isOverdue: false,
  matches: matches.map((match, index) => ({
    ...baseMatch,
    id: `m${index + 1}`,
    ...match,
  })),
  byes: [],
  ...overrides,
});

function render(match: Partial<MatchView>) {
  return renderToStaticMarkup(
    createElement(ScheduleWeeks, { weeks: [weekOf([match])], teams: [] }),
  );
}

const articles = (html: string) =>
  [...html.matchAll(/<article[^>]*aria-label="([^"]+)"/g)].map((m) => m[1]);

/** The words a reader sees, tags dropped. */
const words = (html: string) => html.replace(/<[^>]+>/g, " ");
const hrefs = (html: string) =>
  [...html.matchAll(/<a[^>]*href="([^"]+)"/g)].map((m) => m[1]);

describe("ScheduleWeeks match cards", () => {
  it("open the match from the whole card through one named link", () => {
    const html = render({});
    // No team-page links compete with the match for the card's taps.
    expect(hrefs(html)).toEqual(["/matches/m1"]);
    // "Match page" is the link's spoken name; the card's foot shows where a
    // tap goes.
    expect(html).toContain(
      '<span class="sr-only">Match page: Radiant Raiders vs Dire Wolves</span>',
    );
    expect(html).not.toMatch(/>Match page</);
    // The link's ::after overlay covers the positioned card.
    expect(html).toMatch(/<article[^>]*class="relative /);
    expect(html).toMatch(
      /<a [^>]*class="[^"]*after:absolute after:inset-0[^"]*" href="\/matches\/m1"/,
    );
    expect(html).toContain('<span aria-hidden="true">Match details →</span>');
    expect(render({ done: true, homeScore: 2, homeWin: true })).toContain('<span aria-hidden="true">Box score →</span>');
  });

  // The live tint was a second background COLOUR, which tailwind-merge
  // resolved by dropping bg-surface: the card went translucent over the
  // grid's gap colour and its red LIVE label fell under AA.
  it("tints a live card over its surface and labels it in danger-soft", () => {
    const html = render({ live: true, homeScore: 1 });
    const article = html.match(/<article[^>]*class="([^"]*)"/)?.[1] ?? "";
    expect(article.split(" ")).toContain("bg-surface");
    expect(article).toContain("from-danger/[0.04]");
    expect(html).toMatch(/aria-label="Live — series at 1–0"[^>]*text-danger-soft/);
  });

  it("keeps the reschedule chip above the card's overlay", () => {
    const html = render({
      reschedulePending: { by: "Cap", ts: null, initial: null },
    });
    expect(html).toMatch(/aria-label="Time change proposed[^"]*"[^>]*relative z-10/);
  });

  it("asks for streamers once for the week, not on every card", () => {
    const open = { castPlan: { count: 0, interested: 3 } };
    const html = renderToStaticMarkup(createElement(ScheduleWeeks, {
      weeks: [weekOf([open, { ...open, id: "m2" }])], teams: [],
    }));
    expect(hrefs(html)).toEqual(["/matches/m1", "/matches/m2"]);
    expect(html.match(/matches need a streamer/g)).toHaveLength(1);
    expect(html).toContain("Ask or volunteer");
    expect(html).not.toContain("Ask for a stream");
    expect(html).not.toMatch(/Watch live|twitch|#streams/i);
  });

  it("shows the signup and additional casters on a collapsed week or a playoff card", () => {
    const match = { castPlan: { count: 3, caster: "Dire Fan", interested: 0 } };
    for (const week of [
      weekOf([match], { isCurrent: false }),
      weekOf([match], { label: "Grand final" }),
    ]) {
      const html = renderToStaticMarkup(createElement(ScheduleWeeks, {
        weeks: [week], teams: [], openThrough: week.label ? undefined : 1,
      }));
      expect(html).toContain(week.label ? "<article" : 'aria-label="Week 3 results"');
      expect(hrefs(html)).toEqual(["/matches/m1", "/matches/m1#cast-plans"]);
      expect(html).toContain("Planned cast ·");
      expect(html).toContain("Dire Fan");
      expect(html).toContain("+2");
      expect(html).not.toMatch(/0 interested|Watch live|twitch|#streams/i);
    }
  });

  it("keeps a verified stream separate when it starts ahead of kickoff", () => {
    const html = render({
      castPlan: { count: 1, caster: "Ann", interested: 1 },
      liveStream: { href: "/matches/m1?stream=bob#streams", name: "Bob", more: 0 },
    });
    expect(hrefs(html)).toEqual(["/matches/m1", "/matches/m1#cast-plans", "/matches/m1?stream=bob#streams"]);
    expect(html).toContain("Watch live · Bob");
    expect(html).not.toContain("Watch live · Ann");
  });

  it("keeps a backup-only cast open and counts primary casters separately", () => {
    const backup = { name: "A", kind: "commentary" as const, backup: true };
    const castPlan = castPlanSummary({ casters: [backup], interested: 2 });
    const html = render({ castPlan });
    expect(castPlan.count).toBe(0);
    expect(html).toContain("Ask for a stream");
    expect(html).toMatch(/<a [^>]*relative z-10[^>]*href="\/matches\/m1#cast-plans"/);
    expect(html).toContain("Backup only");
    expect(html).not.toContain("Planned cast");
    expect(castPlanSummary({ casters: [backup, { ...backup, name: "B", backup: false }], interested: 1 }))
      .toEqual({ caster: "B", count: 1, backup: "A", backupCount: 1, interested: 1 });
  });

  it("asks the captain of an overdue fixture to report it", () => {
    const html = render({ awaitingResult: true, reportResult: true });
    expect(html).toContain('aria-label="Radiant Raiders vs Dire Wolves · Result needed"');
    expect(html).not.toContain("Awaiting result");
    expect(hrefs(html)).toEqual(["/matches/m1", "/matches/m1#match-report"]);
    expect(html).toContain("Report result");
  });

  it("tells everyone else the result is awaited, with no report link", () => {
    const html = render({ awaitingResult: true });
    expect(html).toContain("Awaiting result");
    expect(hrefs(html)).toEqual(["/matches/m1"]);
  });
});

describe("ScheduleWeeks: what a card leaves unsaid", () => {
  const two = [
    { homeTeamId: "a", awayTeamId: "b", homeName: "Alpha", awayName: "Bravo" },
    { homeTeamId: "c", awayTeamId: "d", homeName: "Charlie", awayName: "Delta" },
  ];

  it("keeps an ordinary upcoming fixture's status in its name, not on the card", () => {
    const html = render({});
    expect(articles(html)).toEqual(["Radiant Raiders vs Dire Wolves · Upcoming"]);
    expect(html).not.toMatch(/>Upcoming</);
    // A state worth noticing still shows.
    expect(render({ whenTs: null, whenFull: null, whenShort: null })).toMatch(
      />Time TBD</,
    );
    expect(render({ done: true, homeWin: true, homeScore: 2 })).toMatch(
      />Final score</,
    );
  });

  it("shows current group positions only on pending fixtures", () => {
    const ranked = { groupLabel: "Group A", homeRank: 3, awayRank: 1 };
    expect(render(ranked)).toContain('title="Current Group A rank"');
    expect(render(ranked)).toMatch(/#3.*#1/);
    expect(render({ ...ranked, done: true })).not.toContain("Current rank");
    expect(render({})).not.toContain("Current rank");
  });

  it("prints a week's shared kickoff once, in the header", () => {
    const html = renderToStaticMarkup(
      createElement(ScheduleWeeks, { weeks: [weekOf(two)], teams: [] }),
    );
    expect(html.match(/Sun, Sep 6, 6:00 PM/g)).toHaveLength(1);
    expect(html).not.toContain(">Sep 6, 6:00 PM<");
  });

  it("keeps a moved series' own kickoff on its card", () => {
    const html = renderToStaticMarkup(
      createElement(ScheduleWeeks, {
        weeks: [
          weekOf([
            two[0],
            {
              ...two[1],
              whenTs: baseMatch.whenTs! + 86_400_000,
              whenFull: "Mon, Sep 7, 6:00 PM",
              whenShort: "Sep 7, 6:00 PM",
            },
          ]),
        ],
        teams: [],
      }),
    );
    expect(html).toContain("Sep 6, 6:00 PM");
    expect(html).toContain("Sep 7, 6:00 PM");
  });

  it("leads each week with the reader's series and marks it", () => {
    const html = renderToStaticMarkup(
      createElement(ScheduleWeeks, {
        weeks: [weekOf(two)],
        teams: [],
        viewerTeamId: "d",
      }),
    );
    expect(articles(html)).toEqual([
      "Charlie vs Delta · Upcoming",
      "Alpha vs Bravo · Upcoming",
    ]);
    expect(html.match(/>Your match</g)).toHaveLength(1);
  });

  it("opens on the whole league and names the reader's team in the filter", () => {
    const teams = ["a", "b", "c", "d"].map((id) => ({ id, name: `Team ${id}` }));
    const html = renderToStaticMarkup(
      createElement(ScheduleWeeks, {
        weeks: [weekOf(two)],
        teams,
        viewerTeamId: "c",
      }),
    );
    expect(articles(html)).toHaveLength(2);
    expect(html).toMatch(/<option value="all" selected="">All teams<\/option>/);
    const options = [...html.matchAll(/<option value="([^"]+)"[^>]*>([^<]+)</g)].map(
      (m) => `${m[1]}=${m[2]}`,
    );
    expect(options.slice(0, 3)).toEqual([
      "all=All teams",
      "c=My team · Team c",
      "a=Team a",
    ]);
    expect(options.filter((option) => option.startsWith("c="))).toHaveLength(1);
  });

  it("starts the weeks after the focus week as one line a series", () => {
    const html = renderToStaticMarkup(
      createElement(ScheduleWeeks, {
        weeks: [
          weekOf(two),
          weekOf(two, { week: 4, isCurrent: false }),
        ],
        teams: [],
        openThrough: 3,
        viewerTeamId: "a",
      }),
    );
    expect(articles(html)).toHaveLength(2);
    expect(html).toContain('aria-label="Week 4 results"');
    expect(html).toContain('<span class="sr-only">Your match: </span>');
  });

  it("says a settled side in the words Home uses, in place of its paths", () => {
    const html = render({
      playoffPaths: {
        home: [],
        away: [{ key: "win", label: "Win", description: "Qualify", detail: "" }],
      },
      playoffSettled: {
        home: { text: "Qualified for playoffs", tone: "success" },
        away: null,
      },
    });
    expect(html).toMatch(/text-success[^>]*>Qualified for playoffs</);
    expect(html).not.toContain("Any result");
    expect(html).toContain(">Win<");
  });
});

describe("/schedule wires the page to the tested rules", () => {
  const page = stripLineComments(sourceFile("src/app/schedule/page.tsx").text);

  it("opens on the whole league: the reader's team marks, it never filters", () => {
    expect(page).not.toContain("<ScheduleWeeks\n      weeks={orderScheduleWeeks(weekViews, progress.focusWeek)}\n      initialTeamId");
    expect(page.match(/viewerTeamId=\{\[\.\.\.myTeamIds\]\[0\]\}/g)?.length).toBeGreaterThanOrEqual(3);
    // Only the calendar still starts on the reader's own team.
    expect(page.match(/initialTeamId=/g)).toHaveLength(1);
    expect(page).toMatch(/<AddToCalendar[\s\S]{0,120}initialTeamId=/);
  });

  it("takes each card's stake, counts and the race lists from lib", () => {
    expect(page).toContain("fixtureStake(stakesReport?.teams.get(m.homeTeamId), m.id)");
    expect(page).toContain("fixtureStake(stakesReport?.teams.get(m.awayTeamId), m.id)");
    expect(page).not.toContain("playoffPathLines(");
    expect(page).toContain("checkinCountsShown({");
    expect(page).toContain("playoffRaceGroups(order, report, viewerTeamId)");
    expect(page).toContain("openThrough={");
  });

  it("draws the playoff race into the standings card, not a card of its own", () => {
    const race = page.slice(page.indexOf("function PlayoffRace("), page.indexOf("function FirstRound("));
    expect(race.length).toBeGreaterThan(500);
    expect(race).not.toContain("<Card");
  });
});

describe("ScheduleWeeks filters", () => {
  const teams = [
    { id: "home", name: "Radiant Raiders" },
    { id: "away", name: "Dire Wolves" },
    { id: "guest", name: "Other" },
  ];
  const earlier = {
    ...baseMatch,
    id: "earlier",
    done: true,
    homeScore: 2,
    homeWin: true,
    whenTs: Date.parse("2026-08-31T01:00:00Z"),
    whenDate: "Sun, Aug 30",
    whenShort: "Aug 30, 6:00 PM",
    whenFull: "Sun, Aug 30, 6:00 PM",
  };
  const weeks: WeekView[] = [
    {
      week: 2,
      completed: 1,
      total: 2,
      isCurrent: true,
      isOverdue: false,
      matches: [
        { ...earlier, id: "finished", homeTeamId: "guest", homeName: "Other" },
        { ...baseMatch, live: true },
      ],
      byes: [],
    },
    {
      week: 1,
      completed: 1,
      total: 1,
      isCurrent: false,
      isOverdue: false,
      matches: [earlier],
      byes: [{ id: "guest", name: "Other" }],
      earlier: true,
    },
  ];
  const show = (search: string, data = weeks) => {
    params = new URLSearchParams(search);
    return renderToStaticMarkup(createElement(ScheduleWeeks, { weeks: data, teams }));
  };

  it("separates streams, uncovered fixtures and games in progress even before kickoff", () => {
    const data = [weekOf([
      { live: true },
      { liveStream: { href: "/watch?match=m2", name: "Ann", more: 0 }, castPlan: { count: 0, interested: 0 } },
      { castPlan: { count: 0, interested: 4 } },
      { castPlan: { count: 1, caster: "Bob", interested: 1 } },
    ])];
    expect(hrefs(show("week=watch", data))).toEqual(["/matches/m2", "/matches/m2#cast-plans", "/watch?match=m2"]);
    expect(hrefs(show("week=cast", data))).toEqual(["/matches/m3", "/matches/m3#cast-plans"]);
    expect(hrefs(show("week=live", data))).toEqual(["/matches/m1"]);
  });

  it("opens the requested regular week, including a filtered bye", () => {
    const html = show("week=1");
    expect(html).toContain('aria-label="Week 1" aria-expanded="true"');
    expect(hrefs(html)).toEqual(["/matches/earlier"]);
    const bye = show("week=1&team=guest");
    expect(bye).toContain("No fixture · bye week");
    expect(hrefs(bye)).toEqual([]);
  });

  it("limits the filter to this team's matches and shows the correct kickoff after a move", () => {
    const html = show("week=2&team=home");
    expect(hrefs(html)).toEqual(["/matches/m1"]);
    expect(html).toContain("0 of 1 series complete");
    expect(html).toContain(">Sep 6, 6:00 PM</time>");
    expect(html).not.toContain(">Aug 30, 6:00 PM</time>");
  });

  it("makes chronological week shortcuts show progress and the selected side’s results", () => {
    const all = show("week=1");
    expect(all).toContain('aria-label="Show W1 · 1 of 1 played" aria-pressed="true"');
    expect(all).toContain('aria-label="Show W2 · current week · live now"');
    expect(show("team=home")).toContain("Show W1 · Win 2–0 vs Dire Wolves");
    expect(show("team=away")).toContain("Show W1 · Loss 0–2 vs Radiant Raiders");
    expect(show("team=guest")).toContain("Show W1 · bye");
    expect(show("", weeks.map((w) => ({ ...w, label: "Round" })))).not.toContain("Season by week");
  });

  it("keeps the chosen side first in score lines, on match cards and for live scores", () => {
    const html = show("team=away");
    expect(html).toContain('aria-label="0 wins, 0 draws, 2 losses"');
    expect(html).toContain("Listed first in every matchup");
    expect(words(html)).toMatch(/Dire Wolves.*Loss.*0\s*–\s*2.*Radiant Raiders/);
    expect(articles(show("team=away&week=1"))).toEqual(["Dire Wolves vs Radiant Raiders · Final score"]);
    const live = show("team=away&week=live", [
      weekOf([{
        live: true, homeScore: 1, homeRank: 2, awayRank: 5,
        rsvp: { home: { confirmed: 3, expected: 5, out: 1 }, away: { confirmed: 5, expected: 5, out: 0 } },
      }]),
    ]);
    expect(live).toContain('aria-label="Live — series at 0–1"');
    expect(live).toMatch(/Dire Wolves.*#5.*5 of 5 confirmed.*Radiant Raiders.*#2.*3 of 5 confirmed/);
    expect(articles(show("week=1"))).toEqual(["Radiant Raiders vs Dire Wolves · Final score"]);
  });

  it("leaves weeks to the week buttons: the select only filters by status", () => {
    const html = show("week=2");
    const select = html.split('aria-label="Filter by status"')[1].split("</select>")[0];
    expect(select).toContain("Any status");
    expect(select).not.toMatch(/W\d|optgroup/);
    expect(select).toMatch(/<option value="all" selected="">/);
    expect(html).toMatch(/aria-pressed="true"[^>]*aria-label="Show W2 |aria-label="Show W2 [^>]*aria-pressed="true"/);
    expect(html).not.toMatch(/Previous week|Next week/);
  });

  it("includes partial weeks in both results and unfinished views", () => {
    expect(hrefs(show("week=results"))).toEqual(["/matches/finished", "/matches/earlier"]);
    expect(hrefs(show("week=open"))).toEqual(["/matches/m1"]);
    expect(hrefs(show("week=live"))).toEqual(["/matches/m1"]);
    expect(show("week=live&team=guest")).toContain("No live matches for Other.");
    expect(show("week=live&team=guest")).toContain("Show all weeks");
  });

  it("ignores stale weeks and never filters playoff rounds by a regular season week", () => {
    expect(hrefs(show("week=999"))).toEqual(hrefs(show("")));
    const rounds = weeks.map((w) => ({ ...w, label: `Round ${w.week}` }));
    expect(hrefs(show("week=1", rounds))).toEqual(hrefs(show("", rounds)));
  });

  it("preserves an explicit collapse and exposes a kickoff without opening the cards", () => {
    const upcoming = [{ ...weeks[0], matches: [baseMatch] }];
    const html = show("week=2&weeks=-2", upcoming);
    expect(html).toContain('aria-label="Week 2" aria-expanded="false"');
    expect(html).toContain(">Sep 6, 6:00 PM</time>");
  });
});
