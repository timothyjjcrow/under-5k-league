import { notFound } from "next/navigation";
import Link from "@/components/app-link";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { HighlightList } from "@/components/highlight-list";
import { FollowLink } from "@/components/follow-links";
import { WatchLink } from "@/components/watch-link";
import { LandscapeHeader } from "@/components/landscape/landscape-header";
import { Avatar, Badge, buttonClasses, Card, CardBody, PlayerLink, textLink } from "@/components/ui";
import { thankCaster } from "@/app/actions/broadcasts";
import { getSessionUser } from "@/lib/auth";
import { canPlanCast } from "@/lib/cast-planning";
import { getHighlights } from "@/lib/highlights";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { readStreamKind, streamKindLabel, streamWindowSelect } from "@/lib/match-stream";
import { getMatchStreams } from "@/lib/match-stream-service";
import { prisma } from "@/lib/prisma";
import { signInHref } from "@/lib/sign-in";
import { tvPath } from "@/lib/tv-discovery";
import { TvNav } from "../../tv-nav";

export const metadata = { title: "Caster profile" };
const date = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: LEAGUE_CONFIG.timeZone });

export default async function CasterProfile({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [viewer, coverage] = await Promise.all([getSessionUser(), getMatchStreams()]);
  const live = coverage?.streams.find(s => s.userId === id);
  const now = new Date();
  const c = await prisma.streamChannel.findFirst({
    where: { userId: id, OR: live ? undefined : [{ availableUntil: { gt: now } }, { broadcasts: { some: {} } }] },
    select: { id: true, login: true, twitchUserId: true, user: { select: { name: true, avatar: true } },
      availableUntil: true, favoriteTeamId: true, casterNote: true,
      _count: { select: { stars: true, broadcasts: true } },
      stars: viewer ? { where: { userId: viewer.id }, select: { userId: true } } : false,
      castPlans: { where: { match: { scheduledAt: { gt: now }, season: { isActive: true }, status: "SCHEDULED", forfeit: false } },
        orderBy: { match: { scheduledAt: "asc" } }, take: 6,
        select: { kind: true, backup: true, match: { select: { ...streamWindowSelect,
          homeTeam: { select: { name: true } }, awayTeam: { select: { name: true } } } } } },
    },
  });
  if (!c) notFound();
  const [favorite, matches, clips] = await Promise.all([
    c.favoriteTeamId && prisma.team.findFirst({ where: { id: c.favoriteTeamId, withdrawn: false, season: { isActive: true } }, select: { name: true } }),
    prisma.broadcast.groupBy({ by: ["matchId"], where: { channelId: c.id }, _max: { airedAt: true }, orderBy: { _max: { airedAt: "desc" } }, take: 101 }),
    c._count.broadcasts ? getHighlights({ broadcasterId: c.twitchUserId, viewerId: viewer?.id, limit: 3 }) : [],
  ]);
  const plans = c.castPlans.filter(p => canPlanCast(p.match, +now));
  const thanked = !!c.stars?.length;
  const login = live?.login ?? (c._count.broadcasts ? c.login : null);
  return <div className="space-y-4">
    <LandscapeHeader scene="match" title={c.user.name} compact subtitle="League caster"
      action={live ? <WatchLink href={tvPath(live.match.id, live.login)} className={buttonClasses("primary")}>Watch live</WatchLink> :
        <Avatar name={c.user.name} src={c.user.avatar} userId={id} size={64} />} />
    <TvNav current="/watch/casters" />
    <Link className={textLink("inline-flex min-h-11 items-center text-sm")} href="/watch/casters">← Browse channels</Link>
    <Card><CardBody className="space-y-3 text-sm">
      {login && <div className="flex flex-wrap items-start gap-x-3 gap-y-1"><span className="inline-flex min-h-11 items-center">@{login}</span>
        <FollowLink userId={viewer?.id} kind="streamer" subjectId={c.twitchUserId} ownerId={id} label={login} /></div>}
      {c.availableUntil && c.availableUntil > now && <p className="font-semibold text-success">Available to cast until {date.format(c.availableUntil)} ({LEAGUE_CONFIG.timeZone})</p>}
      {c.casterNote && <p className="break-words">{c.casterNote}</p>}
      {favorite && <p>Preferred team · {favorite.name}</p>}
      <p className="text-muted">{matches.length > 100 ? "100+" : matches.length} series · {c._count.broadcasts} broadcasts · {c._count.stars} thanks</p>
      <div className="flex flex-wrap gap-2">
        {matches.length >= 1 && <Badge tone="success">First broadcast</Badge>}
        {matches.length >= 5 && <Badge tone="success">Five series</Badge>}
        {matches.length >= 20 && <Badge tone="success">Twenty series</Badge>}
        {c._count.stars >= 5 && <Badge tone="success">Community favorite</Badge>}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {viewer?.id === id ? <Link href="/watch/studio#studio-availability" className={buttonClasses("secondary", "sm")}>Edit my preferences</Link>
          : c._count.broadcasts > 0 && (viewer ?
            <ActionForm action={thankCaster} hidden={{ viewerId: viewer.id, channelId: c.id, intent: thanked ? "remove" : "give" }}>
              <SubmitButton size="sm" variant={thanked ? "secondary" : "primary"} aria-pressed={thanked}>{thanked ? "Remove thanks" : "Thank this caster"}</SubmitButton>
            </ActionForm>
            : <Link href={signInHref("/watch/casters/" + id)} className={textLink()}>Sign in to thank this caster</Link>)}
        <PlayerLink userId={id}>Player profile</PlayerLink>
        {c._count.broadcasts > 0 && <Link className={textLink("inline-flex min-h-11 items-center")} href={"/watch/archive?caster=" + id}>Broadcast history and replays →</Link>}
      </div>
    </CardBody></Card>
    {plans.length > 0 && <Card><CardBody>
      <h2 className="mb-2 font-display text-xl font-semibold">Upcoming casts</h2>
      {plans.map(({ match, backup, kind }) => <Link key={match.id} className="block border-t border-line-soft py-3 hover:underline" href={"/matches/" + match.id + "#cast-plans"}>
        {match.homeTeam.name} vs {match.awayTeam.name}
        <p className="text-sm text-muted">{date.format(match.scheduledAt!)} ({LEAGUE_CONFIG.timeZone}) · {backup && "Backup · "}{streamKindLabel(readStreamKind(kind))}</p>
      </Link>)}
    </CardBody></Card>}
    {clips.length > 0 && <section className="space-y-3">
      <h2 className="font-display text-xl font-semibold">Top clips from this channel</h2>
      <HighlightList clips={clips} signedIn={!!viewer} compact />
      <Link className={textLink("inline-flex min-h-11 items-center text-sm")}
        href={"/watch/archive?type=clips&caster=" + encodeURIComponent(id)}>All clips from this channel →</Link>
    </section>}
  </div>;
}
