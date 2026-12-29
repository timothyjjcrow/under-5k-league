import { describe, expect, it } from "vitest";
import {
  folderSourceFiles,
  haystackOf,
  sourceFile,
  stripLineComments,
} from "../../test/support/source-files";
import { captainsHref, captainsMatchHref, myTeamOpen } from "./captains";

describe("myTeamOpen", () => {
  const active = (status: string) => ({ isActive: true, status });
  const team = { withdrawn: false };

  it("opens for a sitting captain from signups through the playoffs", () => {
    for (const status of ["SIGNUPS", "DRAFT", "REGULAR_SEASON", "PLAYOFFS"]) {
      expect(myTeamOpen(active(status), team)).toBe(true);
    }
  });

  it("stays shut with no team, a withdrawn team, a finished or archived season", () => {
    expect(myTeamOpen(active("REGULAR_SEASON"), null)).toBe(false);
    expect(myTeamOpen(active("REGULAR_SEASON"), { withdrawn: true })).toBe(
      false,
    );
    expect(myTeamOpen(active("COMPLETE"), team)).toBe(false);
    expect(
      myTeamOpen({ isActive: false, status: "REGULAR_SEASON" }, team),
    ).toBe(false);
  });
});

describe("captainsMatchHref", () => {
  it("opens one match's controls, optionally at one card", () => {
    expect(captainsMatchHref("m1")).toBe("/my-team?match=m1");
    expect(captainsMatchHref("m 2", "match-standins")).toBe(
      "/my-team?match=m%202#match-standins",
    );
  });
});

describe("captainsHref", () => {
  it("keeps the open fixture and the open scrim in one link", () => {
    expect(captainsHref()).toBe("/my-team");
    expect(captainsHref({ match: "m1", scrim: "s1" }, "scrim-desk")).toBe(
      "/my-team?match=m1&scrim=s1#scrim-desk",
    );
    expect(captainsHref({ match: null, scrim: "s 1" })).toBe(
      "/my-team?scrim=s%201",
    );
    expect(captainsHref({ match: "m1", scrim: null }, "matches")).toBe(
      "/my-team?match=m1#matches",
    );
  });
});

const read = (file: string) => stripLineComments(sourceFile(file).text);
const PAGE = stripLineComments(
  haystackOf(folderSourceFiles("src/app/my-team", 5)),
);

/**
 * One rule decides what waits on a captain (`captainTodos`) and one decides
 * who gets My Team (`myTeamOpen`). The match page's "Waiting
 * on you" list, Home's "Waiting on you" card and the page must read them, never a
 * copy that drifts.
 */
describe("captain surfaces share their rules", () => {
  it("decides to-dos in captainTodos, everywhere", () => {
    expect(read("src/app/matches/[id]/captain-todos.tsx")).toContain(
      "captainTodos({",
    );
    expect(read("src/lib/captains-service.ts")).toContain("captainTodos({");
    // Home's "Waiting on you" rows and the page's list must agree, missing
    // check-ins included.
    for (const src of [read("src/lib/waiting-list-service.ts"), PAGE]) {
      expect(src).toContain("loadCaptainTodoRows(");
      expect(src).toContain("loadCaptainCheckins(");
    }
    // The lines render through one component and one link rule: standin
    // work on the Standins page, a time change on the Reschedule card (here,
    // that match's controls on this page).
    expect(read("src/app/matches/[id]/captain-todos.tsx")).toContain(
      "<CaptainTodoItem",
    );
    expect(PAGE).toMatch(
      /<CaptainTodoItem[\s\S]*?href=\{captainTodoHref\([\s\S]*?captainsMatchHref\(row\.matchId, MATCH_ANCHOR\.reschedule\)/,
    );
    expect(read("src/app/matches/[id]/captain-todos.tsx")).toContain(
      "captainTodoHref(todo.kind, match.id,",
    );
  });

  it("offers the page by myTeamOpen on the header, Home and the page", () => {
    expect(read("src/app/layout.tsx")).toContain("myTeamOpen(season,");
    expect(read("src/components/home/my-next-match.tsx")).toContain("myTeamOpen(season,");
    expect(PAGE).toContain("myTeamOpen(snapshot.season, team)");
  });

  it("finds the captain by Team.captainId, never a roster row's isCaptain", () => {
    expect(read("src/lib/captains-service.ts")).toContain(
      "seasonId_captainId: { seasonId, captainId: userId }",
    );
    // My Team serves the whole roster; the captain's half asks this one rule.
    expect(PAGE).toContain("const captain = team.captainId === user.id;");
    expect(read("src/components/home/my-next-match.tsx")).toContain("t.captainId === userId");
  });
});

/**
 * My Team draws the site's existing controls, so each keeps the
 * rule and the server check it already has. A control rebuilt here instead
 * would be a second copy of a rule, free to drift from the card it copies.
 */
describe("My Team reuses the site's own controls", () => {
  it("draws the match page's cards in the four steps, a player's version for players", () => {
    for (const card of ["report-result", "reschedule", "standins", "lobby-panel", "live-series-checkin", "captain-tools"]) {
      expect(PAGE).toContain(`from "@/app/matches/[id]/${card}"`);
    }
    expect(PAGE).toContain('<RescheduleSection match={match} viewer={viewer} part="moved" />');
    expect(PAGE).toContain("<LiveSeriesCheckin match={match} viewer={viewer} />");
    // Captain controls render for a captain only (their actions re-check it).
    for (const control of ["<StandinSection", '<RescheduleSection match={match} viewer={viewer} part="tools"', "<ReportResultSection"]) {
      const at = PAGE.indexOf(control);
      expect(at, control).toBeGreaterThan(-1);
      expect(PAGE.slice(at - 60, at), control).toMatch(/captain \? \(\s*$/);
    }
    expect(PAGE).toContain("<PlayerLobbyPanel match={match} viewer={viewer} />");
  });

  it("tells a player about the week with the check-in banner's own counts", () => {
    const service = read("src/lib/team-week-service.ts");
    expect(PAGE).toContain("loadTeamWeek({");
    expect(service).toContain(
      "await loadCheckinSide({ matchId: match.id, viewer: input.viewer })",
    );
    // Not on the side's match-night roster: nothing to read.
    expect(service).toContain("if (!side) return null;");
    // Requests are a captain's to answer: nobody else's page reads them.
    expect(service).toMatch(/captain\s*\? prisma\.standinRequest\.findMany/);
  });

  it("opens one step by one rule, gated like the cards inside it", () => {
    expect(PAGE).toContain("teamMatchSteps({");
    expect(PAGE).toContain("captainCardsOpen(match, draftStatus)");
    expect(PAGE).toContain("matchResultsOpen(match.season.status, match.phase)");
    expect(read("src/app/matches/[id]/scoreboard.tsx")).toContain("captainJumps({");
  });

  it("asks check-ins and the Remind button the match page's questions", () => {
    expect(PAGE).toContain("<CheckinBanner");
    expect(PAGE).toMatch(/matchCheckinOpen\(\s*match\.season\.status,/);
    expect(PAGE).toContain("<CheckinNudgeControl matchId={match.id} nudge={nudge} />");
    const service = read("src/lib/captains-service.ts");
    expect(service).toMatch(/\.unansweredUserIds\.filter\(\s*\(id\) => id !== viewerId,?\s*\)/);
    expect(service).toContain("matchNightRoster(");
    expect(service).toContain("previewCheckinNudge(");
    const preview = read("src/lib/checkin-nudge-service.ts");
    expect(preview).toContain("await getWebhookUrl()");
    expect(preview).toContain("checkinNudgeBlockedSince(");
  });

  it("draws /scrims' own forms, with its join rule", () => {
    // The post form lives on My Team alone; /scrims links to it.
    expect(PAGE).toContain("<ScrimPostForm events={events} teamId=");
    expect(read("src/app/scrims/page.tsx")).toContain("CAPTAINS_ANCHOR.scrims");
    for (const control of ["<ScrimJoinButton", "<ScrimCancelButton"]) {
      expect(PAGE).toContain(control);
      expect(read("src/app/scrims/page.tsx")).toContain(control);
    }
    expect(PAGE).toContain("scrimJoinCheck({");
    // A live scrim can't be cancelled (cancelScrim refuses it).
    expect(PAGE).toContain("seasonOpen && s.status !== SCRIM_STATUS.LIVE");
  });

  it("manages a booked scrim with the scrim page's controls and its one rule", () => {
    const scrimPage = read("src/app/scrims/[id]/page.tsx");
    for (const control of [
      "<ScrimLobbyCard",
      "<ScrimLineups",
      "<ScrimResultTools scrimId={scrim.id} />",
      "<ScrimEndSeriesForm",
    ]) {
      expect(PAGE).toContain(control);
      expect(scrimPage).toContain(control);
    }
    // Who gets which control is decided once, for both pages.
    expect(PAGE).toContain("scrimManageView({");
    expect(scrimPage).toContain("scrimManageView({");
    expect(scrimPage).not.toMatch(/const (canCancel|canEndSeries|mutable) =/);
    expect(PAGE).toContain("scrimNextStep({");
    // The password goes only where the rule allows it.
    expect(PAGE).toMatch(
      /view\.seesPassword \? scrimLobbyPassword\(scrim\.id\) : null/,
    );
    expect(scrimPage).toMatch(/manage\.seesPassword\s*\?/);
    // Only the team's own booking opens: the page checks the side itself.
    expect(PAGE).toContain("host.id !== teamId && away.id !== teamId");
    // Picking a scrim keeps the fixture open, and picking a fixture the scrim.
    expect(PAGE).toContain("{ match: matchId, scrim: s.id }");
    expect(PAGE).toContain("{ match: m.id, scrim: scrimId }");
  });

  it("sends a captain to the Standins page for cover, and reads ?scrim= safely", () => {
    // Standins are coordinated in one place (Tim, 2026-11-17): every cover
    // link and the Standins jump go to the game there.
    expect(PAGE).not.toContain("coverHref=");
    expect(read("src/components/checkin-banner.tsx")).toContain(
      "coverHref ?? standinHubPath(matchId)",
    );
    expect(PAGE).toContain("singleSearchParam(query.scrim)");
  });

  it("shows the draft budget the team page shows", () => {
    expect(PAGE).toContain("draftBudgetsForDisplay({");
    expect(read("src/app/teams/[id]/page.tsx")).toContain(
      "draftBudgetsForDisplay({",
    );
  });

  it("edits the team with the team page's form and rule, and its coaches", () => {
    expect(PAGE).toContain("canEditTeamIdentity({");
    expect(PAGE).toContain("action={editTeamIdentity}");
    expect(read("src/app/teams/[id]/page.tsx")).toContain("action={editTeamIdentity}");
    expect(PAGE).toContain("<TeamCoachesCard");
  });

  it("refreshes after a scrim action, which revalidates only named paths", () => {
    expect(read("src/app/actions/scrims.ts")).toContain(
      "revalidatePath(MY_TEAM_HREF);",
    );
  });
});
