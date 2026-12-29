// Storage for the roll call (rules: roll-call.ts): who is expected to answer,
// their answers, and the season's open switch (Season.rollCallOpenedAt,
// written by the admin actions in admin-season.ts).
//
// Rivals: an answer is the player's own row, and nothing else depends on it.
// What the answer action checks first (the roll call is up, the night is the
// one the page showed, the player is on the list) can change before the
// write lands, and none of it needs a guard: every read re-derives it. An
// admin who closes the roll call meanwhile leaves one more true answer in a
// closed roll call. A night moved meanwhile leaves an answer that names the
// old night, which stops counting and asks the player again. A player who
// withdraws meanwhile leaves a row that counts only if they sign up again.
// Two taps by one player meet at the primary key, and the second rewrites
// the same row.
//
// While the roll call is open its answers also decide the draft line
// (readDraftLine): the first players to lock in, one per seat, are the
// auction's pool. That still needs no guard here. Start draft reads the line
// inside its Serializable transaction and freezes it into the run
// (startDraftRun's `draftable`), and the auction reads only that, so an
// answer that lands after the read is simply after the freeze: a later
// "I'm in" queues behind a closed line and a later "Take it back" leaves the
// player in the draft they were already in, both the order a serial history
// would give.

import type { Prisma, Season } from "@prisma/client";
import { REGISTRATION_STATUS, REGISTRATION_TYPE } from "./constants";
import { draftSetupOpen } from "./draft-setup";
import { LEAGUE_CONFIG } from "./league-config";
import { publishDraftRoomChange } from "./draft-room-version";
import { announcedMatchNight, pollDecidesMatchNight } from "./match-night";
import { nextSlotOccurrence } from "./match-night-poll";
import { matchNightPollOpen } from "./match-night-poll-service";
import { prisma } from "./prisma";
import { isUniqueViolation } from "./prisma-errors";
import { waitingContact, type WaitingContact } from "./roll-call-reminder";
import {
  buildRollCallView,
  draftSeatCount,
  parseMatchNight,
  rollCallCannotOpen,
  rollCallDraftLine,
  rollCallLive,
  sameMatchNight,
  type DraftLine,
  type RollCallPlayer,
  type RollCallView,
} from "./roll-call";
import { getActiveSeason } from "./season";
import { UserFacingError } from "./user-facing-error";
import { LEAGUE_LOCALE } from "./zoned-time";

type Db = Pick<Prisma.TransactionClient, "registration" | "teamMember" | "team">;
type LineDb = Db & Pick<Prisma.TransactionClient, "rollCallAnswer" | "match">;

const PLAYER_FIELDS = { id: true, name: true, avatar: true } as const;

/**
 * Everyone the roll call expects an answer from: every active full-player
 * signup (the draft pool), plus captains and roster seats. Standins are not
 * on it: nobody drafts them, so "for whichever team drafts me" isn't theirs
 * to promise, the way only full players confirm the draft time
 * (owedDraftConfirmation). Captains come back on their own too, in draft
 * order, for the draft line.
 */
async function rollCallRoster(
  db: Db,
  seasonId: string,
): Promise<{ players: RollCallPlayer[]; captainIds: string[] }> {
  const [registrations, members, captains] = await Promise.all([
    db.registration.findMany({
      where: {
        seasonId,
        status: REGISTRATION_STATUS.ACTIVE,
        type: REGISTRATION_TYPE.PLAYER,
      },
      select: { user: { select: PLAYER_FIELDS } },
    }),
    db.teamMember.findMany({
      where: { seasonId },
      select: { user: { select: PLAYER_FIELDS } },
    }),
    db.team.findMany({
      where: { seasonId, withdrawn: false },
      orderBy: [{ draftOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      select: { captain: { select: PLAYER_FIELDS } },
    }),
  ]);
  const players = new Map<string, RollCallPlayer>();
  for (const player of [
    ...registrations.map((r) => r.user),
    ...members.map((m) => m.user),
    ...captains.map((t) => t.captain),
  ]) {
    players.set(player.id, player);
  }
  return {
    players: [...players.values()],
    captainIds: captains.map((t) => t.captain.id),
  };
}

/** Whether one player is on the roll call (rollCallRoster, for one id). */
async function onRollCall(db: Db, seasonId: string, userId: string): Promise<boolean> {
  const [registration, member, captain] = await Promise.all([
    db.registration.findFirst({
      where: {
        seasonId,
        userId,
        status: REGISTRATION_STATUS.ACTIVE,
        type: REGISTRATION_TYPE.PLAYER,
      },
      select: { id: true },
    }),
    db.teamMember.findFirst({ where: { seasonId, userId }, select: { id: true } }),
    db.team.findFirst({
      where: { seasonId, captainId: userId, withdrawn: false },
      select: { id: true },
    }),
  ]);
  return !!(registration || member || captain);
}

type RollCallState = {
  season: Season;
  /** The season's night as pages print it, or null when none is announced. */
  night: string | null;
  pollDecidesNight: boolean;
  live: boolean;
};

/**
 * The active season's roll call as the rules see it: its night (from the
 * fixtures once any has a kickoff, else the season's text, as every page
 * prints it) and whether it is up. Null with no active season.
 */
async function readRollCallState(): Promise<RollCallState | null> {
  const season = await getActiveSeason();
  if (!season) return null;
  const [fixtures, pollOpen] = await Promise.all([
    prisma.match.findMany({
      where: { seasonId: season.id },
      select: { scheduledAt: true, status: true },
    }),
    matchNightPollOpen(),
  ]);
  const night = announcedMatchNight(season, fixtures);
  const pollDecidesNight = pollDecidesMatchNight(season, fixtures, pollOpen);
  return {
    season,
    night,
    pollDecidesNight,
    live: rollCallLive({
      status: season.status,
      openedAt: season.rollCallOpenedAt,
      night,
      pollDecidesNight,
    }),
  };
}

/**
 * The instant a viewer's clock is read to convert the night: the first
 * match night after the draft (or after now, once the draft time has
 * passed), so a player sees the time they will actually play once daylight
 * saving has moved. Now, for a night that doesn't read as one.
 */
function firstNightAt(night: string, season: Pick<Season, "draftAt">, nowMs: number): number {
  const slot = parseMatchNight(night, LEAGUE_CONFIG.timeZone, LEAGUE_LOCALE);
  if (!slot) return nowMs;
  const from = Math.max(nowMs, season.draftAt?.getTime() ?? 0);
  return nextSlotOccurrence(slot, from, LEAGUE_CONFIG.timeZone);
}

async function viewOf(
  state: RollCallState & { night: string },
  viewerId: string | null,
  nowMs: number,
): Promise<RollCallView> {
  const [roster, answers, draft] = await Promise.all([
    rollCallRoster(prisma, state.season.id),
    prisma.rollCallAnswer.findMany({
      where: { seasonId: state.season.id },
      select: { userId: true, matchNight: true, answeredAt: true },
    }),
    prisma.draft.findUnique({
      where: { seasonId: state.season.id },
      select: { status: true },
    }),
  ]);
  return buildRollCallView({
    seasonName: state.season.name,
    status: state.season.status,
    night: state.night,
    timeZone: LEAGUE_CONFIG.timeZone,
    locale: LEAGUE_LOCALE,
    nowMs,
    clockAt: firstNightAt(state.night, state.season, nowMs),
    players: roster.players,
    answers,
    viewerId,
    line: lineDecidesPool(state.season, draft?.status)
      ? {
          seats: draftSeatCount(roster.captainIds.length, state.season.teamSize),
          captainIds: roster.captainIds,
        }
      : null,
  });
}

/**
 * Whether the draft line decides the auction's pool right now: the roll call
 * is open and the auction hasn't started (draftSetupOpen). Once Start draft
 * has frozen the line into the run, later answers only say a player can make
 * match night.
 */
function lineDecidesPool(
  season: Pick<Season, "rollCallOpenedAt" | "status">,
  draftStatus: string | null | undefined,
): boolean {
  return season.rollCallOpenedAt != null && draftSetupOpen(season.status, draftStatus);
}

/**
 * The season's draft line (rollCallDraftLine) while its roll call is open,
 * else null: then the auction takes every active full-player signup, as it
 * always did. `db` may be a transaction: Start draft reads the line inside
 * its own and freezes what it read. Seats are the season's teams that
 * haven't withdrawn, less their captains (draftSeatCount); the night is the
 * one the roll call asks about (announcedMatchNight).
 */
export async function readDraftLine(
  db: LineDb,
  season: Pick<Season, "id" | "teamSize" | "matchSchedule" | "rollCallOpenedAt">,
): Promise<DraftLine | null> {
  if (!season.rollCallOpenedAt) return null;
  const [roster, answers, fixtures] = await Promise.all([
    rollCallRoster(db, season.id),
    db.rollCallAnswer.findMany({
      where: { seasonId: season.id },
      select: { userId: true, matchNight: true, answeredAt: true },
    }),
    db.match.findMany({
      where: { seasonId: season.id },
      select: { scheduledAt: true, status: true },
    }),
  ]);
  return rollCallDraftLine({
    seats: draftSeatCount(roster.captainIds.length, season.teamSize),
    captainIds: roster.captainIds,
    playerIds: roster.players.map((p) => p.id),
    answers,
    // No announced night means no answer can count: the line stays empty
    // and Start draft refuses, rather than drafting everyone unasked.
    night: announcedMatchNight(season, fixtures) ?? "",
    timeZone: LEAGUE_CONFIG.timeZone,
    locale: LEAGUE_LOCALE,
  });
}

/**
 * Home's roll call: the view while it is up, else null (the card renders
 * nothing). A closed roll call costs Home the active-season read it already
 * makes and nothing more.
 */
export async function loadHomeRollCall(
  viewer: { id: string } | null,
  nowMs: number,
): Promise<RollCallView | null> {
  const season = await getActiveSeason();
  if (!season?.rollCallOpenedAt) return null;
  const state = await readRollCallState();
  if (!state?.live || !state.night) return null;
  return viewOf({ ...state, night: state.night }, viewer?.id ?? null, nowMs);
}

/** The roll call as /admin's section shows it, open or closed. */
export type AdminRollCall = {
  seasonId: string;
  /** For the stale-form claim (renderedSeasonClaim). */
  seasonUpdatedAt: Date;
  open: boolean;
  openedAtMs: number | null;
  /** Up on Home right now (open, and its phase and night allow it). */
  live: boolean;
  /** Why it can't be opened now, or null when it can (rollCallCannotOpen). */
  cannotOpen: string | null;
  /** Who is in and who isn't, whenever the season has a night to read. */
  view: RollCallView | null;
  /**
   * The players still to answer as Discord mentions, for the admin to paste
   * into a channel: `<@id>` for a linked account, else the typed handle,
   * else the site name. Admin-only: it carries Discord ids and handles.
   */
  waitingMentions: string;
  waitingContacts: WaitingContact[];
};

export async function loadAdminRollCall(nowMs: number): Promise<AdminRollCall | null> {
  const state = await readRollCallState();
  if (!state) return null;
  const { season } = state;
  const view = state.night
    ? await viewOf({ ...state, night: state.night }, null, nowMs)
    : null;
  const waitingContacts = await contactsOf(
    view?.waiting ?? [],
    new Set(view?.line?.captains.map(c => c.player.id)),
  );
  return {
    seasonId: season.id,
    seasonUpdatedAt: season.updatedAt,
    open: season.rollCallOpenedAt != null,
    openedAtMs: season.rollCallOpenedAt?.getTime() ?? null,
    live: state.live,
    cannotOpen: rollCallCannotOpen({
      status: season.status,
      night: state.night,
      pollDecidesNight: state.pollDecidesNight,
    }),
    view,
    waitingContacts,
    waitingMentions: waitingContacts.map(c => c.mention ?? c.plain).join(" "),
  };
}

async function contactsOf(
  players: readonly RollCallPlayer[],
  captains: Set<string>,
): Promise<WaitingContact[]> {
  if (players.length === 0) return [];
  const contacts = await prisma.user.findMany({
    where: { id: { in: players.map((p) => p.id) } },
    select: { id: true, discordId: true, discordName: true },
  });
  const byId = new Map(contacts.map((c) => [c.id, c]));
  return players.map(p => waitingContact(p.name, captains.has(p.id), byId.get(p.id)));
}

/**
 * Whether the admin may open the active season's roll call now: null when
 * they may, else the refusal (rollCallCannotOpen). The open action asks this
 * before it writes; a night or phase that changes after it only hides the
 * card again (rollCallLive).
 */
export async function rollCallOpenRefusal(): Promise<string | null> {
  const state = await readRollCallState();
  if (!state) return "There is no active season.";
  return rollCallCannotOpen({
    status: state.season.status,
    night: state.night,
    pollDecidesNight: state.pollDecidesNight,
  });
}

/**
 * "I'm in": the player can play the night the card showed (`seenNight`)
 * every week and will play for whichever team drafts them. Refused unless
 * the roll call is up, the night is still the one they saw, and they are on
 * the list. Stores the night as the season prints it now, so the answer
 * counts until the night moves.
 */
export async function answerRollCall(input: {
  userId: string;
  seenNight: string;
}): Promise<{ outcome: "in" | "already-in" | "renewed"; night: string }> {
  const state = await readRollCallState();
  if (!state?.live || !state.night) {
    throw new UserFacingError("The roll call is closed.");
  }
  const { season, night } = state;
  const sameNight = (text: string) =>
    sameMatchNight(text, night, LEAGUE_CONFIG.timeZone, LEAGUE_LOCALE);
  if (!sameNight(input.seenNight)) {
    throw new UserFacingError(
      `Match night changed since this page loaded: it's now ${night}. Reload and check it before you lock in.`,
    );
  }
  if (!(await onRollCall(prisma, season.id, input.userId))) {
    throw new UserFacingError(
      "The roll call is for players signed up for the draft. Sign up for the season first.",
    );
  }
  const key = { seasonId_userId: { seasonId: season.id, userId: input.userId } };
  const existing = await prisma.rollCallAnswer.findUnique({
    where: key,
    select: { matchNight: true },
  });
  if (existing && sameNight(existing.matchNight)) {
    return { outcome: "already-in", night };
  }
  const write = () =>
    prisma.rollCallAnswer.upsert({
      where: key,
      create: { seasonId: season.id, userId: input.userId, matchNight: night },
      update: { matchNight: night, answeredAt: new Date() },
    });
  try {
    await write();
  } catch (error) {
    // A second tap created the row between this one's read and its insert:
    // the row exists now, so the retry updates it.
    if (!isUniqueViolation(error)) throw error;
    await write();
  }
  // Rule P: before the auction the draft room's pool is this line.
  await publishDraftRoomChange();
  return { outcome: existing ? "renewed" : "in", night };
}

/**
 * Take back an "I'm in". Cleanup stays legal whatever state the roll call is
 * in, so a player can always undo what they said.
 */
export async function takeBackRollCall(input: {
  userId: string;
}): Promise<{ outcome: "out" | "already-out" }> {
  const season = await getActiveSeason();
  if (!season) return { outcome: "already-out" };
  const { count } = await prisma.rollCallAnswer.deleteMany({
    where: { seasonId: season.id, userId: input.userId },
  });
  // Rule P: before the auction the draft room's pool is this line.
  if (count > 0) await publishDraftRoomChange();
  return { outcome: count > 0 ? "out" : "already-out" };
}
