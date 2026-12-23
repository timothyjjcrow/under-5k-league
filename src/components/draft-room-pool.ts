import { filterAndSortPlayers, type FilterablePlayer, type PoolFilter } from "@/lib/player-pool";

// Pins are preferences, never a second source of draftable players. Rebuild
// the intersection from each room update so a sale or undo applies at once.
export function draftPoolView<T extends FilterablePlayer & { userId: string }>(
  available: T[],
  pinned: readonly string[],
  filter: Pick<PoolFilter, "query" | "role" | "sort"> & { savedOnly: boolean },
) {
  const pins = new Set(pinned);
  const saved = available.filter((player) => pins.has(player.userId));
  return {
    savedCount: saved.length,
    savedIds: pins,
    shown: filterAndSortPlayers(filter.savedOnly ? saved : available, filter),
  };
}
