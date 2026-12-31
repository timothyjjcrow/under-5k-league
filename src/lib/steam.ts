// Steam sign-in uses OpenID 2.0 (NOT OAuth2). The flow:
//   1. Redirect the user to Steam with an openid checkid_setup request.
//   2. Steam redirects back to our return_to URL with a signed assertion.
//   3. We verify the assertion by POSTing it back to Steam (check_authentication).
//   4. The user's SteamID64 is the trailing number of openid.claimed_id.
//   5. Optionally enrich name/avatar via the Steam Web API (needs STEAM_API_KEY).

const STEAM_OPENID = "https://steamcommunity.com/openid/login";

/**
 * Fallback identity for a player whose Steam data is missing. The create-path
 * fallback (users.ts) must match what a later successful fetch would replace,
 * so every site builds these strings here.
 */
export function placeholderPersona(steamId: string): string {
  return `Player ${steamId.slice(-5)}`;
}

// Letters, digits, punctuation and symbols a font can draw. Private-use,
// format and unassigned characters show as an empty box or nothing, and the
// two excluded here are drawn blank (the Hangul filler and the empty Braille cell).
const READABLE = /(?![\u115f\u1160\u3164\uffa0\u2800])[\p{L}\p{N}\p{P}\p{S}]/u;

/** A Steam name people can read and click, else the placeholder. */
export function readablePersona(name: unknown, steamId: string): string {
  return typeof name === "string" && READABLE.test(name) ? name : placeholderPersona(steamId);
}

export function steamProfileUrl(steamId: string): string {
  return `https://steamcommunity.com/profiles/${steamId}`;
}

export function buildSteamLoginUrl(returnTo: string, realm: string): string {
  const params = new URLSearchParams({
    "openid.ns": "http://specs.openid.net/auth/2.0",
    "openid.mode": "checkid_setup",
    "openid.return_to": returnTo,
    "openid.realm": realm,
    "openid.identity": "http://specs.openid.net/auth/2.0/identifier_select",
    "openid.claimed_id": "http://specs.openid.net/auth/2.0/identifier_select",
  });
  return `${STEAM_OPENID}?${params.toString()}`;
}

/**
 * Same origin + path (ignoring a trailing slash). When the expected callback
 * carries query parameters (the Steam browser-binding state), they must match
 * exactly; callers without expected query parameters retain the old behavior
 * of ignoring Steam's incidental query string.
 */
export function steamReturnToMatches(
  actual: string | null,
  expected: string,
): boolean {
  if (!actual) return false;
  try {
    const a = new URL(actual);
    const b = new URL(expected);
    const sameEndpoint =
      a.origin === b.origin &&
      a.pathname.replace(/\/$/, "") === b.pathname.replace(/\/$/, "");
    if (!sameEndpoint) return false;
    const expectedParams = [...b.searchParams.entries()];
    if (expectedParams.length === 0) return true;
    const actualParams = [...a.searchParams.entries()];
    return (
      actualParams.length === expectedParams.length &&
      expectedParams.every(
        ([key, value]) => a.searchParams.getAll(key).length === 1 && a.searchParams.get(key) === value,
      )
    );
  } catch {
    return false;
  }
}

/**
 * Verify the OpenID callback with Steam. Returns the SteamID64 or null.
 * `expectedReturnTo` pins the (Steam-signed) `openid.return_to` to OUR callback
 * so a valid assertion issued for a different relying party can't be replayed
 * here to log in as that assertion's SteamID.
 */
export async function verifySteamCallback(
  query: URLSearchParams,
  expectedReturnTo: string,
): Promise<string | null> {
  const openIdEntries = [...query.entries()].filter(([key]) =>
    key.startsWith("openid."),
  );
  if (
    openIdEntries.length === 0 ||
    openIdEntries.length > 32 ||
    openIdEntries.some(
      ([key, value]) => key.length > 128 || value.length > 4096,
    ) ||
    openIdEntries.reduce(
      (total, [key, value]) => total + key.length + value.length,
      0,
    ) > 12_288
  ) {
    return null;
  }

  // URLSearchParams#get reads the first duplicate while set() keeps the last.
  // Never let the identity returned to our app differ from the assertion sent
  // to Steam for verification: every OpenID key must have one canonical value.
  const openIdKeys = openIdEntries.map(([key]) => key);
  if (new Set(openIdKeys).size !== openIdKeys.length) return null;

  const claimedId = query.get("openid.claimed_id") ?? "";
  const identity = query.get("openid.identity") ?? "";
  const idMatch = claimedId.match(
    /^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/,
  );
  if (!idMatch) return null;
  if (identity !== claimedId) return null;
  if (query.get("openid.ns") !== "http://specs.openid.net/auth/2.0") {
    return null;
  }
  if (query.get("openid.mode") !== "id_res") return null;
  if (query.get("openid.op_endpoint") !== STEAM_OPENID) return null;

  const signed = new Set(
    (query.get("openid.signed") ?? "")
      .split(",")
      .map((field) => field.trim())
      .filter(Boolean),
  );
  for (const field of [
    "op_endpoint",
    "claimed_id",
    "identity",
    "return_to",
    "response_nonce",
    "assoc_handle",
  ]) {
    if (!signed.has(field) || !query.get(`openid.${field}`)) return null;
  }
  if (!query.get("openid.sig")) return null;

  if (!steamReturnToMatches(query.get("openid.return_to"), expectedReturnTo)) {
    return null;
  }

  const params = new URLSearchParams();
  for (const [key, value] of query.entries()) {
    if (key.startsWith("openid.")) params.set(key, value);
  }
  params.set("openid.mode", "check_authentication");

  // Bounded like every OpenDota call: Steam is regularly slow, and an
  // unbounded POST here hangs the callback until the serverless function is
  // killed — which also burns the one-shot OpenID assertion, so the player
  // can't simply retry.
  let text: string;
  try {
    const res = await fetch(STEAM_OPENID, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params.toString(),
      signal: AbortSignal.timeout(STEAM_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    text = await res.text();
  } catch {
    return null; // unreachable/slow Steam — the caller sends them back to /login
  }
  if (!/^is_valid\s*:\s*true\s*$/im.test(text)) return null;

  return idMatch[1];
}

/** Every outbound Steam call is bounded — Steam is frequently slow. */
const STEAM_TIMEOUT_MS = 8_000;

export type SteamProfile = {
  name: string;
  avatar: string | null;
  profileUrl: string | null;
};

/**
 * Enrich a SteamID with persona name/avatar.
 *
 * Returns NULL when Steam couldn't be reached (no key, timeout, bad response)
 * — the same never-overwrite-on-failure rule the bulk version documents and
 * that rank sync follows. It used to return a `Player NNNNN` placeholder, and
 * the login path wrote that straight over the user's real name and avatar: one
 * rotated STEAM_API_KEY renamed every player who signed in that night, with no
 * way back except each of them hitting "Refresh my Steam & Dota info".
 */
export async function fetchSteamProfile(
  steamId: string,
): Promise<SteamProfile | null> {
  const key = process.env.STEAM_API_KEY;
  if (!key) return null;
  try {
    const res = await fetch(
      `https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/?key=${key}&steamids=${steamId}`,
      { cache: "no-store", signal: AbortSignal.timeout(STEAM_TIMEOUT_MS) },
    );
    if (!res.ok) return null;
    const data = await res.json();
    const p = data?.response?.players?.[0];
    if (!p) return null;
    return {
      name: readablePersona(p.personaname, steamId),
      avatar: p.avatarfull || null,
      profileUrl: p.profileurl || steamProfileUrl(steamId),
    };
  } catch {
    return null;
  }
}

/**
 * Batch-fetch real Steam profiles (name/avatar/url) for many SteamIDs at once
 * (GetPlayerSummaries takes up to 100 per call). Only real, resolved profiles
 * are included in the returned map — unknown/fake ids are omitted so callers
 * never overwrite good data with a placeholder.
 */
export async function fetchSteamProfiles(
  steamIds: string[],
): Promise<Map<string, SteamProfile>> {
  const key = process.env.STEAM_API_KEY;
  const out = new Map<string, SteamProfile>();
  if (!key || steamIds.length === 0) return out;

  for (let i = 0; i < steamIds.length; i += 100) {
    const batch = steamIds.slice(i, i + 100);
    try {
      const res = await fetch(
        `https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/?key=${key}&steamids=${batch.join(",")}`,
        { cache: "no-store", signal: AbortSignal.timeout(10000) },
      );
      if (!res.ok) continue;
      const data = await res.json();
      for (const p of data?.response?.players ?? []) {
        out.set(String(p.steamid), {
          name: readablePersona(p.personaname, String(p.steamid)),
          avatar: p.avatarfull || null,
          profileUrl: p.profileurl || null,
        });
      }
    } catch {
      /* skip this batch on error */
    }
  }
  return out;
}
