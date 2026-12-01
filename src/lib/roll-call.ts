// The roll call: before the season's first match night, every player signed
// up for the draft taps "I'm in" on Home to say they can play the season's
// match night every week and will play for whichever team drafts them. An
// admin opens it from /admin; Home lists who is in and who hasn't answered.
// Pure: reading the night, matching an answer to it, and the card's view.
// The service (roll-call-service.ts) stores; this file decides.
//
// The night is the season's own (announcedMatchNight), read every time,
// never a copy: an answer stores the night as the card printed it, and once
// the season's night changes that answer no longer counts and the player is
// asked again.

import { SEASON_STATUS } from "./constants";
import { nameList } from "./inhouse-end-reason";
import { slotKey, slotLabel, type PollSlot, type PollSlotView } from "./match-night-poll";
import { zoneName } from "./zone-label";

/** Home's roll-call card id: where a link to the roll call lands. */
export const ROLL_CALL_ANCHOR = "roll-call";

/**
 * The phases a roll call runs in: signups and the draft, before the first
 * match night. From the regular season on, the weekly match check-in asks
 * each rostered player about each match instead.
 */
export function rollCallPhase(status: string): boolean {
  return status === SEASON_STATUS.SIGNUPS || status === SEASON_STATUS.DRAFT;
}

/**
 * Whether the roll call is up: an admin opened it, the season is in a phase
 * it runs in, and there is a settled night to agree to (one is announced and
 * no match-night poll is still deciding it). Home shows the card and the
 * answer action accepts only while this holds.
 */
export function rollCallLive(input: {
  status: string;
  openedAt: Date | null;
  night: string | null;
  pollDecidesNight: boolean;
}): boolean {
  return (
    input.openedAt != null &&
    rollCallPhase(input.status) &&
    input.night != null &&
    !input.pollDecidesNight
  );
}

/**
 * Why an admin can't open the roll call now, or null when they can. The
 * admin section shows the button only when this is null, and the action
 * refuses with the same words.
 */
export function rollCallCannotOpen(input: {
  status: string;
  night: string | null;
  pollDecidesNight: boolean;
}): string | null {
  if (!rollCallPhase(input.status)) {
    return "The roll call runs during signups and the draft, before the first match night.";
  }
  if (input.pollDecidesNight) {
    return "A match-night poll is still deciding the night. Close it and set the season's match night first.";
  }
  if (!input.night) {
    return "Set the season's match night first, in Settings on the Season tab.";
  }
  return null;
}

// ---------------------------------------------------------------------------
// Reading the night
// ---------------------------------------------------------------------------

const DAY_WORDS: Record<string, number> = {};
for (const [day, names] of [
  ["sunday", "sun"],
  ["monday", "mon"],
  ["tuesday", "tue", "tues"],
  ["wednesday", "wed"],
  ["thursday", "thu", "thur", "thurs"],
  ["friday", "fri"],
  ["saturday", "sat"],
].entries()) {
  for (const name of names) {
    DAY_WORDS[name] = day;
    DAY_WORDS[`${name}s`] = day;
  }
}

const FILLER_WORDS = new Set(["at", "on", "every", "each", "from", "the", "time"]);

/**
 * The words a night's text may use for the league's own zone: its plain name
 * ("Pacific", "Berlin") and the names Intl gives it in either league's
 * locale, summer and winter ("PST", "PDT", "PT", "Pacific Standard Time",
 * "CET", "CEST"). Offsets like "GMT-8" are left out.
 */
function zoneWords(timeZone: string): Set<string> {
  const words = new Set(zoneName(timeZone).toLowerCase().split(/\s+/));
  for (const locale of ["en-US", "en-GB"]) {
    for (const month of [0, 6]) {
      for (const timeZoneName of ["short", "shortGeneric", "long"] as const) {
        try {
          const part = new Intl.DateTimeFormat(locale, { timeZone, timeZoneName })
            .formatToParts(new Date(Date.UTC(2026, month, 15, 12)))
            .find((p) => p.type === "timeZoneName")?.value;
          if (!part || /\d/.test(part)) continue;
          for (const word of part.toLowerCase().split(/\s+/)) words.add(word);
        } catch {
          // A zone or style Intl can't format adds nothing.
        }
      }
    }
  }
  return words;
}

const zoneWordCache = new Map<string, Set<string>>();

/**
 * The season's night as a weekday and a minute on the league's clock, or
 * null when the text doesn't say exactly one: "Saturdays at 2:00 PM Pacific
 * time" (the shape every page prints) is Saturday 14:00, and so are
 * "Saturday 2pm PT" and "Sat 2:00 p.m.". Strict on purpose: a text that names
 * another zone ("2 PM EST" in a Pacific league), two times, two days or
 * anything else is null, and the card prints it as typed without converting
 * it, since a wrong conversion is worse than none. Without AM or PM a time
 * reads as 24-hour only where that can't be misread: on a 24-hour league
 * clock ("20:00"), or from 13:00 or with a leading zero.
 */
export function parseMatchNight(
  text: string | null | undefined,
  timeZone: string,
  locale: string,
): PollSlot | null {
  if (!text) return null;
  let zone = zoneWordCache.get(timeZone);
  if (!zone) {
    zone = zoneWords(timeZone);
    zoneWordCache.set(timeZone, zone);
  }
  const words = text
    .toLowerCase()
    .replace(/\b([ap])\.m\.?/g, "$1m")
    .replace(/[,;!?()–—]/g, " ")
    .split(/\s+/)
    .map((word) => word.replace(/\.+$/, "").replace(/'s$/, ""))
    .filter(Boolean);

  let day: number | null = null;
  let time: { hour: number; minute: number | null; hourText: string } | null = null;
  let meridiem: "am" | "pm" | null = null;
  for (const word of words) {
    if (word in DAY_WORDS) {
      if (day !== null && day !== DAY_WORDS[word]) return null;
      day = DAY_WORDS[word];
      continue;
    }
    const clock = /^(\d{1,2})(?:[:.](\d{2}))?(am|pm)?$/.exec(word);
    if (clock) {
      if (time) return null;
      time = {
        hour: Number(clock[1]),
        minute: clock[2] === undefined ? null : Number(clock[2]),
        hourText: clock[1],
      };
      if (clock[3]) meridiem = clock[3] as "am" | "pm";
      continue;
    }
    if (word === "am" || word === "pm") {
      if (!time || meridiem) return null;
      meridiem = word;
      continue;
    }
    if (FILLER_WORDS.has(word) || zone.has(word)) continue;
    return null;
  }
  if (day === null || !time) return null;

  const minute = time.minute ?? 0;
  if (minute > 59) return null;
  let hour = time.hour;
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (meridiem === "pm" ? 12 : 0);
  } else {
    const twentyFourHour = !/am|pm/i.test(
      new Intl.DateTimeFormat(locale, { hour: "numeric", timeZone: "UTC" }).format(
        new Date(Date.UTC(2000, 0, 2, 15)),
      ),
    );
    const unambiguous =
      time.minute !== null && (twentyFourHour || hour >= 13 || time.hourText.startsWith("0"));
    if (!unambiguous || hour > 23) return null;
  }
  return { day, minute: hour * 60 + minute };
}

/**
 * Is an answer's night the season's night now? The same weekday and time
 * when both texts read as one ("Saturdays at 2:00 PM Pacific time" and
 * "Saturday 2pm PT" agree), else the same words, so a reworded but
 * unchanged night doesn't ask everyone again.
 */
export function sameMatchNight(
  answered: string,
  current: string,
  timeZone: string,
  locale: string,
): boolean {
  const a = parseMatchNight(answered, timeZone, locale);
  const b = parseMatchNight(current, timeZone, locale);
  if (a && b) return slotKey(a) === slotKey(b);
  const plain = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();
  return plain(answered) === plain(current);
}

// ---------------------------------------------------------------------------
// The card
// ---------------------------------------------------------------------------

/** A player on the roll call, for the page: display fields only. */
export type RollCallPlayer = { id: string; name: string; avatar: string | null };

// ---------------------------------------------------------------------------
// The draft line
// ---------------------------------------------------------------------------

/**
 * The auction's seats: every team's roster less its captain. Captains are on
 * their own teams already, so they never take one.
 */
export function draftSeatCount(teamCount: number, teamSize: number): number {
  return Math.max(0, Math.trunc(teamCount)) * Math.max(0, Math.trunc(teamSize) - 1);
}

/**
 * The roll call's draft line: while a season's roll call is open, the
 * auction takes the players who locked in first, one per seat, and everyone
 * else stays signed up as a free agent (Tim, 2026-12-01: "first come, first
 * serve"). Captains don't queue, since they hold their own seat, but they
 * still have to lock in: Start draft waits for every one of them.
 */
export type DraftLine = {
  /** Seats the auction fills (draftSeatCount). */
  seats: number;
  /** Non-captain players who locked in, first to last. */
  order: string[];
  /** The first `seats` of them: the auction's pool. */
  inDraft: string[];
  /** Locked in after every seat went: free agents unless one frees up. */
  past: string[];
  /** Captains who have locked in, then those who haven't, each in the order given. */
  captainsIn: string[];
  captainsOut: string[];
};

/**
 * Who is in the draft line and in what order. `playerIds` are the players on
 * the roll call (rollCallRoster); captains among them don't queue. An answer
 * counts only for the season's night now (sameMatchNight), so a player who
 * answered before the night moved queues again from their new answer. Order
 * is the answer's time, then the user id, so two answers stamped in the same
 * millisecond line up the same way on every page and in Start draft.
 */
export function rollCallDraftLine(input: {
  seats: number;
  captainIds: readonly string[];
  playerIds: readonly string[];
  answers: readonly { userId: string; matchNight: string; answeredAt: Date }[];
  night: string;
  timeZone: string;
  locale: string;
}): DraftLine {
  const counted = new Map<string, number>();
  for (const answer of input.answers) {
    if (sameMatchNight(answer.matchNight, input.night, input.timeZone, input.locale)) {
      counted.set(answer.userId, answer.answeredAt.getTime());
    }
  }
  const captains = new Set(input.captainIds);
  const order = [...new Set(input.playerIds)]
    .filter((id) => !captains.has(id) && counted.has(id))
    .sort(
      (a, b) =>
        (counted.get(a) ?? 0) - (counted.get(b) ?? 0) || (a < b ? -1 : a > b ? 1 : 0),
    );
  const seats = Math.max(0, Math.trunc(input.seats));
  return {
    seats,
    order,
    inDraft: order.slice(0, seats),
    past: order.slice(seats),
    captainsIn: input.captainIds.filter((id) => counted.has(id)),
    captainsOut: input.captainIds.filter((id) => !counted.has(id)),
  };
}

/**
 * Start draft's refusal while captains haven't locked in (Tim, 2026-12-01:
 * the draft waits for every captain). Names each one and the two ways on.
 * Shared by the action and both preflights, so all three say the same.
 */
export function captainsNotInMessage(names: readonly string[]): string {
  const who = nameList([...names], 8);
  const verb = names.length === 1 ? "hasn't" : "haven't";
  return `Every captain locks in on the roll call before the draft starts: ${who} ${verb} yet. They tap I'm in on Home, or close the roll call to draft every player signup instead.`;
}

/**
 * What Start draft's two preflights (the Draft card on /admin and the draft
 * room's waiting room) take from the line, the way startDraft reads it: the
 * pool is the line's first players not already on a roster, the captains
 * still to lock in by name, and how many other signups stay free agents.
 */
export function draftLinePreflight(
  line: DraftLine,
  captainName: (userId: string) => string,
  signupIds: readonly string[],
  rosteredIds: ReadonlySet<string>,
): { poolCount: number; captainsNotIn: string[]; freeAgents: number } {
  const pool = new Set(line.inDraft.filter((id) => !rosteredIds.has(id)));
  return {
    poolCount: pool.size,
    captainsNotIn: line.captainsOut.map(captainName),
    freeAgents: signupIds.filter((id) => !rosteredIds.has(id) && !pool.has(id)).length,
  };
}

/** "7 of 32 draft spots taken", "All 32 draft spots taken, 3 more in line". */
export function draftSpotsLine(lockedIn: number, seats: number): string {
  if (seats <= 0) return "No draft spots yet";
  if (lockedIn < seats) {
    return `${lockedIn} of ${seats} draft ${seats === 1 ? "spot" : "spots"} taken`;
  }
  const extra = lockedIn - seats;
  const all = seats === 1 ? "The draft spot is taken" : `All ${seats} draft spots taken`;
  return extra > 0 ? `${all}, ${extra} more in line` : all;
}

/** "Captains: 2 of 8 in", "All 8 captains in". */
export function captainsInLine(lockedIn: number, total: number): string {
  if (total > 0 && lockedIn >= total) {
    return total === 1 ? "The captain is in" : `All ${total} captains in`;
  }
  return `Captains: ${lockedIn} of ${total} in`;
}

/**
 * Where the viewer stands: signed out; signed in but not on the list (not
 * signed up for the draft, or a standin); on the list and still to answer;
 * answered for a night that has since moved; or in.
 */
export type RollCallViewer = "signed-out" | "not-listed" | "owed" | "renew" | "in";

export type RollCallView = {
  seasonName: string;
  /** The season's night as pages print it: "Saturdays at 2:00 PM Pacific time". */
  night: string;
  /** The night as a slot on the league's clock, when its text reads as one. */
  slot: PollSlotView | null;
  timeZone: string;
  /** The first match night after the draft: where the viewer's clock is read. */
  clockAt: number;
  viewedAt: number;
  /** Everyone in, by name. */
  locked: RollCallPlayer[];
  /** Everyone still to answer (or to answer again), by name. */
  waiting: RollCallPlayer[];
  viewer: RollCallViewer;
  /** When the viewer locked in, while they are in. */
  answeredAtMs: number | null;
  /** The season still takes a player signup, for a viewer not on the list. */
  signupsOpen: boolean;
  /** The draft line, while it decides the auction's pool; else null. */
  line: RollCallLineView | null;
};

/** The draft line as the card shows it (rollCallDraftLine, with names). */
export type RollCallLineView = {
  seats: number;
  /** Non-captain players who locked in, first to last: place is index + 1. */
  order: RollCallPlayer[];
  /** Every captain by name, and whether they have locked in. */
  captains: { player: RollCallPlayer; in: boolean }[];
  /** The viewer's place while they are in the line, else null. */
  viewerPlace: number | null;
  viewerIsCaptain: boolean;
};

/**
 * The roll call as Home and /admin show it. `players` is everyone expected
 * to answer (rollCallRoster); an answer counts only while its player is on
 * that list and its night is the season's night now, so a player who
 * withdrew stops counting and one who answered before the night moved is
 * asked again.
 */
export function buildRollCallView(input: {
  seasonName: string;
  status: string;
  night: string;
  timeZone: string;
  locale: string;
  nowMs: number;
  clockAt: number;
  players: readonly RollCallPlayer[];
  answers: readonly { userId: string; matchNight: string; answeredAt: Date }[];
  viewerId: string | null;
  /**
   * The draft line's inputs while it decides the auction's pool (the roll
   * call is open and the auction hasn't started), else null.
   */
  line: { seats: number; captainIds: readonly string[] } | null;
}): RollCallView {
  const parsed = parseMatchNight(input.night, input.timeZone, input.locale);
  const answers = new Map(input.answers.map((a) => [a.userId, a]));
  const byName = (a: RollCallPlayer, b: RollCallPlayer) =>
    a.name.localeCompare(b.name, input.locale, { sensitivity: "base", numeric: true }) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const locked: RollCallPlayer[] = [];
  const waiting: RollCallPlayer[] = [];
  for (const player of input.players) {
    const answer = answers.get(player.id);
    const counts =
      !!answer &&
      sameMatchNight(answer.matchNight, input.night, input.timeZone, input.locale);
    (counts ? locked : waiting).push(player);
  }
  locked.sort(byName);
  waiting.sort(byName);

  const listed = input.viewerId
    ? input.players.some((p) => p.id === input.viewerId)
    : false;
  const mine = input.viewerId ? answers.get(input.viewerId) : undefined;
  const viewerIn = listed && locked.some((p) => p.id === input.viewerId);
  const viewer: RollCallViewer = !input.viewerId
    ? "signed-out"
    : !listed
      ? "not-listed"
      : viewerIn
        ? "in"
        : mine
          ? "renew"
          : "owed";

  return {
    seasonName: input.seasonName,
    night: input.night,
    slot: parsed
      ? { ...parsed, key: slotKey(parsed), label: slotLabel(parsed, input.timeZone, input.locale) }
      : null,
    timeZone: input.timeZone,
    clockAt: input.clockAt,
    viewedAt: input.nowMs,
    locked,
    waiting,
    viewer,
    answeredAtMs: viewerIn && mine ? mine.answeredAt.getTime() : null,
    signupsOpen: input.status === SEASON_STATUS.SIGNUPS,
    // No captains, no seats: nothing to line up for yet, so the plain list.
    line: input.line && input.line.seats > 0 ? lineView(input, input.line, byName) : null,
  };
}

function lineView(
  input: Parameters<typeof buildRollCallView>[0],
  line: { seats: number; captainIds: readonly string[] },
  byName: (a: RollCallPlayer, b: RollCallPlayer) => number,
): RollCallLineView {
  const byId = new Map(input.players.map((p) => [p.id, p]));
  const drafted = rollCallDraftLine({
    seats: line.seats,
    captainIds: line.captainIds,
    playerIds: input.players.map((p) => p.id),
    answers: input.answers,
    night: input.night,
    timeZone: input.timeZone,
    locale: input.locale,
  });
  const inCaptains = new Set(drafted.captainsIn);
  const order = drafted.order.flatMap((id) => byId.get(id) ?? []);
  const captains = line.captainIds
    .flatMap((id) => {
      const player = byId.get(id);
      return player ? [{ player, in: inCaptains.has(id) }] : [];
    })
    .sort((a, b) => byName(a.player, b.player));
  const place = input.viewerId ? drafted.order.indexOf(input.viewerId) : -1;
  return {
    seats: drafted.seats,
    order,
    captains,
    viewerPlace: place >= 0 ? place + 1 : null,
    viewerIsCaptain: !!input.viewerId && line.captainIds.includes(input.viewerId),
  };
}

/** "41 of 66 players are in", "All 66 players are in", "No players signed up yet". */
export function rollCallCountLine(locked: number, total: number): string {
  if (total === 0) return "No players signed up yet";
  if (locked === total) return total === 1 ? "The 1 player is in" : `All ${total} players are in`;
  return `${locked} of ${total} ${total === 1 ? "player is" : "players are"} in`;
}
