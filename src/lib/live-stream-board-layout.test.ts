import { describe, expect, it } from "vitest";
import { boardPeriod, liveBoardCopy, openCastsCopy, parseLiveBoardMode, readBroadcastBoard } from "./live-stream-board-layout";
import type { MatchStream } from "./match-stream";

const site = "https://league.example";
function stream(id: string, n = 1): MatchStream {
  return {
    name: "@everyone\n[free](https://example.org)", login: "player" + n,
    match: { id, home: "**Team**\n@here", away: "Away", homeScore: 1, awayScore: 0, bestOf: 3 },
  };
}

describe("Discord boards", () => {
  it("never enables additional posts by default and ignores broken state", () => {
    expect(parseLiveBoardMode("both")).toEqual({ grouped: true, weekly: true });
    for (const input of ["off", "unknown", null, "true"]) {
      expect(parseLiveBoardMode(input)).toEqual({ grouped: false, weekly: false });
    }
    expect(readBroadcastBoard("nope")).toBeNull();
    expect(readBroadcastBoard(JSON.stringify({ webhookId: "1", messageId: "../../", matches: [] }))).toBeNull();
  });
  it("groups feeds under one stable series link and hides scores", () => {
    const { content, matches } = liveBoardCopy([stream("a"), stream("a", 2), stream("b", 3)], site);
    expect(matches).toEqual(["a", "b"]);
    expect(content).toContain("/watch?match=a>");
    expect(content).toContain("/watch?match=a&channel=player2>");
    expect(content.match(/\|\|1–0\|\|/g)).toHaveLength(2);
    expect(content).not.toMatch(/(^|[^\\])@(everyone|here)/);
    expect(content).not.toContain("](https://example.org)");
  });
  it("bounds both posts and includes the fallback link", () => {
    const feeds = Array.from({ length: 100 }, (_, i) => stream("series" + i));
    const open = feeds.map(({ match: { id, home, away } }) => ({ id, home, away, kickoff: 1234, interested: 24, backup: true }));
    for (const result of [liveBoardCopy(feeds, site), openCastsCopy(open, site)]) {
      expect(result.content.length).toBeLessThan(1900);
      expect(result.matches.length).toBeGreaterThan(0);
      expect(result.content).toContain("More series on TV");
    }
    expect(openCastsCopy(open, site).content).toContain("24 interested · Backup available");
    expect(openCastsCopy(open, site).content).toContain("/watch/studio?match=series0>");
  });
  it("starts a new weekly list on a league-local Monday", () => {
    const noon = Date.parse("2026-12-17T16:00:00Z");
    expect(boardPeriod(noon, false)).toBe("2026-12-17");
    expect(boardPeriod(noon, true)).toBe("2026-12-14");
    expect(boardPeriod(noon + 4 * 86_400_000, true)).toBe("2026-12-21");
  });
});
