import Link from "@/components/app-link";
import { Suspense } from "react";
import { LocalTime } from "@/components/local-time";
import {
  Badge,
  Card,
  CardBody,
  CardHeader,
  CardSkeleton,
  FormStrip,
  HeroIcon,
  KDA,
  PlayerLink,
  textLink,
} from "@/components/ui";
import { GradeChip } from "@/components/inhouse-grade";
import { INHOUSE_STATUS } from "@/lib/constants";
import { heroById } from "@/lib/heroes";
import { parseInhouseBox } from "@/lib/inhouse-box";
import { inhousePlayedAt } from "@/lib/inhouse-history";
import { loadInhouseLadder, loadPastInhouseMonths } from "@/lib/inhouse-ladder";
import { PROVISIONAL_GAMES } from "@/lib/inhouse-stats";
import { inhousePeers, PEER_MIN_GAMES, type InhousePeer } from "@/lib/inhouse-stats-pages";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { prisma } from "@/lib/prisma";

/**
 * A player profile's inhouse card, streamed so the full-history ladder scan
 * never holds up the rest of the page. Render it only for a player with a
 * completed inhouse game, so league-only players never mount a skeleton that
 * immediately disappears.
 */
export function InhouseCareerCard({ userId }: { userId: string }) {
  return (
    <Suspense fallback={<CardSkeleton rows={3} />}>
      <InhouseCareer userId={userId} />
    </Suspense>
  );
}

// The player's ladder identity, surfaced where people actually look each
// other up. Rank comes from the FULL ladder (Elo accumulates globally); the
// recent-game rows come from a separate small query with box scores.
async function InhouseCareer({ userId }: { userId: string }) {
  const [ladder, months, recent, played] = await Promise.all([
    loadInhouseLadder(),
    loadPastInhouseMonths(),
    prisma.inhouseLobby.findMany({
      where: {
        status: INHOUSE_STATUS.COMPLETED,
        players: { some: { userId } },
      },
      orderBy: { createdAt: "desc" },
      take: 3,
      select: {
        id: true,
        winnerTeam: true,
        radiantTeam: true,
        radiantScore: true,
        direScore: true,
        boxScore: true,
        matchStartTime: true,
        startedAt: true,
        createdAt: true,
        players: { select: { userId: true, team: true } },
      },
    }),
    prisma.inhouseLobby.findMany({
      where: {
        status: INHOUSE_STATUS.COMPLETED,
        players: { some: { userId } },
      },
      select: {
        winnerTeam: true,
        players: { select: { userId: true, team: true } },
      },
    }),
  ]);
  if (recent.length === 0) return null;

  const me = [...ladder.ranked, ...ladder.provisional].find(
    (r) => r.userId === userId,
  );
  if (!me) return null;
  const rank = ladder.ranked.findIndex((r) => r.userId === userId);

  const peers = inhousePeers(userId, played);
  const peerGroups = ([
    ["Wins most with", peers.bestWith],
    ["Loses most with", peers.worstWith],
    ["Beats most", peers.beats],
    ["Loses most to", peers.losesTo],
  ] as [string, InhousePeer[]][]).filter(([, rows]) => rows.length > 0);
  const nameOf = new Map((peerGroups.length === 0 ? [] : await prisma.user.findMany({
    where: { id: { in: peerGroups.flatMap(([, rows]) => rows.map((row) => row.userId)) } },
    select: { id: true, name: true },
  })).map((user) => [user.id, user.name]));

  const crowns = months.filter((m) => m.ranked[0]?.userId === userId);
  const games = recent.map((l) => {
    const mine = l.players.find((p) => p.userId === userId);
    const line = parseInhouseBox(l.boxScore).find((b) => b.userId === userId);
    const won = mine?.team != null && mine.team === l.winnerTeam;
    return { lobby: l, line, won, playedAt: inhousePlayedAt(l) };
  });

  return (
    <Card>
      <CardHeader
        title="Inhouse"
        subtitle="Pick-up ladder across every inhouse game"
        action={
          <Link href="/inhouse" className={textLink("text-sm")}>
            Ladder →
          </Link>
        }
      />
      <CardBody className="space-y-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm">
          <span className="tabular-nums">
            <span className="font-semibold">{me.rating}</span>
            <span className="text-muted"> Elo</span>
            <span className="ml-1 text-xs text-muted">(peak {me.peak})</span>
          </span>
          <span className="text-muted tabular-nums">
            {rank >= 0 ? `#${rank + 1} of ${ladder.ranked.length}` : "unranked"}
          </span>
          <span className="tabular-nums">
            <span className="text-success">{me.wins}W</span>
            <span className="text-muted">–</span>
            <span className="text-danger">{me.losses}L</span>
            <span className="ml-1 text-xs text-muted">
              {Math.round(me.winRate * 100)}%
            </span>
          </span>
          <FormStrip form={me.form} size={4} />
          {me.games < PROVISIONAL_GAMES ? (
            // Says what provisional MEANS, in the /inhouse strip's words: a
            // bare "provisional" beside "unranked" explained neither.
            <Badge tone="neutral">
              provisional · {PROVISIONAL_GAMES - me.games} more{" "}
              {PROVISIONAL_GAMES - me.games === 1 ? "game" : "games"} to rank
            </Badge>
          ) : null}
        </div>
        {crowns.length > 0 && (
          <p className="text-sm text-accent">
            Inhouse champion · {crowns.slice(0, 3).map((m) => m.label).join(", ")}
            {crowns.length > 3 ? ` and ${crowns.length - 3} more` : ""}
          </p>
        )}
        <div className="divide-y divide-line/60 border-t border-line/60">
          {games.map(({ lobby, line, won, playedAt }) => {
            const hero = line ? heroById(line.heroId) : null;
            return (
              <Link
                key={lobby.id}
                href={`/inhouse/history?game=${lobby.id}#result-${lobby.id}`}
                // Two lines when a phone has no room for one: the row used to
                // squeeze until the hero icon covered the score.
                className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2 text-sm transition-colors hover:bg-surface-2/40"
              >
                <span className="w-24 shrink-0 text-xs text-muted">
                  <LocalTime
                    ts={playedAt.getTime()}
                    variant="short"
                    initial={formatLeagueMatchTime(playedAt, "short")}
                  />
                </span>
                <Badge tone={won ? "success" : "danger"}>
                  {won ? "Win" : "Loss"}
                </Badge>
                <span className="shrink-0 whitespace-nowrap font-mono text-xs tabular-nums text-muted">
                  {lobby.radiantScore ?? 0}–{lobby.direScore ?? 0}
                </span>
                <span className="ml-auto flex max-w-full items-center justify-end gap-2">
                  {hero ? (
                    <>
                      <HeroIcon hero={hero} size={24} />
                      <span className="hidden truncate text-xs text-muted sm:inline">
                        {hero.name}
                      </span>
                    </>
                  ) : null}
                  {line ? (
                    <KDA
                      kills={line.kills}
                      deaths={line.deaths}
                      assists={line.assists}
                      className="shrink-0 text-xs"
                    />
                  ) : null}
                  {line?.grade ? (
                    <GradeChip
                      letter={line.grade.letter}
                      score={line.grade.score}
                      early={line.grade.partial}
                    />
                  ) : null}
                </span>
              </Link>
            );
          })}
        </div>
        {peerGroups.length > 0 ? (
          <section aria-label="Inhouse teammates and opponents" className="space-y-3 border-t border-line/60 pt-4">
            <div className="grid gap-x-6 gap-y-4 [grid-template-columns:repeat(auto-fit,minmax(min(13rem,100%),1fr))]">
              {peerGroups.map(([label, rows]) => (
                <div key={label} className="min-w-0">
                  <h3 className="text-xs font-medium text-muted">{label}</h3>
                  <ul className="mt-1 space-y-1">
                    {rows.map((row) => (
                      <li key={row.userId} className="flex min-w-0 items-center justify-between gap-3 text-sm">
                        <PlayerLink userId={row.userId} className="min-w-6 truncate py-1.5 font-medium">
                          {nameOf.get(row.userId) ?? "Former player"}
                        </PlayerLink>
                        <span className="shrink-0 tabular-nums text-muted">{`${row.wins}W ${row.losses}L`}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            <p className="text-xs text-muted">
              {`The biggest gaps between wins and losses, from ${PEER_MIN_GAMES} games together or against each other.`}
            </p>
          </section>
        ) : null}
      </CardBody>
    </Card>
  );
}
