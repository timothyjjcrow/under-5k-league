/**
 * What a visitor follows, as ids the pages can match against their own lists.
 * Teams and players use league ids; a channel uses its owner's user id, which
 * survives a Twitch rename. `alerts` lists the followed ids (any kind) that
 * send alerts.
 */
export type FollowedKind = "teams" | "players" | "channels";
export type FollowedIds = Record<FollowedKind | "alerts", string[]>;

export const followedKinds = ["teams", "players", "channels"] as const satisfies readonly FollowedKind[];

const ids = (value: unknown): string[] => Array.isArray(value)
  ? [...new Set(value.filter((id): id is string => typeof id === "string" && id.trim().length > 0))]
  : [];

/** A stored list of ids; unreadable is empty. */
export const parseIdList = (raw: string | null) => ids(json(raw));

function json(raw: string | null | undefined): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/** Anything unreadable is an empty list: a storage fault never blocks a page. */
export function parseFollowedIds(raw: string | null | undefined): FollowedIds {
  const value = json(raw);
  const saved = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  return {
    teams: ids(saved.teams), players: ids(saved.players),
    channels: ids(saved.channels), alerts: ids(saved.alerts),
  };
}

export function toggleFollowed(current: FollowedIds, kind: FollowedKind, id: string): FollowedIds {
  const on = !current[kind].includes(id);
  return {
    ...current,
    [kind]: on ? [...current[kind], id] : current[kind].filter(other => other !== id),
    alerts: current.alerts.filter(other => other !== id),
  };
}

/**
 * The pins, saved players and starred channels browsers kept before there was
 * one Follow button (until 2026-12-28), as one list. Team and player pins had
 * a key per season, and the inhouse ladders had their own.
 */
export function followsFromOldPins(entries: readonly (readonly [string, string | null])[]): FollowedIds {
  const all: FollowedIds = { teams: [], players: [], channels: [], alerts: [] };
  for (const [key, raw] of entries) {
    const kind = key.startsWith("ggd2l:team-pins:") ? "teams"
      : key.startsWith("ggd2l:player-pins:") ? "players"
        : key === "ggd2l:tv-channels" ? "channels" : null;
    if (kind) all[kind] = ids([...all[kind], ...ids(json(raw))]);
  }
  return all;
}
