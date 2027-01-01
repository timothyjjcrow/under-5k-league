import { parsePubStats, poolPubRecord, pubCheckedAgo, pubLastPlayed } from "./pub-stats";
import { pubHeroRows, pubScoutHasReads } from "./pub-scout";

/**
 * What a player's stored pub snapshot may show on their pages. The record,
 * the scouting read and the recent heroes belong to an ACTIVE signup, the
 * people captains scout and the admin sync keeps refreshing, and to a player
 * who has never been in a season: someone new to the inhouse queue, looked
 * up before their first game (Tim, 2027-01-01). Their snapshot is from their
 * sign-in, so the page says how old it is. Anyone else's can be months old
 * and isn't shown as if it were current. The all-time heroes age slowly and
 * show for everyone, dated.
 */
export function profilePubs(
  user: { pubStats: string | null; pubStatsAt: Date | null },
  current: boolean,
  nowMs: number,
) {
  const record = current ? poolPubRecord(user.pubStats, user.pubStatsAt) : null;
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
