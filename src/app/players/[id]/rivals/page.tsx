import { cache } from "react";
import { notFound } from "next/navigation";
import Link from "@/components/app-link";
import { LandscapeHeader } from "@/components/landscape/landscape-header";
import { RivalDirectory } from "@/components/rival-directory";
import { RivalMeetings, RivalShare } from "@/components/rival-meetings";
import { SeasonCaptains } from "@/components/season-captains";
import { Card, CardBody, CardHeader, EmptyState, HeroIcon, buttonClasses, textLink } from "@/components/ui";
import { careerPath, careerSeasons, careerView, loadCareer, playedSeasons } from "@/lib/career-data";
import { escapeDiscordText } from "@/lib/discord-escape";
import { heroById, heroPagePath } from "@/lib/heroes";
import { prisma } from "@/lib/prisma";
import { rivalDetail, rivalHeroes, rivalPath, rivalPeers, sharedGameCounts, type RivalHero } from "@/lib/rivalries";
import { singleSearchParam } from "@/lib/search-params";
import { shareMetadata } from "@/lib/share-metadata";
import { wrappedPath } from "@/lib/wrapped";
import { ShareScenario } from "@/app/simulator/share";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ season?: string | string[]; peer?: string | string[]; side?: string | string[] }>;
};

const read = cache(async (id: string, season?: string, peerId?: string) => {
  const data = await loadCareer(id);
  if (!data) notFound();
  const view = careerView(data, season);
  if (!view) notFound();
  const counts = peerId ? sharedGameCounts(data.games, peerId) : null;
  if (counts?.size === 0) notFound();
  const ids = new Set([...view.stats.teammates, ...view.stats.opponents].map(p => p.userId));
  if (peerId) ids.add(peerId);
  const users = ids.size ? await prisma.user.findMany({
    where: { id: { in: [...ids] } }, select: { id: true, name: true, avatar: true },
  }) : [];
  const people = new Map(users.map(p => [p.id, p]));
  const peers = rivalPeers(view.games, people);
  const selected = peerId ? people.get(peerId) : null;
  if (peerId && !selected) notFound();
  const chosen = selected && peers.find(p => p.id === selected.id);
  const player = { id, name: data.player.name, avatar: data.player.avatarUrl };
  const title = selected ? player.name + " & " + selected.name : player.name + " · Teammates and rivals";
  const record = chosen ? [
    chosen.with.games && "Together " + chosen.with.wins + "W " + (chosen.with.games - chosen.with.wins) + "L",
    chosen.against.games && "Against " + chosen.against.wins + "W " + (chosen.against.games - chosen.against.wins) + "L",
  ].filter(Boolean).join(" · ") : selected ? "No shared games this season" : null;
  return {
    player, data, view, peers, selected, chosen, counts, title, record,
    path: rivalPath(id, season, peerId),
  };
});

async function resolve(props: Props) {
  const [{ id }, query] = await Promise.all([props.params, props.searchParams]);
  const season = singleSearchParam(query.season);
  const peerId = singleSearchParam(query.peer);
  const side = singleSearchParam(query.side);
  if (season === null || peerId === null || season && season.length > 128 || peerId && peerId.length > 128) notFound();
  if (side !== undefined && (!peerId || (side !== "with" && side !== "against"))) notFound();
  const data = await read(id, season, peerId);
  // A corrected import can leave just one relationship for a shared pair.
  const mixed = !!(data.chosen?.with.games && data.chosen.against.games);
  return { ...data, mixed, initialSide: mixed ? side : undefined } as const;
}

export async function generateMetadata(props: Props) {
  const { title, path, view, record, player } = await resolve(props);
  const caption = record ? view.label + " · " + player.name + " · " + record
    : "Find former teammates, playoff rematches and the heroes you’ve faced most.";
  return { ...shareMetadata(title, caption, path), robots: { index: false, follow: true } };
}

const jump = textLink("inline-flex min-h-11 items-center text-sm");

export default async function RivalsPage(props: Props) {
  const { player, data, view, peers, selected, chosen, counts, path, record, mixed, initialSide } = await resolve(props);
  const { id, name } = player;
  const { seasonId, games } = view;
  const seasons = careerSeasons(data);
  const heroes = rivalHeroes(games);
  const caption = "**" + escapeDiscordText(name, 80) + "** · " + escapeDiscordText(view.label, 80) +
    (selected ? "\nGames with **" + escapeDiscordText(selected.name, 80) + "** · " + record : " · Teammates and rivals");
  const profile = careerPath(id, seasonId);
  const story = playedSeasons(view.games)[0];
  return (
    <div className="min-w-0 space-y-5 [overflow-wrap:anywhere]" data-rival-scope={seasonId ?? "all"}>
      <LandscapeHeader scene="grove" compact title="Teammates and rivals"
        subtitle={name + " · " + (seasonId ? view.label : "All seasons")}
        action={<div className="flex flex-wrap items-start gap-2 [&_button]:min-h-11">
          <Link href={profile} className={buttonClasses("secondary", "sm")}>← Career</Link>
          {mixed && chosen
            ? <RivalShare playerId={id} seasonId={seasonId} peerId={chosen.id} caption={caption} />
            : <ShareScenario key={path} caption={caption} path={path} label="Copy player history" />}
        </div>} />
      <nav aria-label="Rivalry seasons" className="flex max-h-36 flex-wrap items-center gap-2 overflow-y-auto py-1">
        {[{ id: null, name: "All seasons" }, ...seasons].map(s => {
          const shared = s.id && counts ? counts.get(s.id) ?? 0 : null;
          return (
            <Link key={s.id ?? ""} href={rivalPath(id, s.id, selected?.id)}
              aria-current={s.id === seasonId ? "page" : undefined}
              className={buttonClasses(s.id === seasonId ? "selected" : "secondary", "sm", "min-h-11 max-w-full whitespace-normal")}>
              {s.name}{shared !== null && " · " + shared + (shared === 1 ? " game" : " games")}
            </Link>
          );
        })}
      </nav>
      {!!games.length && (
        <div className="flex flex-wrap items-center gap-x-5 border-y border-line-soft text-sm text-muted">
          <span className="py-2">{view.stats.teammates.length} teammates · {view.stats.opponents.length} opponents</span>
          {!!peers.length && <a href="#directory" className={jump}>Find a player</a>}
          {!!heroes.length && <a href="#enemy-heroes" className={jump}>Heroes faced</a>}
          {story && <Link href={wrappedPath(id, story.id)} data-rival-wrapped className={jump}>
            Season Wrapped{!seasonId && " · " + story.name}
          </Link>}
          {chosen && <Link href={rivalPath(id, seasonId)} className={jump}>Clear selection</Link>}
        </div>
      )}
      {selected && !chosen && (
        <div id="meetings" className="scroll-mt-28" data-rival-gap={selected.id}>
          <EmptyState compact title={"No games with " + selected.name + " in " + view.label}
            description="The pair is still selected. Switch seasons or choose another player."
            action={<div className="flex flex-wrap justify-center gap-x-5">
              <Link href={rivalPath(id, null, selected.id) + "#meetings"} className={jump}>All shared games</Link>
              <Link href={rivalPath(id, seasonId)} className={jump}>Clear selection</Link>
            </div>} />
        </div>
      )}
      {chosen && <RivalMeetings key={path} player={player} detail={rivalDetail(games, chosen)}
        initialSide={initialSide} seasonId={seasonId} />}
      {peers.length ? <RivalDirectory key={seasonId ?? ""} peers={peers} player={player}
        selected={chosen?.id ?? null} seasonId={seasonId} /> :
        !selected && <EmptyState title="No shared games recorded"
          description="Shared games appear when a complete box score links two league players."
          action={seasonId && <Link href={rivalPath(id)} className={jump}>Check all seasons</Link>} />}
      <SeasonCaptains view={view} peers={peers} />
      {!!heroes.length && <EnemyHeroes heroes={heroes} name={name} season={seasonId} />}
    </div>
  );
}

function EnemyHeroes({ heroes, name, season }: { heroes: RivalHero[]; name: string; season: string | null }) {
  const losses = (r: RivalHero) => r.games - r.wins;
  const mostLosses = heroes.filter(h => losses(h) > 0)
    .sort((a, b) => losses(b) - losses(a) || b.games - a.games || a.heroId - b.heroId);
  const list = (rows: RivalHero[]) => (
    <ul className="divide-y divide-line-soft">
      {rows.map(r => {
        const hero = heroById(r.heroId);
        const content = <>
          {hero && <HeroIcon hero={hero} size={26} />}
          <span className="min-w-0 flex-1">{hero?.name ?? "Hero #" + r.heroId}</span>
          <span className="tabular-nums text-muted">{r.wins}W {losses(r)}L</span>
        </>;
        const item = "flex min-h-11 items-center gap-2 text-sm";
        return (
          <li key={r.heroId}>
            {hero ? <Link href={heroPagePath(hero, season ?? undefined)} className={item + " hover:text-info"}>{content}</Link>
              : <div className={item}>{content}</div>}
          </li>
        );
      })}
    </ul>
  );
  return (
    <Card id="enemy-heroes" className="min-w-0 scroll-mt-28">
      <CardHeader title="Heroes faced" subtitle={name + "’s record against each hero on the enemy team, across all lanes."} />
      <CardBody>
        <div className="grid gap-4 sm:grid-cols-2 sm:gap-8">
          <div>
            <h3 className="font-semibold">Most encountered</h3>
            {list(heroes.slice(0, 5))}
            {heroes.length > 5 && <details>
              <summary className="min-h-11 cursor-pointer py-3 text-sm text-muted">Another {heroes.length - 5} heroes</summary>
              {list(heroes.slice(5))}
            </details>}
          </div>
          {!!mostLosses.length && <div>
            <h3 className="font-semibold">Most losses</h3>
            {list(mostLosses.slice(0, 5))}
            <p className="mt-2 text-xs text-muted">Ranked by losses. A frequent pick can appear here even with a winning record against it.</p>
          </div>}
        </div>
      </CardBody>
    </Card>
  );
}
