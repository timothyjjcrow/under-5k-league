import { describe, expect, it } from "vitest";
import { isCaptainLogoHost, normalizeTeamLogoUrl } from "./team-logo";
import {
  TEAM_LOGO_ENCODINGS,
  TEAM_LOGO_MAX_SIDE,
  TEAM_LOGO_NOT_IMAGE_ERROR,
  TEAM_LOGO_TOO_BIG_ERROR,
  TEAM_LOGO_UPLOAD_MAX_BYTES,
  fitLogoSize,
  inspectTeamLogoBytes,
  isUploadedTeamLogoPath,
  parseTeamLogoFileName,
  teamLogoPath,
} from "./team-logo-upload";

const HASH = "a".repeat(64);

function chunk(type: string, data: number[] = []): number[] {
  const length = data.length;
  return [
    (length >>> 24) & 0xff,
    (length >>> 16) & 0xff,
    (length >>> 8) & 0xff,
    length & 0xff,
    ...[...type].map((c) => c.charCodeAt(0)),
    ...data,
    0,
    0,
    0,
    0, // CRC: not checked
  ];
}

function be32(n: number): number[] {
  return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

/** A PNG's framing with the given size and extra chunks before the data. */
function png(width: number, height: number, before: number[][] = []): Uint8Array {
  return Uint8Array.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...chunk("IHDR", [...be32(width), ...be32(height), 8, 6, 0, 0, 0]),
    ...before.flat(),
    ...chunk("IDAT", [0x78, 0x9c, 0x63, 0, 0, 0, 1, 0, 1]),
    ...chunk("IEND"),
  ]);
}

function le24(n: number): number[] {
  return [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff];
}

/** A WebP's RIFF framing around one chunk's leading bytes. */
function webp(fourcc: string, data: number[]): Uint8Array {
  const body = [...[..."WEBP"].map((c) => c.charCodeAt(0)), ...[...fourcc].map((c) => c.charCodeAt(0)), ...[data.length, 0, 0, 0], ...data];
  const size = body.length;
  return Uint8Array.from([
    ...[..."RIFF"].map((c) => c.charCodeAt(0)),
    size & 0xff,
    (size >>> 8) & 0xff,
    (size >>> 16) & 0xff,
    (size >>> 24) & 0xff,
    ...body,
  ]);
}

function vp8x(width: number, height: number, flags = 0): Uint8Array {
  return webp("VP8X", [flags, 0, 0, 0, ...le24(width - 1), ...le24(height - 1)]);
}

function vp8(width: number, height: number): Uint8Array {
  return webp("VP8 ", [
    0x50, 0x02, 0x00, // frame tag
    0x9d, 0x01, 0x2a, // start code
    width & 0xff, (width >>> 8) & 0x3f,
    height & 0xff, (height >>> 8) & 0x3f,
    0, 0,
  ]);
}

function vp8l(width: number, height: number): Uint8Array {
  const bits = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
  return webp("VP8L", [
    0x2f,
    bits & 0xff,
    (bits >>> 8) & 0xff,
    (bits >>> 16) & 0xff,
    (bits >>> 24) & 0xff,
    0, 0, 0, 0, 0, 0, 0,
  ]);
}

describe("inspectTeamLogoBytes", () => {
  it("reads a still PNG's size", () => {
    expect(inspectTeamLogoBytes(png(256, 200))).toEqual({
      contentType: "image/png",
      width: 256,
      height: 200,
    });
  });

  it("reads all three WebP layouts", () => {
    expect(inspectTeamLogoBytes(vp8x(256, 128))).toEqual({
      contentType: "image/webp",
      width: 256,
      height: 128,
    });
    expect(inspectTeamLogoBytes(vp8(240, 256))).toEqual({
      contentType: "image/webp",
      width: 240,
      height: 256,
    });
    expect(inspectTeamLogoBytes(vp8l(255, 97))).toEqual({
      contentType: "image/webp",
      width: 255,
      height: 97,
    });
  });

  it("refuses a picture that states a huge canvas, however small the file", () => {
    expect(inspectTeamLogoBytes(png(TEAM_LOGO_MAX_SIDE + 1, 10))).toEqual({
      error: TEAM_LOGO_TOO_BIG_ERROR,
    });
    expect(inspectTeamLogoBytes(png(20000, 20000))).toEqual({
      error: TEAM_LOGO_TOO_BIG_ERROR,
    });
    expect(inspectTeamLogoBytes(vp8x(16000, 16000))).toEqual({
      error: TEAM_LOGO_TOO_BIG_ERROR,
    });
    expect(inspectTeamLogoBytes(png(TEAM_LOGO_MAX_SIDE, TEAM_LOGO_MAX_SIDE))).toMatchObject({
      width: TEAM_LOGO_MAX_SIDE,
    });
  });

  it("refuses an empty PNG canvas", () => {
    expect(inspectTeamLogoBytes(png(0, 10))).toEqual({ error: TEAM_LOGO_TOO_BIG_ERROR });
  });

  it("refuses animation", () => {
    expect(inspectTeamLogoBytes(png(64, 64, [chunk("acTL", [0, 0, 0, 2, 0, 0, 0, 0])]))).toEqual({
      error: TEAM_LOGO_NOT_IMAGE_ERROR,
    });
    expect(inspectTeamLogoBytes(vp8x(64, 64, 0x02))).toEqual({
      error: TEAM_LOGO_NOT_IMAGE_ERROR,
    });
    // Alpha alone is a still picture.
    expect(inspectTeamLogoBytes(vp8x(64, 64, 0x10))).toMatchObject({ width: 64 });
  });

  it("refuses anything that isn't a PNG or WebP", () => {
    const text = new TextEncoder();
    for (const bytes of [
      new Uint8Array(),
      text.encode("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>"),
      text.encode("GIF89a\u0001\u0000\u0001\u0000"),
      Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, ...new Array(40).fill(0)]),
      text.encode("RIFF\u0010\u0000\u0000\u0000WAVEfmt "),
    ]) {
      expect(inspectTeamLogoBytes(bytes)).toEqual({ error: TEAM_LOGO_NOT_IMAGE_ERROR });
    }
  });

  it("refuses a cut-off or malformed file", () => {
    const whole = png(64, 64);
    expect(inspectTeamLogoBytes(whole.slice(0, 40))).toEqual({
      error: TEAM_LOGO_NOT_IMAGE_ERROR,
    });
    // A chunk length that runs past the end of the file.
    const lying = Uint8Array.from(whole);
    lying.set([0x7f, 0xff, 0xff, 0xff], 33);
    expect(inspectTeamLogoBytes(lying)).toEqual({ error: TEAM_LOGO_NOT_IMAGE_ERROR });
    // A RIFF size larger than the file.
    const short = vp8x(64, 64);
    expect(inspectTeamLogoBytes(short.slice(0, short.length - 2))).toEqual({
      error: TEAM_LOGO_NOT_IMAGE_ERROR,
    });
  });

  it("refuses a file over the upload limit", () => {
    const big = new Uint8Array(TEAM_LOGO_UPLOAD_MAX_BYTES + 1);
    big.set(png(64, 64));
    expect(inspectTeamLogoBytes(big)).toEqual({ error: TEAM_LOGO_TOO_BIG_ERROR });
  });
});

describe("uploaded logo addresses", () => {
  it("round-trips the served file name", () => {
    expect(teamLogoPath(HASH, "image/webp")).toBe(`/team-logos/${HASH}.webp`);
    expect(teamLogoPath(HASH, "image/png")).toBe(`/team-logos/${HASH}.png`);
    expect(parseTeamLogoFileName(`${HASH}.webp`)).toEqual({
      id: HASH,
      contentType: "image/webp",
    });
    expect(parseTeamLogoFileName(`${HASH}.png`)).toEqual({
      id: HASH,
      contentType: "image/png",
    });
  });

  it("names nothing else", () => {
    for (const name of [
      `${HASH}.svg`,
      `${HASH}.PNG`,
      `${HASH.toUpperCase()}.png`,
      `${HASH.slice(1)}.png`,
      `${HASH}.png.html`,
      `../${HASH}.png`,
      HASH,
      "",
    ]) {
      expect(parseTeamLogoFileName(name)).toBeNull();
    }
  });

  it("is a site image path a captain may save", () => {
    const url = teamLogoPath(HASH, "image/webp");
    expect(isUploadedTeamLogoPath(url)).toBe(true);
    expect(normalizeTeamLogoUrl(url)).toEqual({ logoUrl: url });
    expect(isCaptainLogoHost(url)).toBe(true);
    expect(isUploadedTeamLogoPath("/brand/ggd2l-logo.png")).toBe(false);
    expect(isUploadedTeamLogoPath(`https://evil.example/team-logos/${HASH}.png`)).toBe(false);
  });
});

describe("fitLogoSize", () => {
  it("shrinks the longest side to fit and keeps the shape", () => {
    expect(fitLogoSize(1024, 512, 256)).toEqual({ width: 256, height: 128 });
    expect(fitLogoSize(300, 4000, 256)).toEqual({ width: 19, height: 256 });
  });

  it("never enlarges a small picture", () => {
    expect(fitLogoSize(64, 48, 256)).toEqual({ width: 64, height: 48 });
  });

  it("draws a picture with no stated size as a square", () => {
    expect(fitLogoSize(0, 0, 256)).toEqual({ width: 256, height: 256 });
  });

  it("keeps at least one pixel either way", () => {
    expect(fitLogoSize(10000, 1, 256)).toEqual({ width: 256, height: 1 });
  });
});

describe("TEAM_LOGO_ENCODINGS", () => {
  it("only ever produces what the server accepts, no larger than it accepts", () => {
    for (const step of TEAM_LOGO_ENCODINGS) {
      expect(["image/png", "image/webp"]).toContain(step.type);
      expect(step.side).toBeLessThanOrEqual(TEAM_LOGO_MAX_SIDE);
    }
  });

  it("tries full-size PNG first, which link previews can draw", () => {
    expect(TEAM_LOGO_ENCODINGS[0]).toEqual({ type: "image/png", side: 256 });
  });

  it("ends on PNG, which every browser can write", () => {
    expect(TEAM_LOGO_ENCODINGS.at(-1)?.type).toBe("image/png");
  });
});
