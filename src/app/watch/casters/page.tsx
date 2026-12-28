import Form from "next/form";
import Link from "@/components/app-link";
import { FavoriteChannel } from "@/components/favorite-channel";
import { WatchLink } from "@/components/watch-link";
import { LandscapeHeader } from "@/components/landscape/landscape-header";
import { Avatar, buttonClasses, Card, CardBody, textLink } from "@/components/ui";
import { listPage } from "@/lib/list-page";
import { getMatchStreams } from "@/lib/match-stream-service";
import { prisma } from "@/lib/prisma";
import { singleSearchParam } from "@/lib/search-params";
import { tvPath } from "@/lib/tv-discovery";
import { tvField, TvNav } from "../tv-nav";
import { ChannelGrid } from "./channel-grid";

export const metadata = { title: "League casters" };
const size = 18;

export default async function Casters({ searchParams }: { searchParams: Promise<{ available?: string; page?: string; q?: string }> }) {
  const params = await searchParams;
  const page = listPage(params.page);
  const onlyAvailable = params.available === "1";
  const query = singleSearchParam(params.q)?.slice(0, 64).replace(/^@/, "") ?? "";
  const name = {
    contains: query,
    ...(/^postgres(ql)?:/.test(process.env.DATABASE_URL ?? "") && { mode: "insensitive" as const }),
  };
  const now = new Date();
  const [coverage, channels] = await Promise.all([
    getMatchStreams(),
    prisma.streamChannel.findMany({
      where: { AND: [
        onlyAvailable ? { availableUntil: { gt: now } } :
          { OR: [{ availableUntil: { gt: now } }, { broadcasts: { some: {} } }] },
        ...(query ? [{ OR: [{ user: { name } },
          { broadcasts: { some: {} }, login: { contains: query.toLowerCase() } }] }] : []),
      ] },
      orderBy: [{ availableUntil: { sort: "desc", nulls: "last" } }, { broadcasts: { _count: "desc" } }, { id: "asc" }],
      take: size + 1, skip: (page - 1) * size,
      select: {
        userId: true, login: true, user: { select: { name: true, avatar: true } }, availableUntil: true, casterNote: true,
        _count: { select: { stars: true, broadcasts: true } },
      },
    }),
  ]);
  const streams = new Map(coverage?.streams.map(s => [s.userId, s]));
  function href(p: number, available = onlyAvailable) {
    const params = new URLSearchParams();
    if (available) params.set("available", "1");
    if (query) params.set("q", query);
    if (p > 1) params.set("page", String(p));
    return "/watch/casters" + (params.size ? "?" + params : "");
  }
  return <div className="space-y-4">
    <LandscapeHeader scene="match" title="League casters" compact detail
      subtitle="Find channels, upcoming casts and replays. Star a channel to see it first on this device." />
    <TvNav current="/watch/casters" />
    <div className="flex flex-wrap items-center justify-between gap-3">
      <nav aria-label="Caster availability" className="flex flex-wrap gap-2">
        <Link href={href(1, false)} aria-current={!onlyAvailable ? "page" : undefined}
          className={buttonClasses(onlyAvailable ? "secondary" : "selected", "sm")}>All casters</Link>
        <Link href={href(1, true)} aria-current={onlyAvailable ? "page" : undefined}
          className={buttonClasses(onlyAvailable ? "selected" : "secondary", "sm")}>Available now</Link>
      </nav>
      <Form key={query} action="/watch/casters" prefetch={false} className="flex min-w-0 flex-wrap items-center gap-2">
        {onlyAvailable && <input type="hidden" name="available" value="1" />}
        <input type="search" name="q" aria-label="Search casters" placeholder="Name or channel" defaultValue={query}
          maxLength={64} className={tvField + " min-w-0 flex-1 basis-40"} />
        <button className={buttonClasses("secondary", "sm", "min-h-11")}>Search</button>
        {query && <Link className={textLink("inline-flex min-h-11 items-center text-sm")} href="/watch/casters">Clear</Link>}
      </Form>
    </div>
    {!channels.length && <p className="text-sm text-muted">{query || onlyAvailable
      ? <>No matching casters. <Link className={textLink()} href="/watch/casters">Browse all channels →</Link></>
      : <>No casters listed here yet. <Link className={textLink()} href="/watch/studio#studio-availability">Volunteer to cast →</Link></>}</p>}
    <ChannelGrid channels={channels.slice(0, size).map(c => {
      const live = streams.get(c.userId);
      // Volunteering alone doesn't make the linked Twitch login public.
      const login = live?.login ?? (c._count.broadcasts ? c.login : null);
      return { id: c.userId, content: <Card><CardBody className="space-y-2 text-sm">
        <div className="flex items-center justify-between gap-2">
          <Link className="flex min-h-11 min-w-0 items-center gap-3 text-base font-semibold hover:underline" href={"/watch/casters/" + c.userId}>
            <Avatar userId={c.userId} name={c.user.name} src={c.user.avatar} size={40} />
            <span className="min-w-0 [overflow-wrap:anywhere]">{c.user.name}
              {login && <span className="block text-xs font-normal text-muted">@{login}</span>}
            </span>
          </Link>
          {login && <FavoriteChannel login={login} userId={c.userId} />}
        </div>
        {c.availableUntil && c.availableUntil > now && <p className="font-medium text-success">Available to cast</p>}
        {c.casterNote && <p className="break-words text-muted">{c.casterNote}</p>}
        <p className="text-xs text-muted">{c._count.broadcasts} broadcasts · {c._count.stars} thanks</p>
        <div className="flex flex-wrap items-center gap-x-4">
          {live && <WatchLink href={tvPath(live.match.id, live.login)}
            className={buttonClasses("danger", "sm", "min-h-11")}>Watch live</WatchLink>}
          {c._count.broadcasts > 0 && <Link href={"/watch/archive?caster=" + encodeURIComponent(c.userId)}
            className={textLink("inline-flex min-h-11 items-center")}>Replays →</Link>}
        </div>
      </CardBody></Card> };
    })} />
    <nav aria-label="Caster pages" className="flex gap-3">
      {page > 1 && <Link href={href(page - 1)} className={buttonClasses("secondary", "sm")}>Previous</Link>}
      {channels.length > size && <Link href={href(page + 1)} className={buttonClasses("secondary", "sm")}>Next</Link>}
    </nav>
  </div>;
}
