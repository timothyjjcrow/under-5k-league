import { parsePubStats, poolPubRecord, pubCheckedAgo, pubLastPlayed } from "./pub-stats";
import { pubHeroRows, pubScoutHasReads } from "./pub-scout";

/**
 * What a player's stored pub snapshot may show on their pages. The record,
 * the scouting read and the recent heroes belong to an ACTIVE signup, the
 * people captains scout and the admin sync keeps refreshing; anyone else's
 * snapshot can be months old, so it isn't shown as if it were current. The
 * all-time heroes age slowly and show for everyone, dated.
 */
export function profilePubs(
  user: { pubStats: string | null; pubStatsAt: Date | null },
  activeSignup: boolean,
  nowMs: number,
) {
  const record = activeSignup ? poolPubRecord(user.pubStats, user.pubStatsAt) : null;
  const scout = record?.scout && pubScoutHasReads(record.scout) ? record.scout : null;
  return {
    record,
    lastPlayed: record ? pubLastPlayed(record, nowMs) : null,
    scout,
    recentHeroes: record?.scout ? pubHeroRows(record.scout) : [],
    recentLabel: record?.scout ? `last ${record.scout.games} games` : null,
    allTimeHeroes: parsePubStats(user.pubStats)?.topHeroes ?? [],
    checkedLabel: pubCheckedAgo(user.pubStatsAt?.getTime() ?? null, nowMs),
  };
}
