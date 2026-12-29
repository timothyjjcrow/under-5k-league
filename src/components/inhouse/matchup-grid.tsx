"use client";

import {
  Avatar,
  Badge,
  PlayerLink,
  RankBadge,
  RoleBadges,
} from "@/components/ui";
import { cn } from "@/lib/utils";
import { avgKnownMmr } from "@/lib/inhouse";
import { sideMeta, type RoomLobby } from "@/components/inhouse/shared";
import { TeamRoleNeeds } from "@/components/inhouse/team-role-needs";

/**
 * Both sides' rosters, shared by the Set up and Play screens. `rail` stacks
 * them from xl, where they sit in a column beside the setup card.
 */
export function MatchupGrid({
  lobby,
  rail = false,
  myTeam = null,
  needs = true,
}: {
  lobby: RoomLobby;
  rail?: boolean;
  /**
   * Each side's open positions ("Needs Pos 5"). On while the game is being
   * set up (who flexes is still to settle); off once it is under way, where
   * the hint is only a leftover from the draft.
   */
  needs?: boolean;
  /** The viewer's own side, tagged "Your team" (null for a spectator). */
  myTeam?: number | null;
}) {
  return (
    <div
      className={cn(
        // Side by side on a phone too: ten names on one screen.
        "grid min-w-0 grid-cols-2 gap-2 sm:gap-3",
        rail && "xl:grid-cols-1",
      )}
    >
      {lobby.teams.map((t) => {
        const meta = sideMeta(t.isRadiant);
        const roster = t.captain ? [t.captain, ...t.players] : t.players;
        // Shared with the drafting columns and the balance banner — this grid
        // used to average the unknowns in as zeroes and disagree with both.
        const avgMmr = avgKnownMmr(roster.map((p) => p.mmr));
        return (
          <div
            key={t.team}
            className={cn(
              "min-w-0 rounded-[var(--radius)] border bg-surface/80",
              meta.ring,
            )}
          >
            <div className="flex flex-wrap items-center justify-between gap-x-2 border-b border-line px-3 py-2 sm:px-4 sm:py-2.5">
              <div className="flex flex-wrap items-center gap-x-2 font-semibold">
                <span className={cn("h-2.5 w-2.5 rounded-full", meta.dot)} />
                {meta.name}
                {myTeam === t.team ? (
                  <span className="text-xs font-medium text-accent">
                    Your team
                  </span>
                ) : null}
              </div>
              {avgMmr > 0 ? (
                <span className="text-xs text-muted">avg {avgMmr} MMR</span>
              ) : null}
            </div>
            {/* Teams are locked, but a side with nobody on Pos 5 still wants
                to know who flexes before the game. */}
            {needs ? <TeamRoleNeeds members={roster} /> : null}
            <div className="space-y-1.5 px-2.5 py-2.5 sm:px-3">
              {roster.map((p, i) => (
                <div key={p.userId} className="flex items-center gap-2 text-sm">
                  <Avatar name={p.name} src={p.avatar} size={24} className="max-sm:hidden" />
                  <span className="min-w-6 flex-1">
                    <PlayerLink userId={p.userId} className="block truncate">
                      {p.name}
                    </PlayerLink>
                    <RoleBadges
                      roles={p.roles}
                      ranked={p.rolesRanked}
                      labelled
                      className="mt-0.5"
                    />
                  </span>
                  {i === 0 ? <Badge tone={meta.badge}>C</Badge> : null}
                  <span className="contents max-sm:hidden">
                    <RankBadge rankTier={p.rankTier} />
                  </span>
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
