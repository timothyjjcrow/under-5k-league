import { notFound } from "next/navigation";
import Link from "@/components/app-link";
import { ActionForm, SubmitButton } from "@/components/action-form";
import HighlightsPage from "@/app/highlights/page";
import { RecordingGroup } from "@/components/recording-player";
import { SpoilerGuard } from "@/components/tv-spoilers";
import { buttonClasses, Card, CardBody, textLink } from "@/components/ui";
import { saveBroadcastSettings } from "@/app/actions/broadcasts";
import { getSessionUser } from "@/lib/auth";
import { REPLAY_WINDOW } from "@/lib/broadcast-history";
import { chapterLinks, formatTimestamp, MAX_GAMES, MAX_MOMENTS, readChapters, replayHref } from "@/lib/broadcast-tools";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { listPage } from "@/lib/list-page";
import { readStreamKind, streamKindLabel } from "@/lib/match-stream";
import { fetchGamesForPlayers } from "@/lib/game-participants";
import { prisma } from "@/lib/prisma";
import { singleSearchParam } from "@/lib/search-params";
import { tvField } from "../tv-nav";
import { ReplayHeader, ReplayFilters, replayPath } from "./replay-nav";
import { ReplayAngles } from "./replay-angles";
import { ReplayPlayer } from "./replay-player";

export async function generateMetadata({ searchParams }: { searchParams: Promise<{ type?: string | string[] }> }) {
  return { title: singleSearchParam((await searchParams).type) === "clips" ? "Clips" : "Replays", robots: { index: false } };
}
const size = 12;
const date = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: LEAGUE_CONFIG.timeZone });

export default async function Archive({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const type = singleSearchParam(query.type);
  // Both entry points use the same gallery and keep bookmarked fragments intact.
  if (type === "clips") return <HighlightsPage searchParams={searchParams} />;
  if (type !== undefined) notFound();
  const page = Math.min(listPage(query.page), 500);
  const filters = new URLSearchParams();
  function read(name: string) {
    const value = singleSearchParam(query[name]);
    if (value === null || (value && value.length > 80)) notFound();
    if (value) filters.set(name, value);
    return value;
  }
  const season = read("season"), team = read("team"), player = read("player");
  const caster = read("caster"), match = read("match");
  const replays = read("replays"), history = read("history");
  const onlyReplays = replays === "1" || history !== "1";
  const scope = { season, team, player, caster, match };
  const perspective = read("kind"), kind = readStreamKind(perspective);
  if (perspective && !kind) notFound();
  const participant = player ? await prisma.user.findUnique({ where: { id: player }, select: { name: true } }) : null;
  if (player && !participant) notFound();
  const playerMatches = player ? [...new Set((await fetchGamesForPlayers([player], season)).map(game => game.matchId))] : undefined;
  const now = new Date();
  const cutoff = new Date(+now - REPLAY_WINDOW);
  const [viewer, rows] = await Promise.all([
    getSessionUser(),
    prisma.broadcast.findMany({
      where: {
        matchId: match, kind, channel: { userId: caster, archiveVods: onlyReplays ? true : undefined },
        ...(onlyReplays && { videoId: { not: null }, durationSecs: { gt: 0 }, airedAt: { gt: cutoff } }),
        match: { seasonId: season, ...(team && { OR: [{ homeTeamId: team }, { awayTeamId: team }] }),
          ...(playerMatches && { id: { in: playerMatches } }) },
      },
      orderBy: [{ airedAt: "desc" }, { id: "desc" }], take: size + 1, skip: (page - 1) * size,
      select: {
        id: true, channelId: true, kind: true, airedAt: true, startedAt: true, durationSecs: true, chapters: true, videoId: true,
        channel: { select: { userId: true, archiveVods: true, user: { select: { name: true } } } },
        match: { select: { id: true, homeTeam: { select: { name: true } }, awayTeam: { select: { name: true } },
          season: { select: { name: true } }, homeScore: true, awayScore: true, bestOf: true } },
      },
    }),
  ]);
  const link = (p: number) => {
    const params = new URLSearchParams(filters);
    params.set("page", String(p));
    return "/watch/archive?" + params;
  };
  // Keep the existing bounded broadcast pagination. A series filter brings
  // together perspectives that may fall on opposite sides of a page break.
  const series = new Map<string, typeof rows>();
  for (const row of rows.slice(0, size)) {
    const current = series.get(row.match.id);
    if (current) current.push(row);
    else series.set(row.match.id, [row]);
  }

  function angle(row: typeof rows[number], group: typeof rows) {
    const { videoId, channel } = row;
    const duration = row.durationSecs ?? 0;
    const offset = Math.max(0, Math.floor((+row.airedAt - +row.startedAt) / 1000));
    const href = channel.archiveVods && row.airedAt > cutoff && offset < duration && replayHref(videoId, offset);
    const chapters = readChapters(href ? row.chapters : null);
    const links = href && videoId ? chapterLinks(chapters, videoId, duration) : [];
    const pastEnd = [...chapters.games, ...chapters.moments].some(time => time !== null && time >= duration);
    const perspective = streamKindLabel(readStreamKind(row.kind));
    const parts = group.filter(r => r.channelId === row.channelId);
    const part = parts.length > 1 ? " · Part " + (parts.length - parts.indexOf(row)) : "";
    return {
      id: "broadcast-" + row.id,
      label: channel.user.name + " · " + perspective + part,
      available: !!href,
      content: <div className="space-y-3">
        <p><Link className={textLink()} href={"/watch/casters/" + channel.userId}>{channel.user.name}</Link>
          {" · "}{perspective}{part}</p>
        {href && videoId ? <ReplayPlayer videoId={videoId} href={href}
          title={row.match.homeTeam.name + " vs " + row.match.awayTeam.name + " · " + channel.user.name}
          markers={links.map(({ time, title, href }) => ({ label: title + " · " + formatTimestamp(time), href }))} />
          : <span className="text-muted">No replay shared</span>}
        {viewer?.id === channel.userId && href && videoId && <details className="border-t border-line-soft">
          <summary className="cursor-pointer py-3 font-medium">Edit game timestamps and moments</summary>
          <ActionForm action={saveBroadcastSettings} key={row.chapters ?? "none"} className="space-y-3"
            hidden={{ viewerId: viewer.id, channelId: row.channelId, broadcastId: row.id, videoId, intent: "chapters", previous: row.chapters ?? "" }}>
            <p className="text-xs text-muted">Use time from the start of the full Twitch video ({formatTimestamp(duration)}). Leave games you missed blank.</p>
            {pastEnd && <p className="text-sm">Some markers are past the current end of this replay. Wait for the full recording or adjust those times before saving.</p>}
            <div className="flex flex-wrap gap-3">{Array.from({ length: Math.min(row.match.bestOf, MAX_GAMES) }, (_, i) =>
              <label key={i}>Game {i + 1}<input name={"game" + i} placeholder="0:00:00" className={tvField + " mt-1 w-28"} maxLength={9}
                defaultValue={chapters.games[i] != null ? formatTimestamp(chapters.games[i]) : ""} /></label>)}</div>
            <details open={pastEnd || undefined}>
              <summary className="cursor-pointer py-3 font-medium">Add or edit moments</summary>
              <p className="mb-3 text-xs text-muted">Enter moments in time order. Clear a field to remove it.</p>
              <div className="flex flex-wrap gap-3">{Array.from({ length: MAX_MOMENTS }, (_, i) =>
                <label key={i}>Moment {i + 1}<input name={"moment" + i} placeholder="0:00:00" className={tvField + " mt-1 w-28"} maxLength={9}
                  defaultValue={chapters.moments[i] != null ? formatTimestamp(chapters.moments[i]) : ""} /></label>)}</div>
            </details>
            <SubmitButton size="sm">Save timestamps</SubmitButton>
          </ActionForm>
        </details>}
      </div>,
    };
  }
  return <div className="space-y-4">
    <ReplayHeader scope={scope} />
    <ReplayFilters scope={scope} format={{ kind, history: !onlyReplays }} />
    {player && <p className="text-sm text-muted">Showing recorded appearances for {participant?.name ?? "this player"}.</p>}
    {match && <Link href={"/matches/" + encodeURIComponent(match)} className={textLink("inline-flex min-h-11 items-center text-sm")}>Back to this series →</Link>}
    {!rows.length && <Card><CardBody>
      <h2 className="font-display text-xl font-semibold">{onlyReplays ? "No shared replays here yet" : "No broadcasts here yet"}</h2>
      <p className="mt-2 text-sm text-muted">Replays appear when a caster shares a public Twitch recording.</p>
      <div className="mt-2 flex flex-wrap gap-x-5 text-sm">
        <Link className={textLink("inline-flex min-h-11 items-center")} href={replayPath(true, scope)}>Browse clips →</Link>
        {onlyReplays && <Link className={textLink("inline-flex min-h-11 items-center")}
          href={"/watch/archive?" + new URLSearchParams({ ...Object.fromEntries(filters), replays: "0", history: "1" })}>
          Include broadcast history →
        </Link>}
        <Link className={textLink("inline-flex min-h-11 items-center")} href="/watch">Check live TV →</Link>
      </div>
    </CardBody></Card>}
    <RecordingGroup><div className={"grid items-start gap-4" + (series.size > 1 ? " lg:grid-cols-2" : "")}>{[...series.values()].map(group => {
      const { match: m, airedAt } = group[0];
      return <Card key={m.id}><CardBody className="space-y-3 text-sm">
        <p className="text-xs text-muted">{date.format(airedAt)} · {m.season.name} · Bo{m.bestOf}</p>
        <h2 className="font-display text-xl font-semibold">
          <Link className="hover:underline" href={"/matches/" + m.id}>{m.homeTeam.name} vs {m.awayTeam.name}</Link>
          <SpoilerGuard><span className="ml-2 inline-block whitespace-nowrap tabular-nums text-muted">{m.homeScore}–{m.awayScore}</span></SpoilerGuard>
        </h2>
        <ReplayAngles angles={group.map(row => angle(row, group))} />
        <div className="flex flex-wrap gap-x-4 border-t border-line-soft">
          {(!match || caster || kind) && <Link className={textLink("inline-flex min-h-11 items-center")}
            href={"/watch/archive?match=" + encodeURIComponent(m.id)}>All perspectives</Link>}
          <Link className={textLink("inline-flex min-h-11 items-center")} href={replayPath(true, { match: m.id })}>Series clips</Link>
        </div>
      </CardBody></Card>;
    })}</div></RecordingGroup>
    <nav aria-label="Archive pages" className="flex gap-3">
      {page > 1 && <Link className={buttonClasses("secondary", "sm")} href={link(page - 1)}>Newer broadcasts</Link>}
      {page < 500 && rows.length > size && <Link className={buttonClasses("secondary", "sm")} href={link(page + 1)}>Older broadcasts</Link>}
    </nav>
  </div>;
}
