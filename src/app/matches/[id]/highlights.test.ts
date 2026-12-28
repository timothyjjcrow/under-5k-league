import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadMatchHighlights, MatchHighlights } from "./highlights";
import type { MatchPageMatch, MatchViewer } from "./load";

const db = vi.hoisted(() => ({ pending: vi.fn(), approved: vi.fn(), options: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { highlight: { findMany: db.pending } } }));
vi.mock("@/lib/highlights", () => ({ getHighlights: db.approved }));
vi.mock("@/lib/highlight-eligibility", async (original) => ({
  ...await original<typeof import("@/lib/highlight-eligibility")>(),
  getSubmissionOptions: db.options,
}));
vi.mock("@/app/actions/highlights", () => ({ submitHighlight: vi.fn(), withdrawHighlight: vi.fn(), voteHighlight: vi.fn() }));

const match = {
  id: "m", seasonId: "s", status: "LIVE", forfeit: false,
  season: { isActive: true, status: "REGULAR_SEASON" },
} as MatchPageMatch;
const viewer = { id: "me" } as MatchViewer;
const clip = {
  id: "play", clipId: "BigSave", title: "Big save", gameNumber: 2, clockSeconds: 0,
  seasonId: "s", matchId: "m", open: true, angleCount: 1, votes: 0, duration: 18,
};

async function render(user: MatchViewer, angle?: string, fixture = match) {
  const data = await loadMatchHighlights(fixture, user, 1000, angle);
  return data ? renderToStaticMarkup(createElement(MatchHighlights, {
    match: fixture, data, signedIn: !!user,
  })) : "";
}

describe("match highlights", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.approved.mockResolvedValue([]);
    db.pending.mockResolvedValue([]);
    db.options.mockResolvedValue([
      { gameNumber: 1, players: [{ id: "first", name: "First player" }] },
      { gameNumber: 2, players: [{ id: "sub", name: "Standin" }] },
    ]);
  });

  it("never reads pending clips or participant choices for visitors", async () => {
    db.approved.mockResolvedValue([clip]);
    const html = await render(null, "play");
    expect(html).toContain(encodeURIComponent("/matches/m?angle=play#highlights"));
    expect(html).not.toContain("<form");
    expect(db.pending).not.toHaveBeenCalled();
    expect(db.options).not.toHaveBeenCalled();
  });

  it("scopes pending clips to the signed-in owner and this match", async () => {
    db.pending.mockResolvedValue([clip]);
    const html = await render(viewer);
    expect(db.pending).toHaveBeenCalledWith(expect.objectContaining({
      where: { matchId: "m", submittedById: "me", status: "PENDING" },
    }));
    expect(html).toContain("Your clips awaiting review");
    expect(html).toContain("Withdraw");
    expect(html).toContain("Game 2 at 0:00");
    expect(html).toContain("First player");
    for (const name of ["url", "clock", "gameNumber", "playerId"]) expect(html).toContain(`name="${name}"`);
    // Shut until a reader asks for it; the page's jump opens a marked fold.
    expect(html).toMatch(/<details data-section-jump="true"><summary[^>]*>Submit a clip</);
  });

  it("locks a linked angle to its game and timestamp, even outside the preview", async () => {
    db.approved.mockResolvedValueOnce(Array.from({ length: 7 }, (_, i) => ({ ...clip, id: `c${i}` })))
      .mockResolvedValueOnce([clip]);
    const html = await render(viewer, "play");
    expect(db.approved).toHaveBeenLastCalledWith(expect.objectContaining({ matchId: "m", highlightId: "play" }));
    expect(html).toContain('name="angleOf" value="play"');
    expect(html).toContain('<details data-section-jump="true" open="">');
    expect(html).toContain("Standin");
    expect(html).not.toMatch(/name="(gameNumber|clock)"|First player/);
    expect(html).toContain("/highlights?season=s&amp;match=m");
  });

  it("cannot silently submit an unavailable angle as a new moment", async () => {
    const html = await render(viewer, "wrong-match");
    expect(html).toContain("Submit a new play");
    expect(html).not.toContain("<form");
  });

  it("keeps withdrawal available after submissions close", async () => {
    const archived = { ...match, season: { ...match.season, isActive: false } };
    expect(await render(null, undefined, archived)).toBe("");
    db.pending.mockResolvedValue([clip]);
    const html = await render(viewer, undefined, archived);
    expect(html).toContain("Withdraw");
    expect(html).not.toContain('name="url"');
    expect(db.options).not.toHaveBeenCalled();
  });
});
