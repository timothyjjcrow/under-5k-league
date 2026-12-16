import { describe, expect, it } from "vitest";
import { rootingGuide } from "./rooting";
import { serializeFormatConfig } from "./season-format";
import { projectedResult, type SimInput, type SimMatch } from "./simulator";

function game(id: string, home?: number, bestOf = 2): SimMatch {
  const match = {
    id, homeTeamId: id[0], awayTeamId: id[1], week: 1, bestOf, scheduledAt: null,
    status: "SCHEDULED", phase: "REGULAR", winnerTeamId: null, homeScore: 0, awayScore: 0,
  };
  return home === undefined ? match : projectedResult(match, { homeScore: home, awayScore: bestOf - home });
}

function setup(ids: string, matches: SimMatch[]): SimInput {
  return {
    teams: [...ids].map((id) => ({ id, name: id, logoUrl: null, withdrawn: false, groupKey: null })),
    matches,
    season: { id: "season", name: "Season", status: "REGULAR_SEASON", playoffBestOf: 3, finalBestOf: 5,
      formatConfig: serializeFormatConfig({ groups: 1, meet: 1, playoffs: 2 }) },
  };
}

describe("rooting guide", () => {
  it("isolates repeated previews, team choices, reschedules and corrected scores", () => {
    const input = setup("ABC", [game("AB", 0), game("AC", 2), game("BC")]);
    const guide = rootingGuide(input, "A");
    const expected = structuredClone(guide);
    guide.series[0].options.pop();
    const repeat = rootingGuide(input, "A");
    expect(repeat).toEqual(expected);
    repeat.series[0].options[0].recommended = true;
    expect(rootingGuide(input, "A")).toEqual(expected);
    expect(rootingGuide(input, "B").series).toHaveLength(0);
    input.matches[2].scheduledAt = new Date("2026-12-01T21:00:00Z");
    expect(rootingGuide(input, "A").series[0].match.scheduledAt).toEqual(input.matches[2].scheduledAt);
    input.matches[2] = game("BC", 2);
    expect(rootingGuide(input, "A").series).toHaveLength(0);
  });

  it("counts a three-way dead heat as a tiebreaker, even when ID order would put A first", () => {
    const input = setup("ABC", [game("AB", 0), game("AC", 2), game("BC")]);
    const guide = rootingGuide(input, "A");
    expect(guide).toMatchObject({ mode: "exact", cut: 2, total: 3 });
    const [bc] = guide.series;
    expect(bc.impact).toBe("qualification");
    expect(bc.options[0].outlook).toEqual({
      total: 1, qualified: 0, qualificationTiebreaker: 1, eliminated: 0,
      seedingTiebreaker: 0, bestRank: 1, worstRank: 3,
    });
    expect(bc.options.map((o) => o.recommended)).toEqual([false, true, true]);
    expect(bc.options[1].outlook).toMatchObject({ qualified: 1, bestRank: 2, worstRank: 2 });
  });

  it("includes the team's own scores in paired finishes and can favor a draw for seeding", () => {
    const input = setup("ABC", [game("AB"), game("AC", 2), game("BC")]);
    const before = structuredClone(input);
    const guide = rootingGuide(input, "A");
    expect(guide.total).toBe(9);
    expect(guide.series.map((s) => s.match.id)).toEqual(["BC"]);
    const [bc] = guide.series;
    expect(bc.options.map((o) => o.recommended)).toEqual([false, true, false]);
    expect(bc.options[1].outlook).toMatchObject({ total: 3, qualified: 3, seedingTiebreaker: 0 });
    expect(bc.options[2].outlook).toMatchObject({ total: 3, qualified: 3, seedingTiebreaker: 1 });
    expect(input).toEqual(before);

    const picked = rootingGuide({ ...input, matches: [game("AB", 1), ...input.matches.slice(1)] }, "A");
    expect(picked.series[0].impact).toBe("seeding");
    expect(picked.series[0].options.map((o) => o.recommended)).toEqual([true, true, false]);
    expect(picked.series[0].options[2].outlook).toMatchObject({ qualified: 1, bestRank: 1, worstRank: 2 });
  });

  it("does not endorse the only score offering outright entry when it also costs a chance to play off", () => {
    const settled = [game("AB", 2), game("AC", 0), game("AD", 1), game("BD", 0)];
    const input = setup("ABCD", [...settled, game("BC"), game("CD")]);
    const [bc, cd] = rootingGuide(input, "A").series;
    expect(cd.impact).toBe("qualification");
    expect(cd.options.map((o) => o.recommended)).toEqual([false, false, false]);
    expect(cd.options[0].outlook).toMatchObject({ qualified: 1, qualificationTiebreaker: 0, eliminated: 2 });
    expect(cd.options[2].outlook).toMatchObject({ qualified: 0, qualificationTiebreaker: 3, eliminated: 0 });
    expect(bc.options.map((o) => o.recommended)).toEqual([false, false, true]);
    expect(rootingGuide({ ...input, matches: input.matches.toReversed() }, "A").series).toEqual([cd, bc]);

    const given = (wins: number) => rootingGuide(setup("ABCD", [...settled, game("BC", wins), game("CD")]), "A")
      .series[0].options.map((o) => o.recommended);
    expect(given(0)).toEqual([false, false, true]);
    expect(given(2)).toEqual([true, false, false]);
  });

  it("ignores position changes below the cut and avoids recommending equivalent scores", () => {
    const input = setup("ABCD", [game("AB", 0), game("AC", 1), game("AD", 1),
      game("BC", 1), game("BD", 0), game("CD")]);
    const [cd] = rootingGuide(input, "A").series;
    expect(cd.impact).toBe("none");
    expect(cd.options.every((o) => !o.recommended && o.outlook?.eliminated === 1)).toBe(true);
    expect(cd.options.map((o) => o.outlook?.bestRank)).toEqual([3, 4, 4]);
  });

  it("respects games already won and distinguishes two winning margins in the same BO3", () => {
    const live = { ...game("BC", undefined, 3), status: "LIVE", homeScore: 1 };
    const input = setup("ABC", [game("AB", 0), game("AC", 1), live]);
    const [bc] = rootingGuide(input, "A").series;
    expect(bc.options.map(({ score, recommended }) => [score.homeScore, score.awayScore, recommended]))
      .toEqual([[1, 2, false], [2, 0, true], [2, 1, false]]);
    expect(bc.options[1].outlook?.qualificationTiebreaker).toBe(1);
    expect(bc.options[2].outlook?.eliminated).toBe(1);
  });

  it("uses the group's extra spot from a short group and keeps points earned against withdrawn teams", () => {
    const input = setup("ABCDEFGHIJ", [game("BC"), game("BG", 2), game("AG", 0), game("HI")]);
    input.season.formatConfig = serializeFormatConfig({ groups: 2, meet: 1, playoffs: 8 });
    input.teams.forEach((t) => { t.groupKey = t.id <= "G" ? "A" : "B"; });
    input.teams[6].withdrawn = true;
    const guide = rootingGuide(input, "A");
    expect(guide).toMatchObject({ cut: 5, total: 3, groupKey: "A" });
    expect(guide.series.map((s) => s.match.id)).toEqual(["BC"]);
    expect(guide.series[0].options[2]).toMatchObject({ homePoints: 6, awayPoints: 0,
      outlook: { total: 1, bestRank: 5, worstRank: 6, qualificationTiebreaker: 1 } });
    expect(rootingGuide(input, "G").mode).toBe("unavailable");
    expect(rootingGuide(input, "H").series).toEqual([]);
  });

  it("offers only single-series table effects above the cap, then compares all 4096 finishes at the cap", () => {
    const matches = ["AB", "AC", "AD", "AE", "AF", "BC", "BD", "BE", "BF", "CD", "CE", "CF", "DE"]
      .map((id) => game(id, undefined, 1));
    const input = setup("ABCDEF", [game("DF", 1, 1), ...matches]);
    const broad = rootingGuide(input, "A");
    expect(broad).toMatchObject({ mode: "table", total: null });
    expect(broad.reason).toContain("4,096");
    expect(broad.series.every((s) => s.impact === "table" &&
      s.options.every((o) => !o.recommended && o.outlook === null))).toBe(true);
    expect(broad.series.at(-1)?.options[1]).toMatchObject({ homePoints: 6, awayPoints: 0, bestRank: 2, worstRank: 4 });
    input.matches[1] = game("AB", 1, 1);
    const narrowed = rootingGuide(input, "A");
    expect(narrowed).toMatchObject({ mode: "exact", total: 4096 });
    expect(narrowed.series.every((s) => s.options.every((o) => o.outlook?.total === 2048))).toBe(true);
  });

  it("fails closed on stale, unknown, withdrawn or impossible fixtures", () => {
    const input = setup("ABC", [game("BC")]);
    expect(rootingGuide(input, "missing").mode).toBe("unavailable");
    for (const match of [game("BC"), game("BZ"), game("YZ"), game("AA"), { ...game("AB"), homeScore: 4 },
      { ...game("AB", 2), winnerTeamId: "B" },
      { ...game("AB"), forfeit: true }, { ...game("AB"), phase: "TIEBREAKER" }]) {
      const guide = rootingGuide({ ...input, matches: [...input.matches, match] }, "A");
      expect(guide).toMatchObject({ mode: "unavailable", series: [], total: null });
    }
    input.teams[2].withdrawn = true;
    expect(rootingGuide(input, "A").mode).toBe("unavailable");
  });
});
