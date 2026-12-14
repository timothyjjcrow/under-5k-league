import { LandscapeHeader } from "@/components/landscape/landscape-header";
import { FinderText, ListFinder } from "@/components/list-finder";
import { prisma } from "@/lib/prisma";
import { getActiveSeason } from "@/lib/season";
import { latestSeason } from "@/lib/season-scope";
import {
  announcedMatchNight,
  pollCanDecideMatchNight,
  pollDecidesMatchNight,
  type FixtureKickoff,
} from "@/lib/match-night";
import { matchNightPollOpen } from "@/lib/match-night-poll-service";
import { leagueRules, regularScheduleMade, rulesSeasonFormat } from "@/lib/league-rules";
import { shareMetadata } from "@/lib/share-metadata";
import {
  Badge,
  Card,
  CardBody,
  CardHeader,
  textLink,
} from "@/components/ui";

// An admin's settings save changes what this page says, so it is read per
// request. Every sentence comes from leagueRules (src/lib/league-rules.ts):
// this file holds no rule numbers of its own, and league-rules.test.ts checks
// that it never starts to.
export const dynamic = "force-dynamic";

export const metadata = shareMetadata(
  "Rules",
  "Series lengths, standings and tiebreakers, forfeits, standins, match night, pauses and conduct, in one place.",
  "/rules",
);

export default async function RulesPage() {
  const active = await getActiveSeason();
  const season = active ?? (await latestSeason());
  // The match night and the playoff field are the ACTIVE season's: between
  // seasons the next season's are not known yet. While a match-night poll
  // is choosing the night, it says so, as Home does (pollDecidesMatchNight).
  const [fixtures, teams, pollOpen]: [
    (FixtureKickoff & { phase: string })[],
    { withdrawn: boolean; groupKey: string | null }[] | null,
    boolean,
  ] = active
    ? await Promise.all([
        prisma.match.findMany({
          where: { seasonId: active.id, scheduledAt: { not: null } },
          select: { scheduledAt: true, status: true, phase: true },
        }),
        prisma.team.findMany({
          where: { seasonId: active.id },
          select: { withdrawn: true, groupKey: true },
        }),
        pollCanDecideMatchNight(active) ? matchNightPollOpen() : false,
      ])
    : [[], null, false];
  const rules = leagueRules({
    season,
    matchNight: announcedMatchNight(active, fixtures),
    matchNightPoll: pollDecidesMatchNight(active, fixtures, pollOpen),
    // The playoff field counts teams still in; the format counts them all.
    // Generation times every fixture, so the timed ones say whether the
    // schedule exists.
    teamCount: teams ? teams.filter((team) => !team.withdrawn).length : null,
    format: active && teams ? rulesSeasonFormat(active, teams, fixtures) : null,
    formatFinal: regularScheduleMade(fixtures),
  });

  return (
    <div className="mx-auto max-w-6xl">
      <LandscapeHeader
        scene="bells"
        compact
        title="Rules"
        subtitle={rules.basis}
        action={
          rules.defaults ? (
            <Badge tone="accent">First-season defaults</Badge>
          ) : undefined
        }
      />

      <div id="find-rules" className="scroll-mt-24">
        <ListFinder
          label="Search rules"
          placeholder="Search rules"
          indexLabel="Rules sections"
          className="space-y-4"
          entries={rules.sections.map((section) => ({
            id: section.id,
            label: section.title,
            keywords: section.rules.join(" "),
            content: (
              <Card id={section.id} className="scroll-mt-56 target:border-accent/60 lg:scroll-mt-24">
                <CardHeader
                  className="items-center gap-x-2 py-1.5 [&>div]:basis-32"
                  title={section.title}
                  headingLevel={2}
                  action={<a className={textLink("inline-flex min-h-10 items-center text-xs")} href="#find-rules">Search ↑</a>}
                />
                <CardBody>
                  <ul className="list-disc space-y-2.5 pl-5 text-sm leading-relaxed [overflow-wrap:anywhere] marker:text-muted">
                    {section.rules.map((rule) => (
                      <li key={rule}><FinderText text={rule} /></li>
                    ))}
                  </ul>
                </CardBody>
              </Card>
            ),
          }))}
        />
      </div>

      <p className="mt-6 text-sm font-semibold text-fg lg:ml-[18.5rem]">{rules.closing}</p>
    </div>
  );
}
