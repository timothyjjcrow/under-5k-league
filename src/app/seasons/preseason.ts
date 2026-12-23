import { SEASON_STATUS } from "@/lib/constants";

// During signups a team can be just its captain. A table of zeroes in
// draft order would imply those teams had earned their positions.
export function preseasonAction(
  season: { status: string; isActive: boolean },
  matchCount: number,
) {
  if (!season.isActive || matchCount > 0) return null;
  if (season.status === SEASON_STATUS.SIGNUPS) {
    return { href: "/players", label: "Player pool" };
  }
  if (season.status === SEASON_STATUS.DRAFT) {
    return { href: "/draft", label: "Draft room" };
  }
  return null;
}
