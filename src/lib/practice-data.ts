import { REGISTRATION_STATUS, REGISTRATION_TYPE, SEASON_STATUS } from "./constants";
import { readDraftablePool } from "./draft-history";
import { draftSetupOpen } from "./draft-setup";
import { practicePool, type PracticePool } from "./practice-pool";
import { prisma } from "./prisma";
import { readDraftLine } from "./roll-call-service";
import { singleActiveSeason } from "./season";

type PracticeSeason = { id: string; name: string };
export type PracticeData = PracticePool & { seasons: PracticeSeason[]; selected: PracticeSeason };

const fullPlayer = { status: REGISTRATION_STATUS.ACTIVE, type: REGISTRATION_TYPE.PLAYER };

/** Read only. No live-room maintenance, auctions, bid history or contact details. */
export async function loadPracticeData(seasonId?: string): Promise<PracticeData | null> {
  const choices = await prisma.season.findMany({
    where: { OR: [
      { isActive: true },
      { status: SEASON_STATUS.COMPLETE, registrations: { some: fullPlayer } },
    ] },
    select: { id: true, name: true, isActive: true },
    orderBy: [{ isActive: "desc" }, { createdAt: "desc" }, { id: "asc" }],
  });
  const active = singleActiveSeason(choices.filter(s => s.isActive));
  const selected = seasonId === undefined ? active ?? choices[0] : choices.find(s => s.id === seasonId);
  if (!selected) return null;

  const season = await prisma.season.findUnique({
    where: { id: selected.id },
    select: {
      id: true, name: true, status: true, isActive: true, teamSize: true, draftBudget: true,
      budgetMmrWeight: true, rollCallOpenedAt: true, matchSchedule: true,
      teams: {
        where: { withdrawn: false }, select: { id: true, name: true, captainId: true },
        orderBy: [{ draftOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      },
      registrations: {
        where: fullPlayer, select: { userId: true, mmr: true, roles: true, user: { select: { name: true } } },
      },
      draft: { select: { status: true, activeRun: { select: {
        seasonId: true, status: true, provenance: true, rulesSnapshot: true, openingTeamsSnapshot: true, poolSnapshot: true,
      } } } },
    },
  });
  if (!season || (!season.isActive && season.status !== SEASON_STATUS.COMPLETE)) return null;
  const projected = season.isActive && draftSetupOpen(season.status, season.draft?.status);
  const run = projected ? null : season.draft?.activeRun;
  if (run && (run.seasonId !== season.id || run.status === "ABORTED")) return null;
  const opening = run?.provenance === "COMMAND" ? run : null;

  let draftable: Set<string> | null = null;
  if (projected) {
    const line = await readDraftLine(prisma, season);
    // Before the first captain is named there is no seat count. Only
    // confirmed players may take part in a hypothetical captain selection.
    if (line) draftable = new Set(season.teams.length === 0 ? line.order : line.inDraft);
  } else if (run?.poolSnapshot) {
    try {
      draftable = readDraftablePool(run.poolSnapshot);
    } catch {
      return null;
    }
  }
  const pool = practicePool({
    projected, draftable, opening, registrations: season.registrations, teams: season.teams,
    teamSize: season.teamSize, baseBudget: season.draftBudget, weight: season.budgetMmrWeight,
  });
  if (!pool) return null;
  return {
    ...pool, seasons: choices.map(({ id, name }) => ({ id, name })),
    selected: { id: season.id, name: season.name },
  };
}
