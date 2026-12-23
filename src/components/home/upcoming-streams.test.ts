import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { UpcomingStreams } from "./upcoming-streams";

const plans = vi.hoisted(() => vi.fn());
vi.mock("@/lib/cast-planning", () => ({ getCastPlans: plans }));

const nowMs = Date.parse("2026-12-16T12:00:00Z");
const teams = ["East", "West"].map((name) => ({ id: name, name, logoUrl: null }));
const match = (id: string, hours: number) => ({
  id, week: 2, homeTeamId: "East", awayTeamId: "West", status: "SCHEDULED",
  scheduledAt: new Date(nowMs + hours * 3_600_000),
});

it("features the next three covered matches in kickoff order and keeps later signups accessible", async () => {
  const matches = [
    match("fourth", 6), match("open", 1), match("third", 4),
    match("first", 2), match("second", 3), match("past", -1),
  ];
  plans.mockResolvedValueOnce(Object.fromEntries(matches.map(({ id, scheduledAt }) => [id, {
    matchId: id, scheduledAt: scheduledAt.toISOString(), interested: 0,
    casters: id === "open" ? [] : [{ name: "Sky", kind: "commentary" }, { name: "Leaf", kind: "pov" }],
  }])));
  const html = renderToStaticMarkup(await UpcomingStreams({ matches, teams, nowMs, streams: [] }));
  const [preview, more] = html.split("<details");
  expect(preview.match(/\/matches\/\w+#cast-plans/g)).toEqual([
    "/matches/first#cast-plans", "/matches/second#cast-plans", "/matches/third#cast-plans",
  ]);
  expect(more).toContain("/matches/fourth#cast-plans");
  expect(preview).toMatch(/Sky.*Commentary.*Leaf.*Player POV/);
  expect(html).not.toMatch(/Watch live|twitch\.tv|<iframe/);
});

it("hides the section when no fixture is eligible or the kickoff changed between reads", async () => {
  const matches = [match("game", 2)];
  plans.mockResolvedValueOnce({}).mockResolvedValueOnce({
    game: { matchId: "game", scheduledAt: match("game", 3).scheduledAt.toISOString(), casters: [] },
  });
  const props = { matches, teams, nowMs, streams: [] };
  expect(await UpcomingStreams(props)).toBeNull();
  expect(await UpcomingStreams(props)).toBeNull();
});

it("keeps requests with backups open and marks backup names on covered matches", async () => {
  const matches = [match("open", 1), match("covered", 2)];
  const backup = { name: "Sky", backup: true, kind: "commentary" };
  plans.mockResolvedValueOnce(Object.fromEntries(matches.map(({ id, scheduledAt }) => [id, {
    matchId: id, scheduledAt: scheduledAt.toISOString(), interested: 2,
    casters: id === "open" ? [backup] : [{ name: "Leaf", kind: "pov" }, backup],
  }])));
  const html = renderToStaticMarkup(await UpcomingStreams({ matches, teams, nowMs, streams: [] }));
  expect(html).toContain('data-requested-stream="open"');
  expect(html).toContain("Backup coverage from Sky");
  expect(html).toContain("Commentary · Backup");
  expect(html.match(/\/watch\/studio\?match=open/g)).toHaveLength(1);
});

it("features the most requested open match, breaking ties by kickoff and ignoring covered or moved fixtures", async () => {
  const matches = [match("later", 3), match("covered", 1), match("moved", 1), match("next", 2), match("other", 1)];
  plans.mockResolvedValueOnce(Object.fromEntries(matches.map(({ id, scheduledAt }) => [id, {
    matchId: id, scheduledAt: id === "moved" ? match(id, 6).scheduledAt.toISOString() : scheduledAt.toISOString(),
    interested: ["moved", "covered"].includes(id) ? 50 : id === "other" ? 2 : 3,
    casters: id === "covered" ? [{ name: "Jo", kind: "commentary" }] : [],
  }])));
  const html = renderToStaticMarkup(await UpcomingStreams({ matches, teams, nowMs, streams: [] }));
  expect(html.match(/data-requested-stream="\w+"/g)).toEqual(['data-requested-stream="next"']);
  expect(html).toContain("/watch/studio?match=next");
  expect(html).toContain("Needs a streamer · 3 interested");
  expect(html).toContain("/matches/covered#cast-plans");
  expect(html).not.toContain("Watch live");
});
