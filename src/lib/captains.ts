// When My Team (/my-team) is offered: one rule for the header link, the phone
// tab, Home's cards and the page itself, so no surface links a page with
// nothing on it. Captains was a page of its own until 2026-12-28; its
// controls are My Team's now, and /captains links still land on them.

import { SEASON_STATUS } from "./constants";

export const MY_TEAM_HREF = "/my-team";

/**
 * The viewer's team is in the active season, hasn't withdrawn, and the
 * season isn't over. From signups (a designated captain's team exists before
 * the draft) through the playoffs; a finished season has nothing left to
 * play or manage, and an archived season takes no writes.
 */
export function myTeamOpen(
  season: { isActive: boolean; status: string },
  team: { withdrawn: boolean } | null,
): boolean {
  return (
    !!team &&
    !team.withdrawn &&
    season.isActive &&
    season.status !== SEASON_STATUS.COMPLETE
  );
}

/** What My Team has open: one fixture's and one scrim's controls. */
export type CaptainsSelection = {
  match?: string | null;
  scrim?: string | null;
};

/**
 * A link into My Team that keeps what is open: picking a scrim
 * must not close the fixture the captain was working on, nor the other way
 * round. `anchor` scrolls to one card.
 */
export function captainsHref(
  selection: CaptainsSelection = {},
  anchor?: string,
): string {
  const query = [
    selection.match ? `match=${encodeURIComponent(selection.match)}` : null,
    selection.scrim ? `scrim=${encodeURIComponent(selection.scrim)}` : null,
  ]
    .filter((part) => part !== null)
    .join("&");
  return `${MY_TEAM_HREF}${query ? `?${query}` : ""}${anchor ? `#${anchor}` : ""}`;
}

/** My Team's own anchors (the match cards keep `MATCH_ANCHOR`). */
export const CAPTAINS_ANCHOR = {
  needsYou: "needs-you",
  matches: "matches",
  scrims: "scrims",
  scrimDesk: "scrim-desk",
  /** The captain's name, logo and coaches (the Manage tab). */
  team: "team",
  roster: "roster",
} as const;

/**
 * Where a to-do lands on My Team: that match's controls, scrolled
 * to one card when `anchor` is given.
 */
export function captainsMatchHref(matchId: string, anchor?: string): string {
  return captainsHref({ match: matchId }, anchor);
}
