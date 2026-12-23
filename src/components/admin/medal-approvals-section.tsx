import { AdminMedalApprovals } from "@/components/admin-medal-approvals";
import { MEDAL_APPROVALS_ANCHOR } from "@/lib/medal-approval";
import { loadMedalApprovalAdminRows } from "@/lib/medal-approval-service";
import { MEDAL_APPROVAL_STATUS } from "@/lib/constants";
import { AdminSection } from "@/components/admin/admin-section";

/** Pending requests open this section automatically, even between seasons. */
export async function MedalApprovalsSection() {
  const rows = await loadMedalApprovalAdminRows();
  const pending = rows.filter(
    (r) => r.status === MEDAL_APPROVAL_STATUS.PENDING,
  ).length;
  return (
    <AdminSection
      id={MEDAL_APPROVALS_ANCHOR}
      title="Medal limit and smurf checks"
      subtitle={
        pending > 0
          ? `${pending} ${pending === 1 ? "player waits" : "players wait"} for an admin to approve or decline them.`
          : "Let a player over the medal limit, or one the smurf check flagged, sign up and join inhouses, at an MMR you set."
      }
      defaultOpen={pending > 0}
    >
      <AdminMedalApprovals rows={rows} />
    </AdminSection>
  );
}
