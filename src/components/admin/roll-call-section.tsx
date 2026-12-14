import { rollCallCountLine } from "@/lib/roll-call";
import { loadAdminRollCall } from "@/lib/roll-call-service";
import { RollCallControls } from "@/components/admin/roll-call-controls";
import { AdminSection } from "@/components/admin/admin-section";

/**
 * The Roll call section: Home's "I'm in" for the season's match night,
 * opened and closed here, with who is in and who hasn't answered. Opens
 * itself while the roll call is open.
 */
export async function AdminRollCall() {
  // Async server component: rendered once per request.
  // eslint-disable-next-line react-hooks/purity
  const nowMs = Date.now();
  const rollCall = await loadAdminRollCall(nowMs);
  if (!rollCall) return null;
  const total = rollCall.view
    ? rollCall.view.locked.length + rollCall.view.waiting.length
    : 0;
  return (
    <AdminSection
      id="adm-roll-call"
      title="Roll call"
      subtitle={
        rollCall.live && rollCall.view
          ? `Live on Home · ${rollCallCountLine(rollCall.view.locked.length, total)} · ${rollCall.view.waiting.length} waiting`
          : rollCall.open
            ? "Hidden on Home. Check the season phase and match night before reminding anyone."
            : 'Ask players to confirm they can play every week for whichever team drafts them.'
      }
      defaultOpen={rollCall.open}
    >
      <RollCallControls rollCall={rollCall} />
    </AdminSection>
  );
}
