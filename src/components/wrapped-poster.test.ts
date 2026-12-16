import { describe, it, vi, expect } from "vitest";
import { GET } from "@/app/players/[id]/wrapped/poster/route";
import { wrappedPosterPath, type WrappedStory } from "@/lib/wrapped";
import { loadWrapped } from "@/lib/wrapped-data";

vi.mock("@/lib/wrapped-data", () => ({ loadWrapped: vi.fn() }));
const story: WrappedStory = {
  player: "🌊 🌿", season: "Season " + "W".repeat(38), finished: true,
  slides: [{
    kind: "moment", slug: "moment", headline: "The game you took over", eyebrow: "Game of the season",
    stat: "12/3/26", unit: "Kills / deaths / assists", facts: [],
    body: "A single game on the board for the team. " + "W".repeat(80),
  }],
};
function get(query: string) {
  return GET(new Request("https://league.example/players/u/wrapped/poster" + query),
    { params: Promise.resolve({ id: "u" }) });
}

describe("Wrapped link posters", () => {
  it("rejects missing keys and ambiguous or out-of-scope shares", async () => {
    for (const invalid of ["", "?slide=moment", "?season=s", "?season=s&slide=moment&slide=moment", "?season=s&slide=ABC"]) {
      expect((await get(invalid)).status).toBe(404);
    }
    expect(loadWrapped).not.toHaveBeenCalled();
    vi.mocked(loadWrapped).mockResolvedValueOnce(null);
    expect((await get("?season=unknown&slide=moment")).status).toBe(404);
    vi.mocked(loadWrapped).mockResolvedValueOnce({ story, seasonId: "s", seasons: [] });
    expect((await get("?season=s&slide=unavailable")).status).toBe(404);
  });
  it("shares the chapter PNG across an unfurl and a download", async () => {
    const path = wrappedPosterPath("u", "s", "moment");
    expect(path).toBe("/players/u/wrapped/poster?season=s&slide=moment");
    vi.mocked(loadWrapped).mockClear().mockResolvedValueOnce({ story, seasonId: "s", seasons: [] });
    const [a, b] = await Promise.all([get("?season=s&slide=moment"), get("?slide=moment&season=s")]);
    expect(a.status).toBe(200);
    expect(loadWrapped).toHaveBeenCalledTimes(1);
    expect(a.headers.get("content-type")).toBe("image/png");
    const png = Buffer.from(await a.arrayBuffer());
    expect(png.equals(Buffer.from(await b.arrayBuffer()))).toBe(true);
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
  }, 15_000);
});
