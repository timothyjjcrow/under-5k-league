import type { ActionResult } from "@/lib/action-result";
import { TV_PLANS_PATH } from "@/lib/tv-selection";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import type { MyStreamChannel } from "@/lib/live-stream-service";
import type { MatchStreams } from "@/lib/match-stream";
import { twitchChannelUrl } from "@/lib/twitch";
import { twitchLinkNote } from "@/lib/twitch-link-service";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { CopyPostLink } from "@/components/copy-post-link";
import Link from "@/components/app-link";
import { MyMatchStream } from "@/components/match-streams";
import { SectionLink } from "@/components/section-nav";
import { StripQueryParam } from "@/components/strip-query-param";
import {
  Badge,
  Card,
  CardBody,
  CardHeader,
  buttonClasses,
  textLink,
} from "@/components/ui";

type FormAction = (prev: ActionResult, fd: FormData) => Promise<ActionResult>;

// My account's Streaming card (docs/features/discord.md#live-streams):
// Connect Twitch, player listings on TV, Discord posts, and the Live Pings
// opt-in for hearing when others go live. Presentational and
// server-safe: /me reads the facts and passes them in. Rendered only where
// the league has a Twitch app.

function Toggle({
  title,
  detail,
  on,
  unknownNote,
  action,
  channelId,
}: {
  title: string;
  detail: string;
  /** null = we couldn't check (Discord slow, or not in the server). */
  on: boolean | null;
  unknownNote: string;
  action: FormAction;
  channelId?: string;
}) {
  return (
    <div role="group" aria-label={title} className="rounded-lg border border-line bg-surface-2/40 px-3 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-[14rem] flex-1">
          <p className="text-sm font-medium">{title}</p>
          <p className="text-xs text-muted">{detail}</p>
        </div>
        <ActionForm action={action} hidden={channelId ? { channelId } : undefined}>
          <input type="hidden" name="on" value={on ? "0" : "1"} />
          <SubmitButton variant={on ? "secondary" : "primary"} size="sm">
            {on ? "Turn off" : "Turn on"}
          </SubmitButton>
        </ActionForm>
      </div>
      <p className="mt-2 text-xs text-muted">
        {on === null ? (
          unknownNote
        ) : (
          <>
            Currently <b>{on ? "on" : "off"}</b>.
          </>
        )}
      </p>
    </div>
  );
}

export function AccountStreamingCard({
  channel,
  coverage,
  overlayControls,
  param,
  dotaOnly,
  postsOn,
  livePing,
  playerAction,
  announceAction,
  disconnectAction,
  pingAction,
}: {
  channel: MyStreamChannel | null;
  coverage: MatchStreams | null;
  overlayControls: React.ReactNode;
  /** The `?twitch=` code the Connect Twitch callback left. */
  param?: string | null;
  /** The league posts Dota 2 streams only. */
  dotaOnly: boolean;
  /** The league's #live webhook is set, so posts can go out. */
  postsOn: boolean;
  livePing: { available: boolean; needsLink: boolean; on: boolean | null };
  playerAction: FormAction;
  announceAction: FormAction;
  disconnectAction: FormAction;
  pingAction: FormAction;
}) {
  const note = twitchLinkNote(param ?? undefined);
  const which = dotaOnly ? "when you stream Dota 2" : "when you go live";
  const listed = channel?.shareDota && coverage?.players.find((p) => p.userId === channel.userId);
  const tvPath = listed && `/watch?channel=${encodeURIComponent(listed.login)}`;
  return (
    <Card>
      <CardHeader
        headingLevel={2}
        title="Streaming"
        subtitle="Share Dota 2 pubs and ranked games without choosing a league match."
        action={
          channel ? (
            channel.liveNow ? (
              <Badge tone="danger">Live now</Badge>
            ) : (
              <Badge tone="success">Connected ✓</Badge>
            )
          ) : null
        }
      />
      <CardBody className="space-y-3">
        {note ? <StripQueryParam param="twitch" /> : null}
        {note ? (
          <p
            role={note.tone === "danger" ? "alert" : "status"}
            className={
              note.tone === "success"
                ? "rounded-lg border border-success/40 bg-success/10 px-3 py-2 text-sm text-success"
                : "rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger-soft"
            }
          >
            {note.text}
          </p>
        ) : null}

        {coverage && <Link href="/watch/studio" className={buttonClasses("secondary", "sm", "mr-3")}>My streaming studio</Link>}
        {coverage && <Link href={TV_PLANS_PATH} className={textLink("inline-flex min-h-11 items-center text-sm")}>
          My casts and reminders →
        </Link>}
        {channel ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <a
                href={twitchChannelUrl(channel.login)}
                target="_blank"
                rel="noreferrer"
                className={textLink("min-w-0 truncate text-sm")}
              >
                twitch.tv/{channel.login} <span aria-hidden>↗</span>
              </a>
              <ActionForm action={disconnectAction}>
                <SubmitButton
                  variant="ghost"
                  size="sm"
                  confirm="Disconnect Twitch? This removes your streams from TV, disables your OBS link and stops Discord announcements. Your caster profile and broadcast history are removed."
                >
                  Disconnect Twitch
                </SubmitButton>
              </ActionForm>
            </div>
            <div data-player-stream-sharing className="rounded-lg border border-info/30 bg-info/5 px-3 py-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1 basis-56 space-y-1">
                  <p className="text-sm font-semibold">Player streams on {LEAGUE_CONFIG.name} TV</p>
                  <p className="text-xs leading-relaxed text-muted">
                    Show your name and channel publicly on Home and TV whenever Twitch confirms you’re live in Dota 2.
                    {channel.shareDota && coverage?.mine?.matchId
                      ? " Your selected match takes priority. Player streams resume when match sharing ends."
                      : null}
                  </p>
                </div>
                <ActionForm action={playerAction} hidden={{ channelId: channel.id, intent: channel.shareDota ? "hide" : "show" }}>
                  <SubmitButton variant={channel.shareDota ? "secondary" : "primary"} size="sm">
                    {channel.shareDota ? "Hide from TV" : "Show on TV"}
                  </SubmitButton>
                </ActionForm>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                {listed && tvPath ? (
                  <>
                    <Link className={textLink("inline-flex min-h-11 items-center")} href={tvPath}>Watch my stream</Link>
                    <CopyPostLink path={tvPath} title={listed.login} />
                  </>
                ) : (
                  <span className="text-xs text-muted">
                    {channel.shareDota
                      ? coverage?.mine?.matchId ? "On · Match selected" : "On · Waiting for a live Dota 2 stream"
                      : "Off · Match sharing is separate"}
                  </span>
                )}
              </div>
            </div>
            <Toggle
              title="Post my streams in Discord’s #live"
              detail={`Post automatically ${which}. Matches you choose to share still appear in #live when this is off.`}
              on={channel.announce}
              channelId={channel.id}
              unknownNote=""
              action={announceAction}
            />
            {(channel.shareDota || channel.announce) && !listed && !coverage?.mine?.matchId && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-xs text-muted">Already live? Check your Twitch category and live status.</span>
                <ActionForm action={playerAction} hidden={{ channelId: channel.id, intent: "check" }}>
                  <SubmitButton variant="secondary" size="sm">Check Twitch</SubmitButton>
                </ActionForm>
              </div>
            )}
            {!postsOn ? (
              <p className="text-xs text-muted">
                The league hasn&apos;t set up its #live channel yet, so nothing
                posts for now.
              </p>
            ) : null}
            {!channel.watched ? (
              <p className="text-xs text-muted">
                Twitch hasn&apos;t confirmed it&apos;s watching your channel
                yet. The site keeps trying on its own.
              </p>
            ) : null}
          </>
        ) : (
          <div id="profile-obs" className="scroll-mt-24 space-y-2">
            <a href="/api/auth/twitch" className={buttonClasses("primary", "sm")}>
              Connect Twitch
            </a>
            <p className="text-xs text-muted">
              Connecting here turns on Discord #live posts {which}. You can turn them off at any time.
              Choose “Show on TV” after connecting to also appear on Home and TV.
            </p>
          </div>
        )}

        {coverage?.choices.length ? (
          <div className="space-y-2 rounded-lg border border-line bg-surface-2/40 px-3 py-3">
            <p className="text-sm font-medium">League matches</p>
            {!coverage.mine?.matchId && (
              <p className="text-xs text-muted">
                Select your series on the schedule from one hour before kickoff. It gets its own watch link when you’re live.
              </p>
            )}
            <MyMatchStream coverage={coverage} />
            <Link href="/schedule#streams" className={buttonClasses("secondary", "sm")}>
              {coverage.mine?.matchId ? "Manage match stream" : "Stream a match"}
            </Link>
          </div>
        ) : null}
        {channel && (overlayControls ?? (
          <p id="profile-obs" className="scroll-mt-24 text-xs text-muted">Your permanent OBS overlay is unavailable right now.</p>
        ))}

        {livePing.needsLink ? (
          <p className="text-sm text-muted">
            <SectionLink id="profile-discord" className={textLink()}>Connect your Discord account</SectionLink>
            {" "}to get notified when league players go live.
          </p>
        ) : null}
        {livePing.available ? (
          <Toggle
            title="Ping me when league players go live"
            detail="A Discord notification when a #live post goes up. Off by default."
            on={livePing.on}
            unknownNote="Couldn't check your current setting — either Discord is slow right now, or you're not in the league's server yet."
            action={pingAction}
          />
        ) : null}
      </CardBody>
    </Card>
  );
}
