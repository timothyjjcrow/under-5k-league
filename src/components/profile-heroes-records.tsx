import Link from "@/components/app-link";
import { ShowMore } from "@/components/show-more";
import {
  Badge,
  Card,
  CardBody,
  CardHeader,
  HeroIcon,
  HeroList,
  HeroPool,
  textLink,
} from "@/components/ui";
import { heroById } from "@/lib/heroes";
import type { PubHero } from "@/lib/pub-stats";
import {
  recordWatchText,
  type PlayerRecord,
  type RecordWatchLine,
} from "@/lib/records";
import type { HeroPoolRow } from "@/lib/scouting";
import { formatNetWorth, hasText } from "@/lib/utils";

/** Games on a hero before its win rate gets a colour; below it, a plain W–L. */
const HERO_RATE_MIN_GAMES = 3;

/** League heroes shown before "Show all". */
const HERO_PREVIEW = 6;

/**
 * Every hero list of a player's in one card, side by side when there is room:
 * this league (with the favorites on their signup), recent pubs, and pubs of
 * all time. Null when they have none of them.
 */
export function ProfileHeroPool({
  leagueHeroes,
  selfPickedHeroes,
  pubHeroes,
  recentPubHeroes,
  recentPubLabel,
  pubCheckedLabel,
}: {
  leagueHeroes: HeroPoolRow[];
  /** The favorite heroes on their active signup. */
  selfPickedHeroes: string | undefined;
  /** OpenDota's most-played, from their stored pub snapshot. */
  pubHeroes: PubHero[];
  /** Their heroes in the scouted pub games, most played first. */
  recentPubHeroes: { heroId: number; games: number; wins: number; kda?: number }[];
  /** Which games those are ("last 100 games"). */
  recentPubLabel: string | null;
  /** How long ago that snapshot was taken ("3d ago"). */
  pubCheckedLabel: string | null;
}) {
  const favorites = hasText(selfPickedHeroes);
  if (!leagueHeroes.length && !favorites && !pubHeroes.length && !recentPubHeroes.length) return null;
  return (
    <Card id="player-heroes" className="min-w-0 scroll-mt-40">
      <CardHeader title="Hero pool" headingLevel={2} />
      <CardBody className="grid gap-6 [grid-template-columns:repeat(auto-fit,minmax(min(100%,18rem),1fr))]">
        {leagueHeroes.length > 0 || favorites ? (
          <div className="@container min-w-0 space-y-4">
            {leagueHeroes.length > 0 ? (
              <HeroSource label="In this league">
                <HeroPool heroes={leagueHeroes} limit={HERO_PREVIEW} minGamesForRate={HERO_RATE_MIN_GAMES} columns="container" />
                {leagueHeroes.length > HERO_PREVIEW ? (
                  <ShowMore showLabel={`Show all ${leagueHeroes.length} heroes`} hideLabel="Show fewer">
                    <HeroPool heroes={leagueHeroes.slice(HERO_PREVIEW)} limit={leagueHeroes.length}
                      minGamesForRate={HERO_RATE_MIN_GAMES} columns="container" />
                  </ShowMore>
                ) : null}
              </HeroSource>
            ) : null}
            {favorites ? (
              <HeroSource label="Favorite heroes">
                <HeroList value={selfPickedHeroes} size={26} />
              </HeroSource>
            ) : null}
          </div>
        ) : null}
        {recentPubHeroes.length > 0 ? (
          <div className="@container min-w-0">
            <HeroSource label="Recent pubs" note={recentPubLabel}>
              <HeroPool heroes={recentPubHeroes} limit={HERO_PREVIEW} minGamesForRate={HERO_RATE_MIN_GAMES} columns="container" />
            </HeroSource>
          </div>
        ) : null}
        {pubHeroes.length > 0 ? (
          <div className="@container min-w-0">
            <HeroSource label="Pubs, all time" note={pubCheckedLabel && `checked ${pubCheckedLabel}`}>
              <HeroPool heroes={pubHeroes} limit={HERO_PREVIEW} minGamesForRate={HERO_RATE_MIN_GAMES} columns="container" />
            </HeroSource>
          </div>
        ) : null}
      </CardBody>
    </Card>
  );
}

function HeroSource({ label, note, children }: { label: string; note?: string | null; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <h3 className="text-xs font-medium uppercase tracking-wide text-muted">
        {label}
        {note ? <span className="font-normal normal-case tracking-normal">{` · ${note}`}</span> : null}
      </h3>
      {children}
    </div>
  );
}

/** The all-time league records they hold, and the one within reach. Null
 * without either. */
export function ProfileRecords({ heldRecords, recordWatch = null }: {
  heldRecords: PlayerRecord[];
  /** The league record they are closest to (`recordWatchFor`), if any. */
  recordWatch?: RecordWatchLine | null;
}) {
  if (!heldRecords.length && !recordWatch) return null;
  return (
    <Card id="player-records" className="min-w-0 scroll-mt-40">
      <CardHeader
        title="League records"
        subtitle="All-time single-game records"
        action={
          <Link href="/records" className={textLink("text-sm")}>
            Record book →
          </Link>
        }
      />
      <CardBody className="flex flex-wrap gap-2">
        {heldRecords.map((record) => {
          const hero = heroById(record.heroId);
          return (
            <Link
              key={record.key}
              href={`/matches/${record.matchId}${record.gameId ? `#game-${record.gameId}` : ""}`}
              className="flex items-center gap-2 rounded-lg border border-line bg-surface-2/40 px-3 py-2 text-sm transition-colors hover:border-muted/60"
              title={`${record.title}: ${recordDisplayValue(record)}`}
            >
              <span aria-hidden>{record.emoji}</span>
              {hero ? <HeroIcon hero={hero} size={22} /> : null}
              <span>
                <span className="block font-medium">{record.title}</span>
                <span className="block font-mono text-xs tabular-nums text-muted">
                  {recordDisplayValue(record)}
                </span>
              </span>
              <Badge tone={record.won ? "success" : "danger"}>
                {record.won ? "W" : "L"}
              </Badge>
            </Link>
          );
        })}
        {recordWatch ? <WithinReach line={recordWatch} /> : null}
      </CardBody>
    </Card>
  );
}

/**
 * The league record this player is closest to breaking, on a row of its own
 * under the chips (`w-full` in the card's wrapping row): stored marks only,
 * "Career best 18 kills · record 21, 3 short", never a pace.
 */
function WithinReach({ line }: { line: RecordWatchLine }) {
  return (
    <div className="w-full min-w-0 rounded-lg border border-dashed border-line px-3 py-2 text-sm">
      <p className="text-xs font-medium uppercase tracking-wide text-muted">
        Within reach
      </p>
      <p className="mt-0.5 [overflow-wrap:anywhere]">
        <span aria-hidden>{line.emoji} </span>
        <span className="font-medium">{line.title}</span>
        <span className="text-muted">{` · ${recordWatchText(line)}`}</span>
      </p>
    </div>
  );
}

function recordDisplayValue(record: PlayerRecord): string {
  switch (record.key) {
    case "netWorth":
      return formatNetWorth(record.value);
    case "gpm":
      return `${record.value} GPM`;
    case "xpm":
      return `${record.value} XPM`;
    default:
      return new Intl.NumberFormat("en-US").format(record.value);
  }
}
