import type { CastListing } from "./cast-planning";

type Plan = Pick<CastListing, "casters" | "interested">;

// A backup can step in, but the match still needs a volunteer.
export function hasPrimary(plan?: Plan) {
  return !!plan?.casters.some(c => !c.backup);
}

export function castPlanSummary(plan: Plan) {
  const primary = plan.casters.filter(c => !c.backup);
  const backups = plan.casters.filter(c => c.backup);
  return {
    caster: primary[0]?.name, count: primary.length, interested: plan.interested,
    backup: backups[0]?.name, backupCount: backups.length,
  };
}
