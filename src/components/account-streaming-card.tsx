import type { ActionResult } from "@/lib/action-result";
import type { MyStreamChannel } from "@/lib/live-stream-service";
import { twitchChannelUrl } from "@/lib/twitch";
import { twitchLinkNote } from "@/lib/twitch-link-service";
import { ActionForm, SubmitButton } from "@/components/action-form";
import Link from "@/components/app-link";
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

// The profile owns channel identity and the viewer's Discord ping role.
// Keep series, public sharing, OBS and announcement controls in Studio.
export function StreamingToggle({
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
        <div className="min-w-0 flex-1 basis-56">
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
  param,
  livePing,
  disconnectAction,
  pingAction,
}: {
  channel: MyStreamChannel | null;
  param?: string | null;
  livePing: { available: boolean; needsLink: boolean; on: boolean | null };
  disconnectAction: FormAction;
  pingAction: FormAction;
}) {
  const note = twitchLinkNote(param ?? undefined);
  return (
    <Card>
      <CardHeader
        headingLevel={2}
        title="Streaming"
        subtitle="Manage your Twitch connection and Discord notifications."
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

        <div id="profile-obs" className="flex scroll-mt-24 flex-wrap items-center gap-x-4 gap-y-2">
          {channel ? (
            <Link className={buttonClasses("primary", "sm")} href="/watch/studio">Stream a match</Link>
          ) : (
            <a className={buttonClasses("primary", "sm")} href="/api/auth/twitch?studio=1">Connect Twitch</a>
          )}
          <Link href="/watch/studio#studio-obs" className={textLink("inline-flex min-h-11 items-center text-sm")}>Set up OBS</Link>
        </div>
        <p className="text-xs text-muted">
          Choose a match, share your Dota 2 stream or manage automatic #live posts on Stream a match.
        </p>
        {channel && (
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
        )}
        {livePing.needsLink ? (
          <p className="text-sm text-muted">
            <SectionLink id="profile-discord" className={textLink()}>Connect your Discord account</SectionLink>
            {" "}to get notified when league players go live.
          </p>
        ) : null}
        {livePing.available ? (
          <StreamingToggle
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
