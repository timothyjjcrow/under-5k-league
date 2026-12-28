import Form from "next/form";
import Link from "@/components/app-link";
import { LandscapeHeader } from "@/components/landscape/landscape-header";
import { SpoilerToggle } from "@/components/tv-spoilers";
import { buttonClasses, textLink } from "@/components/ui";
import { MAX_GAMES } from "@/lib/broadcast-tools";
import { STREAM_KINDS, streamKindLabel, type StreamKind } from "@/lib/match-stream";
import { prisma } from "@/lib/prisma";
import { createPublicSnapshot } from "@/lib/public-cache";
import { tvField, TvNav } from "../tv-nav";

// Only public filter labels are cached. Every page of results still checks
// current replay consent, clip moderation and viewer permissions directly.
const choices = createPublicSnapshot("public-replay-filter-choices-v1", async () => {
  const [seasons, teams, casters] = await Promise.all([
    prisma.season.findMany({ orderBy: { createdAt: "desc" }, take: 100, select: { id: true, name: true } }),
    prisma.team.findMany({
      where: { OR: [{ homeMatches: { some: {} } }, { awayMatches: { some: {} } }] },
      select: { id: true, name: true, season: { select: { name: true } } }, orderBy: { name: "asc" }, take: 300,
    }),
    prisma.streamChannel.findMany({
      where: { broadcasts: { some: {} } }, orderBy: { user: { name: "asc" } }, take: 300,
      select: { userId: true, user: { select: { name: true } } },
    }),
  ]);
  return { seasons, teams, casters };
});

type Scope = { season?: string; team?: string; player?: string; caster?: string; match?: string };

// Switching formats preserves who the viewer was watching. A page number,
// camera angle, vote sort or game clock belongs only to its own format.
export function replayPath(clips: boolean, scope: Scope = {}) {
  const query = new URLSearchParams();
  if (clips) query.set("type", "clips");
  for (const [key, value] of Object.entries(scope)) if (value) query.set(key, value);
  return "/watch/archive" + (query.size ? "?" + query : "");
}

export function ReplayHeader({ clips = false, scope }: { clips?: boolean; scope: Scope }) {
  return <>
    <LandscapeHeader scene="match" title="Replays" compact detail
      subtitle={clips ? "Community highlights · Clips may reveal results." : "Watch league broadcasts or jump to a game or moment."}
      action={<SpoilerToggle />} />
    <TvNav current="/watch/archive" />
    <nav aria-label="Replay format" className="flex flex-wrap gap-2">
      {[false, true].map(type =>
        <Link key={String(type)} href={replayPath(type, scope)} aria-current={type === clips ? "page" : undefined}
          className={buttonClasses(type === clips ? "selected" : "secondary", "sm", "min-h-11")}>
          {type ? "Clips" : "Full games"}
        </Link>)}
    </nav>
  </>;
}

type Format = { clips: true; game?: number; sort: string; phase?: string; week?: string }
  | { clips?: false; kind?: StreamKind; history: boolean };

export async function ReplayFilters({ scope, format }: { scope: Scope; format: Format }) {
  const { seasons, teams, casters } = await choices(null);
  const { match, player, season, caster, team } = scope;
  const selected = [
    season && seasons.find(s => s.id === season)?.name,
    team && (teams.find(t => t.id === team)?.name ?? "Selected team"),
    caster && (casters.find(c => c.userId === caster)?.user.name ?? "Selected caster"),
    format.clips ? format.game && "Game " + format.game : format.kind && streamKindLabel(format.kind),
    !format.clips && format.history && "Broadcast history",
  ].filter(Boolean);
  const field = tvField + " mt-1 w-full";
  return <details key={JSON.stringify([scope, format])} className="rounded-xl border border-line bg-surface px-4 text-sm">
    <summary className="cursor-pointer py-3 font-medium">
      {selected.length ? "Filters · " + selected.join(" · ") : "Filter by season, team, caster or " + (format.clips ? "game" : "perspective")}
    </summary>
    <Form action="/watch/archive" prefetch={false} className="flex flex-wrap items-end gap-3 pb-4">
      {match && <input type="hidden" name="match" value={match} />}
      {player && <input type="hidden" name="player" value={player} />}
      <label className="min-w-0 flex-1 basis-36">Season
        <select className={field} name="season" defaultValue={season ?? ""}>
          {(!format.clips || !season) && <option value="">All seasons</option>}
          {seasons.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </label>
      <label className="min-w-0 flex-1 basis-48">Team
        <select className={field} name="team" defaultValue={team ?? ""}>
          <option value="">All teams</option>{teams.map(t => <option key={t.id} value={t.id}>{t.name} · {t.season.name}</option>)}
        </select>
      </label>
      <label className="min-w-0 flex-1 basis-36">Caster
        <select className={field} name="caster" defaultValue={caster ?? ""}>
          <option value="">All casters</option>{casters.map(c => <option key={c.userId} value={c.userId}>{c.user.name}</option>)}
        </select>
      </label>
      {format.clips ? <>
        <input type="hidden" name="type" value="clips" />
        <input type="hidden" name="sort" value={format.sort} />
        {format.phase && <input type="hidden" name="phase" value={format.phase} />}
        {format.week && <input type="hidden" name="week" value={format.week} />}
        <label className="min-w-0 flex-1 basis-36">Game
          <select className={field} name="game" defaultValue={format.game ?? ""}>
            <option value="">All games</option>
            {Array.from({ length: MAX_GAMES }, (_, i) => <option key={i} value={i + 1}>Game {i + 1}</option>)}
          </select>
        </label>
      </> : <>
        <label className="min-w-0 flex-1 basis-40">Perspective
          <select className={field} name="kind" defaultValue={format.kind ?? ""}>
            <option value="">All perspectives</option>{STREAM_KINDS.map(k => <option key={k} value={k}>{streamKindLabel(k)}</option>)}
          </select>
        </label>
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" name="history" value="1" defaultChecked={format.history} /> Include unavailable broadcasts
        </label>
      </>}
      <button type="submit" className={buttonClasses("secondary", "sm", "min-h-11")}>Apply filters</button>
      <Link href={replayPath(!!format.clips)} className={textLink("inline-flex min-h-11 items-center")}>Clear</Link>
    </Form>
  </details>;
}
