import { formatLeagueMatchTime } from "@/lib/match-time";
import { InhouseNightControls } from "@/components/admin/inhouse-night-controls";
import { inhouseNightPhase } from "@/lib/inhouse-night";
import { readInhouseNight } from "@/lib/inhouse-night-service";
import { readInhouseNightRsvps } from "@/lib/inhouse-night-rsvp-service";
import { AdminSection } from "@/components/admin/admin-section";
import { getInhouseAlertWebhookUrl, getInhousePingRoleId } from "@/lib/discord";
import { discordMutationsAllowed } from "@/lib/discord-mutation-policy";

export async function AdminInhouseNight() {
  const [{ night }, webhook, role] = await Promise.all([
    readInhouseNight(),
    getInhouseAlertWebhookUrl(),
    getInhousePingRoleId(),
  ]);
  const channel = discordMutationsAllowed() && !!webhook;
  const rsvps = night ? await readInhouseNightRsvps(night.id) : null;
  // eslint-disable-next-line react-hooks/purity -- async server component
  const nowMs = Date.now();
  const phase = night ? inhouseNightPhase(night, nowMs) : null;
  return (
    <AdminSection
      id="adm-inhouse-night"
      title="Inhouse night"
      subtitle={
        night && phase === "upcoming"
          ? `Planned: ${formatLeagueMatchTime(new Date(night.startsAtMs), "full")}`
          : phase === "on"
            ? "On now."
            : "None planned. Choose an evening so players can join from Home or Inhouse."
      }
    >
      <InhouseNightControls
        night={night}
        rsvps={rsvps}
        nowMs={nowMs}
        channel={channel}
        role={!!role}
      />
    </AdminSection>
  );
}
