"use client";

import { useState } from "react";
import {
  Avatar,
  Badge,
  PlayerLink,
  RankMedal,
  RoleBadges,
  buttonClasses,
} from "@/components/ui";
import { cn } from "@/lib/utils";
import { useBannerOffscreen } from "@/components/room-clock";
import {
  avgKnownMmr,
  inhouseTeamRoleNeeds,
  mmrBalance,
} from "@/lib/inhouse";
import {
  captainsReveal,
  draftTurn,
  draftTurnText,
  inhousePickOrder,
  lastDraftPick,
  teamPickNumbers,
} from "@/lib/inhouse-room-view";
import { DOTA_ROLES, parseRoleOrder, rolesAccessibleName } from "@/lib/roles";
import type { InhouseState } from "@/lib/inhouse-service";
import { SecondsClock } from "@/components/inhouse/clocks";
import {
  returnToStage,
  sideMeta,
  type LobbyTeam,
  type Player,
  type RoomLobby,
  type RoomMe,
} from "@/components/inhouse/shared";
import { TeamRoleNeeds, rosterOf } from "@/components/inhouse/team-role-needs";

export function DraftView({
  state,
  me,
  lobby,
  offset,
  selected,
  setSelected,
  pending,
  act,
  clockBar = true,
}: {
  state: InhouseState;
  me: RoomMe;
  lobby: RoomLobby;
  offset: number;
  selected: string | null;
  setSelected: (id: string | null) => void;
  pending: boolean;
  act: (body: Record<string, unknown>) => void;
  /**
   * Pin a compact clock bar under the header when the banner scrolls away.
   * Off for a game the viewer only watches beside their own (or beside the
   * other live game), where a second pinned bar would cover the first.
   */
  clockBar?: boolean;
}) {
  const { teamSize } = state;
  // Keep every player available. A focus highlights matching positions
  // without hiding options or moving targets while the clock runs.
  const [focus, setFocus] = useState<string | null>(null);
  const position = DOTA_ROLES.find(role => role.key === focus);
  const matches = lobby.pool.filter(p => focus && parseRoleOrder(p.roles).includes(focus));
  // Same mobile treatment as the league draft room: when the pick-clock
  // banner scrolls away, a compact fixed bar keeps the clock visible.
  const { ref: clockRef, offscreen } = useBannerOffscreen(clockBar, ".inhouse-title");
  const onClockTeam = lobby.teams.find((t) => t.team === lobby.pickTeam);
  const onClockSide = onClockTeam ? sideMeta(onClockTeam.isRadiant) : null;
  // The positions the team on the clock still lacks, so its captain can see
  // which pool players would round it out ("fills 4" on their rows).
  const onClockNeeds = onClockTeam
    ? inhouseTeamRoleNeeds(rosterOf(onClockTeam)).open
    : [];
  // "Pick 4 of 8" — captains fill one slot each, the rest are drafted.
  const totalPicks = 2 * (teamSize - 1);
  const picksMade = lobby.teams.reduce((s, t) => s + t.players.length, 0);
  const pickNo = Math.min(picksMade + 1, totalPicks);
  // The whole snake order, and where the viewer's own picks fall in it.
  const order = inhousePickOrder(teamSize);
  const turnText = draftTurnText(
    draftTurn({
      order,
      picksMade,
      pickTeam: lobby.pickTeam,
      myCaptainTeam: me.isCaptain ? me.myTeam : null,
    }),
  );
  const last = lastDraftPick(lobby.teams);
  // The draft's opening card: the captains, their sides and who picks
  // first, until the first pick lands.
  const reveal = captainsReveal({
    teams: lobby.teams,
    pickTeam: lobby.pickTeam,
    picksMade,
  });
  const first = reveal?.find((tile) => tile.firstPick);
  const teamByNumber = (n: number) => lobby.teams.find((t) => t.team === n);

  // Live balance-of-power line: how the two sides' average MMR compares as
  // picks come in.
  const sideMmrs = (t: LobbyTeam) =>
    (t.captain ? [t.captain, ...t.players] : t.players).map((p) => p.mmr);
  const balance = mmrBalance(
    sideMmrs(lobby.teams[0]),
    sideMmrs(lobby.teams[1]),
  );
  const leader =
    balance.diff > 0
      ? lobby.teams[0]
      : balance.diff < 0
        ? lobby.teams[1]
        : null;
  const balanceLabel =
    balance.avg1 > 0 && balance.avg2 > 0
      ? leader
        ? `${sideMeta(leader.isRadiant).name} ahead by ${Math.abs(balance.diff)} avg MMR`
        : "Teams dead even on MMR"
      : null;

  return (
    <div className="space-y-2 lg:space-y-3">
      {/* Compact fixed bar while the pick clock is scrolled away — the 60s
          auto-pick clock must never be invisible mid-draft. top-16 matches
          the 64px header (see useBannerOffscreen). */}
      {offscreen ? (
        <button
          type="button"
          onClick={() => returnToStage(lobby.id)}
          aria-label="Back to the pick clock"
          data-inhouse-clock-bar="stage"
          className="fixed inset-x-0 top-16 z-20 border-b border-line bg-bg/90 text-left backdrop-blur"
        >
          <div className="mx-auto flex h-11 w-full max-w-7xl items-center justify-between gap-3 px-4 text-sm sm:px-6 lg:px-8">
            <span className="flex min-w-0 items-center gap-2">
              <span aria-hidden>⏱</span>
              <span className="truncate font-medium">
                {me.isOnClock ? (
                  <>Your pick</>
                ) : (
                  `${lobby.onClockCaptain?.name ?? "—"} picking`
                )}
              </span>
              <span className="shrink-0 text-xs text-muted tabular-nums">
                {pickNo}/{totalPicks}
              </span>
            </span>
            <SecondsClock
              endsAtMs={lobby.pickEndsAt}
              offsetMs={offset}
              urgentAt={10}
              label={(s) => `${s} seconds left on the pick clock`}
            />
          </div>
        </button>
      ) : null}

      {/* The turn and its clock in one short card. */}
      <section
        id={`stage-${lobby.id}`}
        tabIndex={-1}
        aria-label="Draft"
        className={cn(
          "scroll-mt-36 rounded-xl border px-3 py-1.5 sm:px-4 sm:py-3",
          me.isOnClock
            ? "border-accent/60 bg-gradient-to-br from-accent/15 via-surface to-surface"
            : cn("bg-surface/90", onClockSide?.ring ?? "border-line"),
        )}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display text-lg font-semibold leading-tight [overflow-wrap:anywhere] sm:text-xl">
              {me.isOnClock ? (
                (turnText ?? "You’re on the clock")
              ) : (
                <>
                  <span className="text-muted">On the clock: </span>
                  {lobby.onClockCaptain?.name ?? "—"}
                </>
              )}
            </h2>
            <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted tabular-nums">
              {me.isOnClock ? (
                <span className="font-semibold text-accent">Your pick</span>
              ) : null}
              <span>
                Pick {pickNo} of {totalPicks}
              </span>
              {me.isOnClock ? (
                <span className="max-sm:hidden">Tap a player, then Draft</span>
              ) : turnText ? (
                <span className="font-semibold text-accent">{turnText}</span>
              ) : null}
            </p>
          </div>
          <SecondsClock
            prominent
            clockRef={clockBar ? clockRef : undefined}
            endsAtMs={lobby.pickEndsAt}
            offsetMs={offset}
            urgentAt={10}
            label={(s) => `${s} seconds left on the pick clock`}
            className="px-2.5 py-1 text-2xl sm:px-3 sm:text-3xl"
          />
        </div>

        {/* Label each pick so the order still reads without red/green vision.
            Only where the window has room: on a phone each side's empty slots
            carry their pick numbers, which is the same order. */}
        <ol aria-label="Pick order" className="mt-2 hidden gap-1 md:flex">
          {order.map((n, i) => {
            const team = teamByNumber(n);
            const radiant = team?.isRadiant ?? n === 1;
            const state =
              i < picksMade ? "made" : i === picksMade ? "on the clock" : "to come";
            return (
              <li
                key={i}
                aria-label={`Pick ${i + 1}: ${sideMeta(radiant).name}, ${state}`}
                aria-current={i === picksMade ? "step" : undefined}
                title={`Pick ${i + 1} · ${sideMeta(radiant).name} · ${state}`}
                className={cn(
                  "flex h-6 min-w-0 flex-1 items-center justify-center gap-1 rounded-md border text-xs font-medium",
                  sideMeta(radiant).chip,
                  state === "on the clock" &&
                    "border-accent bg-accent text-black ring-1 ring-accent",
                )}
              >
                <span aria-hidden>{sideMeta(radiant).name}</span>
                {i < picksMade && <span aria-hidden>✓</span>}
              </li>
            );
          })}
        </ol>
        {/* How the coin toss came out, until the first pick; then the last
            pick and how the sides compare. */}
        <p className="mt-1 flex flex-wrap justify-between gap-x-4 text-xs text-muted">
          {reveal ? (
            <span className="min-w-0">
              Coin toss:{" "}
              <span className="font-medium text-fg">{first?.captain.name}</span>{" "}
              is {sideMeta(first?.isRadiant ?? false).name} and picks first.
            </span>
          ) : last ? (
            <span className="min-w-0 truncate">
              Last pick:{" "}
              <span className="font-medium text-fg">
                {last.team.captain?.name ?? sideMeta(last.team.isRadiant).name}
              </span>{" "}
              took{" "}
              <span className="font-medium text-fg">{last.player.name}</span>
            </span>
          ) : null}
          {balanceLabel ? (
            <span className="max-md:hidden">{balanceLabel}</span>
          ) : null}
        </p>
        {me.isAdmin && !me.isOnClock ? (
          <p role="note" className="mt-1 text-xs text-info-soft">
            <strong>Admin recovery:</strong> you can draft for{" "}
            {lobby.onClockCaptain?.name ?? "the current captain"}.
          </p>
        ) : null}
      </section>

      {/* The whole draft on one screen (Tim, 2026-12-30): both sides and
          everyone still to pick, with nothing to scroll to. On a phone the
          sides sit above the pool: they never change height, so the pool
          shrinks under the thumb and no pick moves the names above it. From
          lg the pool goes between them. */}
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.7fr)_minmax(0,1fr)] lg:gap-3">
        {lobby.teams.map((team, i) => (
          <TeamColumn
            key={team.team}
            team={team}
            teamSize={teamSize}
            pickNumbers={teamPickNumbers(order, team.team)}
            nextPick={pickNo}
            lastPickId={last?.player.userId ?? null}
            onClock={lobby.pickTeam === team.team}
            mine={me.myTeam === team.team}
            className={i === 0 ? "lg:order-1" : "lg:order-3"}
          />
        ))}
        {/* Draft pool. Tapping a player puts the Draft button on that
            same tile, so a pick is two taps in one place instead of a hunt
            for a button under the whole pool while the clock runs. */}
        <div
          id={`pool-${lobby.id}`}
          className="col-span-2 min-w-0 self-start rounded-xl border border-line bg-surface/90 lg:order-2 lg:col-span-1"
        >
          <div className="flex items-center justify-between gap-2 border-b border-line px-2 py-1 sm:px-3 sm:py-1.5">
            <span className="min-w-0 truncate text-sm font-semibold">
              {position
                ? `${position.short} · ${matches.length} of ${lobby.pool.length}`
                : `Draft pool · ${lobby.pool.length}`}
            </span>
            {lobby.pool.length > 1 ? (
              <div
                className="flex shrink-0 gap-1"
                role="group"
                aria-label="Highlight a position"
              >
                {DOTA_ROLES.map((role) => (
                  <button
                    key={role.key}
                    type="button"
                    title={role.label}
                    aria-label={`Highlight ${role.label} players`}
                    aria-pressed={focus === role.key}
                    onClick={() => setFocus(focus === role.key ? null : role.key)}
                    className="h-9 min-w-10 short:h-8 rounded-lg border border-line bg-surface-2 px-1.5 text-xs font-medium hover:border-info focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 aria-pressed:border-info aria-pressed:bg-info/15 aria-pressed:text-info-soft"
                  >
                    <span className="hidden xl:inline">Pos </span>
                    {role.key}
                  </button>
                ))}
              </div>
            ) : null}
            <p role="status" className="sr-only">
              {position
                ? `${position.label} · ${matches.length} of ${lobby.pool.length} listed`
                : "Highlight a preferred position"}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-1.5 p-1.5 short:max-sm:gap-1 sm:p-2">
            {lobby.pool.map((p) => {
              const pickable = me.canPick;
              const isSel = selected === p.userId;
              const highlighted = matches.includes(p);
              // The positions this player would fill for the team on the
              // clock, shown as "fills 4" and spoken with their roles.
              const fills = parseRoleOrder(p.roles).filter((k) =>
                onClockNeeds.includes(k),
              );
              // The button's label ("Select X to draft") replaces its
              // contents for a screen reader, so the positions ride along as
              // its description.
              const rolesText = [
                rolesAccessibleName(p.roles, { ranked: p.rolesRanked }),
                fills.length > 0
                  ? `fills ${fills.map((k) => `Pos ${k}`).join(", ")}`
                  : null,
              ]
                .filter(Boolean)
                .join("; ");
              const rolesId = `pool-roles-${lobby.id}-${p.userId}`;
              return (
                <div
                  key={p.userId}
                  className={cn(
                    "flex min-w-0 items-center rounded-lg border transition-colors",
                    highlighted && "ring-2 ring-info",
                    isSel
                      ? "border-accent bg-accent/15"
                      : highlighted ? "border-info/50 bg-info/10" : "border-line bg-surface-2/40",
                    pickable && !isSel ? "hover:border-accent/50" : "",
                  )}
                >
                  <button
                    type="button"
                    disabled={!pickable}
                    aria-pressed={isSel}
                    aria-label={`Select ${p.name} to draft`}
                    aria-describedby={rolesText ? rolesId : undefined}
                    onClick={() => setSelected(isSel ? null : p.userId)}
                    className={cn(
                      "flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-0.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 tall:min-h-12 lg:tall:min-h-14",
                      pickable ? "" : "cursor-default",
                    )}
                  >
                    <Avatar name={p.name} src={p.avatar} size={26} className="shrink-0 max-sm:hidden" />
                    <span className="min-w-0 flex-1">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className={cn("min-w-0 flex-1 truncate text-sm font-medium leading-5", highlighted && "text-info-soft")}>
                          {highlighted && <span aria-hidden>◆ </span>}
                          {p.name}
                        </span>
                        {p.record ? (
                          <span
                            title={`Inhouse record ${p.record.wins}-${p.record.losses}`}
                            className={cn("shrink-0 text-xs tabular-nums text-muted", isSel && "max-sm:hidden")}
                          >
                            {p.record.wins}-{p.record.losses}
                          </span>
                        ) : null}
                        <RankMedal rankTier={p.rankTier} size={18} />
                      </span>
                      <span className="flex min-w-0 items-center gap-1.5 text-xs leading-5 text-muted">
                        <RoleBadges
                          roles={p.roles}
                          ranked={p.rolesRanked}
                          className="shrink-0 flex-nowrap gap-0.5"
                          pillClassName="h-4 min-w-3.5 px-0 text-[10px] sm:min-w-4 sm:px-0.5 sm:text-[11px]"
                        />
                        <span className="min-w-0 flex-1 truncate font-medium text-accent">
                          {fills.length === 0 ? null : parseRoleOrder(p.roles).length > 3 ? (
                            <>
                              <span className="sm:hidden">✓{fills.join(" ")}</span>
                              <span className="max-sm:hidden">fills {fills.join(", ")}</span>
                            </>
                          ) : (
                            `fills ${fills.join(", ")}`
                          )}
                        </span>
                        {rolesText ? (
                          <span id={rolesId} className="sr-only">
                            {rolesText}
                          </span>
                        ) : null}
                        {p.mmr > 0 ? (
                          <span className="shrink-0 tabular-nums">{p.mmr}</span>
                        ) : null}
                      </span>
                    </span>
                  </button>
                  {isSel && pickable ? (
                    // The same pick action as ever; only its place moved.
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => act({ action: "pick", userId: p.userId })}
                      aria-label={
                        me.isOnClock
                          ? `Draft ${p.name}`
                          : `Admin: draft ${p.name} for ${lobby.onClockCaptain?.name ?? "the current captain"}`
                      }
                      className={buttonClasses("accent", "sm", "mr-1 shrink-0 px-2.5")}
                    >
                      Draft
                    </button>
                  ) : null}
                </div>
              );
            })}
            {lobby.pool.length === 0 ? (
              <p className="col-span-2 p-2 text-center text-sm text-muted">
                Everyone&apos;s drafted.
              </p>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

function TeamColumn({
  team,
  teamSize,
  pickNumbers,
  nextPick,
  lastPickId,
  onClock,
  mine,
  className,
}: {
  team: LobbyTeam;
  teamSize: number;
  /** The pick that fills each drafted slot (teamPickNumbers). */
  pickNumbers: number[];
  nextPick: number;
  lastPickId: string | null;
  onClock: boolean;
  mine: boolean;
  className?: string;
}) {
  const meta = sideMeta(team.isRadiant);
  const roster: (Player | null)[] = [team.captain, ...team.players];
  while (roster.length < teamSize) roster.push(null);
  const avgMmr = avgKnownMmr(roster.map((p) => p?.mmr ?? 0));

  return (
    <section
      aria-label={`${meta.name} roster`}
      className={cn(
        "min-w-0 self-start overflow-hidden rounded-xl border bg-surface/90",
        onClock ? meta.ring : "border-line",
        className,
      )}
    >
      <div className="border-b border-line px-2 py-1 sm:px-3 sm:py-1.5">
        <div className="flex min-w-0 items-center gap-1.5 text-sm leading-5">
          <span aria-hidden className={cn("h-2 w-2 shrink-0 rounded-full", meta.dot)} />
          <span className="font-semibold">{meta.name}</span>
          {mine ? (
            <span className="truncate text-[11px] font-medium text-accent">
              You
            </span>
          ) : null}
          {avgMmr > 0 ? (
            <span className="ml-auto shrink-0 text-[11px] text-muted tabular-nums">
              avg {avgMmr}
            </span>
          ) : null}
        </div>
        <TeamRoleNeeds members={rosterOf(team)} inline />
      </div>
      <ul className="p-1 sm:p-1.5">
        {roster.map((p, i) => {
          const pick = i > 0 ? pickNumbers[i - 1] : undefined;
          const picking = !p && onClock && pick === nextPick;
          return (
            <li
              key={p?.userId ?? i}
              className={cn(
                "flex h-6 items-center gap-1.5 rounded-md px-1.5 text-[13px] lg:h-10 lg:text-sm tall:h-8 lg:tall:h-11",
                p && p.userId === lastPickId && "bg-accent/10",
                picking && "bg-accent/15 font-semibold text-accent",
              )}
            >
              {p ? (
                <>
                  <Avatar name={p.name} src={p.avatar} size={24} className="max-lg:hidden" />
                  <span className="min-w-6 flex-1">
                    <PlayerLink userId={p.userId} className="block truncate">
                      {p.name}
                    </PlayerLink>
                  </span>
                  {i === 0 ? (
                    <Badge tone={meta.badge} className="shrink-0 px-1.5 py-0">
                      C
                    </Badge>
                  ) : p.pickIndex != null ? (
                    <span
                      title={`Draft pick ${p.pickIndex + 1}`}
                      className="shrink-0 text-[11px] tabular-nums text-muted max-lg:hidden"
                    >
                      #{p.pickIndex + 1}
                    </span>
                  ) : null}
                  <RoleBadges
                    roles={p.roles}
                    ranked={p.rolesRanked}
                    labelled
                    className="shrink-0 flex-nowrap gap-0.5"
                    pillClassName="h-4 min-w-3.5 px-0.5 text-[10px]"
                  />
                  <RankMedal rankTier={p.rankTier} size={18} />
                </>
              ) : (
                <span className={picking ? undefined : "text-muted"}>
                  {picking ? `Pick ${pick} · now` : pick ? `Pick ${pick}` : "Empty slot"}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
