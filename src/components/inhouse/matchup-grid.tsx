"use client";

import { Avatar, Badge, PlayerLink, RankMedal, RoleBadges } from "@/components/ui";
import { cn } from "@/lib/utils";
import { avgKnownMmr } from "@/lib/inhouse";
import {
  lobbyPlayerRow,
  type DotaLobbyPlayerView,
  type LobbySeatTone,
} from "@/lib/dota-lobby";
import { sideMeta, type RoomLobby } from "@/components/inhouse/shared";
import { LiveHero, LiveKda } from "@/components/inhouse/live-score";
import { TeamRoleNeeds } from "@/components/inhouse/team-role-needs";
import type { LiveInhouseGame } from "@/lib/live-game";

const SEAT_MARK: Record<
  LobbySeatTone,
  { glyph: string; glyphClass: string; textClass: string }
> = {
  seated: { glyph: "✓", glyphClass: "text-success", textClass: "text-success" },
  move: { glyph: "!", glyphClass: "text-accent", textClass: "text-accent" },
  waiting: { glyph: "…", glyphClass: "text-muted", textClass: "text-muted" },
  failed: {
    glyph: "×",
    glyphClass: "text-danger-soft",
    textClass: "text-danger-soft",
  },
};

/**
 * Both sides' rosters, shared by the Set up and Play screens, always side by
 * side: ten names on one screen. While the lobby bot reports who sits where
 * (`seats`), each player's seat is on their own row, so there is one list of
 * the ten to read, never a seat list and a roster to compare.
 */
export function MatchupGrid({
  lobby,
  myTeam = null,
  viewerId = null,
  needs = true,
  seats = null,
  live = null,
  voice,
}: {
  lobby: RoomLobby;
  /** The bot's seat list for this game (DotaLobbyControls `onSeats`). */
  seats?: readonly DotaLobbyPlayerView[] | null;
  /**
   * The game's live score. Its heroes and K/D/A take the place of positions
   * and medals, which are only for before the game, so no row grows.
   */
  live?: LiveInhouseGame | null;
  /** A side's voice channel, named in its header (players and admins). */
  voice?: (team: number) => string;
  /**
   * Each side's open positions ("Needs Pos 5"). On while the game is being
   * set up (who flexes is still to settle); off once it is under way, where
   * the hint is only a leftover from the draft.
   */
  needs?: boolean;
  /** The viewer's own side, tagged "Your team" (null for a spectator). */
  myTeam?: number | null;
  viewerId?: string | null;
}) {
  const seatOf = new Map(
    (seats ?? []).flatMap((s) => (s.userId ? [[s.userId, s] as const] : [])),
  );
  return (
    <div className="grid min-w-0 grid-cols-2 gap-2 lg:gap-3">
      {lobby.teams.map((t) => {
        const meta = sideMeta(t.isRadiant);
        const roster = t.captain ? [t.captain, ...t.players] : t.players;
        // Shared with the drafting columns and the balance banner — this grid
        // used to average the unknowns in as zeroes and disagree with both.
        const avgMmr = avgKnownMmr(roster.map((p) => p.mmr));
        const seated = roster.filter((p) => {
          const seat = seatOf.get(p.userId);
          return seat && seat.seat === seat.side;
        }).length;
        const mine = myTeam === t.team;
        const playing = live && !live.drafting ? live : null;
        return (
          <section
            key={t.team}
            aria-label={`${meta.name} roster`}
            className={cn(
              "min-w-0 overflow-hidden rounded-xl border bg-surface/90",
              meta.ring,
            )}
          >
            <div className={cn("border-b border-line px-2 py-1 sm:px-3 sm:py-1.5", mine && meta.chip)}>
              <div className="flex min-w-0 items-center gap-1.5 text-sm leading-5 text-fg">
                <span aria-hidden className={cn("h-2 w-2 shrink-0 rounded-full", meta.dot)} />
                <span className="font-semibold">{meta.name}</span>
                {mine ? (
                  <span className="truncate text-[11px] font-medium text-accent">
                    <span className="max-sm:hidden">Your team</span>
                    <span className="sm:hidden">You</span>
                  </span>
                ) : null}
                {playing ? (
                  <span
                    role="img"
                    aria-label={`${playing.kills[t.isRadiant ? 0 : 1]} kills`}
                    className="ml-auto shrink-0 font-display text-xl font-bold leading-5 tabular-nums"
                  >
                    {playing.kills[t.isRadiant ? 0 : 1]}
                  </span>
                ) : (
                  <span className="ml-auto shrink-0 text-[11px] tabular-nums text-muted">
                    {seatOf.size > 0
                      ? `${seated}/${roster.length} in`
                      : avgMmr > 0
                        ? `avg ${avgMmr}`
                        : null}
                  </span>
                )}
              </div>
              {voice ? (
                <p className="flex min-w-0 items-center gap-1 text-[11px] leading-4 text-fg">
                  <svg
                    aria-hidden
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="size-3 shrink-0 text-muted"
                  >
                    <path d="M2.5 6v4h2.5l3.5 3V3L5 6H2.5ZM11 5.5q1.8 2.5 0 5M13 3.5q3 4.5 0 9" />
                  </svg>
                  <span className="sr-only">Voice channel: </span>
                  <span className="truncate">{voice(t.team)}</span>
                </p>
              ) : null}
              {/* Teams are locked, but a side with nobody on Pos 5 still wants
                  to know who flexes before the game. */}
              {needs ? (
                <TeamRoleNeeds members={roster} inline onlyOpen={!!voice} />
              ) : null}
            </div>
            <ul className="p-1 sm:p-1.5">
              {roster.map((p, i) => {
                const seat = seatOf.get(p.userId);
                const row = seat ? lobbyPlayerRow(seat) : null;
                const mark = row ? SEAT_MARK[row.tone] : null;
                const line = playing?.players[p.userId];
                return (
                  <li
                    key={p.userId}
                    className={cn(
                      "flex items-center gap-1.5 rounded-md px-1 text-[13px] sm:px-1.5 lg:text-sm",
                      row ? "h-8 tall:h-9 lg:h-9 lg:tall:h-10"
                        : "h-6 tall:h-[1.875rem] lg:h-8 lg:tall:h-10",
                      row?.tone === "move" && "bg-accent/10",
                    )}
                  >
                    {mark ? (
                      <span
                        aria-hidden
                        className={cn("w-3 shrink-0 text-center text-xs font-bold", mark.glyphClass)}
                      >
                        {mark.glyph}
                      </span>
                    ) : null}
                    {line ? <LiveHero heroId={line.heroId} /> : null}
                    <Avatar name={p.name} src={p.avatar} size={24} className="max-lg:hidden" />
                    <span className="min-w-6 flex-1">
                      <span className="flex min-w-0 items-center gap-1 leading-4">
                        <span className="flex min-w-6 flex-1 items-baseline gap-1">
                          <PlayerLink
                            userId={p.userId}
                            className={cn(
                              "block min-w-6 truncate",
                              p.userId === viewerId && "max-sm:text-accent",
                            )}
                          >
                            {p.name}
                          </PlayerLink>
                          {p.userId === viewerId ? (
                            <span className="shrink-0 text-[11px] text-muted max-sm:sr-only">
                              (you)
                            </span>
                          ) : null}
                        </span>
                        {i === 0 && !line ? (
                          <Badge
                            tone={meta.badge}
                            className="shrink-0 px-1 py-0 text-[10px] leading-4"
                          >
                            C
                          </Badge>
                        ) : null}
                        {line ? <LiveKda line={line} /> : (
                          <RoleBadges
                            roles={p.roles}
                            ranked={p.rolesRanked}
                            labelled
                            className="shrink-0 flex-nowrap gap-0.5"
                            pillClassName="h-4 min-w-3.5 px-0.5 text-[10px]"
                          />
                        )}
                      </span>
                      {row && mark ? (
                        <span
                          title={row.text}
                          className={cn("block truncate text-[11px] leading-3.5", mark.textClass)}
                        >
                          <span aria-hidden>{row.short}</span>
                          <span className="sr-only">{row.text}</span>
                        </span>
                      ) : null}
                    </span>
                    {line ? null : (
                      <span className="contents max-sm:hidden">
                        <RankMedal rankTier={p.rankTier} size={18} />
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
