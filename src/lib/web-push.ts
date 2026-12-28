// Web Push: one encrypted message to one phone's browser, through the push
// service that browser chose (Google's, Apple's, Mozilla's or Microsoft's).
//
//   - RFC 8291 encrypts the message to the phone's own key, so the push
//     service carries it without being able to read it.
//   - RFC 8292 (VAPID) signs each request with the league's key, which the
//     phone was given when it signed up.
//
// The league's private key is a credential under the webhook-URL rule:
// server-only, never rendered, logged or returned. So is a phone's endpoint:
// whoever holds it and the key can send to that phone.

import { createCipheriv, createECDH, hkdfSync, randomBytes } from "node:crypto";
import { importJWK, SignJWT, type JWK } from "jose";

export type PushKeys = {
  /** The uncompressed P-256 point, base64url: what the browser is given. */
  publicKey: string;
  privateJwk: JWK;
};

export type PushTarget = { endpoint: string; p256dh: string; auth: string };

/** "gone": the phone turned alerts off or removed the app; forget it. */
export type PushOutcome = "sent" | "gone" | "failed";

const b64 = (value: Uint8Array) => Buffer.from(value).toString("base64url");
const bytes = (value: string) => Buffer.from(value, "base64url");

export function generatePushKeys(): PushKeys {
  const ecdh = createECDH("prime256v1");
  const point = ecdh.generateKeys();
  // A private key with a leading zero byte comes back short; JWK wants 32.
  const d = Buffer.alloc(32);
  const secret = ecdh.getPrivateKey();
  secret.copy(d, 32 - secret.length);
  return {
    publicKey: b64(point),
    privateJwk: {
      kty: "EC", crv: "P-256", d: b64(d),
      x: b64(point.subarray(1, 33)), y: b64(point.subarray(33, 65)),
    },
  };
}

// Browsers name their push service in the subscription, which the client
// sends us, and we then POST to it. Only the real services are accepted, so
// a made-up "phone" can't point this server at anything else.
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^(?:[a-z0-9-]+\.)*push\.services\.mozilla\.com$/,
  /^(?:[a-z0-9-]+\.)*push\.apple\.com$/,
  /^(?:[a-z0-9-]+\.)*notify\.windows\.com$/,
];

export function pushTarget(input: unknown): PushTarget | null {
  if (!input || typeof input !== "object") return null;
  const { endpoint, p256dh, auth } = input as Record<string, unknown>;
  if (typeof endpoint !== "string" || endpoint.length > 1_000 ||
      typeof p256dh !== "string" || typeof auth !== "string") return null;
  let url: URL;
  try { url = new URL(endpoint); } catch { return null; }
  if (url.protocol !== "https:" || url.port || url.username || url.password ||
      !PUSH_HOSTS.some((host) => host.test(url.hostname))) return null;
  if (!/^[\w-]{87}$/.test(p256dh) || !/^[\w-]{22}$/.test(auth)) return null;
  // The point must be on the curve, or every later send would throw.
  try {
    const probe = createECDH("prime256v1");
    probe.generateKeys();
    probe.computeSecret(bytes(p256dh));
  } catch { return null; }
  return { endpoint, p256dh, auth };
}

/** RFC 8291's aes128gcm body. The seams exist for the RFC's own example. */
export function encryptPush(
  target: Pick<PushTarget, "p256dh" | "auth">,
  message: string,
  seams: { salt?: Buffer; privateKey?: Buffer } = {},
): Buffer {
  const phone = bytes(target.p256dh);
  const ecdh = createECDH("prime256v1");
  if (seams.privateKey) ecdh.setPrivateKey(seams.privateKey);
  else ecdh.generateKeys();
  const ours = ecdh.getPublicKey();
  const salt = seams.salt ?? randomBytes(16);
  const expand = (key: Uint8Array, from: Uint8Array, info: Buffer, length: number) =>
    Buffer.from(hkdfSync("sha256", key, from, info, length));
  const key = expand(
    ecdh.computeSecret(phone), bytes(target.auth),
    Buffer.concat([Buffer.from("WebPush: info\0"), phone, ours]), 32,
  );
  const cipher = createCipheriv(
    "aes-128-gcm",
    expand(key, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16),
    expand(key, salt, Buffer.from("Content-Encoding: nonce\0"), 12),
  );
  const size = Buffer.alloc(5);
  size.writeUInt32BE(4096);
  size[4] = ours.length;
  return Buffer.concat([
    salt, size, ours,
    cipher.update(message, "utf8"), cipher.update(Buffer.from([2])), cipher.final(),
    cipher.getAuthTag(),
  ]);
}

async function authorization(keys: PushKeys, endpoint: string, contact: string) {
  const token = await new SignJWT({})
    .setProtectedHeader({ typ: "JWT", alg: "ES256" })
    .setAudience(new URL(endpoint).origin)
    .setSubject(contact)
    .setExpirationTime("12h")
    .sign(await importJWK(keys.privateJwk, "ES256"));
  return `vapid t=${token}, k=${keys.publicKey}`;
}

export async function sendPush(
  keys: PushKeys,
  target: PushTarget,
  message: string,
  options: {
    /** The site's own address, which the push service can write to. */
    contact: string;
    /** How long the service may hold it for a phone that is off. */
    ttlSeconds: number;
    urgent?: boolean;
    signal?: AbortSignal;
  },
): Promise<PushOutcome> {
  try {
    const limit = AbortSignal.timeout(5_000);
    const response = await fetch(target.endpoint, {
      method: "POST",
      redirect: "error",
      headers: {
        Authorization: await authorization(keys, target.endpoint, options.contact),
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: String(Math.max(0, Math.round(options.ttlSeconds))),
        Urgency: options.urgent ? "high" : "normal",
      },
      body: new Uint8Array(encryptPush(target, message)),
      signal: options.signal ? AbortSignal.any([options.signal, limit]) : limit,
    });
    if (response.ok) return "sent";
    // 404 and 410 are the services' two ways to say it no longer exists.
    return response.status === 404 || response.status === 410 ? "gone" : "failed";
  } catch {
    // Never the error itself: it can carry the endpoint.
    return "failed";
  }
}
