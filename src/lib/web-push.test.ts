import { createDecipheriv, createECDH, hkdfSync } from "node:crypto";
import { decodeProtectedHeader, importJWK, jwtVerify } from "jose";
import { afterEach, describe, expect, it, vi } from "vitest";
import { encryptPush, generatePushKeys, pushTarget, sendPush } from "./web-push";

const b = (value: string) => Buffer.from(value, "base64url");

/** What a phone does with the body it receives. */
function decrypt(body: Buffer, phone: ReturnType<typeof createECDH>, auth: Buffer) {
  const salt = body.subarray(0, 16);
  const theirs = body.subarray(21, 21 + body[20]);
  const sealed = body.subarray(21 + body[20]);
  const hkdf = (k: Uint8Array, s: Uint8Array, info: Buffer, n: number) => Buffer.from(hkdfSync("sha256", k, s, info, n));
  const key = hkdf(phone.computeSecret(theirs), auth,
    Buffer.concat([Buffer.from("WebPush: info\0"), phone.getPublicKey(), theirs]), 32);
  const open = createDecipheriv("aes-128-gcm",
    hkdf(key, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16),
    hkdf(key, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  open.setAuthTag(sealed.subarray(-16));
  const plain = Buffer.concat([open.update(sealed.subarray(0, -16)), open.final()]);
  expect(plain.at(-1)).toBe(2);
  return plain.subarray(0, -1).toString("utf8");
}

function phone() {
  const ecdh = createECDH("prime256v1");
  const point = ecdh.generateKeys();
  const auth = Buffer.alloc(16, 7);
  return { ecdh, auth, target: {
    endpoint: "https://fcm.googleapis.com/fcm/send/abc",
    p256dh: point.toString("base64url"), auth: auth.toString("base64url"),
  } };
}

afterEach(() => vi.unstubAllGlobals());

describe("encryptPush", () => {
  it("matches RFC 8291's worked example byte for byte", () => {
    const body = encryptPush({
      p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
      auth: "BTBZMqHH6r4Tts7J_aSIgg",
    }, "When I grow up, I want to be a watermelon", {
      salt: b("DGv6ra1nlYgDCS1FRnbzlw"),
      privateKey: b("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"),
    });
    expect(body.toString("base64url")).toBe(
      "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
    );
  });
  it("is readable by the phone it was meant for", () => {
    const { ecdh, auth, target } = phone();
    expect(decrypt(encryptPush(target, "Match found — ’accept’"), ecdh, auth)).toBe("Match found — ’accept’");
  });
});

describe("pushTarget", () => {
  const { target } = phone();
  it("accepts the four push services", () => {
    for (const endpoint of [
      "https://fcm.googleapis.com/fcm/send/abc:def",
      "https://updates.push.services.mozilla.com/wpush/v2/abc",
      "https://web.push.apple.com/QAbc",
      "https://wns2-by3p.notify.windows.com/w/?token=abc",
    ]) expect(pushTarget({ ...target, endpoint }), endpoint).toEqual({ ...target, endpoint });
  });
  it("refuses any other address, so a sign-up can't aim the server elsewhere", () => {
    for (const endpoint of [
      "http://fcm.googleapis.com/x", "https://127.0.0.1/x", "https://localhost:8090/x",
      "https://fcm.googleapis.com.evil.example/x", "https://fcm.googleapis.com:8443/x",
      "https://a@fcm.googleapis.com/x", "https://evilpush.apple.com.example/x", "https://xpush.apple.com/x", "nope",
    ]) expect(pushTarget({ ...target, endpoint }), endpoint).toBeNull();
  });
  it("refuses keys that couldn't be encrypted to", () => {
    expect(pushTarget({ ...target, p256dh: Buffer.alloc(65, 4).toString("base64url") })).toBeNull();
    expect(pushTarget({ ...target, auth: "short" })).toBeNull();
    expect(pushTarget(null)).toBeNull();
  });
});

describe("sendPush", () => {
  const options = { contact: "https://league.example", ttlSeconds: 45, urgent: true };
  it("signs for the push service and sends a body only the phone can read", async () => {
    const keys = generatePushKeys();
    const { ecdh, auth, target } = phone();
    const fetcher = vi.fn(async (...args: [string, RequestInit]) => (void args, new Response(null, { status: 201 })));
    vi.stubGlobal("fetch", fetcher);
    expect(await sendPush(keys, target, "hello", options)).toBe("sent");
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe(target.endpoint);
    expect(init.redirect).toBe("error");
    const headers = init.headers as Record<string, string>;
    expect(headers).toMatchObject({ TTL: "45", Urgency: "high", "Content-Encoding": "aes128gcm" });
    const [, token, key] = /^vapid t=(.+), k=(.+)$/.exec(headers.Authorization)!;
    expect(key).toBe(keys.publicKey);
    expect(decodeProtectedHeader(token).alg).toBe("ES256");
    const point = b(key);
    const verifier = await importJWK({ kty: "EC", crv: "P-256",
      x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url") }, "ES256");
    const { payload } = await jwtVerify(token, verifier, { audience: "https://fcm.googleapis.com" });
    expect(payload.sub).toBe("https://league.example");
    expect(decrypt(Buffer.from(init.body as Uint8Array), ecdh, auth)).toBe("hello");
  });
  it("tells a phone that is gone from a service that is having trouble", async () => {
    const { target } = phone();
    const keys = generatePushKeys();
    for (const [status, outcome] of [[404, "gone"], [410, "gone"], [429, "failed"], [500, "failed"], [403, "failed"]] as const) {
      vi.stubGlobal("fetch", async () => new Response(null, { status }));
      expect(await sendPush(keys, target, "x", options), String(status)).toBe(outcome);
    }
    vi.stubGlobal("fetch", async () => { throw new Error(target.endpoint); });
    expect(await sendPush(keys, target, "x", options)).toBe("failed");
  });
});
