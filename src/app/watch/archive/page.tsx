import { notFound } from "next/navigation";
import Link from "@/components/app-link";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { LandscapeHeader } from "@/components/landscape/landscape-header";
import { SpoilerGuard, SpoilerToggle } from "@/components/tv-spoilers";
import { buttonClasses, Card, CardBody, textLink } from "@/components/ui";
import { saveBroadcastSettings } from "@/app/actions/broadcasts";
import { getSessionUser } from "@/lib/auth";
import { REPLAY_WINDOW } from "@/lib/broadcast-history";
import { chapterLinks, formatTimestamp, MAX_GAMES, MAX_MOMENTS, readChapters, replayHref } from "@/lib/broadcast-tools";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { listPage } from "@/lib/list-page";
import { readStreamKind, STREAM_KINDS, streamKindLabel } from "@/lib/match-stream";
import { fetchGamesForPlayers } from "@/lib/game-participants";
import { prisma } from "@/lib/prisma";
import { singleSearchParam } from "@/lib/search-params";
import { tvField, TvNav } from "../tv-nav";
import { ReplayAngles } from "./replay-angles";

export const metadata = { title: "Broadcast archive", robots: { index: false } };
const size = 12;
const date = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: LEAGUE_CONFIG.timeZone });

export default async function Archive({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const page = Math.min(listPage(query.page), 500);
  const filters = new URLSearchParams();
  function read(name: string) {
    const value = singleSearchParam(query[name]);
    if (value === null || (value && value.length > 80)) notFound();
    if (value) filters.set(name, value);
    return value;
  }
  const season = read("season"), team = read("team"), player = read("player");
  const caster = read("caster"), match = read("match"), onlyReplays = read("replays") === "1";
  const perspective = read("kind"), kind = readStreamKind(perspective);
  if (perspective && !kind) notFound();
  const participant = player ? await prisma.user.findUnique({ where: { id: player }, select: { name: true } }) : null;
  if (player && !participant) notFound();
  const playerMatches = player ? [...new Set((await fetchGamesForPlayers([player], season)).map(game => game.matchId))] : undefined;
  const now = new Date();
  const cutoff = new Date(+now - REPLAY_WINDOW);
  const [viewer, seasons, teams, casters, rows] = await Promise.all([
    getSessionUser(),
    prisma.season.findMany({ orderBy: { createdAt: "desc" }, take: 100, select: { id: true, name: true } }),
    prisma.team.findMany({
      where: { OR: [{ homeMatches: { some: { broadcasts: { some: {} } } } }, { awayMatches: { some: { broadcasts: { some: {} } } } }] },
      select: { id: true, name: true, season: { select: { name: true } } }, orderBy: { name: "asc" }, take: 300,
    }),
    prisma.streamChannel.findMany({
      where: { broadcasts: { some: {} } }, orderBy: { user: { name: "asc" } }, take: 300,
      select: { userId: true, user: { select: { name: true } } },
    }),
    prisma.broadcast.findMany({
      where: {
        matchId: match, kind, channel: { userId: caster, archiveVods: onlyReplays ? true : undefined },
        ...(onlyReplays && { videoId: { not: null }, airedAt: { gt: cutoff } }),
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
        {href ? <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <a target="_blank" rel="noreferrer" href={href} className={buttonClasses("primary", "sm")}>Watch replay ↗</a>
          {links.map(({ time, title, href }) =>
            <a key={title} href={href} target="_blank" rel="noreferrer" className={textLink("inline-flex min-h-11 items-center tabular-nums")}>
              {title} · {formatTimestamp(time)}
            </a>)}
        </div> : <span className="text-muted">No replay shared</span>}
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
    <LandscapeHeader scene="match" title="Broadcast archive" compact
      subtitle="Verified league broadcasts. Replays open on Twitch when the caster has shared them."
      action={<SpoilerToggle />} />
    <TvNav current="/watch/archive" />
    <form action="/watch/archive" className="flex flex-wrap items-end gap-3 rounded-xl border border-line bg-surface p-4 text-sm">
      {match && <input type="hidden" name="match" value={match} />}
      {player && <input type="hidden" name="player" value={player} />}
      <label className="min-w-0 flex-1 basis-36">Season
        <select className={tvField + " mt-1 w-full"} name="season" defaultValue={season ?? ""}>
          <option value="">All seasons</option>{seasons.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </label>
      <label className="min-w-0 flex-1 basis-48">Team
        <select className={tvField + " mt-1 w-full"} name="team" defaultValue={team ?? ""}>
          <option value="">All teams</option>{teams.map(t => <option key={t.id} value={t.id}>{t.name} · {t.season.name}</option>)}
        </select>
      </label>
      <label className="min-w-0 flex-1 basis-36">Caster
        <select className={tvField + " mt-1 w-full"} name="caster" defaultValue={caster ?? ""}>
          <option value="">All casters</option>{casters.map(c => <option key={c.userId} value={c.userId}>{c.user.name}</option>)}
        </select>
      </label>
      <label className="min-w-0 flex-1 basis-40">Perspective
        <select className={tvField + " mt-1 w-full"} name="kind" defaultValue={kind ?? ""}>
          <option value="">All perspectives</option>{STREAM_KINDS.map(k => <option key={k} value={k}>{streamKindLabel(k)}</option>)}
        </select>
      </label>
      <label className="flex min-h-11 items-center gap-2">
        <input type="checkbox" name="replays" value="1" defaultChecked={onlyReplays} /> Replays only
      </label>
      <button type="submit" className={buttonClasses("secondary", "sm")}>Filter</button>
      <Link href="/watch/archive" className={textLink("inline-flex min-h-11 items-center")}>Clear</Link>
    </form>
    {player && <p className="text-sm text-muted">Showing recorded appearances for {participant?.name ?? "this player"}.</p>}
    {match && <Link href={"/matches/" + encodeURIComponent(match)} className={textLink("inline-flex min-h-11 items-center text-sm")}>Back to this series →</Link>}
    {!rows.length && <Card><CardBody>
      <h2 className="font-display text-xl font-semibold">No broadcasts here yet</h2>
      <p className="mt-2 text-sm text-muted">Only verified league streams appear here. Try clearing your filters or <Link className={textLink()} href="/watch">check live TV</Link>.</p>
    </CardBody></Card>}
    <div className="grid items-start gap-4 lg:grid-cols-2">{[...series.values()].map(group => {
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
          <Link className={textLink("inline-flex min-h-11 items-center")} href={"/matches/" + m.id + "#highlights"}>Highlights</Link>
        </div>
      </CardBody></Card>;
    })}</div>
    <nav aria-label="Archive pages" className="flex gap-3">
      {page > 1 && <Link className={buttonClasses("secondary", "sm")} href={link(page - 1)}>Newer broadcasts</Link>}
      {page < 500 && rows.length > size && <Link className={buttonClasses("secondary", "sm")} href={link(page + 1)}>Older broadcasts</Link>}
    </nav>
  </div>;
}
