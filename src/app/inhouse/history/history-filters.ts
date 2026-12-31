import type { Prisma } from "@prisma/client";
import { INHOUSE_DUEL_STATUS, INHOUSE_STATUS } from "@/lib/constants";
import { singleSearchParam } from "@/lib/search-params";

export type HistoryQuery = {
  q?: string | string[];
  mine?: string | string[];
  page?: string | string[];
  game?: string | string[];
  player?: string | string[];
  ladder?: string | string[];
  month?: string | string[];
};

export type HistoryFilters = { q: string; mine: boolean; player?: string; monthly?: boolean; month?: string };

/** A finished month's board, "2026-11"; anything else is the current one. */
export function monthParam(value: string | string[] | undefined): string | undefined {
  const month = singleSearchParam(value);
  return month && /^\d{4}-\d{2}$/.test(month) ? month : undefined;
}

export function historyFilters(query: HistoryQuery, signedIn: boolean): HistoryFilters {
  const player = singleSearchParam(query.player);
  const month = monthParam(query.month);
  return {
    ...(player && player.length <= 128 && { player, ...(query.ladder === "month" && { monthly: true, ...(month && { month }) }) }),
    q: singleSearchParam(query.q)?.slice(0, 80) ?? "",
    mine: signedIn && query.mine === "1",
  };
}

export function historyHref(
  path: string,
  { q, mine, player, monthly, month }: HistoryFilters,
  page = 1,
  game?: string,
) {
  const params = new URLSearchParams();
  if (player) params.set("player", player);
  if (player && monthly) params.set("ladder", "month");
  if (player && monthly && month) params.set("month", month);
  if (q) params.set("q", q);
  if (mine) params.set("mine", "1");
  if (page > 1) params.set("page", String(page));
  if (game) params.set("game", game);
  return params.size ? `${path}?${params}` : path;
}

export function ladderReturnHref({ player, monthly, month }: HistoryFilters, duels: boolean) {
  const params = new URLSearchParams();
  if (monthly && !duels) params.set("ladder", "month");
  if (monthly && month && !duels) params.set("month", month);
  if (player) params.set(duels ? "duelist" : "rankPlayer", player);
  const board = duels ? "inhouse-1v1" : "inhouse-ladder";
  return `/inhouse${params.size ? "?" + params : ""}#${board}${player ? "-row" : ""}`;
}

// SQLite already uses case-insensitive LIKE for ASCII and has no mode
// option. PostgreSQL needs Prisma's insensitive mode for the same lookup.
function playerName(q: string) {
  return /^(postgres|postgresql):/.test(process.env.DATABASE_URL ?? "")
    ? { contains: q, mode: "insensitive" as const }
    : { contains: q };
}

// Separate AND clauses let a viewer look up games they shared with another player.
export function lobbyWhere({ q, mine, player }: HistoryFilters, viewerId?: string): Prisma.InhouseLobbyWhereInput {
  return {
    status: INHOUSE_STATUS.COMPLETED,
    ...(player && { AND: { players: { some: { userId: player } } } }),
    ...(mine && viewerId && { players: { some: { userId: viewerId } } }),
    ...(q && {
      OR: [
        { dotaMatchId: q },
        { players: { some: { user: { name: playerName(q) } } } },
      ],
    }),
  };
}

export function duelWhere({ q, mine, player }: HistoryFilters, viewerId?: string): Prisma.InhouseDuelWhereInput {
  const participant = (id: string) => ({ OR: [{ radiantUserId: id }, { direUserId: id }] });
  return {
    status: INHOUSE_DUEL_STATUS.COMPLETED,
    ...(player ? {
      AND: [participant(player), ...(mine && viewerId ? [participant(viewerId)] : [])],
    } : mine && viewerId ? { AND: participant(viewerId) } : {}),
    ...(q && {
      OR: [
        { dotaMatchId: q },
        { radiantUser: { name: playerName(q) } },
        { direUser: { name: playerName(q) } },
      ],
    }),
  };
}
