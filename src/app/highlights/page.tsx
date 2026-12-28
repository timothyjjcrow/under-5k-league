import { HighlightReel } from "./reel";
import { notFound } from "next/navigation";
import Link from "@/components/app-link";
import { CopyPostLink } from "@/components/copy-post-link";
import { HighlightList } from "@/components/highlight-list";
import { ReplayFilters, ReplayHeader, replayPath } from "@/app/watch/archive/replay-nav";
import { EmptyState, buttonClasses, textLink } from "@/components/ui";
import { getSessionUser } from "@/lib/auth";
import { MAX_GAMES } from "@/lib/broadcast-tools";
import { MATCH_PHASE } from "@/lib/constants";
import { getHighlights } from "@/lib/highlights";
import { highlightWindow, matchAcceptsHighlights } from "@/lib/highlight-eligibility";
import { listPage } from "@/lib/list-page";
import { prisma } from "@/lib/prisma";
import { singleSearchParam } from "@/lib/search-params";
import { resolveSeasonScope } from "@/lib/season-scope";
import { shareMetadata } from "@/lib/share-metadata";

export const metadata = shareMetadata("Community highlights",
  "Watch the league’s best plays, compare angles and vote for your favorite Twitch clips.", "/highlights");

const pageSize = 12;
const phases: Record<string, string> = {
  REGULAR: "Week", PLAYOFF: "Playoffs", FINAL: "Grand final", TIEBREAKER: "Tiebreaker",
};
function label(phase: string, week: number) {
  return (phases[phase] ?? "Week") + " " + week;
}

type Params = Record<string, string | string[] | undefined>;
export default async function HighlightsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const query = await searchParams;
  function read(key: string) {
    const value = singleSearchParam(query[key]);
    if (value === null || (value && (value.length > 160 || /[\u0000-\u001f]/u.test(value)))) notFound();
    return value;
  }
  const seasonParam = read("season");
  const playerId = read("player");
  const teamId = read("team");
  const caster = read("caster");
  const game = read("game");
  if (game && (!/^[1-9]$/.test(game) || +game > MAX_GAMES)) notFound();
  const gameNumber = game ? Number(game) : undefined;
  const momentId = read("moment");
  const matchId = read("match");
  const highlightId = read("clip");
  const sort = read("sort") ?? "top";
  const rawWeek = read("week");
  const phase = read("phase") ?? (rawWeek ? MATCH_PHASE.REGULAR : undefined);
  const rawPage = read("page");
  const page = listPage(rawPage);
  if ((rawPage && String(page) !== rawPage) || (sort !== "recent" && sort !== "top") ||
    (rawWeek && !/^\d{1,4}$/.test(rawWeek)) || (phase && !Object.values<string>(MATCH_PHASE).includes(phase))) notFound();
  const week = rawWeek ? Number(rawWeek) : undefined;
  const focused = Boolean(playerId || momentId || matchId || highlightId);
  const reel = !focused && page === 1 && sort === "top" && read("reel") === "1";
  const allSeasons = (focused || teamId || caster) && !seasonParam;
  const [season, channel, viewer] = await Promise.all([
    allSeasons ? null : resolveSeasonScope(seasonParam),
    // Require a public broadcast before resolving a league account to its
    // Twitch identity, just like the caster profile. Never match by name.
    caster ? prisma.streamChannel.findFirst({
      where: { userId: caster, broadcasts: { some: {} } }, select: { twitchUserId: true },
    }) : null,
    getSessionUser(),
  ]);
  const seasonId = season?.id;
  const offset = (page - 1) * pageSize;
  const now = new Date();
  const [results, rounds, candidates] = await Promise.all([
    caster && !channel ? [] : getHighlights({ playerId, momentId, matchId, highlightId, week, phase, seasonId, sort,
      teamId, gameNumber, broadcasterId: channel?.twitchUserId, viewerId: viewer?.id, limit: pageSize + 1, offset }),
    !focused && seasonId ? prisma.match.groupBy({
      by: ["phase", "week"], where: { seasonId, highlights: { some: { status: "APPROVED" } } },
      orderBy: [{ week: "asc" }, { phase: "asc" }],
    }) : [],
    !focused && season?.isActive ? prisma.match.findMany({
      where: { seasonId, phase, week, forfeit: false, OR: [
        { status: { in: ["LIVE", "COMPLETED"] } },
        { status: "SCHEDULED", scheduledAt: { lte: now } },
      ] },
      orderBy: [{ scheduledAt: "desc" }, { id: "asc" }], take: 6,
      select: {
        ...highlightWindow, id: true, phase: true, week: true,
        homeTeam: { select: { name: true } }, awayTeam: { select: { name: true } },
      },
    }) : [],
  ]);
  const eligible = candidates.filter((m) => matchAcceptsHighlights(m, now.getTime()));
  const clips = results.slice(0, pageSize);
  const play = (momentId || highlightId) && clips[0] ? clips[0] : null;
  const gallery = new URLSearchParams({ type: "clips" });
  const gallerySeason = seasonId ?? play?.seasonId;
  if (gallerySeason) gallery.set("season", gallerySeason);
  if (sort === "recent") gallery.set("sort", sort);
  const base = "/watch/archive?" + gallery;
  const scope = { season: seasonId, player: playerId, match: matchId ?? play?.matchId, team: teamId, caster };
  function link(nextSort: string, nextPage = 1, round: { phase?: string; week?: number } = { phase, week }) {
    const params = new URLSearchParams({ type: "clips" });
    const filters = { ...scope, moment: momentId, game, clip: highlightId, phase: round.phase,
      week: round.week === undefined ? undefined : String(round.week), sort: nextSort, page: String(nextPage) };
    for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);
    return "/watch/archive?" + params;
  }
  const top = link("top");
  const reelPath = top + "&reel=1#weekly-reel";
  // Select one approved perspective per play from the current gallery.
  // The list's ranking already breaks ties by earliest submission.
  const plays = reel ? clips.filter((clip, i) =>
    clips.findIndex(other => other.momentId === clip.momentId) === i).slice(0, 5) : [];
  const heading = momentId ? "One play, every angle" : highlightId ? "Featured clip"
    : playerId && clips[0]?.player ? clips[0].player.name + " · Highlights"
    : matchId && clips.length ? clips[0].matchLabel : phase && week !== undefined ? label(phase, week)
    : sort === "top" ? "Top plays" : "Latest plays";
  return (
    <div className="space-y-5">
      <ReplayHeader clips scope={scope} />
      {!highlightId && !momentId && <ReplayFilters scope={scope}
        format={{ clips: true, game: gameNumber, sort, phase, week: rawWeek }} />}
      {focused ? (
        <nav aria-label="Browse highlights" className="flex flex-wrap items-center gap-x-5 text-sm">
          <Link className={textLink("inline-flex min-h-11 items-center")} href={base}>← All highlights</Link>
          {play && (
            <Link className={textLink("inline-flex min-h-11 items-center")}
              href={base + "&match=" + encodeURIComponent(play.matchId)}>All clips from this series</Link>
          )}
        </nav>
      ) : null}
      {eligible.length > 0 && (
        <details className="rounded-xl border border-line bg-surface px-4 py-2">
          <summary className="cursor-pointer py-2 font-semibold text-info">Submit a clip</summary>
          <p className="mb-3 text-sm text-muted">Choose a series, paste your Twitch clip link and tag the play. A league admin reviews it before it appears here.</p>
          <ul className="divide-y divide-line-soft text-sm">
            {eligible.map((m) => <li key={m.id}>
              <Link href={"/matches/" + encodeURIComponent(m.id) + "#highlights"} className={textLink("inline-flex min-h-11 items-center")}>
                {label(m.phase, m.week)} · {m.homeTeam.name} vs {m.awayTeam.name}
              </Link>
            </li>)}
          </ul>
          <Link href={week && phase === MATCH_PHASE.REGULAR ? `/schedule?week=${week}&team=all#fixtures` : "/schedule"}
            className={textLink("inline-flex min-h-11 items-center text-sm")}>Find another series →</Link>
        </details>
      )}
      {rounds.length > 0 && (
        <nav aria-label="Filter highlights by week" className="flex gap-2 overflow-x-auto pb-2">
          <Link className={buttonClasses(!phase ? "selected" : "secondary", "sm", "shrink-0")}
            aria-current={!phase ? "page" : undefined} href={link(sort, 1, {})}>All weeks</Link>
          {rounds.map((r) => {
            const current = r.phase === phase && r.week === week;
            return <Link key={r.phase + r.week} aria-current={current ? "page" : undefined}
              href={link(sort, 1, r)} className={buttonClasses(current ? "selected" : "secondary", "sm", "shrink-0")}>
              {label(r.phase, r.week)}
            </Link>;
          })}
        </nav>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-2xl font-semibold">{heading}</h2>
        {!focused && !reel && clips.length > 0 && (
          <Link href={reelPath} className={buttonClasses("accent", "sm", "min-h-11")}>
            {week !== undefined ? "Watch weekly reel" : "Watch season reel"}
          </Link>
        )}
        {!highlightId && (
          <nav aria-label="Sort highlights" className="flex gap-2">
            {(["top", "recent"] as const).map((key) => (
              <Link key={key} href={link(key)} className={buttonClasses(sort === key ? "selected" : "secondary", "sm")}
                aria-current={sort === key ? "page" : undefined}>
                {key === "top" ? "Most votes" : "Newest"}
              </Link>
            ))}
          </nav>
        )}
      </div>
      {plays.length ? (
        <HighlightReel key={reelPath} plays={plays} path={reelPath} gallery={top}
          label={week !== undefined ? heading : season?.name ?? "Top plays"} />
      ) : clips.length ? (
        <>
          {momentId && play && (
            <div className="flex flex-wrap items-center gap-x-3 text-sm">
              <span>Share all angles of this play</span>
              <CopyPostLink path={base + "&moment=" + encodeURIComponent(play.momentId)} title="All angles" />
            </div>
          )}
          {!focused && <p className="text-sm text-muted">{clips.some(clip => clip.open)
            ? "Vote once per clip until the season ends. Earlier submissions win ties."
            : "Voting is closed for these clips."}</p>}
          <HighlightList clips={clips} signedIn={!!viewer} currentMoment={momentId} newest={sort === "recent"}
            rankOffset={sort === "top" && !focused ? offset : undefined} />
        </>
      ) : <EmptyState title={focused || page > 1 ? "No clips available" : "No clips yet"}
        description={eligible.length ? "Choose a series above to submit a play." : "Approved clips from league matches appear here."}
        action={<Link href={focused || phase || game || teamId || caster || page > 1 ? base : replayPath(false, scope)} className={buttonClasses("secondary")}>
          {focused || phase || game || teamId || caster || page > 1 ? "All highlights" : "Browse full games"}
        </Link>} />}
      {!reel && (page > 1 || results.length > pageSize) && <nav aria-label="Highlights pages" className="flex items-center justify-center gap-4 text-sm">
        {page > 1 && <Link className={textLink()} href={link(sort, page - 1)}>← Previous</Link>}
        Page {page}
        {results.length > pageSize && page < 9999 && <Link className={textLink()} href={link(sort, page + 1)}>Next →</Link>}
      </nav>}
    </div>
  );
}
