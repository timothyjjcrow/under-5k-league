import { createPrivateKey, createPublicKey, sign } from "node:crypto";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { validWeeklyNewsSignature } from "./weekly-news-auth";
import { runWeeklyNews } from "../../scripts/weekly-news.mjs";

// No generated or provisioned signing keys. Use a synthetic all-zero Ed25519
// test seed in memory, and mock the CLI's file reads and HTTP transport.
function fixtureKey(byte = 0) {
  return createPrivateKey({
    key: Buffer.concat([
      Buffer.from("302e020100300506032b657004220420", "hex"),
      Buffer.alloc(32, byte),
    ]),
    type: "pkcs8", format: "der",
  });
}
const key = fixtureKey();
const spki = createPublicKey(key).export({ format: "der", type: "spki" }).toString("base64");
const now = 1_810_000_000_000;
const article = {
  edition: "weekly-REGULAR-1-season", revision: "abc", title: "Timber’s night",
  body: "The race is on.\n\n## Game two\nA split.", sources: ["game-1"],
};
const payload = { region: "eu", issuedAt: now, action: "publish", article };

function header(data: unknown = payload, signingKey = key) {
  const bytes = Buffer.from(JSON.stringify(data), "utf8");
  return "WeeklyNews " + sign(null, bytes, signingKey).toString("base64url");
}

beforeEach(() => vi.stubEnv("WEEKLY_NEWS_PUBLIC_KEY", spki));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("weekly news authorization", () => {
  it("accepts the signed object within 90 seconds on either side of the server clock", () => {
    for (const offset of [-90_001, -90_000, 0, 90_000, 90_001]) {
      expect(validWeeklyNewsSignature(header(), payload, "eu", now + offset))
        .toBe(Math.abs(offset) <= 90_000);
    }
  });

  it("binds the region, operation, timestamp, and entire article to this league's public key", () => {
    expect(validWeeklyNewsSignature(header(), payload, "us", now)).toBe(false);
    expect(validWeeklyNewsSignature(header(payload, fixtureKey(1)), payload, "eu", now)).toBe(false);
    for (const change of [
      { action: "report" }, { issuedAt: now + 1 },
      { article: { ...article, body: "Changed" } },
      { article: { ...article, sources: ["game-2"] } },
    ]) {
      expect(validWeeklyNewsSignature(header(), { ...payload, ...change }, "eu", now)).toBe(false);
    }
    const invalid = { ...payload, region: "test" };
    expect(validWeeklyNewsSignature(header(invalid), invalid, "test", now)).toBe(false);
  });

  it("rejects invalid timestamps and malformed or noncanonical signatures", () => {
    for (const issuedAt of [null, undefined, String(now), now + 0.5]) {
      const signed = { ...payload, issuedAt };
      expect(validWeeklyNewsSignature(header(signed), signed, "eu", now)).toBe(false);
    }
    expect(validWeeklyNewsSignature(header(), payload, "eu", NaN)).toBe(false);
    const valid = header();
    for (const value of [
      null, "", valid.replace("WeeklyNews", "Bearer"), valid + "=", valid + "\n",
      valid.slice(0, -1), valid.slice(0, -1) + "_", "WeeklyNews " + "*".repeat(86),
    ]) expect(validWeeklyNewsSignature(value, payload, "eu", now)).toBe(false);
  });

  it("fails closed on missing or invalid key configuration", () => {
    for (const config of [undefined, "", "A".repeat(60), spki + " ", spki.replace(/=$/, "!")]) {
      vi.stubEnv("WEEKLY_NEWS_PUBLIC_KEY", config);
      expect(validWeeklyNewsSignature(header(), payload, "eu", now)).toBe(false);
    }
  });
});

const files = vi.hoisted(() => ({
  openSync: vi.fn(), readFileSync: vi.fn(), fstatSync: vi.fn(), closeSync: vi.fn(),
}));
vi.mock("node:fs", async (original) => ({
  ...await original<typeof import("node:fs")>(), ...files,
}));
vi.mock("node:os", () => ({ homedir: () => "/fixture" }));

describe("weekly news writer CLI", () => {
  const fetchStub = vi.fn();
  beforeEach(() => {
    vi.spyOn(Date, "now").mockReturnValue(now);
    vi.stubGlobal("fetch", fetchStub.mockReset().mockResolvedValue(Response.json({ ok: true })));
    files.openSync.mockReset().mockReturnValue(17);
    files.readFileSync.mockReset().mockReturnValue(key.export({ type: "pkcs8", format: "pem" }));
    files.fstatSync.mockReset().mockReturnValue({
      mode: 0o100600, uid: process.getuid!(), size: 120, isFile: () => true,
    });
  });

  it.each(["check", "report", "publish", "deliver"])("signs %s for the fixed regional URL", async (action) => {
    const region = action === "report" ? "us" : "eu";
    const input = Readable.from([JSON.stringify(article)]);
    expect(await runWeeklyNews([region, action], input)).toEqual({ ok: true });
    expect(files.openSync).toHaveBeenCalledWith(
      `/fixture/ggd2l-secrets/weekly-news-${region}.pem`, expect.any(Number),
    );
    expect(fetchStub).toHaveBeenCalledTimes(1);
    const [url, request] = fetchStub.mock.calls[0];
    expect(url).toBe(`https://${region}.ggd2l.com/api/weekly-news`);
    expect(request).toMatchObject({ method: "POST", redirect: "error" });
    const data = JSON.parse(request.body);
    expect(data).toEqual({ region, action, issuedAt: now, ...(action === "publish" && { article }) });
    expect(validWeeklyNewsSignature(request.headers.authorization, data, region, now)).toBe(true);
  });

  it("rejects unknown commands and malformed or extra input before reading a key", async () => {
    for (const args of [["xx", "check"], ["us", "status"], ["eu", "publish", "secret"]]) {
      expect(await runWeeklyNews(args)).toMatchObject({ error: "USAGE" });
    }
    for (const text of [
      "private data", "{}{}", "a".repeat(65_537),
      JSON.stringify({ ...article, extra: "secret" }), JSON.stringify({ ...article, sources: [1] }),
    ]) {
      expect(await runWeeklyNews(["us", "publish"], Readable.from([text])))
        .toEqual({ ok: false, error: "INVALID_ARTICLE" });
    }
    expect(files.openSync).not.toHaveBeenCalled();
    expect(fetchStub).not.toHaveBeenCalled();
  });

  it("refuses an exposed key and never echoes failures from the transport", async () => {
    files.fstatSync.mockReturnValueOnce({ ...files.fstatSync(), mode: 0o100644 });
    expect(await runWeeklyNews(["eu", "check"])).toEqual({ ok: false, error: "SIGNING_KEY_UNAVAILABLE" });
    expect(files.readFileSync).not.toHaveBeenCalled();
    expect(fetchStub).not.toHaveBeenCalled();
    fetchStub.mockRejectedValueOnce(new Error("private data"));
    expect(await runWeeklyNews(["eu", "check"])).toEqual({ ok: false, error: "REQUEST_FAILED" });
    fetchStub.mockResolvedValueOnce(new Response("private data", { status: 403 }));
    expect(await runWeeklyNews(["eu", "check"])).toEqual({ ok: false, error: "HTTP_ERROR", status: 403 });
  });
});
