import { describe, expect, it, vi } from "vitest";
import { loadSignupActivity } from "./player-activity";
import { playerImage } from "./player-image";

vi.mock("./player-activity", () => ({ loadSignupActivity: vi.fn() }));

describe("player image visibility", () => {
  it("never shares a pending render across a signup withdrawal", async () => {
    const before = { pubs: null, favoriteHeroId: 2 };
    const after = { pubs: null, favoriteHeroId: null };
    vi.mocked(loadSignupActivity).mockResolvedValueOnce(before).mockResolvedValueOnce(after);
    const card = { kind: "career", id: "player" } as const;
    const render = vi.fn(async (signup) => new Uint8Array([signup.favoriteHeroId ?? 0]).buffer);
    const [visible, withdrawn] = await Promise.all([playerImage(card, render), playerImage(card, render)]);
    expect(render).toHaveBeenCalledTimes(2);
    expect(visible.headers.get("cache-control")).toBe("no-store");
    expect(withdrawn.headers.get("cache-control")).toBe("no-store");
    expect(new Uint8Array(await visible.arrayBuffer())).toEqual(new Uint8Array([2]));
    expect(new Uint8Array(await withdrawn.arrayBuffer())).toEqual(new Uint8Array([0]));
  });

  it("does not fall back to a cached pub poster if signup visibility cannot be read", async () => {
    vi.mocked(loadSignupActivity).mockRejectedValueOnce(new Error("unavailable"));
    const render = vi.fn();
    const response = await playerImage({ kind: "wrapped", id: "player", seasonId: "season", slide: "pubs" }, render);
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(render).not.toHaveBeenCalled();
  });
});
