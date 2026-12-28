import type { FollowedIds } from "./followed-ids";
import type { Season } from "@prisma/client";
import type { FollowRow, FollowKind } from "./follow-types";

// Each option controls the website only. Follow rules separately select
// subjects, spoilers and Discord delivery.
export const notificationGroups = [
  { label: "My matches & team", options: [
    ["kickoff", "My match starts within an hour", true],
    ["checkin", "I need to check in", true],
    ["reschedule", "Reschedule votes and decisions", true],
    ["scheduleChange", "My match time changes", true],
    ["roster", "Someone joins my team", true],
    ["standinBooked", "I’m booked as a stand-in", true],
    ["standinOpening", "Stand-in openings I qualify for", false],
  ] },
  { label: "Captain duties", options: [
    ["unavailable", "A player is unavailable", true],
    ["standinOffer", "Someone offers to stand in", true],
    ["standinRequest", "A stand-in needs my approval", true],
    ["missingResult", "A match needs a result", true],
    ["allCheckedIn", "Everyone has checked in", true],
  ] },
  { label: "League & account", options: [
    ["registration", "Signups open for a new season", true],
    ["rollCall", "I need to answer roll call", true],
    ["drafted", "I’ve been drafted", true],
    ["bracket", "The playoff bracket is live", true],
    ["poll", "I can vote on match night", true],
    ["announcement", "Pinned league announcements", true],
    ["medal", "My medal review is complete", true],
  ] },
  { label: "Following", options: [
    ["following", "Updates from my follows", true],
  ] },
  { label: "Personal highlights", options: [
    ["mvp", "Game MVP", false],
    ["personalBest", "Personal best for kills", false],
    ["weeklyHonors", "Weekly player and team honors", false],
    ["leaderboard", "I enter the top five in the MVP race", false],
    ["achievement", "New achievements", false],
    ["highlight", "Approved highlights featuring me", false],
    ["wrapped", "My Season Wrapped is ready", false],
    ["playoffs", "My team clinches a playoff spot", false],
  ] },
  { label: "Inhouses", options: [
    ["queue", "The inhouse queue is nearly full", false],
    ["queuedPlayer", "A player I follow joins the queue", false],
    ["inhouseNight", "An inhouse night I joined is coming up", false],
  ] },
  { label: "Fantasy & Pick’em", options: [
    ["fantasyLock", "My fantasy five is missing before lock", false],
    ["picksLock", "I have picks left before kickoff", false],
    ["fantasyWin", "I win a week of fantasy", false],
  ] },
] as const;

type Option = (typeof notificationGroups)[number]["options"][number];
export type NotificationKind = Option[0];
const options: Option[] = notificationGroups.flatMap<Option>(group => group.options);
export const notificationKinds = options.map(([kind]) => kind);
export const defaultKinds = options.filter(([, , on]) => on).map(([kind]) => kind);
export const groupLabels = Object.fromEntries(notificationGroups.flatMap(group =>
  group.options.map(([kind]) => [kind, group.label]),
)) as Record<NotificationKind, string>;

export type NotificationPreferences = { enabled: NotificationKind[]; revision: string };
export type NotificationContext = {
  userId: string;
  season: Season | null;
  now: number;
  enabled: (kind: NotificationKind) => boolean;
  follows: readonly FollowRow[];
};

export type Notice = {
  key: string;
  kind: NotificationKind;
  title: string;
  safeTitle?: string;
  detail?: string;
  href: string;
  /** When it became relevant, and optionally the local time of the event. */
  at: number;
  time?: number;
  /** Every offered time still to answer, when `time` is only the first. */
  times?: number[];
  undated?: boolean;
  action?: boolean;
};
export type NotificationItem = Notice & { read: boolean };
export type BellPreview = {
  userId: string;
  unread: number;
  items: NotificationItem[];
  follows: { kind: FollowKind; label: string; href: string }[];
  followingCount: number;
  followed: FollowedIds;
};
