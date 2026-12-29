import { nameMatchesQuery } from "@/lib/name-search";

export type ReviewFacts = {
  name: string;
  needsReview: boolean;
  volunteered: boolean;
  linked: boolean;
  flagged: boolean;
  mmr: number;
  team?: string;
  freeAgent?: boolean;
  /** What they are to the season. A player when absent. */
  kind?: "captain" | "player" | "standin" | "removed";
};

const reviewGroups = ["all", "review", "volunteer", "captain", "player", "free", "standin", "unlinked", "flagged", "removed"] as const;
export type ReviewGroup = (typeof reviewGroups)[number];
export type ReviewSort = "default" | "name" | "high" | "low";

export function inReviewGroup(row: ReviewFacts, group: ReviewGroup) {
  const { kind = "player" } = row;
  // A removed signup is out of the league: only its own view (and a search of
  // everyone) lists it, never a queue that asks for work.
  if (kind === "removed") return group === "all" || group === "removed";
  switch (group) {
    case "all": return true;
    case "captain": return kind === "captain";
    case "player": return kind === "player";
    case "standin": return kind === "standin";
    case "removed": return false;
    case "review": return row.needsReview;
    case "volunteer": return row.volunteered;
    case "unlinked": return !row.linked;
    case "flagged": return row.flagged;
    case "free": return row.freeAgent === true;
  }
}

export function signupReview<T extends ReviewFacts>(
  rows: T[], group: ReviewGroup, query: string, order: ReviewSort,
) {
  const counts = reviewGroups.map(id => ({
    id, count: rows.filter(row => inReviewGroup(row, id)).length,
  }));
  const active = counts.some(c => c.id === group && c.count) ? group : "all";
  const ordered = order === "default" ? rows : [...rows].sort((a, b) => {
    if (order !== "name") {
      if (!!a.mmr !== !!b.mmr) return a.mmr ? -1 : 1;
      if (a.mmr !== b.mmr) return order === "high" ? b.mmr - a.mmr : a.mmr - b.mmr;
    }
    return a.name.localeCompare(b.name);
  });
  const visible = new Set(ordered.filter(row =>
    inReviewGroup(row, active) && nameMatchesQuery(`${row.name} ${row.team ?? ""}`, query),
  ));
  return { counts, active, ordered, visible };
}
