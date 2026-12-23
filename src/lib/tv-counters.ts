import { tvEvents, type TvEvent } from "./tv-events";

// The two self-hosted leagues have independent processes. Share the same
// small map between the route and the admin page across Next bundles.
type Totals = { since: number; counts: Partial<Record<TvEvent, number>> };
const server = globalThis as typeof globalThis & { leagueTvTotals?: Totals };

export function tvTotals() {
  return server.leagueTvTotals ??= { since: Date.now(), counts: {} } as Totals;
}

export function recordTvEvent(value: string | null) {
  if (!value || !Object.hasOwn(tvEvents, value)) return false;
  const event = value as TvEvent;
  const { counts } = tvTotals();
  counts[event] = (counts[event] ?? 0) + 1;
  return true;
}
