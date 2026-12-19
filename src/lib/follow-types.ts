export const followKinds = ["player", "team", "streamer"] as const;
export const followLabels = {
  start: "Series start",
  live: "Live broadcasts",
  result: "Final scores",
  record: "League records",
  highlight: "Approved highlights",
};
export type FollowKind = typeof followKinds[number];
export type FollowCategory = keyof typeof followLabels;
export type FollowTarget = { kind: FollowKind; subjectId: string };
export type LiveFollow = { login: string; matchId: string };
export function followHref({ kind, subjectId }: FollowTarget) {
  if (kind === "streamer") return "/watch";
  return (kind === "team" ? "/teams/" : "/players/") + encodeURIComponent(subjectId);
}
export type FollowEvent = {
  key: string; category: FollowCategory; at: number; matchId: string;
  title: string; safeTitle: string; href: string; targets: FollowTarget[];
};
export type FollowRow = {
  id: string; userId: string; kind: string; subjectId: string; label: string;
  categories: string; discordId: string | null; hideScores: boolean; updatedAt: Date;
};
export type FollowView = FollowTarget & {
  id: string; label: string; categories: FollowCategory[]; discord: boolean; hideScores: boolean; revision: string;
};
export const categoryKeys = Object.keys(followLabels) as FollowCategory[];
export function allowedCategories(kind: FollowKind): FollowCategory[] {
  return kind === "streamer" ? ["live"] : [...categoryKeys];
}
export function matchingFollowRules(rows: readonly FollowRow[], event: FollowEvent, discord = false) {
  return rows.filter(row => (!discord || !!row.discordId) && row.updatedAt.getTime() <= event.at &&
    row.categories.split(",").includes(event.category) && event.targets.some(t => t.kind === row.kind && t.subjectId === row.subjectId));
}
