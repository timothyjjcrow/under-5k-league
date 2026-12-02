/**
 * Team logos uploaded through the team form (team-logo-upload.ts): who may
 * store one, what is stored, how it is served, and that the captain's
 * ordinary Save team then accepts the address.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
  updateTag: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({
  requireUser: vi.fn(),
  requireAdmin: vi.fn(),
  getSessionUser: vi.fn(async () => null),
}));
vi.mock("@/lib/discord", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/discord")>()),
  getWebhookUrl: vi.fn(async () => ""),
  sendDiscordMessage: vi.fn(async () => true),
}));

import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { editTeamIdentity, uploadTeamLogo } from "@/app/actions/teams";
import { GET } from "@/app/team-logos/[file]/route";
import { fetchOgImage } from "@/lib/og-assets";
import { storeTeamLogo } from "@/lib/team-logo-service";
import {
  TEAM_LOGO_DAILY_LIMIT_ERROR,
  TEAM_LOGO_DAILY_UPLOADS,
  TEAM_LOGO_NOT_IMAGE_ERROR,
  TEAM_LOGO_TOO_BIG_ERROR,
  TEAM_LOGO_UPLOAD_MAX_BYTES,
} from "@/lib/team-logo-upload";
import { SEASON_STATUS } from "@/lib/constants";
import {
  makeCaptain,
  makeSeason,
  makeUser,
  resetDb,
  sessionFor,
} from "./factories";

function be32(n: number): number[] {
  return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

function chunk(type: string, data: number[] = []): number[] {
  return [...be32(data.length), ...[...type].map((c) => c.charCodeAt(0)), ...data, 0, 0, 0, 0];
}

/** A still PNG's framing; `seed` changes the data so each is a new picture. */
function png(width = 64, height = 64, seed = 0): Uint8Array {
  return Uint8Array.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...chunk("IHDR", [...be32(width), ...be32(height), 8, 6, 0, 0, 0]),
    ...chunk("IDAT", [0x78, 0x9c, seed & 0xff, (seed >>> 8) & 0xff, 0, 1]),
    ...chunk("IEND"),
  ]);
}

/** A still lossless WebP's framing. */
function webp(width = 64, height = 64): Uint8Array {
  const bits = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
  const data = [0x2f, bits & 0xff, (bits >>> 8) & 0xff, (bits >>> 16) & 0xff, (bits >>> 24) & 0xff, 0, 0, 0, 0, 0];
  const body = [..."WEBPVP8L"].map((c) => c.charCodeAt(0)).concat([data.length, 0, 0, 0], data);
  return Uint8Array.from([
    ...[..."RIFF"].map((c) => c.charCodeAt(0)),
    body.length & 0xff, (body.length >>> 8) & 0xff, 0, 0,
    ...body,
  ]);
}

const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

function form(teamId: string, bytes: Uint8Array | null): FormData {
  const fd = new FormData();
  fd.set("teamId", teamId);
  if (bytes) fd.set("logo", new Blob([bytes as Uint8Array<ArrayBuffer>]), "logo");
  return fd;
}

type Actor = Awaited<ReturnType<typeof makeUser>>;
function signIn(user: Actor) {
  vi.mocked(requireUser).mockResolvedValue(sessionFor(user));
}

async function league(status: string = SEASON_STATUS.REGULAR_SEASON) {
  const season = await makeSeason({ status });
  const home = await makeCaptain(season.id, "Zai", 100, 0);
  const away = await makeCaptain(season.id, "Fear", 100, 1);
  return { season, home, away };
}

function serve(file: string) {
  return GET(new Request(`https://eu.ggd2l.com/team-logos/${file}`), {
    params: Promise.resolve({ file }),
  });
}

beforeEach(async () => {
  await resetDb();
});

describe("uploadTeamLogo", () => {
  it("stores a captain's logo, serves it from the site, and Save team accepts it", async () => {
    const { home } = await league();
    signIn(home.user);
    const bytes = png(200, 100);
    const result = await uploadTeamLogo(form(home.team.id, bytes));
    const logoUrl = `/team-logos/${sha(bytes)}.png`;
    expect(result).toEqual({ logoUrl });

    // Storing changes no team: Save team does that.
    expect((await prisma.team.findUniqueOrThrow({ where: { id: home.team.id } })).logoUrl).toBeNull();
    expect(await prisma.teamLogo.findUniqueOrThrow({ where: { id: sha(bytes) } })).toMatchObject({
      contentType: "image/png",
      width: 200,
      height: 100,
      uploadedById: home.user.id,
    });

    const res = await serve(`${sha(bytes)}.png`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);

    const saved = await editTeamIdentity(
      {},
      (() => {
        const fd = new FormData();
        fd.set("teamId", home.team.id);
        fd.set("name", "Radiant Raccoons");
        fd.set("logoUrl", logoUrl);
        fd.set("expectedName", "Zai's Team");
        fd.set("expectedLogoUrl", "");
        return fd;
      })(),
    );
    expect(saved).toEqual({ message: "Saved Radiant Raccoons" });
    expect((await prisma.team.findUniqueOrThrow({ where: { id: home.team.id } })).logoUrl).toBe(logoUrl);
  });

  it("keeps a WebP as WebP", async () => {
    const { home } = await league();
    signIn(home.user);
    const bytes = webp(256, 256);
    expect(await uploadTeamLogo(form(home.team.id, bytes))).toEqual({
      logoUrl: `/team-logos/${sha(bytes)}.webp`,
    });
    const res = await serve(`${sha(bytes)}.webp`);
    expect(res.headers.get("content-type")).toBe("image/webp");
    // One picture, one address.
    expect((await serve(`${sha(bytes)}.png`)).status).toBe(404);
  });

  it("refuses anyone but the team's captain or an admin, and closed seasons", async () => {
    const { season, home, away } = await league();
    signIn(away.user);
    expect(await uploadTeamLogo(form(home.team.id, png()))).toEqual({
      error: expect.stringContaining("Only this team's captain or an admin"),
    });
    const stranger = await makeUser("Stranger");
    signIn(stranger);
    expect(await uploadTeamLogo(form(home.team.id, png()))).toEqual({
      error: expect.stringContaining("Only this team's captain or an admin"),
    });
    expect(await uploadTeamLogo(form("no-such-team", png()))).toEqual({
      error: expect.stringContaining("Only this team's captain or an admin"),
    });
    expect(await prisma.teamLogo.count()).toBe(0);

    const admin = await makeUser("Tim", "ADMIN");
    signIn(admin);
    expect(await uploadTeamLogo(form(home.team.id, png()))).toHaveProperty("logoUrl");

    // A complete season's teams are history, and so are an archived one's.
    signIn(home.user);
    await prisma.season.update({
      where: { id: season.id },
      data: { status: SEASON_STATUS.COMPLETE },
    });
    expect(await uploadTeamLogo(form(home.team.id, png(64, 64, 9)))).toHaveProperty("error");
    await prisma.season.update({
      where: { id: season.id },
      data: { status: SEASON_STATUS.REGULAR_SEASON, isActive: false },
    });
    expect(await uploadTeamLogo(form(home.team.id, png(64, 64, 10)))).toHaveProperty("error");
  });

  it("refuses what isn't a still, small PNG or WebP", async () => {
    const { home } = await league();
    signIn(home.user);
    expect(await uploadTeamLogo(form(home.team.id, null))).toEqual({
      error: TEAM_LOGO_NOT_IMAGE_ERROR,
    });
    expect(
      await uploadTeamLogo(form(home.team.id, new TextEncoder().encode("<svg><script>alert(1)</script></svg>"))),
    ).toEqual({ error: TEAM_LOGO_NOT_IMAGE_ERROR });
    expect(await uploadTeamLogo(form(home.team.id, png(4096, 4096)))).toEqual({
      error: TEAM_LOGO_TOO_BIG_ERROR,
    });
    const big = new Uint8Array(TEAM_LOGO_UPLOAD_MAX_BYTES + 1);
    big.set(png());
    expect(await uploadTeamLogo(form(home.team.id, big))).toEqual({
      error: TEAM_LOGO_TOO_BIG_ERROR,
    });
    expect(await prisma.teamLogo.count()).toBe(0);
  });

  it("limits a captain's new uploads per day; the same picture again is free; admins are exempt", async () => {
    const { home } = await league();
    signIn(home.user);
    for (let i = 0; i < TEAM_LOGO_DAILY_UPLOADS; i += 1) {
      expect(await uploadTeamLogo(form(home.team.id, png(64, 64, i)))).toHaveProperty("logoUrl");
    }
    expect(await uploadTeamLogo(form(home.team.id, png(64, 64, 999)))).toEqual({
      error: TEAM_LOGO_DAILY_LIMIT_ERROR,
    });
    // A picture already stored is answered with its address.
    expect(await uploadTeamLogo(form(home.team.id, png(64, 64, 0)))).toEqual({
      logoUrl: `/team-logos/${sha(png(64, 64, 0))}.png`,
    });
    expect(await prisma.teamLogo.count()).toBe(TEAM_LOGO_DAILY_UPLOADS);

    // A day later the allowance is back.
    expect(
      await storeTeamLogo({
        uploader: { userId: home.user.id, isAdmin: false },
        teamId: home.team.id,
        bytes: png(64, 64, 999),
        now: new Date(Date.now() + 25 * 60 * 60 * 1000),
      }),
    ).toMatchObject({ ok: true });

    const admin = await makeUser("Tim", "ADMIN");
    await prisma.teamLogo.updateMany({ data: { uploadedById: admin.id } });
    signIn(admin);
    expect(await uploadTeamLogo(form(home.team.id, png(64, 64, 1000)))).toHaveProperty("logoUrl");
  });
});

describe("/team-logos/<file>", () => {
  it("answers 404, uncached, for anything not stored", async () => {
    for (const file of [`${"f".repeat(64)}.png`, "logo.png", `${"f".repeat(64)}.svg`]) {
      const res = await serve(file);
      expect(res.status).toBe(404);
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
  });
});

describe("link previews", () => {
  it("draw an uploaded PNG from the database, and leave a WebP to the initials", async () => {
    const { home } = await league();
    signIn(home.user);
    const still = png(128, 128);
    const stored = await uploadTeamLogo(form(home.team.id, still));
    if (!("logoUrl" in stored)) throw new Error("upload failed");
    expect(await fetchOgImage(stored.logoUrl)).toBe(
      `data:image/png;base64,${Buffer.from(still).toString("base64")}`,
    );
    const wide = await uploadTeamLogo(form(home.team.id, webp()));
    if (!("logoUrl" in wide)) throw new Error("upload failed");
    expect(await fetchOgImage(wide.logoUrl)).toBeNull();
    expect(await fetchOgImage(`/team-logos/${"0".repeat(64)}.png`)).toBeNull();
  });
});
