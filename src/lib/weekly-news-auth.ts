import { createPublicKey, verify } from "node:crypto";

const CLOCK_SKEW_MS = 90_000;

// Only the public half of this league's newsletter key lives on the site.
// The route bounds and parses the JSON before passing the whole object here.
export function validWeeklyNewsSignature(
  authorization: string | null,
  payload: Record<string, unknown>,
  region: string,
  nowMs: number,
): boolean {
  const issuedAt = payload?.issuedAt;
  if (
    (region !== "us" && region !== "eu") ||
    payload?.region !== region ||
    typeof issuedAt !== "number" ||
    !Number.isSafeInteger(issuedAt) ||
    !Number.isSafeInteger(nowMs) ||
    Math.abs(nowMs - issuedAt) > CLOCK_SKEW_MS
  ) return false;

  // 64 signature bytes become 86 unpadded base64url characters.
  const encoded = /^WeeklyNews ([A-Za-z0-9_-]{86})$/.exec(authorization ?? "")?.[1];
  const spki = process.env.WEEKLY_NEWS_PUBLIC_KEY;
  if (!encoded || !spki || spki.length !== 60) return false;
  try {
    const signature = Buffer.from(encoded, "base64url");
    const key = createPublicKey({
      key: Buffer.from(spki, "base64"), format: "der", type: "spki",
    });
    // Node's base64 and DER decoders accept noncanonical input. Require
    // the exact encodings the provisioner and CLI use.
    return key.asymmetricKeyType === "ed25519" &&
      key.export({ format: "der", type: "spki" }).toString("base64") === spki &&
      signature.toString("base64url") === encoded &&
      verify(null, Buffer.from(JSON.stringify(payload), "utf8"), key, signature);
  } catch {
    return false;
  }
}
