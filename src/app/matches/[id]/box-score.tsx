import { formatNetWorth, cn } from "@/lib/utils";
import { heroById } from "@/lib/heroes";
import { teamStripe } from "@/lib/team-tint";
import type { PlayerStat } from "@/lib/match-import";
import {
  cardAverage,
  gameReportCard,
  gradeFor,
  gradeTone,
  percentLabel,
} from "@/lib/benchmarks";
import { Avatar, Badge, HeroIcon, KDA, PlayerLink } from "@/components/ui";
import { itemStripData } from "@/components/item-build";
import { PlayerRows } from "./box-score-order";
import { BoxScoreLine, type LineReport } from "./box-score-line";

// The recorded team net-worth split from this game's box score, with an
// explicit gold lead. These totals are not a live net-worth timeline.
export function NetWorthAdvantage({
  radiantName,
  direName,
  radiantNet,
  direNet,
}: {
  radiantName: string;
  direName: string;
  radiantNet: number;
  direNet: number;
}) {
  const total = radiantNet + direNet;
  if (total <= 0) return null;
  const radPct = Math.round((radiantNet / total) * 100);
  const lead = radiantNet - direNet;
  const leaderName = lead > 0 ? radiantName : direName;
  return (
    <div className="min-w-0 rounded-xl border border-line bg-bg/35 px-3 py-2.5">
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-x-3 text-xs">
        <span className="text-muted">Recorded net worth</span>
        <span className="min-w-0 text-fg [overflow-wrap:anywhere]">
          {lead === 0 ? (
            "Even"
          ) : (
            <>
              {leaderName}{" "}
              <strong className="font-mono text-accent">
                +{formatNetWorth(Math.abs(lead))}
              </strong>
            </>
          )}
        </span>
      </div>
      <div className="flex items-center gap-3 font-display text-lg font-semibold leading-none tabular-nums">
        <span className="text-emerald-300">{formatNetWorth(radiantNet)}</span>
        <div
          role="img"
          aria-label={`${radiantName}: ${radiantNet.toLocaleString("en-US")} gold. ${direName}: ${direNet.toLocaleString("en-US")} gold.`}
          className="relative flex h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-surface-2"
        >
          <div className="bg-emerald-400/80" style={{ width: `${radPct}%` }} />
          <div className="flex-1 bg-rose-400/80" />
          <span
            aria-hidden
            className="absolute inset-y-0 left-1/2 w-px bg-bg/70"
          />
        </div>
        <span className="text-rose-300">{formatNetWorth(direNet)}</span>
      </div>
    </div>
  );
}

export function SidePlayers({
  label,
  side,
  sideId,
  win,
  players,
  userName,
  userAvatar,
  mvpId,
  teamId,
}: {
  label: string;
  side: "Radiant" | "Dire";
  sideId: string;
  win: boolean;
  players: PlayerStat[];
  userName: Map<string, string>;
  userAvatar: Map<string, string | null>;
  mvpId?: string | null;
  /** The team that played this side, when the game recorded it: the box
   *  wears its colour stripe. Unknown sides stay plain Radiant and Dire. */
  teamId?: string | null;
}) {
  // Order by farm, like Dota's post-game screen.
  const ordered = [...players].sort(
    (a, b) => (b.netWorth ?? 0) - (a.netWorth ?? 0) || b.kills - a.kills,
  );
  return (
    // An @container: a side wide enough (@lg) has room for more of each
    // player's farm on the line (BoxScoreLine).
    <div
      id={sideId}
      className={cn(
        "@container min-w-0 scroll-mt-24 rounded-xl border p-2 sm:p-3",
        win ? "border-success/40 bg-success/5" : "border-line",
      )}
      {...(teamId ? teamStripe(teamId) : {})}
    >
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2 border-b border-line/60 px-1 pb-2">
        <span className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 font-display text-base font-semibold [overflow-wrap:anywhere]">
            {label}
          </span>
          {win ? (
            <Badge tone="success" className="shrink-0">
              Win
            </Badge>
          ) : (
            <Badge className="shrink-0">Loss</Badge>
          )}
        </span>
        {label !== side ? (
          <span className={cn("text-xs font-semibold uppercase tracking-wider", side === "Radiant" ? "text-emerald-300" : "text-rose-300")}>
            {side}
          </span>
        ) : null}
      </div>
      <PlayerRows stats={ordered.map(({ kills, deaths, assists, netWorth, gpm, lastHits }) => ({
        kills, deaths, assists, netWorth: netWorth ?? null, gpm: gpm ?? null, lastHits: lastHits ?? null,
      }))}>
        {ordered.map((p, idx) => {
          const displayName = p.userId
            ? (userName.get(p.userId) ?? p.personaname ?? "Unknown")
            : (p.personaname ?? "Unknown");
          const hero = heroById(p.heroId);
          const heroName = hero?.name ?? `Hero ${p.heroId}`;
          return (
            <BoxScoreLine
              key={idx}
              icon={
                hero ? (
                  <HeroIcon hero={hero} size={30} />
                ) : (
                  <span className="text-xs text-muted">#{p.heroId}</span>
                )
              }
              playerName={displayName}
              name={
                <>
                  {p.userId ? (
                    <span className="hidden shrink-0 sm:inline-flex">
                      <Avatar
                        name={displayName}
                        src={userAvatar.get(p.userId) ?? null}
                        size={18}
                      />
                    </span>
                  ) : null}
                  {p.userId ? (
                    <PlayerLink
                      userId={p.userId}
                      className="relative z-10 min-w-6 truncate text-sm font-semibold"
                    >
                      {displayName}
                    </PlayerLink>
                  ) : (
                    <span className="min-w-0 truncate text-sm">
                      {displayName}
                    </span>
                  )}
                  {p.userId && p.userId === mvpId ? (
                    <Badge tone="accent" className="shrink-0" title="Best line of the game">
                      MVP
                    </Badge>
                  ) : null}
                </>
              }
              heroName={heroName}
              kda={
                <KDA
                  kills={p.kills}
                  deaths={p.deaths}
                  assists={p.assists}
                  className="w-16 shrink-0 text-right text-sm"
                />
              }
              farm={{
                netWorth: p.netWorth != null ? formatNetWorth(p.netWorth) : null,
                gpm: p.gpm != null ? String(p.gpm) : null,
                lastHits: p.lastHits != null ? String(p.lastHits) : null,
              }}
              items={itemStripData(p)}
              report={lineReport(p)}
            />
          );
        })}
      </PlayerRows>
    </div>
  );
}

/**
 * A line's report card (per-metric worldwide percentile grades from
 * OpenDota's benchmarks), graded here for the client line to show. Null for
 * games imported before benchmarks were stored.
 */
function lineReport(line: PlayerStat): LineReport | null {
  const rows = gameReportCard(line);
  const avg = cardAverage(rows);
  if (avg == null) return null;
  const overall = gradeFor(avg);
  return {
    overall,
    tone: gradeTone(overall),
    average: percentLabel(avg),
    rows: rows.map((r) => ({
      key: r.key,
      label: r.label,
      percent: percentLabel(r.pct),
      grade: r.grade,
      tone: gradeTone(r.grade),
    })),
  };
}
