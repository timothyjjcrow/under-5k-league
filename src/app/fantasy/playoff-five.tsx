import type { Season } from "@prisma/client";
import { savePlayoffFiveAction } from "@/app/actions/playoff-games";
import { ActionForm } from "@/components/action-form";
import Link from "@/components/app-link";
import { FantasyPicker, type FantasyCandidate } from "@/components/fantasy-picker";
import { PlayoffLock } from "@/components/playoff-lock";
import { Avatar, buttonClasses, Card, CardBody, CardHeader, EmptyState, PlayerLink, SectionTitle } from "@/components/ui";
import { PLAYOFF_GAME, parseFivePicks, playoffGamesLock, playoffGamesOpen, type PlayoffGameMatch } from "@/lib/bracket-pickem";
import { getSeasonGameLeaders } from "@/lib/cached-queries";
import { FANTASY, MATCH_PHASE, SEASON_STATUS } from "@/lib/constants";
import { fantasyCap, fantasyStandings, fantasyTotalsByPlayer } from "@/lib/fantasy";
import { loadPlayoffEntries } from "@/lib/playoff-games-service";
import { decodeGamePlayers, trustedGamePlayers } from "@/lib/player-stats";
import { prisma } from "@/lib/prisma";
import { FantasyStandings } from "./fantasy-standings";

/**
 * The playoffs' own five: picked from the teams in the bracket, closed at the
 * first playoff series, scored on playoff games only.
 */
export async function PlayoffFive({ season, matches, pool, viewerId }: {
  season: Season;
  matches: PlayoffGameMatch[];
  /** Everyone on a team in the bracket, priced like the season's game. */
  pool: FantasyCandidate[];
  viewerId: string | null;
}) {
  const open = season.isActive && season.status === SEASON_STATUS.PLAYOFFS && playoffGamesOpen(matches);
  const [{ count, entries }, games] = await Promise.all([
    loadPlayoffEntries(season.id, PLAYOFF_GAME.FIVE, viewerId, open),
    open ? [] : getSeasonGameLeaders(season.id),
  ]);
  const fives = entries.map((entry) => ({ ...entry, ids: parseFivePicks(entry.picks) }));
  const mine = fives.find((entry) => entry.userId === viewerId);

  if (open) {
    // A pick released since it was saved would hold a slot nobody can clear.
    const known = new Set(pool.map((player) => player.userId));
    const initial = (mine?.ids ?? []).filter((id) => known.has(id));
    return (
      <section className="space-y-4" aria-label="Playoff five">
        <SectionTitle aside={<PlayoffLock at={playoffGamesLock(matches)} />}>
          {mine ? "Your playoff five" : "Pick your playoff five"}
        </SectionTitle>
        <p className="text-sm text-muted">
          {`A fresh start: five players from the teams in the bracket, scored on playoff games only. A player scores until their team is out.${count ? ` ${count} saved so far; everyone's stay private until the first series.` : ""}`}
        </p>
        {viewerId ? (
          <Card tone="feature">
            <CardBody className="p-3 sm:p-5">
              <ActionForm action={savePlayoffFiveAction} hidden={{ expectedSeasonId: season.id }}>
                <FantasyPicker candidates={pool} slots={FANTASY.SLOTS} cap={fantasyCap(pool.map((player) => player.mmr))}
                  initial={initial} saveVerb={mine ? "Update" : "Save"} playoffs />
              </ActionForm>
            </CardBody>
          </Card>
        ) : (
          <EmptyState title="Sign in to pick a playoff five"
            description="Anyone with a Steam login can play. You don't need to be on a team."
            action={<Link href="/login?next=%2Ffantasy%3Fview%3Dplayoffs" className={buttonClasses("primary", "sm")}>Sign in with Steam</Link>} />
        )}
      </section>
    );
  }

  if (!fives.length) {
    return <EmptyState inline title="No playoff fives" description="Nobody saved one before the first playoff series." />;
  }
  const totals = fantasyTotalsByPlayer(games
    .filter((game) => game.match.phase !== MATCH_PHASE.REGULAR)
    .map((game) => ({ radiantWin: game.radiantWin, players: trustedGamePlayers(decodeGamePlayers(game.players)) })));
  const points = new Map([...totals].map(([id, total]) => [id, total.points]));
  const names = new Map((await prisma.user.findMany({
    where: { id: { in: [...new Set(fives.flatMap((entry) => entry.ids))] } },
    select: { id: true, name: true, avatar: true },
  })).map((user) => [user.id, user]));
  const standings = fantasyStandings(fives.map((entry) => ({ managerId: entry.userId, pickUserIds: entry.ids })), points);
  const byId = new Map(fives.map((entry) => [entry.userId, entry]));
  return (
    <div className="space-y-4">
      {mine ? (
        <section className="space-y-3" aria-label="Your playoff five">
          <SectionTitle aside="Scored on playoff games only">Your playoff five</SectionTitle>
          <Card>
            <CardBody className="grid gap-2 p-2 sm:grid-cols-2 lg:grid-cols-5">
              {mine.ids.map((id) => {
                const total = totals.get(id);
                const name = names.get(id)?.name ?? "Former player";
                return (
                  <div key={id} className="flex min-w-0 items-center gap-2 rounded-lg border border-line bg-surface-2/50 p-2.5 text-sm">
                    <Avatar name={name} src={names.get(id)?.avatar} size={28} />
                    <span className="min-w-0 flex-1">
                      <PlayerLink userId={id} className="block truncate font-medium">{name}</PlayerLink>
                      <span className="block text-xs text-muted">{`${total?.games ?? 0} ${total?.games === 1 ? "game" : "games"}`}</span>
                    </span>
                    <span className="shrink-0 font-mono text-xs font-semibold tabular-nums">{total?.points ?? 0}<span className="block text-[10px] font-normal text-muted">pts</span></span>
                  </div>
                );
              })}
            </CardBody>
          </Card>
        </section>
      ) : null}
      <Card className="min-w-0 overflow-hidden">
        <CardHeader title="Playoff standings" subtitle="Playoff games only. Open a five to compare." headingLevel={2} prominent />
        <FantasyStandings key={season.id} managers={standings.map((row) => ({
          id: row.managerId,
          name: byId.get(row.managerId)?.name ?? "?",
          avatar: byId.get(row.managerId)?.avatar ?? null,
          isViewer: row.managerId === viewerId,
          rank: row.rank,
          points: row.points,
          picks: row.breakdown.map((pick) => ({ ...pick, name: names.get(pick.userId)?.name ?? "Former player", games: totals.get(pick.userId)?.games ?? 0 })),
        }))} />
      </Card>
    </div>
  );
}
