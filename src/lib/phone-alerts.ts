// Phone alerts: which moments reach a phone, and what they say. Pure and
// client-safe; the sending is phone-alert-service.ts.

export const PHONE_ALERT_OPTIONS = [
  ["matchFound", "Inhouse match found"],
  ["matches", "Check-in and kickoff"],
  ["following", "Someone you follow plays or goes live"],
] as const;
export type PhoneAlertOption = (typeof PHONE_ALERT_OPTIONS)[number][0];
export type PhoneAlertChoices = Record<PhoneAlertOption, boolean>;

export const isPhoneAlertOption = (value: unknown): value is PhoneAlertOption =>
  PHONE_ALERT_OPTIONS.some(([key]) => key === value);

/** Enough for anyone's phones and tablets; the oldest makes room. */
export const MAX_PHONES = 5;

/** What the service worker (public/sw.js) is sent. Plain text, never markup. */
export type PhoneMessage = {
  title: string;
  body: string;
  /** A path on this site, opened by a tap. */
  url: string;
  icon: string;
  /** A newer message with the same tag replaces the older one. */
  tag: string;
  /** A clock is running until then: the phone works out the seconds left. */
  acceptBy?: number;
};

const HOUR = 3_600_000;

/** When each match alert is due, before kickoff. */
export const MATCH_MOMENTS = { checkin: 24 * HOUR, kickoff: HOUR, start: 0 } as const;
export type MatchMoment = keyof typeof MATCH_MOMENTS;

/** A late pass still sends within this; after it, the moment has gone. */
export const PHONE_ALERT_GRACE_MS = 20 * 60_000;

/** The moments that came due in (since, now], oldest first, and the next one. */
export function matchMoments<T extends { scheduledAt: Date | null }>(
  matches: readonly T[],
  since: number,
  now: number,
  wants: (moment: MatchMoment) => boolean = () => true,
): { due: { match: T; moment: MatchMoment }[]; next: number | null } {
  const due: { match: T; moment: MatchMoment; at: number }[] = [];
  let next: number | null = null;
  for (const match of matches) {
    if (!match.scheduledAt) continue;
    for (const moment of Object.keys(MATCH_MOMENTS) as MatchMoment[]) {
      if (!wants(moment)) continue;
      const at = match.scheduledAt.getTime() - MATCH_MOMENTS[moment];
      if (at > now) next = Math.min(next ?? Infinity, at);
      else if (at > since) due.push({ match, moment, at });
    }
  }
  due.sort((a, b) => a.at - b.at);
  return { due: due.map(({ match, moment }) => ({ match, moment })), next };
}

/** One player's alert for a moment, or null when there's nothing to say. */
export function matchAlertText(input: {
  moment: "checkin" | "kickoff";
  /** Their answer for this kickoff, "IN" or "OUT", or null. */
  answer: string | null;
  pairing: string;
  msToKickoff: number;
}): Pick<PhoneMessage, "title" | "body"> | null {
  const { moment, answer, pairing, msToKickoff } = input;
  if (moment === "checkin") {
    return answer === null
      ? { title: "Can you play in your next series?", body: `${pairing} starts in a day. Tap to check in.` }
      : null;
  }
  if (answer === "OUT") return null;
  return {
    title: msToKickoff > 50 * 60_000 ? "Your series starts in an hour" : "Your series starts soon",
    body: answer === null ? `${pairing}. You haven't checked in yet.` : pairing,
  };
}

/** What this browser is, for the steps its owner needs. */
export type PhoneKind =
  | "computer"
  /** iPhone or iPad in the browser: the site must be on the Home Screen. */
  | "iphone-browser"
  | "ready"
  | "unsupported";

export function phoneKind(env: {
  userAgent: string;
  maxTouchPoints: number;
  standalone: boolean;
  hasPush: boolean;
}): PhoneKind {
  // iPadOS asks for desktop sites as a Mac; a Mac has no touch screen.
  const apple = /iPhone|iPad|iPod/i.test(env.userAgent) ||
    (/Macintosh/i.test(env.userAgent) && env.maxTouchPoints > 1);
  if (!apple && !/Android/i.test(env.userAgent)) return "computer";
  // Apple shows push only to a web app opened from the Home Screen.
  if (apple && !env.standalone) return "iphone-browser";
  return env.hasPush ? "ready" : "unsupported";
}

/** "iPhone", "iPad" or "Android phone", to tell a player's phones apart. */
export function phoneLabel(userAgent: string): string {
  if (/iPhone|iPod/i.test(userAgent)) return "iPhone";
  if (/iPad|Macintosh/i.test(userAgent)) return "iPad";
  return "Android phone";
}
