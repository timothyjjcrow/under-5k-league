// League bans (Tim, 2027-01-01). Pure: the lengths, the form, what running
// means and the words. The writes are league-ban-service.ts. A banned player
// has no signup, so nothing that needs one (the draft, a signing, a
// captaincy, standing in) can reach them; the two doors a signup comes back
// through (saveRegistration, reinstateSignup) refuse them inside their own
// transactions.

import { cleanInhouseBanReason, INHOUSE_BAN_LENGTHS, type InhouseBanLengthKey } from "./inhouse-ban";
import { formatLeagueMatchTime } from "./match-time";

export const LEAGUE_BAN_LENGTHS = [
  { key: "season", label: "This season" },
  { key: "6m", label: "Six months" },
  { key: "permanent", label: "Permanent" },
] as const;

export type LeagueBanLengthKey = (typeof LEAGUE_BAN_LENGTHS)[number]["key"];

export type LeagueBanInput = {
  userId: string;
  length: LeagueBanLengthKey;
  reason: string;
  /** Also ban them from inhouses, for this long. Null = league only. */
  inhouse: InhouseBanLengthKey | null;
};

/** A ban as the rules need it. */
export type LeagueBanTimes = {
  endsAt: Date | null;
  seasonId: string | null;
  liftedAt: Date | null;
};

/** Six calendar months on, or null for the other two lengths. */
export function leagueBanEndsAt(length: LeagueBanLengthKey, nowMs: number): Date | null {
  if (length !== "6m") return null;
  const end = new Date(nowMs);
  end.setUTCMonth(end.getUTCMonth() + 6);
  return end;
}

/** Does this ban keep them out of this season now? */
export function leagueBanCovers(
  ban: LeagueBanTimes,
  seasonId: string | null,
  nowMs: number,
): boolean {
  if (ban.liftedAt) return false;
  if (ban.seasonId) return ban.seasonId === seasonId;
  return ban.endsAt === null || ban.endsAt.getTime() > nowMs;
}

/** "for this season", "until Sun, Nov 9, 6:00 PM ET" or "permanently". */
export function leagueBanUntilText(ban: Pick<LeagueBanTimes, "endsAt" | "seasonId">): string {
  if (ban.seasonId) return "for this season";
  return ban.endsAt ? `until ${formatLeagueMatchTime(ban.endsAt, "full")}` : "permanently";
}

/** What the player is told on /me and by a refused signup. */
export function leagueBanRefusal(
  ban: Pick<LeagueBanTimes, "endsAt" | "seasonId"> & { reason: string },
): string {
  return `You're banned from the league ${leagueBanUntilText(ban)}. Reason: ${ban.reason}`;
}

export function parseLeagueBanForm(
  form: FormData,
): { ok: true; input: LeagueBanInput } | { ok: false; error: string } {
  const text = (key: string) => {
    const value = form.get(key);
    return typeof value === "string" ? value.trim() : "";
  };
  const userId = text("userId");
  if (!userId) return { ok: false, error: "Choose a player." };
  const length = LEAGUE_BAN_LENGTHS.find((l) => l.key === text("length"));
  if (!length) return { ok: false, error: "Choose how long the ban lasts." };
  const reason = cleanInhouseBanReason(text("reason"));
  if (!reason) return { ok: false, error: "Write the reason. The player sees it." };
  const inhouse = INHOUSE_BAN_LENGTHS.find((l) => l.key === text("inhouse"));
  return {
    ok: true,
    input: { userId, length: length.key, reason, inhouse: inhouse?.key ?? null },
  };
}

/** What a ban undid, for the toast and the log. */
export type LeagueBanEffects = {
  teamName: string | null;
  signupRemoved: boolean;
  bookings: number;
};

function effectsText({ teamName, signupRemoved, bookings }: LeagueBanEffects): string[] {
  return [
    teamName ? `They're off ${teamName}, which now has an open seat.` : "",
    signupRemoved && !teamName ? "Their signup is off the list." : "",
    bookings > 0
      ? `${bookings} standin booking${bookings === 1 ? "" : "s"} cancelled, and each captain is told.`
      : "",
  ].filter(Boolean);
}

export function leagueBanSavedMessage(
  saved: LeagueBanEffects & { name: string } & Pick<LeagueBanTimes, "endsAt" | "seasonId">,
): string {
  return [
    `${saved.name} is banned from the league ${leagueBanUntilText(saved)}.`,
    ...effectsText(saved),
  ].join(" ");
}

export function leagueBanLogSummary(
  saved: LeagueBanEffects & { name: string; reason: string } & Pick<
      LeagueBanTimes,
      "endsAt" | "seasonId"
    >,
): string {
  return [
    `Banned ${saved.name} from the league ${leagueBanUntilText(saved)}: ${saved.reason}`,
    ...effectsText(saved),
  ].join(" · ");
}
