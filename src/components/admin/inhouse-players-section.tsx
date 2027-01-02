import Link from "@/components/app-link";
import { AdminInhouseRatingEditor } from "@/components/admin-inhouse-rating-editor";
import {
  AdminInhouseBanEditor,
  AdminInhouseBansCard,
  InhouseBanBadge,
} from "@/components/admin-inhouse-ban";
import {
  Avatar,
  Badge,
  Card,
  CardBody,
  CardHeader,
  PlayerLink,
  RankMedal,
  buttonClasses,
} from "@/components/ui";
import { inhouseMmrStanding, overInhouseCap } from "@/lib/inhouse-rating";
import {
  loadInhouseRatingPage,
  type InhouseRatingRow,
} from "@/lib/inhouse-rating-service";
import { rankMedalTier } from "@/lib/rank";
import { loadInhouseBanAdminRows } from "@/lib/inhouse-ban-service";
import { getInhouseBanRoleId } from "@/lib/discord";
import { getGuildConfig } from "@/lib/discord-roles";
import { LeagueBanBadge, LeagueBanEditor } from "@/components/admin-league-ban";
import type { LeagueBanRow } from "@/lib/league-ban-service";
import { pageLimit, type StaffScope } from "@/lib/staff-permissions";
import { AdminAnchor } from "@/components/admin/admin-section";
import { adminHref } from "@/lib/admin-tabs";

/** A player's running ban, as their row shows it. */
type RowBan = { endsAt: Date | null; reason: string };

/** A fixed locale, so the server and every reader print "4,350". */
const MMR_FORMAT = new Intl.NumberFormat("en-US");

/**
 * An admin's live MMR and medal for any player, signed up for the league
 * or not (Tim, 2026-10-17), on the Inhouse tab. Every inhouse join uses the
 * MMR set here, over a league signup's and anything typed; the medal is the
 * site-wide one. Find a player by name, Steam ID or profile link, or pick
 * one from the queue or the latest games. Inhouse bans live here too (Tim,
 * 2026-11-02): the bans card, and a ban form on every row. This was the
 * page /admin/inhouse-players until 2026-11-24, which now forwards here.
 */
export async function InhousePlayersSection({
  search,
  leagueBans,
  seasonOpen,
  scope,
}: {
  search: string | null;
  /** Every league ban (loadLeagueBanRows). */
  leagueBans: LeagueBanRow[];
  /** An unfinished season is running (LeagueBanEditor). */
  seasonOpen: boolean;
  /** A moderator's limits; their page searches from /mod/players. */
  scope?: StaffScope;
}) {
  const [page, banRows, banRoleId] = await Promise.all([
    loadInhouseRatingPage(search),
    loadInhouseBanAdminRows(),
    getInhouseBanRoleId(),
  ]);
  const bans = new Map<string, RowBan>();
  for (const ban of banRows) {
    if (ban.active && !bans.has(ban.userId)) {
      bans.set(ban.userId, { endsAt: ban.endsAt, reason: ban.reason });
    }
  }
  const roleOn = banRoleId !== null && getGuildConfig() !== null;
  const barred = new Map<string, LeagueBanRow>();
  for (const ban of leagueBans) {
    if (ban.active && !barred.has(ban.userId)) barred.set(ban.userId, ban);
  }
  const lists = { bans, roleOn, barred, seasonOpen, scope };
  const home = scope ? "/mod/players" : adminHref("adm-inhouse-players");
  const input =
    "min-h-11 w-full rounded-lg border border-line bg-surface-2 px-3 text-sm";

  return (
    <>
      <AdminAnchor id="adm-inhouse-players">
        <Card>
          <CardHeader
            headingLevel={2}
            title={scope ? "Find a player" : "Inhouse players"}
            subtitleBelow
            subtitle="Set anyone's live MMR and medal, or ban them from inhouses or the league. The live MMR is used for inhouses only; the league keeps their signup MMR."
            action={
              <Link href="/inhouse" className={buttonClasses("secondary", "sm")}>
                Inhouse room
              </Link>
            }
          />
          <CardBody className="space-y-4">
            {/* A plain GET form: the search works before scripts load, and
                the anchor brings the admin back to this card. */}
            <form
              method="get"
              action={home}
              role="search"
              className="flex flex-wrap items-end gap-2"
            >
              <label className="min-w-0 flex-1 basis-56 space-y-1 text-sm">
                <span>Find a player</span>
                <input
                  name="q"
                  type="search"
                  defaultValue={search ?? ""}
                  maxLength={100}
                  placeholder="Name, Steam ID or link"
                  className={input}
                />
              </label>
              <button type="submit" className={buttonClasses("primary", "md")}>
                Search
              </button>
              {search ? (
                <Link
                  href={home}
                  className={buttonClasses("ghost", "md")}
                >
                  Clear
                </Link>
              ) : null}
            </form>
            {page.results !== null ? (
              <PlayerList
                title="Search results"
                subtitle={`Players matching “${search}”.`}
                rows={page.results}
                {...lists}
                empty="Nobody matches. Try part of their name, their Steam ID, or a Steam, OpenDota or Dotabuff link."
              />
            ) : (
              <>
                <PlayerList
                  title="In the queue"
                  subtitle="In queue order. A saved MMR goes onto their queue spot at once."
                  rows={page.queued}
                  {...lists}
                  empty="Nobody is queued."
                />
                <PlayerList
                  title="Recent inhouse players"
                  subtitle="Everyone from the latest games, newest first."
                  rows={page.recent}
                  {...lists}
                  empty="No inhouse games yet."
                />
                {page.adminSet.length > 0 ? (
                  <PlayerList
                    title="Other players with an admin's MMR or medal"
                    rows={page.adminSet}
                    {...lists}
                    empty=""
                  />
                ) : null}
              </>
            )}
          </CardBody>
        </Card>
      </AdminAnchor>
      <AdminInhouseBansCard
        rows={banRows}
        roleId={banRoleId}
        botConfigured={getGuildConfig() !== null}
        scope={scope}
      />
    </>
  );
}

type RowLists = {
  /** Running inhouse bans by player. */
  bans: Map<string, RowBan>;
  /** Running league bans by player. */
  barred: Map<string, LeagueBanRow>;
  roleOn: boolean;
  seasonOpen: boolean;
  scope?: StaffScope;
};

function PlayerList({
  title,
  subtitle,
  rows,
  empty,
  ...lists
}: {
  title: string;
  subtitle?: string;
  rows: InhouseRatingRow[];
  empty: string;
} & RowLists) {
  return (
    <section aria-label={title} className="space-y-2 border-t border-line pt-4">
      <div>
        <h3 className="text-sm font-semibold text-fg">{title}</h3>
        {subtitle ? <p className="text-xs text-muted">{subtitle}</p> : null}
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted">{empty}</p>
      ) : (
        <ul className="divide-y divide-line">
          {rows.map((row) => (
            <PlayerRow
              key={row.id}
              row={row}
              {...lists}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function PlayerRow({
  row,
  bans,
  barred,
  roleOn,
  seasonOpen,
  scope,
}: { row: InhouseRatingRow } & RowLists) {
  const ban = bans.get(row.id) ?? null;
  const leagueBan = barred.get(row.id) ?? null;
  const limit = pageLimit(scope, { userIds: [row.id] });
  const standing = inhouseMmrStanding(row);
  return (
    <li className="min-w-0 py-3 first:pt-0 last:pb-0" data-inhouse-player={row.id}>
      <div className="flex min-w-0 items-start gap-3">
        <Avatar name={row.name} src={row.avatar} size={32} />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <PlayerLink userId={row.id} className="min-w-6 max-w-full truncate font-medium">
              {row.name}
            </PlayerLink>
            {rankMedalTier(row.rankTier) > 0 ? (
              <RankMedal rankTier={row.rankTier} size={20} showLabel />
            ) : (
              <span className="text-xs text-muted">No medal</span>
            )}
            {row.rankTierManual ? <Badge tone="info">manual medal</Badge> : null}
            {row.approvedMmr !== null ? (
              <Badge tone="success">medal limit approved</Badge>
            ) : overInhouseCap({ mmr: standing.mmr, rankTier: row.rankTier }) ? (
              <Badge tone="danger">over the inhouse cap</Badge>
            ) : null}
            {ban ? <InhouseBanBadge endsAt={ban.endsAt} /> : null}
            {leagueBan ? <LeagueBanBadge ban={leagueBan} /> : null}
          </div>
          <p className="mt-0.5 text-xs text-muted">
            {standing.mmr !== null ? (
              <>
                <span className="tabular-nums text-fg">
                  {MMR_FORMAT.format(standing.mmr)}
                </span>
                {` MMR, ${standing.source}`}
              </>
            ) : (
              `MMR ${standing.source}`
            )}
            {row.queuedMmr === null
              ? null
              : row.queuedMmr > 0
                ? ` · queued at ${MMR_FORMAT.format(row.queuedMmr)}`
                : " · queued with no MMR"}
          </p>
          {limit ? <p className="mt-1 text-xs text-muted">{limit}</p> : <><AdminInhouseRatingEditor
            key={`${row.id}:${row.adminMmr}:${row.rankTier}:${row.rankTierManual}`}
            userId={row.id}
            name={row.name}
            adminMmr={row.adminMmr}
            rankTier={row.rankTier}
            rankTierManual={row.rankTierManual}
          />
          <AdminInhouseBanEditor
            key={`ban:${row.id}:${ban?.endsAt?.getTime() ?? ""}:${ban?.reason ?? ""}`}
            userId={row.id}
            name={row.name}
            banned={ban}
            roleOn={roleOn}
          />
          <LeagueBanEditor
            key={`league:${leagueBan?.id ?? ""}`}
            userId={row.id}
            name={row.name}
            banned={leagueBan}
            seasonOpen={seasonOpen}
          /></>}
        </div>
      </div>
    </li>
  );
}
