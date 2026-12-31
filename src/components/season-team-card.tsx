import { Avatar, Card, CardBody, CardHeader, PlayerLink } from "@/components/ui";
import { getSeasonTeam } from "@/lib/cached-queries";
import { prisma } from "@/lib/prisma";
import { DOTA_ROLES } from "@/lib/roles";

const places = new Intl.PluralRules("en-US", { type: "ordinal" });
const SUFFIX: Record<string, string> = { one: "st", two: "nd", few: "rd", other: "th" };
const ordinal = (n: number) => `${n}${SUFFIX[places.select(n)]}`;

type Row = {
  userId: string;
  /** What they are listed for: a position, or how they beat their price. */
  label: string;
  figure: string;
  games: number;
  team: string;
};

/**
 * The season's best player at each position and its best draft buys, on
 * Leaders while the season runs and on the season's own page after it.
 * Renders nothing until someone qualifies.
 */
export async function SeasonTeamCard({ seasonId, final }: { seasonId: string; final: boolean }) {
  const { team, buys } = await getSeasonTeam(seasonId);
  if (!team.length && !buys.length) return null;
  const ids = [...new Set([...team, ...buys].map((row) => row.userId))];
  const [users, members] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, avatar: true } }),
    prisma.teamMember.findMany({ where: { seasonId, userId: { in: ids } }, select: { userId: true, team: { select: { name: true } } } }),
  ]);
  const userOf = new Map(users.map((user) => [user.id, user]));
  const teamOf = new Map(members.map((member) => [member.userId, member.team.name]));

  const tiles = (rows: Row[]) => (
    <CardBody className="grid gap-2 p-3 [grid-template-columns:repeat(auto-fit,minmax(min(11rem,100%),1fr))]">
      {rows.map((row) => {
        const user = userOf.get(row.userId);
        const name = user?.name ?? "Former player";
        return (
          <div key={row.userId} className="flex min-w-0 items-center gap-2.5 rounded-lg border border-line bg-surface-2/40 p-2.5">
            <Avatar name={name} src={user?.avatar} size={36} />
            <div className="min-w-0 flex-1">
              <span className="block text-xs text-accent">{row.label}</span>
              <PlayerLink userId={row.userId} className="block max-w-full truncate font-medium">{name}</PlayerLink>
              <span className="block truncate text-xs text-muted">{row.team}</span>
            </div>
            <span className="shrink-0 text-right">
              <strong className="font-display text-lg leading-none tabular-nums">{row.figure}</strong>
              <span className="block text-[11px] text-muted">{`${row.games} ${row.games === 1 ? "game" : "games"}`}</span>
            </span>
          </div>
        );
      })}
    </CardBody>
  );

  return (
    <div id="season-team" className="grid scroll-mt-24 grid-cols-1 gap-4">
      {team.length ? (
        <Card className="min-w-0 overflow-hidden">
          <CardHeader headingLevel={2} title={final ? "Team of the Season" : "Team of the Season so far"}
            subtitle="The best player at each position, by impact points a game. Positions come from the lanes they played." />
          {tiles(team.map((row) => ({
            ...row, figure: `${row.points}`, team: teamOf.get(row.userId) ?? "Standin",
            label: DOTA_ROLES.find((role) => role.key === row.position)?.label ?? "",
          })))}
        </Card>
      ) : null}
      {buys.length ? (
        <Card className="min-w-0 overflow-hidden">
          <CardHeader headingLevel={2} title={final ? "Best draft buys" : "Best draft buys so far"}
            subtitle="Who played furthest above their price: their place by impact points a game, against their place by price." />
          {tiles(buys.map((buy) => ({
            ...buy, figure: `$${buy.price}`, team: teamOf.get(buy.userId) ?? "Former team",
            label: `${ordinal(buy.playRank)}, priced ${ordinal(buy.priceRank)}`,
          })))}
        </Card>
      ) : null}
    </div>
  );
}
