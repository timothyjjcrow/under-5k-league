import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Carving } from "./carving";
import { type Air, type CarvingArt, type CarvingName, carvings, litFiles, stillFiles } from "./carvings";
import { backingSize, coverRect, createPacer, SHARPNESS } from "./geometry";
import { camera, flicker, pieces, VERTEX } from "./pieces";
import { moonlit } from "./sky";
import { fireflies, GUST, lightning, spell, sunlight, wind } from "./weather";

vi.mock("./firelight", () => {
  throw new Error("The initial render must not import the live firelight");
});

const places = Object.keys(carvings) as CarvingName[];
const onDisk = (url: string) => join(process.cwd(), "public", url);

describe("carving files", () => {
  it.each(places)("%s has every picture it asks for, phones a lighter one", (place) => {
    const still = stillFiles(place);
    const wide = litFiles(place, false);
    const small = litFiles(place, true);
    for (const url of [...Object.values(still), ...Object.values(wide), ...Object.values(small)])
      expect(existsSync(onDisk(url)), url).toBe(true);
    const bytes = (url: string) => statSync(onDisk(url)).size;
    // The still is what every visitor downloads before anything else.
    expect(bytes(still.full)).toBeLessThan(110_000);
    expect(bytes(still.small)).toBeLessThan(45_000);
    expect(bytes(small.wood)).toBeLessThan(bytes(wide.wood));
  });

  it("ships no picture that no page uses", () => {
    const used = places.flatMap((place) => [
      ...Object.values(stillFiles(place)),
      ...Object.values(litFiles(place, false)),
      ...Object.values(litFiles(place, true)),
    ]);
    for (const file of readdirSync(onDisk("/brand/carved")))
      expect(used).toContain(`/brand/carved/${file}`);
  });
});

describe("carving first paint", () => {
  it.each(places)("%s sends the lit still and one image hint per screen size", (place) => {
    const html = renderToStaticMarkup(createElement(Carving, { place }));
    const { full, small } = stillFiles(place);
    const hints = html.match(/<link [^>]*rel="preload"[^>]*>/g) ?? [];
    expect(hints).toHaveLength(2);
    for (const [url, query] of [
      [small, "(width &lt; 48rem)"],
      [full, "(width &gt;= 48rem)"],
    ]) {
      const hint = hints.find((tag) => tag.includes(`href="${url}"`));
      expect(hint).toContain(`media="${query}"`);
      expect(html).toContain(`url(&quot;${url}&quot;)`);
    }
    expect(html).toContain(`data-carving="${place}"`);
    expect(html).toContain('data-playing="false"');
    expect(html).not.toContain("<canvas");
    // Only Home has a night.
    expect(html.includes("Show moonlight")).toBe(place === "home");
    expect(html.includes("data-moon")).toBe(place === "home");
  });
});

describe("coverRect", () => {
  it("covers the box and keeps the part the CSS position names", () => {
    expect(coverRect(1000, 300, "50% 40%")).toEqual({ x: 0, y: -80, w: 1000, h: 500 });
    expect(coverRect(400, 400, "75% 50%")).toEqual({ x: -300, y: 0, w: 800, h: 400 });
  });
});

describe("createPacer", () => {
  const run = (pacer: ReturnType<typeof createPacer>, ms: number, frames: number) => {
    for (let i = 0; i < frames; i++) pacer.frame(ms);
  };
  it("stays sharp at a steady 30 a second and through one long stall", () => {
    const pacer = createPacer();
    run(pacer, 33, 200);
    pacer.frame(9000);
    run(pacer, 33, 200);
    expect(pacer.sharpness).toBe(1);
  });
  it("draws less on a slow device, then hands back to the still", () => {
    const pacer = createPacer();
    const seen = SHARPNESS.map(() => {
      const now = pacer.sharpness;
      run(pacer, 90, 24);
      return now;
    });
    expect(seen).toEqual([...SHARPNESS]);
    expect(pacer.sharpness).toBeNull();
  });
});

describe("backingSize", () => {
  it("bounds the drawing on 4K and on sharp phones", () => {
    const wall = backingSize(3840, 900, 2, 1);
    expect(wall.width * wall.height).toBeLessThanOrEqual(2_610_000);
    expect(backingSize(390, 400, 3, 1)).toEqual({ width: 780, height: 800 });
    expect(backingSize(390, 400, 3, 0.5)).toEqual({ width: 390, height: 400 });
  });
});

describe("the movement", () => {
  const rect = { x: 0, y: 0, w: 1280, h: 640 };
  it("keeps every loose piece finite and small at any hour", () => {
    for (const place of places) {
      const art: CarvingArt = carvings[place];
      for (const time of [0, 1.7, 9, 63.2, 511, 40_000]) {
        const flames = [flicker(time, 0), flicker(time, 1)];
        const flies = art.air.flies ? fireflies(time, art.air.flies, rect, 1280) : [];
        const drawn = Array.from(pieces(art, time, rect, art.fires, flames, camera(time), wind(time), flies));
        expect(drawn.length % (VERTEX * 6), place).toBe(0);
        expect(drawn.every(Number.isFinite), `${place} at ${time}`).toBe(true);
      }
    }
  });
  it("flickers without strobing: the flame never jumps between two frames", () => {
    for (let i = 0; i < 9000; i++) {
      const [, , now] = flicker(i / 30, 0);
      const [, , next] = flicker((i + 1) / 30, 0);
      expect(Math.abs(next - now)).toBeLessThan(0.12);
      expect(now).toBeGreaterThan(0.3);
    }
  });
  it("zooms enough to cover the camera's sideways drift", () => {
    // The shader moves the nearest wood by 0.7 of the drift.
    const looks = [-0.5, 0.5].map((edge) => camera(0, [edge, edge]));
    for (const [x, y, zoom] of [...looks, ...Array.from({ length: 8000 }, (_, i) => camera(i / 2))]) {
      const slack = zoom / (1 + zoom);
      expect(Math.abs(x) * 0.7).toBeLessThan(slack * 0.5);
      expect(Math.abs(y) * 0.7).toBeLessThan(slack * 0.42);
    }
  });
});

describe("what passes over", () => {
  const steps = (last: number) => Array.from({ length: last * 30 }, (_, i) => i / 30);

  it("keeps every page to a few effects, and only gives leaves to a page that loads them", () => {
    for (const place of places) {
      const { air, loose }: { air: Air; loose: CarvingArt["loose"] } = carvings[place];
      expect(Object.keys(air).length, place).toBeLessThanOrEqual(place === "home" ? 5 : 3);
      if (air.gust?.[0] === "oak") expect(loose.some(([kind]) => kind === "oak")).toBe(true);
    }
  });
  it("happens early once, then at uneven gaps", () => {
    const starts = steps(600).filter((t, i, all) => i && spell(t, 24, 8, 300).age >= 0 && spell(all[i - 1], 24, 8, 300).age < 0);
    expect(starts[0]).toBeCloseTo(5, 1);
    const gaps = starts.slice(1).map((t, i) => t - starts[i]);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(8);
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeGreaterThan(6);
  });
  it("swells and never flashes: lightning, sun, wind and fireflies all change slowly", () => {
    const rect = { x: 0, y: 0, w: 1280, h: 640 };
    const levels = (t: number) => [
      lightning(t).bright,
      sunlight(t).bright,
      wind(t).lean,
      ...fireflies(t, [8, 0, 1], rect, 1280).map(([, , glow]) => glow),
    ];
    for (const t of steps(300)) {
      const next = levels(t + 1 / 30);
      levels(t).forEach((now, i) => {
        expect(now).toBeGreaterThanOrEqual(0);
        expect(now).toBeLessThanOrEqual(1);
        expect(Math.abs(next[i] - now)).toBeLessThan(0.09);
      });
    }
    expect(wind(5 + GUST / 2).lean).toBeCloseTo(1, 1);
  });
  it("keeps fireflies in the part of the picture on screen and on their own side", () => {
    // A phone: the picture is far wider than the box.
    const rect = { x: -240, y: 0, w: 800, h: 400 };
    for (const t of steps(200))
      for (const [x] of fireflies(t, [8, 0.02, 0.47], rect, 390)) {
        expect(x).toBeGreaterThan(0.23);
        expect(x).toBeLessThan(0.52);
      }
  });
});

describe("moonlit", () => {
  it("starts at sunset and spends about half the cycle under the moon", () => {
    expect(moonlit(0)).toBe(false);
    expect(moonlit(200)).toBe(true);
    expect(moonlit(500)).toBe(false);
    expect(moonlit(512 + 200)).toBe(true);
  });
});
