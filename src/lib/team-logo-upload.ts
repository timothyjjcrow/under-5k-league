/**
 * Team logos uploaded through the site (docs/features/players-and-registration.md,
 * "Team identity"). Imgur, the one outside host captains could use, has
 * refused British visitors since 30 September 2025, so a UK captain couldn't
 * host a logo there and a UK visitor saw initials in place of every Imgur
 * crest. The team form now shrinks the chosen picture in the browser and
 * uploads it; the site keeps the bytes (TeamLogo) and serves them from its
 * own address, /team-logos/<sha-256>.<png|webp>.
 *
 * Client-safe: the form imports the limits and the encoding ladder, the
 * server the byte checks. Hashing and storage live in team-logo-service.ts.
 */

/**
 * The largest upload the server accepts. Server Action bodies are capped at
 * 64 KB for the whole app (next.config.ts), so the file stays well under it
 * with room for the multipart framing and the team id. The browser shrinks
 * the picture to fit (TEAM_LOGO_ENCODINGS) before it sends anything.
 */
export const TEAM_LOGO_UPLOAD_MAX_BYTES = 56 * 1024;

/**
 * The longest side the browser shrinks a logo to: twice the largest crest
 * the site draws (the match header's), so it stays sharp on a phone.
 */
export const TEAM_LOGO_SIDE = 256;

/**
 * The longest side the server accepts. A small file can still declare a huge
 * canvas (a "decompression bomb") that every visitor's browser would have to
 * allocate, so the stated size is checked, not just the byte count.
 */
export const TEAM_LOGO_MAX_SIDE = 512;

/** New uploads one person (not an admin) may store in a day. */
export const TEAM_LOGO_DAILY_UPLOADS = 20;

export const TEAM_LOGO_TOO_BIG_ERROR =
  "That image is still too large after shrinking. Try a simpler version of the logo.";

export const TEAM_LOGO_NOT_IMAGE_ERROR =
  "That file isn't an image the site can use. Pick a PNG, JPEG, WebP or GIF.";

export const TEAM_LOGO_DAILY_LIMIT_ERROR = `You've uploaded ${TEAM_LOGO_DAILY_UPLOADS} logos today. Try again tomorrow, or ask an admin.`;

export type TeamLogoContentType = "image/png" | "image/webp";

/** What the upload action answers the form with. */
export type TeamLogoUploadResult = { logoUrl: string } | { error: string };

/**
 * The encodings the browser tries, in order, until one fits under
 * TEAM_LOGO_UPLOAD_MAX_BYTES. PNG first: link previews can only draw PNG or
 * JPEG, and most logos are flat art that fits. WebP keeps transparency in far
 * fewer bytes for a detailed one; a browser that can't write WebP
 * (canvas.toBlob quietly hands back a PNG) falls through to smaller PNGs.
 */
export const TEAM_LOGO_ENCODINGS: readonly {
  type: TeamLogoContentType;
  quality?: number;
  side: number;
}[] = [
  { type: "image/png", side: TEAM_LOGO_SIDE },
  { type: "image/webp", quality: 0.92, side: TEAM_LOGO_SIDE },
  { type: "image/webp", quality: 0.8, side: TEAM_LOGO_SIDE },
  { type: "image/webp", quality: 0.65, side: TEAM_LOGO_SIDE },
  { type: "image/png", side: 192 },
  { type: "image/png", side: 128 },
];

/** A picture's size scaled to fit a square of `side`, never enlarged. */
export function fitLogoSize(
  width: number,
  height: number,
  side: number,
): { width: number; height: number } {
  // An SVG with no stated size reports 0×0; draw it as a square.
  if (!(width > 0) || !(height > 0)) return { width: side, height: side };
  const scale = Math.min(1, side / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

const EXTENSION: Record<TeamLogoContentType, "png" | "webp"> = {
  "image/png": "png",
  "image/webp": "webp",
};

/** The address an uploaded logo is served at. */
export function teamLogoPath(id: string, contentType: TeamLogoContentType): string {
  return `/team-logos/${id}.${EXTENSION[contentType]}`;
}

const TEAM_LOGO_FILE = /^([0-9a-f]{64})\.(png|webp)$/;

/** The id and type a /team-logos/<file> request names, or null. */
export function parseTeamLogoFileName(
  file: string,
): { id: string; contentType: TeamLogoContentType } | null {
  const match = TEAM_LOGO_FILE.exec(file);
  if (!match) return null;
  return {
    id: match[1],
    contentType: match[2] === "png" ? "image/png" : "image/webp",
  };
}

/** Whether a logo address is one of the site's uploaded logos. */
export function isUploadedTeamLogoPath(url: string): boolean {
  return (
    url.startsWith("/team-logos/") &&
    parseTeamLogoFileName(url.slice("/team-logos/".length)) !== null
  );
}

export type InspectedTeamLogo = {
  contentType: TeamLogoContentType;
  width: number;
  height: number;
};

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function ascii(bytes: Uint8Array, at: number, length: number): string {
  let out = "";
  for (let i = at; i < at + length && i < bytes.length; i += 1) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

function u32be(bytes: Uint8Array, at: number): number {
  return (
    ((bytes[at] << 24) >>> 0) +
    (bytes[at + 1] << 16) +
    (bytes[at + 2] << 8) +
    bytes[at + 3]
  );
}

function u24le(bytes: Uint8Array, at: number): number {
  return bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16);
}

function u32le(bytes: Uint8Array, at: number): number {
  return (u24le(bytes, at) + bytes[at + 3] * 0x1000000) >>> 0;
}

/** A still PNG's size, or null. Refuses animation (an acTL chunk). */
function inspectPng(bytes: Uint8Array): { width: number; height: number } | null {
  // Signature, then IHDR: length 13, type, width, height.
  if (bytes.length < 33) return null;
  if (u32be(bytes, 8) !== 13 || ascii(bytes, 12, 4) !== "IHDR") return null;
  const width = u32be(bytes, 16);
  const height = u32be(bytes, 20);
  // Walk the chunks up to the image data; an animated PNG announces itself
  // (acTL) before its first frame.
  let at = 8;
  for (;;) {
    if (at + 12 > bytes.length) return null;
    const next = at + 12 + u32be(bytes, at);
    if (next > bytes.length) return null;
    const type = ascii(bytes, at + 4, 4);
    if (type === "acTL" || type === "IEND") return null;
    if (type === "IDAT") return { width, height };
    at = next;
  }
}

/** A still WebP's size, or null. Refuses animation (VP8X's flag). */
function inspectWebp(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 30) return null;
  if (ascii(bytes, 0, 4) !== "RIFF" || ascii(bytes, 8, 4) !== "WEBP") return null;
  if (u32le(bytes, 4) + 8 > bytes.length) return null;
  const chunk = ascii(bytes, 12, 4);
  if (chunk === "VP8X") {
    // Flags, three reserved bytes, then the canvas size less one (24 bits each).
    if (bytes[20] & 0x02) return null;
    return { width: u24le(bytes, 24) + 1, height: u24le(bytes, 27) + 1 };
  }
  if (chunk === "VP8 ") {
    // A frame tag, the start code 9D 01 2A, then 14-bit width and height.
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null;
    return {
      width: (bytes[26] | (bytes[27] << 8)) & 0x3fff,
      height: (bytes[28] | (bytes[29] << 8)) & 0x3fff,
    };
  }
  if (chunk === "VP8L") {
    // The signature 0x2F, then 14-bit width and height, each less one.
    if (bytes[20] !== 0x2f) return null;
    const bits = u32le(bytes, 21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  return null;
}

/**
 * Check an uploaded logo's bytes before they are stored: a still PNG or WebP
 * no larger than TEAM_LOGO_MAX_SIDE either way. The browser always sends one
 * of these (it redraws whatever the captain picked), so anything else is a
 * hand-made request.
 */
export function inspectTeamLogoBytes(
  bytes: Uint8Array,
): InspectedTeamLogo | { error: string } {
  if (bytes.length === 0) return { error: TEAM_LOGO_NOT_IMAGE_ERROR };
  if (bytes.length > TEAM_LOGO_UPLOAD_MAX_BYTES) {
    return { error: TEAM_LOGO_TOO_BIG_ERROR };
  }
  const isPng = PNG_SIGNATURE.every((byte, i) => bytes[i] === byte);
  const size = isPng ? inspectPng(bytes) : inspectWebp(bytes);
  if (!size) return { error: TEAM_LOGO_NOT_IMAGE_ERROR };
  if (
    size.width < 1 ||
    size.height < 1 ||
    size.width > TEAM_LOGO_MAX_SIDE ||
    size.height > TEAM_LOGO_MAX_SIDE
  ) {
    return { error: TEAM_LOGO_TOO_BIG_ERROR };
  }
  return { contentType: isPng ? "image/png" : "image/webp", ...size };
}

/** The headers an uploaded logo is served with. */
export const TEAM_LOGO_HEADERS = {
  // The address is the picture's hash, so it can be kept for good: the
  // Cloudflare edge answers repeat requests, not the box.
  "cache-control": "public, max-age=31536000, immutable",
  "x-content-type-options": "nosniff",
  // Opened on its own, the file is an inert picture, never a document.
  "content-security-policy": "default-src 'none'; sandbox",
} as const;

export const TEAM_LOGO_MISSING_HEADERS = {
  "cache-control": "no-store",
  "content-type": "text/plain",
} as const;
