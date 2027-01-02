import { LeagueBansCard } from "@/components/admin-league-ban";
import { InhousePlayersSection } from "@/components/admin/inhouse-players-section";
import { ModFrame, ModGateScreen, loadModContext } from "@/components/mod-frame";
import { loadLeagueBanRows } from "@/lib/league-ban-service";
import { singleSearchParam } from "@/lib/search-params";

export const metadata = { title: "Bans & live MMR · Moderator", robots: { index: false } };

// See /admin: Server Actions inherit this segment's function budget.
export const maxDuration = 60;

/** Anyone on the site, signed up or not: live MMR, medal and both bans. */
export default async function ModPlayersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  const ctx = await loadModContext();
  if (ctx.gate !== "staff") return <ModGateScreen gate={ctx.gate} path="/mod/players" />;
  const search = singleSearchParam((await searchParams).q)?.slice(0, 100) || null;
  const leagueBans = await loadLeagueBanRows(ctx.nowMs);
  return (
    <ModFrame tab="players">
      <InhousePlayersSection
        search={search}
        leagueBans={leagueBans}
        seasonOpen={ctx.seasonOpen}
        scope={ctx.scope}
      />
      <LeagueBansCard
        rows={leagueBans}
        viewerId={ctx.scope.admin ? undefined : ctx.user.id}
        where="Ban a player from their row above."
      />
    </ModFrame>
  );
}
