import { StandinRequestRow } from "@/components/admin-match-tools";
import { MedalApprovalsSection } from "@/components/admin/medal-approvals-section";
import { ModFrame, ModGateScreen, loadModContext } from "@/components/mod-frame";
import { Card, CardBody, CardHeader } from "@/components/ui";
import { adminMayAgreeToRequest } from "@/lib/admin-sections";
import { STANDIN_REQUEST_STATUS } from "@/lib/constants";
import { prisma } from "@/lib/prisma";
import { staffLimit } from "@/lib/staff-permissions";
import { STANDIN_REQUEST_VIEW } from "@/lib/standin-service";

export const metadata = { title: "Moderator", robots: { index: false } };

// See /admin: Server Actions inherit this segment's function budget.
export const maxDuration = 60;

/** The moderator's to-do list: medal and smurf requests, standin requests. */
export default async function ModPage() {
  const ctx = await loadModContext();
  if (ctx.gate !== "staff") return <ModGateScreen gate={ctx.gate} path="/mod" />;
  const { season, scope, user } = ctx;
  const [requests, draft] = season
    ? await Promise.all([
        prisma.standinRequest.findMany({
          where: {
            status: STANDIN_REQUEST_STATUS.PENDING,
            match: { seasonId: season.id, status: { not: "COMPLETED" } },
          },
          include: {
            ...STANDIN_REQUEST_VIEW,
            match: {
              select: {
                week: true,
                homeTeamId: true,
                awayTeamId: true,
                homeTeam: { select: { name: true, captainId: true } },
                awayTeam: { select: { name: true, captainId: true } },
              },
            },
          },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        }),
        prisma.draft.findUnique({ where: { seasonId: season.id }, select: { status: true } }),
      ])
    : [[], null];
  // The booking service's own phase gate (adminCover's assignOpen).
  const agreeOpen =
    season?.status === "REGULAR_SEASON" ||
    season?.status === "PLAYOFFS" ||
    (season?.status === "DRAFT" && draft?.status === "COMPLETE");
  return (
    <ModFrame tab="todo">
      <MedalApprovalsSection scope={scope} />
      <Card>
        <CardHeader
          headingLevel={2}
          title="Standin requests"
          subtitle="A standin more than 100 MMR above the player they replace needs the other captain's OK. You can answer in their place."
        />
        <CardBody>
          {requests.length === 0 ? (
            <p className="text-sm text-muted">No standin request is waiting.</p>
          ) : (
            <ul className="space-y-3">
              {requests.map((r) => {
                const { homeTeamId, awayTeamId, homeTeam, awayTeam, week } = r.match;
                const teamName = new Map([
                  [homeTeamId ?? "", homeTeam?.name ?? "TBD"],
                  [awayTeamId ?? "", awayTeam?.name ?? "TBD"],
                ]);
                return (
                  <li key={r.id} className="space-y-1">
                    <p className="text-sm font-medium [overflow-wrap:anywhere]">
                      {`${homeTeam?.name ?? "TBD"} vs ${awayTeam?.name ?? "TBD"} · week ${week}`}
                    </p>
                    <ul>
                      <StandinRequestRow
                        request={r}
                        otherTeamId={r.teamId === homeTeamId ? awayTeamId : homeTeamId}
                        teamName={teamName}
                        mayAgree={adminMayAgreeToRequest({
                          agreeOpen,
                          viewerId: user.id,
                          request: r,
                          askingCaptainId:
                            r.teamId === homeTeamId ? homeTeam?.captainId : awayTeam?.captainId,
                        })}
                        limit={staffLimit(scope, {
                          notSelfIds: [r.standinUserId],
                          teamIds: [homeTeamId, awayTeamId],
                          match: true,
                        })}
                      />
                    </ul>
                  </li>
                );
              })}
            </ul>
          )}
        </CardBody>
      </Card>
    </ModFrame>
  );
}
