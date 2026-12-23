import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminHighlights, type HighlightQuery } from "./highlight-controls";

const db = vi.hoisted(() => ({ context: vi.fn(), queue: vi.fn() }));
vi.mock("./admin-context", () => ({ loadAdminContext: db.context }));
vi.mock("@/lib/prisma", () => ({ prisma: { highlight: { findMany: db.queue } } }));
vi.mock("@/app/actions/highlights", () => ({ reviewHighlight: vi.fn() }));

const clip = {
  id: "a", title: "Stolen aegis", broadcaster: "Caster", clipId: "Aegis", matchId: "m",
  createdAt: new Date("2026-01-01T00:00:00Z"), submittedBy: { name: "Submitter" },
  gameNumber: 1, clockSeconds: 77,
  match: {
    status: "COMPLETED", forfeit: false,
    homeTeam: { name: "Red" }, awayTeam: { name: "Blue" },
    season: { name: "Spring", isActive: true, status: "PLAYOFFS" },
  },
};

async function render(query: HighlightQuery = {}) {
  return renderToStaticMarkup(await AdminHighlights({ searchParams: Promise.resolve(query) }));
}

describe("admin highlight review", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.context.mockResolvedValue({ gate: "admin", pendingHighlights: 1, nowMs: 1000 });
    db.queue.mockResolvedValue([clip]);
  });

  it("checks the admin gate before loading private clips", async () => {
    db.context.mockResolvedValue({ gate: "denied" });
    expect(await render()).toEqual("");
    expect(db.queue).not.toHaveBeenCalled();
  });

  it("shows a pending clip's context and preview without loading Twitch", async () => {
    const html = await render();
    expect(db.queue).toHaveBeenCalledWith(expect.objectContaining({ where: { status: "PENDING" } }));
    expect(html).toContain("Red vs Blue");
    expect(html).toContain("Submitter");
    expect(html).toContain("Game 1 at 1:17");
    expect(html).toContain("https://clips.twitch.tv/Aegis");
    expect(html).not.toContain("<iframe");
    expect(html).toContain('name="expectedStatus" value="PENDING"');
    expect(html).toMatch(/>Approve<.*>Reject</);
  });

  it("offers rejection only when the season closes", async () => {
    const season = { ...clip.match.season, isActive: false };
    db.queue.mockResolvedValue([{ ...clip, match: { ...clip.match, season } }]);
    const html = await render();
    expect(html).toContain("Approvals are closed");
    expect(html).toContain(">Reject<");
    expect(html).not.toContain(">Approve<");
  });

  it("separates removing published clips from reviewing pending ones", async () => {
    const html = await render({ clips: "approved", clipPage: "2" });
    expect(db.queue).toHaveBeenCalledWith(expect.objectContaining({ where: { status: "APPROVED" }, skip: 10 }));
    expect(html).toContain('name="expectedStatus" value="APPROVED"');
    expect(html).toContain("Remove clip");
    expect(html).not.toMatch(/>Approve<|>Reject</);
  });
});
