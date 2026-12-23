import { listPage } from "@/lib/list-page";
import { singleSearchParam } from "@/lib/search-params";

export type ScrimHistoryQuery = {
  team?: string | string[];
  opponent?: string | string[];
  historyPage?: string | string[];
};

export function scrimHistoryHref(seasonId: string, teamId?: string, page = 1, opponentId?: string) {
  const query = new URLSearchParams({ season: seasonId });
  if (teamId) query.set("team", teamId);
  if (opponentId) query.set("opponent", opponentId);
  if (page > 1) query.set("historyPage", String(page));
  return `/scrims?${query}#history`;
}

export function scrimResultHref(id: string, teamId: string | undefined, page: number, opponentId?: string) {
  const query = new URLSearchParams({ historyPage: String(page) });
  if (teamId) query.set("team", teamId);
  if (opponentId) query.set("opponent", opponentId);
  return `/scrims/${id}?${query}`;
}

// Carry only the history filters, never an arbitrary redirect destination.
export function scrimReturnHref(seasonId: string, query: ScrimHistoryQuery) {
  if (!query.historyPage) return `/scrims?season=${encodeURIComponent(seasonId)}`;
  return scrimHistoryHref(
    seasonId,
    singleSearchParam(query.team) ?? undefined,
    listPage(query.historyPage),
    singleSearchParam(query.opponent) ?? undefined,
  );
}
