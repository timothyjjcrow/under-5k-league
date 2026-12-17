import {
  clearLiveWebhook,
  removeStreamChannel,
  setLiveGames,
  setLiveBoardMode,
  setLivePingRoleId,
  setLiveWebhook,
  testLiveWebhook,
} from "@/app/actions/admin-discord";
import { getLiveStreamAdminStatus } from "@/lib/live-stream-service";
import { LIVE_GAMES } from "@/lib/live-stream";
import { liveBoardMode } from "@/lib/live-stream-board";
import { twitchChannelUrl } from "@/lib/twitch";
import { discordMutationsAllowed } from "@/lib/discord-mutation-policy";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Badge, CardBody, textLink } from "@/components/ui";
import { AdminSection } from "@/components/admin/admin-section";

const INPUT =
  "h-10 w-full rounded-lg border border-line bg-surface-2/50 px-3 text-sm outline-none focus:border-accent/60";

/**
 * Live stream alerts (docs/features/discord.md#live-streams): the #live
 * webhook, the Live Pings role, which games post, and the channels players
 * have connected. Reads the database and env only (no Discord or Twitch
 * call), so it never holds the page up.
 */
export async function LiveStreamSection() {
  const [status, boards] = await Promise.all([getLiveStreamAdminStatus(), liveBoardMode()]);
  const mutationsAllowed = discordMutationsAllowed();
  const { webhook, channels } = status;
  const live = channels.filter((c) => c.liveNow).length;
  return (
    <AdminSection
      id="adm-live"
      title="Live streams"
      subtitle={
        !status.twitchConfigured
          ? "Off: the Twitch app isn't set on the server yet."
          : !webhook.configured
            ? `${channels.length} connected · no #live webhook, so nothing posts.`
            : `${channels.length} connected${live ? ` · ${live} live now` : ""} · posting in #live.`
      }
    >
      <CardBody className="space-y-4">
        <p className="text-sm text-muted">
          Players can share pubs from My account → Streaming. Discord alerts
          and public TV listings are separate choices. TV only lists Dota 2.
          When both are on, the alert links to the player’s stream on TV.
        </p>
        <p className="text-sm text-muted">
          Players choose a series on the schedule or match page. Once Twitch
          confirms a live Dota 2 broadcast, #live shows the teams, series
          score and watch links. Switches and score changes edit the same post.
          Members can opt into Live Pings on their profile or in Discord.
          Each streamer can ping that role once every 6 hours.
        </p>
        {!status.twitchConfigured ? (
          <p role="status" className="rounded-lg border border-line bg-surface-2/50 px-3 py-2 text-sm text-muted">
            Needs <code>TWITCH_CLIENT_ID</code>, <code>TWITCH_CLIENT_SECRET</code>{" "}
            and <code>TWITCH_EVENTSUB_SECRET</code> on the server. Until then
            the profile shows no Connect Twitch button.
          </p>
        ) : !status.watchConfigured ? (
          <p role="status" className="rounded-lg border border-accent/40 bg-accent/10 px-3 py-2 text-sm">
            Twitch event notifications need a public HTTPS callback and
            an EventSub secret. The scheduler still checks selected matches.
          </p>
        ) : null}

        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">#live webhook</span>
            {webhook.configured ? (
              <>
                <Badge tone="success">Configured</Badge>
                <span className="font-mono text-xs text-muted">{webhook.masked}</span>
              </>
            ) : (
              <Badge tone="neutral">Not configured</Badge>
            )}
            <span className="ml-auto">
              <ActionForm action={testLiveWebhook}>
                <SubmitButton
                  variant="secondary"
                  size="sm"
                  disabled={!webhook.configured || !mutationsAllowed}
                >
                  Send test to #live
                </SubmitButton>
              </ActionForm>
            </span>
          </div>
          <ActionForm action={setLiveWebhook} className="flex flex-wrap items-end gap-2">
            <div className="min-w-0 flex-1 basis-64">
              <label htmlFor="liveWebhookUrl" className="mb-1 block text-xs text-muted">
                {webhook.configured ? "Replace #live webhook URL" : "#live webhook URL"}
              </label>
              <input
                id="liveWebhookUrl"
                name="liveWebhookUrl"
                type="url"
                autoComplete="off"
                placeholder="https://discord.com/api/webhooks/…"
                className={INPUT}
              />
            </div>
            <SubmitButton variant="secondary" size="sm">
              Save #live webhook
            </SubmitButton>
          </ActionForm>
          {webhook.configured ? (
            <ActionForm action={clearLiveWebhook}>
              <SubmitButton
                variant="ghost"
                size="sm"
                confirm="Stop live stream posts? This removes the saved #live webhook."
              >
                Remove #live webhook
              </SubmitButton>
            </ActionForm>
          ) : null}
          <p className="text-xs text-muted">
            Made in the #live channel: <b>Edit Channel → Integrations → Webhooks
            → New Webhook</b>. The saved URL is never shown again.
          </p>
        </div>

        <ActionForm action={setLiveBoardMode} className="space-y-2">
          <label htmlFor="board-mode" className="block text-sm font-medium">League match announcements</label>
          <div className="flex flex-wrap items-center gap-2">
            <select id="board-mode" name="boardMode" className={INPUT + " min-w-0 flex-1 basis-56"}
              defaultValue={boards.grouped ? boards.weekly ? "both" : "grouped" : boards.weekly ? "weekly" : "individual"}>
              <option value="individual">Individual streamers</option>
              <option value="grouped">One match-night board</option>
              <option value="weekly">Individual streamers + weekly open casts</option>
              <option value="both">Match-night board + weekly open casts</option>
            </select>
            <SubmitButton variant="secondary" size="sm">Save posting mode</SubmitButton>
          </div>
          <p className="text-xs leading-relaxed text-muted">
            The match-night board groups verified feeds by series, hides scores behind spoilers and
            pings the configured role once when posted. Updates are silent. Weekly posts list series
            needing a primary caster without pinging anyone. Player streams keep their own settings.
            Changing the webhook to a new channel resets boards to individual posts.
          </p>
        </ActionForm>

        <ActionForm action={setLivePingRoleId} className="flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1 basis-64">
            <label htmlFor="livePingRoleId" className="mb-1 block text-xs text-muted">
              Live Pings role id (blank for no ping)
            </label>
            <input
              id="livePingRoleId"
              name="livePingRoleId"
              inputMode="numeric"
              autoComplete="off"
              defaultValue={status.pingRoleId ?? ""}
              placeholder="123456789012345678"
              className={INPUT}
            />
          </div>
          <SubmitButton variant="secondary" size="sm">
            Save role
          </SubmitButton>
        </ActionForm>

        <ActionForm action={setLiveGames} className="flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1 basis-64">
            <label htmlFor="liveGames" className="mb-1 block text-xs text-muted">
              Automatic posts outside selected matches
            </label>
            <select
              id="liveGames"
              name="liveGames"
              defaultValue={status.games}
              className={INPUT}
            >
              <option value={LIVE_GAMES.DOTA}>Dota 2 only</option>
              <option value={LIVE_GAMES.ANY}>Any game</option>
            </select>
          </div>
          <SubmitButton variant="secondary" size="sm">
            Save
          </SubmitButton>
        </ActionForm>

        <div className="space-y-2 border-t border-line pt-3">
          <p className="text-sm font-medium">
            Connected channels ({channels.length})
          </p>
          {channels.length === 0 ? (
            <p className="text-sm text-muted">Nobody has connected Twitch yet.</p>
          ) : (
            <ul className="space-y-2">
              {channels.map((c) => (
                <li
                  key={c.userId}
                  className="flex flex-wrap items-center gap-2 text-sm"
                >
                  <span className="min-w-0 truncate font-medium">{c.name}</span>
                  <a
                    href={twitchChannelUrl(c.login)}
                    target="_blank"
                    rel="noreferrer"
                    className={textLink("min-w-0 truncate text-xs")}
                  >
                    twitch.tv/{c.login}
                  </a>
                  {c.liveNow ? <Badge tone="danger">Live</Badge> : null}
                  {c.shareDota ? <Badge tone="info">Player streams on</Badge> : null}
                  {!c.announce ? <Badge tone="neutral">Automatic posts off</Badge> : null}
                  {!c.watched ? <Badge tone="accent">Not watched yet</Badge> : null}
                  <span className="ml-auto">
                    <ActionForm action={removeStreamChannel} hidden={{ userId: c.userId }}>
                      <SubmitButton
                        variant="ghost"
                        size="sm"
                        confirm={`Remove ${c.name}'s Twitch channel? The league stops posting their streams; they can connect again.`}
                      >
                        Remove
                      </SubmitButton>
                    </ActionForm>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </CardBody>
    </AdminSection>
  );
}
