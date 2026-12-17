import Link from "@/components/app-link";
import { LandscapeHeader } from "@/components/landscape/landscape-header";
import { Avatar, buttonClasses, Card, CardBody, textLink } from "@/components/ui";
import { listPage } from "@/lib/list-page";
import { getMatchStreams } from "@/lib/match-stream-service";
import { prisma } from "@/lib/prisma";
import { tvPath } from "@/lib/tv-discovery";
import { TvNav } from "../tv-nav";

export const metadata = { title: "League casters" };
const size = 18;

export default async function Casters({ searchParams }: { searchParams: Promise<{ available?: string; page?: string }> }) {
  const params = await searchParams;
  const page = listPage(params.page);
  const onlyAvailable = params.available === "1";
  const now = new Date();
  const [coverage, channels] = await Promise.all([
    getMatchStreams(),
    prisma.streamChannel.findMany({
      where: onlyAvailable ? { availableUntil: { gt: now } } :
        { OR: [{ availableUntil: { gt: now } }, { broadcasts: { some: {} } }] },
      orderBy: [{ availableUntil: { sort: "desc", nulls: "last" } }, { broadcasts: { _count: "desc" } }, { id: "asc" }],
      take: size + 1, skip: (page - 1) * size,
      select: {
        userId: true, user: { select: { name: true, avatar: true } }, availableUntil: true, casterNote: true,
        _count: { select: { stars: true, broadcasts: true } },
      },
    }),
  ]);
  const streams = new Map(coverage?.streams.map(s => [s.userId, s]));
  const href = (p: number) => "/watch/casters?page=" + p + (onlyAvailable ? "&available=1" : "");
  return <div className="space-y-4">
    <LandscapeHeader scene="match" title="League casters" compact
      subtitle="Meet the people behind the streams. Open a profile for upcoming casts, replays and highlights."
      action={<Link href="/watch/studio" className={buttonClasses("secondary")}>Offer to cast</Link>} />
    <TvNav current="/watch/casters" />
    <nav aria-label="Caster availability" className="flex flex-wrap gap-2">
      <Link href="/watch/casters" className={buttonClasses(onlyAvailable ? "secondary" : "primary", "sm")}>All casters</Link>
      <Link href="/watch/casters?available=1" className={buttonClasses(onlyAvailable ? "primary" : "secondary", "sm")}>Available now</Link>
    </nav>
    {!channels.length && <p className="text-sm text-muted">No casters listed here yet. Set your availability in <Link className={textLink()} href="/watch/studio">My studio</Link> to volunteer.</p>}
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{channels.slice(0, size).map(c => {
      const live = streams.get(c.userId);
      return <Card key={c.userId}><CardBody className="space-y-2 text-sm">
        <Link className="flex min-h-11 items-center gap-3 text-base font-semibold hover:underline" href={"/watch/casters/" + c.userId}>
          <Avatar userId={c.userId} name={c.user.name} src={c.user.avatar} size={40} />
          <span className="min-w-0 break-words">{c.user.name}</span>
        </Link>
        {c.availableUntil && c.availableUntil > now && <p className="font-medium text-success">Available to cast</p>}
        {c.casterNote && <p className="break-words text-muted">{c.casterNote}</p>}
        <p className="text-xs text-muted">{c._count.broadcasts} broadcasts · {c._count.stars} thanks</p>
        {live && <Link href={tvPath(live.match.id, live.login)} className={textLink("inline-flex min-h-11 items-center")}>Watch live →</Link>}
      </CardBody></Card>;
    })}</div>
    <nav aria-label="Caster pages" className="flex gap-3">
      {page > 1 && <Link href={href(page - 1)} className={buttonClasses("secondary", "sm")}>Previous</Link>}
      {channels.length > size && <Link href={href(page + 1)} className={buttonClasses("secondary", "sm")}>Next</Link>}
    </nav>
  </div>;
}
