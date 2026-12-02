import { SEASON_STATUS } from "./constants";
import { normalizeTeamLogoUrl } from "./team-logo";

/** Team names are headings, standings rows and Discord lines: one short line. */
export const TEAM_NAME_MAX_LENGTH = 60;

/**
 * Characters that draw nothing: format characters (zero-width spaces, bidi
 * overrides, soft hyphens, the byte-order mark) plus the blank "letters" and
 * "symbols" that other categories miss (Hangul fillers, the blank braille
 * cell, the combining grapheme joiner, Khmer inherent vowels). The zero-width
 * joiner is kept in a stored name because emoji sequences use it; the key
 * below drops it too.
 */
const INVISIBLE = /(?!\u200D)[\p{Cf}\u034F\u115F\u1160\u17B4\u17B5\u2800\u3164\uFFA0]/gu;
const INVISIBLE_IN_KEY = /[\p{Cf}\u034F\u115F\u1160\u17B4\u17B5\u2800\u3164\uFFA0\uFE00-\uFE0F]/gu;
/** Something a reader can see: a letter, digit, punctuation mark or symbol. */
const VISIBLE = /[\p{L}\p{N}\p{P}\p{S}]/u;
/**
 * More than this many combining marks in a row stack into a smear over the
 * row above ("Zalgo" text); no language needs more on one letter.
 */
const MAX_STACKED_MARKS = 3;
const STACKED_MARKS = new RegExp(`(\\p{M}{${MAX_STACKED_MARKS}})\\p{M}+`, "gu");
/**
 * The accents and marks Latin, Greek and Cyrillic letters carry. The key drops
 * them, so "Rádiant" reads as "Radiant"; marks other scripts spell with (a
 * Devanagari vowel sign) are left alone.
 */
const DIACRITICS = /[\u0300-\u036F\u1AB0-\u1AFF\u1DC0-\u1DFF\u20D0-\u20FF\uFE20-\uFE2F]/gu;
/**
 * Greek and Cyrillic letters drawn the same as a Latin one, in lower case (the
 * key is lowercased first, so an uppercase look-alike such as Cyrillic "В"
 * arrives here as "в"). A name spelled with them reads as the Latin name in a
 * standings table, so it gets the Latin name's key.
 */
const LATIN_LOOK_ALIKES: Readonly<Record<string, string>> = {
  // Cyrillic
  а: "a", в: "b", е: "e", з: "3", і: "i", ј: "j", к: "k", м: "m", н: "h",
  о: "o", р: "p", с: "c", т: "t", у: "y", х: "x", ѕ: "s", ү: "y", һ: "h",
  ԁ: "d", ԛ: "q", ԝ: "w", ӏ: "l",
  // Greek
  α: "a", β: "b", ε: "e", ζ: "z", η: "h", ι: "i", κ: "k", μ: "m", ν: "n",
  ο: "o", ρ: "p", τ: "t", υ: "y", χ: "x", ϲ: "c",
};
const LOOK_ALIKE = new RegExp(`[${Object.keys(LATIN_LOOK_ALIKES).join("")}]`, "gu");

/**
 * Cut to at most `max` UTF-16 units (what the form's maxLength counts)
 * without splitting an emoji: a cut through a surrogate pair would store a
 * broken character, and a cut after a zero-width joiner leaves a dangling one.
 */
function capLength(text: string, max: number): string {
  if (text.length <= max) return text;
  return text
    .slice(0, max)
    .replace(/[\uD800-\uDBFF]$/, "")
    .replace(/\u200D+$/, "");
}

/**
 * The stored form of a typed team name: invisible characters are dropped,
 * control characters and runs of whitespace collapse to one space (a name is
 * always one line), stacks of combining marks are cut down to three, then
 * trim and cap. An empty result means "no name", including a name with
 * nothing visible in it.
 */
export function normalizeTeamName(raw: string): string {
  const name = capLength(
    raw
      .replace(INVISIBLE, "")
      .replace(/[\u0000-\u001F\u007F\s]+/g, " ")
      .replace(STACKED_MARKS, "$1")
      .trim(),
    TEAM_NAME_MAX_LENGTH,
  ).trim();
  return VISIBLE.test(name.replace(INVISIBLE_IN_KEY, "")) ? name : "";
}

/**
 * Two names that read the same in a standings table are the same name: case,
 * spacing, invisible characters, emoji variation selectors, compatibility
 * forms (full-width letters, ligatures), accents and Greek or Cyrillic
 * look-alike letters don't make a different name.
 */
export function teamNameKey(name: string): string {
  return normalizeTeamName(name)
    .replace(INVISIBLE_IN_KEY, "")
    .normalize("NFKC")
    .toLowerCase()
    .normalize("NFD")
    .replace(DIACRITICS, "")
    .replace(LOOK_ALIKE, (letter) => LATIN_LOOK_ALIKES[letter] ?? letter)
    .normalize("NFC")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Who may edit a team's name and logo: its captain or an admin, for as long as
 * its season is the active one and not yet complete. The team page renders its
 * edit form on exactly this rule; `saveTeamIdentity` enforces the same one at
 * the write.
 */
export function canEditTeamIdentity(opts: {
  viewer: { id: string; role: string } | null;
  captainId: string;
  seasonIsActive: boolean;
  seasonStatus: string;
}): boolean {
  const { viewer } = opts;
  if (!viewer || !opts.seasonIsActive) return false;
  if (opts.seasonStatus === SEASON_STATUS.COMPLETE) return false;
  return viewer.role === "ADMIN" || viewer.id === opts.captainId;
}

export type TeamIdentityChange = {
  previousName: string;
  name: string;
  nameChanged: boolean;
  logoChanged: boolean;
  logoUrl: string | null;
  /** Saved by the team's own captain rather than through the admin override. */
  byCaptain: boolean;
};

/**
 * The name and logo the identity form was showing (its expectedName and
 * expectedLogoUrl hidden fields), for saveTeamIdentity's stale-form check.
 * Undefined when the form didn't send both, e.g. a tab rendered before the
 * fields existed: that save goes through unchecked, as it always did.
 */
export function expectedTeamIdentity(
  formData: FormData,
): { name: string; logoUrl: string } | undefined {
  const name = formData.get("expectedName");
  const logoUrl = formData.get("expectedLogoUrl");
  return typeof name === "string" && typeof logoUrl === "string"
    ? { name, logoUrl }
    : undefined;
}

/**
 * A captain's logo-only changes post to the league channel at most once per
 * team in this window. Renames are never held back: the league announces
 * every rename, from a captain or an admin. Every change is still saved and
 * logged; this only stops a captain trying logos back and forth from flooding
 * the channel and using up the webhook's rate limit, which other
 * announcements share.
 */
export const TEAM_IDENTITY_PING_THROTTLE_SECONDS = 15 * 60;

export function teamIdentityPingKey(teamId: string): string {
  return `teamIdentityPing:${teamId}`;
}

/**
 * A captain may rename their team at most once per team in this window.
 * Every rename is announced (Tim's rule), so this is what stops a captain
 * flipping between two names from queueing a post per submit: the league
 * channel's outbox delivers in order, and a burst would hold every result and
 * reminder behind it. Admins are never held to it.
 */
export const TEAM_RENAME_THROTTLE_SECONDS = 2 * 60;

export function teamRenameThrottleKey(teamId: string): string {
  return `teamRename:${teamId}`;
}

export const TEAM_RENAME_THROTTLED_ERROR =
  "Your team was renamed a moment ago. Try again in a couple of minutes.";

/**
 * Whether the post for this change waits on the throttle. Only a captain's
 * change that keeps the name does; a rename always posts, and so does
 * anything an admin saves.
 */
export function teamIdentityPostIsThrottled(
  change: Pick<TeamIdentityChange, "byCaptain" | "nameChanged">,
): boolean {
  return change.byCaptain && !change.nameChanged;
}

/** The toast for a logo change whose Discord post was held back by the throttle. */
export function teamIdentityNotPostedMessage(name: string): string {
  const minutes = Math.round(TEAM_IDENTITY_PING_THROTTLE_SECONDS / 60);
  return `Saved ${name}. Discord already heard about a change to this team in the last ${minutes} minutes, so this logo change wasn't posted there.`;
}

/** One activity-log line naming what changed, old name first. */
export function teamIdentitySummary(change: TeamIdentityChange): string {
  const logo = change.logoUrl ? "a custom logo" : "the generated crest";
  const who = change.byCaptain ? " (as captain)" : "";
  if (change.nameChanged) {
    const withLogo = change.logoChanged ? ` with ${logo}` : "";
    return `Renamed team "${change.previousName}" → "${change.name}"${withLogo}${who}`;
  }
  return `Set "${change.name}" to ${logo}${who}`;
}

/** Whether a typed logo link has loaded as an image in the browser yet. */
export type LogoImageState = "loading" | "loaded" | "failed";

/** The one line under the live crest preview: how the crest will look, or why
 *  the logo won't show. Uses the same check the server applies on save. */
export function logoPreviewNote(
  logo: { error: string } | { logoUrl: string | null },
  image: LogoImageState | null,
): { text: string; tone: "muted" | "danger" } {
  if ("error" in logo) return { text: logo.error, tone: "danger" };
  if (!logo.logoUrl) {
    return {
      text: "No logo, so the crest shows the team's initials. Upload an image or paste an HTTPS link to one to use a logo.",
      tone: "muted",
    };
  }
  if (image === "failed") {
    return {
      text: "That link didn't load as an image, so the crest would show initials. Use a link that opens the image itself.",
      tone: "danger",
    };
  }
  if (image === "loaded") return { text: "Logo preview.", tone: "muted" };
  return { text: "Loading the logo…", tone: "muted" };
}

/** Where the team form's Upload image stands. A failure remembers what the
 *  logo field held, so typing a new link clears the complaint. */
export type TeamLogoUploadState =
  | { state: "idle" }
  | { state: "working" }
  | { state: "done"; logoUrl: string }
  | { state: "failed"; text: string; draftLogo: string };

/**
 * The team form's one note line under the logo, with an upload in the
 * picture: its progress or refusal, or that a stored upload still needs Save
 * team. The preview's verdict wins once the field holds something else, and
 * whenever the uploaded picture doesn't load.
 */
export function logoNoteWithUpload(
  preview: { text: string; tone: "muted" | "danger" },
  upload: TeamLogoUploadState,
  draftLogo: string,
): { text: string; tone: "muted" | "danger" } {
  if (upload.state === "working") {
    return { text: "Shrinking and uploading the image…", tone: "muted" };
  }
  if (upload.state === "failed" && upload.draftLogo === draftLogo) {
    return { text: upload.text, tone: "danger" };
  }
  if (
    upload.state === "done" &&
    upload.logoUrl === draftLogo.trim() &&
    preview.tone !== "danger"
  ) {
    return {
      text: "Uploaded. Press Save team to put it on the team.",
      tone: "muted",
    };
  }
  return preview;
}

/** The name addCaptain gives a new team: "<captain>'s Team". */
function defaultTeamName(captainName: string): string {
  return normalizeTeamName(`${captainName}'s Team`) || "New team";
}

/**
 * defaultTeamName, numbered past any name another team this season already
 * reads as ("Zai's Team 2"): a captain may have renamed their team to it
 * first, and two teams must never share a name in standings, pick'em or
 * Discord (the rule the rename form enforces).
 */
export function uniqueDefaultTeamName(
  captainName: string,
  takenNames: readonly string[],
): string {
  const base = defaultTeamName(captainName);
  const taken = new Set(takenNames.map(teamNameKey));
  if (!taken.has(teamNameKey(base))) return base;
  for (let n = 2; ; n += 1) {
    const suffix = ` ${n}`;
    const name = `${capLength(base, TEAM_NAME_MAX_LENGTH - suffix.length).trim()}${suffix}`;
    if (!taken.has(teamNameKey(name))) return name;
  }
}

/**
 * Is `name` the one addCaptain generated for this captain ("Zai's Team", or
 * "Zai's Team 2" when that was taken)? A name somebody typed is not.
 */
export function isGeneratedTeamNameFor(name: string, captainName: string): boolean {
  const base = defaultTeamName(captainName);
  if (teamNameKey(name) === teamNameKey(base)) return true;
  const numbered = /^(.*) (\d+)$/.exec(normalizeTeamName(name));
  if (!numbered || Number(numbered[2]) < 2) return false;
  const suffix = ` ${numbered[2]}`;
  return (
    teamNameKey(numbered[1]) ===
    teamNameKey(capLength(base, TEAM_NAME_MAX_LENGTH - suffix.length).trim())
  );
}

/**
 * A team's name after an admin changes its captain before the draft. A name
 * someone chose stays (that is why the swap keeps the team). A name still
 * generated from the outgoing captain would now name the wrong person, so it
 * follows the new captain, numbered past the other teams' names.
 */
export function teamNameAfterCaptainChange(
  currentName: string,
  outgoingCaptainName: string,
  incomingCaptainName: string,
  otherTeamNames: readonly string[],
): string {
  return isGeneratedTeamNameFor(currentName, outgoingCaptainName)
    ? uniqueDefaultTeamName(incomingCaptainName, otherTeamNames)
    : currentName;
}

/**
 * What a returning captain's new team keeps from the last team they captained
 * (their own account only — the caller looks up teams by captainId). Nothing
 * is carried that would be worse than the default: a generated
 * "<name>'s Team" name, a name another team this season already uses, or a
 * logo link the logo check would now refuse (an expired Discord upload).
 */
export function carriedTeamIdentity(
  previous: { name: string; logoUrl: string | null } | null,
  takenNames: readonly string[],
): { name: string | null; logoUrl: string | null } {
  if (!previous) return { name: null, logoUrl: null };
  const name = normalizeTeamName(previous.name);
  const taken = new Set(takenNames.map(teamNameKey));
  const keepName =
    name && !/'s team(?: \d+)?$/i.test(name) && !taken.has(teamNameKey(name))
      ? name
      : null;
  const logo = normalizeTeamLogoUrl(previous.logoUrl ?? "");
  return { name: keepName, logoUrl: "logoUrl" in logo ? logo.logoUrl : null };
}

/** The sentence the "captain added" message ends with when something carried. */
export function carriedTeamIdentityNote(carried: {
  name: string | null;
  logoUrl: string | null;
}): string {
  if (carried.name && carried.logoUrl) {
    return `Their team keeps last time's name, ${carried.name}, and its logo.`;
  }
  if (carried.name) return `Their team keeps last time's name, ${carried.name}.`;
  if (carried.logoUrl) return "Their team keeps its logo from last time.";
  return "";
}
