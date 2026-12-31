import type { Season } from "@prisma/client";
import { saveBracketAction } from "@/app/actions/playoff-games";
import { ActionForm } from "@/components/action-form";
import Link from "@/components/app-link";
import { PickemDeadlineRefresh } from "@/components/pickem-deadline-refresh";
import { PlayoffLock } from "@/components/playoff-lock";
import { SiteResult } from "@/components/tv-spoilers";
import { buttonClasses, Card, CardBody, CardHeader, EmptyState, SectionTitle } from "@/components/ui";
import {
  BRACKET_POINTS, bracketResults, bracketSeries, bracketStandings, parseBracketPicks, PLAYOFF_GAME,
  playoffGamesLock, playoffGamesOpen, teamsOut, type PlayoffGameMatch,
} from "@/lib/bracket-pickem";
import { SEASON_STATUS } from "@/lib/constants";
import { loadPlayoffEntries } from "@/lib/playoff-games-service";
import { BracketPicker, CalledBracket } from "./bracket-picker";
import { BracketStandings } from "./bracket-standings";

const RULE = `${BRACKET_POINTS.OPENING} point for each opening series, ${BRACKET_POINTS.LATER} for each one after it and ${BRACKET_POINTS.CHAMPION} for the champion.`;

/** The whole-bracket Pick'em: every series called before the first starts. */
export async function BracketGame({ season, matches, teams, viewerId }: {
  season: Season;
  matches: PlayoffGameMatch[];
  teams: Record<string, { name: string; logoUrl: string | null }>;
  viewerId: string | null;
}) {
  const series = bracketSeries(matches);
  if (!series) return <EmptyState inline title="No bracket to call" description="This season's playoffs have no drawn bracket." />;
  const open = season.isActive && season.status === SEASON_STATUS.PLAYOFFS && playoffGamesOpen(matches);
  const { count, entries } = await loadPlayoffEntries(season.id, PLAYOFF_GAME.BRACKET, viewerId, open);
  const called = entries.map((entry) => ({ ...entry, picks: parseBracketPicks(entry.picks) }));
  const mine = called.find((entry) => entry.userId === viewerId);
  const lock = playoffGamesLock(matches);

  if (open) {
    return (
      <section className="space-y-4" aria-label="Call the bracket">
        {lock !== null ? <PickemDeadlineRefresh targetMs={lock} /> : null}
        <SectionTitle aside={<PlayoffLock at={lock} />}>{mine ? "Your bracket" : "Call the whole bracket"}</SectionTitle>
        <p className="text-sm text-muted">
          {`Pick every winner through to the champion before the first series. ${RULE}${count ? ` ${count} saved so far; everyone's stay private until then.` : ""}`}
        </p>
        {viewerId ? (
          <Card tone="feature">
            <CardBody className="p-3 sm:p-5">
              <ActionForm action={saveBracketAction} hidden={{ expectedSeasonId: season.id }}>
                <BracketPicker series={series} teams={teams} initial={mine?.picks ?? {}} />
              </ActionForm>
            </CardBody>
          </Card>
        ) : (
          <EmptyState title="Sign in to call the bracket"
            description="Anyone with a Steam login can play. You don't need to be on a team."
            action={<Link href="/login?next=%2Fpickem%3Fview%3Dbracket" className={buttonClasses("primary", "sm")}>Sign in with Steam</Link>} />
        )}
      </section>
    );
  }

  if (!called.length) {
    return <EmptyState inline title="No brackets called" description="Nobody saved one before the first playoff series." />;
  }
  const winners = bracketResults(matches);
  const results = Object.fromEntries(winners);
  const out = [...teamsOut(matches)];
  const byId = new Map(called.map((entry) => [entry.userId, entry]));
  const standings = bracketStandings(series, called, winners);
  const own = standings.find((row) => row.userId === viewerId);
  return (
    <SiteResult>
      <div className="space-y-4">
        {mine && own ? (
          <Card>
            <CardHeader title="Your bracket" subtitle={`#${own.place} · ${own.points} ${own.points === 1 ? "point" : "points"} · ${own.correct} of ${own.decided} right`} headingLevel={2} prominent />
            <CardBody className="p-3 sm:p-5"><CalledBracket series={series} teams={teams} picks={mine.picks} results={results} out={out} /></CardBody>
          </Card>
        ) : null}
        <Card className="min-w-0 overflow-hidden">
          <CardHeader title="Bracket standings" subtitle={RULE} headingLevel={2} prominent />
          <BracketStandings key={season.id} series={series} teams={teams} results={results} out={out}
            rows={standings.map((row) => {
              const entry = byId.get(row.userId)!;
              return { ...row, id: row.userId, name: entry.name, avatar: entry.avatar, isViewer: row.userId === viewerId, picks: entry.picks };
            })} />
        </Card>
      </div>
    </SiteResult>
  );
}
