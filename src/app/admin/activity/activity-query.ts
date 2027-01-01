import type { Prisma } from "@prisma/client";
import { ROLE } from "@/lib/constants";
import { adminHistoryWhere } from "@/lib/admin-history-filters";
import { singleSearchParam } from "@/lib/search-params";

export const topics = [
  { id: "stops", label: "Stops & reversals", keys: [
    "pauseDraft", "resumeDraft", "abortDraft", "voidCurrentLot", "undoLastSale",
    "cancelLobby", "cancelDuel", "cancelInhouseNight",
    "voidDuelResult", "voidLastResult", "reopenMatch", "removeGame",
    "returnToRegularSeason", "resetTiebreakerWeek", "discardWaitingDiscordPosts",
  ] },
  { id: "draft", label: "Draft", keys: [
    "setDraftNight", "setDraftSettings", "randomizeDraftOrder", "startDraft",
    "pauseDraft", "resumeDraft", "voidCurrentLot", "undoLastSale", "abortDraft",
    "openRollCall", "closeRollCall", "addCaptain", "removeCaptain", "changeCaptain",
  ] },
  { id: "matches", label: "Matches", keys: [
    "generateSchedule", "swapGroupTeams", "setMatchTime", "setMatchSchedule", "setWeekNight",
    "addSeasonBreak", "removeSeasonBreak", "startPlayoffs", "returnToRegularSeason",
    "scheduleTiebreakerWeek", "resetTiebreakerWeek", "recordResult", "reopenMatch",
    "removeGame", "correctGameIdentity", "importGameAction", "autoDetectAction",
  ] },
  { id: "discord", label: "Discord", keys: [
    "setDiscordWebhook", "clearDiscordWebhook", "setLeagueStatusWebhook", "clearLeagueStatusWebhook",
    "setInhouseWebhook", "clearInhouseWebhook", "setInhouseAlertWebhook", "clearInhouseAlertWebhook",
    "saveCaptainRole", "saveStandinRole", "saveInhouseBanRole", "setInhousePingRole",
    "syncCaptainRoleNow", "syncStandinRoleNow", "discardWaitingDiscordPosts", "announceMatchNightPollResult",
  ] },
  { id: "moderators", label: "By moderators", keys: [] },
];

const fields = ["q", "topic", "season", "action", "actor", "from", "to", "before", "after"] as const;
type Key = typeof fields[number];
export type Query = Partial<Record<Key, string | string[]>>;
type Filters = Record<Key, string>;

export function activityFilters(query: Query): Filters {
  const filters = Object.fromEntries(fields.map(key => [
    key, singleSearchParam(query[key])?.slice(0, 100) ?? "",
  ])) as Filters;
  if (!topics.some(t => t.id === filters.topic)) filters.topic = "";
  return filters;
}

/** Changing any filter returns to the newest matching page. Only pagination
 * sets a cursor and only one direction can be active at a time. */
export function activityHref(filters: Filters, changes: Partial<Filters> = {}) {
  const values = { ...filters, before: "", after: "", ...changes };
  const params = new URLSearchParams();
  for (const key of fields) if (values[key]) params.set(key, values[key]);
  return `/admin/activity${params.size ? `?${params}` : ""}`;
}

export function activityProblem(filters: Filters) {
  for (const date of [filters.from, filters.to]) {
    if (date && !adminHistoryWhere({ from: date }).createdAt) return "Choose a valid UTC date.";
  }
  if (filters.from && filters.to && filters.from > filters.to) {
    return "The start date must be on or before the end date.";
  }
  return null;
}

// SQLite uses case-insensitive LIKE for ASCII and has no mode option.
function contains(value: string) {
  return /^postgres(ql)?:/.test(process.env.DATABASE_URL ?? "")
    ? { contains: value, mode: "insensitive" as const }
    : { contains: value };
}

export function activityWhere(
  filters: Filters,
  cursor: { id: string; createdAt: Date } | null,
): Prisma.AdminActionWhereInput {
  const clauses: Prisma.AdminActionWhereInput[] = [];
  const topic = topics.find(t => t.id === filters.topic);
  if (topic) {
    const actions = { action: { in: topic.keys } };
    // Scheduling and clearing use the same key. Only the cancelled night
    // belongs in the recovery shortcut.
    clauses.push(topic.id === "moderators" ? { actorRole: ROLE.MODERATOR } : topic.id === "stops" ? { OR: [
      actions,
      { action: "setDraftNight", summary: { startsWith: "Cleared the scheduled draft night" } },
    ] } : actions);
  }
  if (filters.q) {
    const text = contains(filters.q);
    clauses.push({ OR: [
      { summary: text }, { actorName: text },
      { action: contains(filters.q.replace(/\s+/g, "")) },
    ] });
  }
  if (cursor) {
    const op = filters.after ? "gt" : "lt";
    // Preserve both sort keys even when a batch of entries has the same
    // timestamp. Keep this OR separate from free-text matching.
    clauses.push({ OR: [
      { createdAt: { [op]: cursor.createdAt } },
      { createdAt: cursor.createdAt, id: { [op]: cursor.id } },
    ] });
  }
  return {
    ...adminHistoryWhere(filters),
    ...(filters.actor && { actorName: contains(filters.actor) }),
    ...(filters.action && { action: contains(filters.action.replace(/\s+/g, "")) }),
    ...(clauses.length ? { AND: clauses } : {}),
  };
}

export function activityTitle(action: string) {
  const words = action.replace(/Action$/, "").replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .toLowerCase().replace(/\b(mmr|id)\b/g, key => key.toUpperCase()).replace(/\bdiscord\b/g, "Discord");
  return words.charAt(0).toUpperCase() + words.slice(1);
}
