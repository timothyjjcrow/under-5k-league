import { redirect } from "next/navigation";
import Link from "@/components/app-link";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { CopyChip } from "@/components/copy-chip";
import { LandscapeHeader } from "@/components/landscape/landscape-header";
import { MyMatchStream, StreamButton } from "@/components/match-streams";
import { OverlaySourceControls } from "@/components/overlay-source-controls";
import { buttonClasses, Card, CardBody, textLink } from "@/components/ui";
import { saveBroadcastSettings } from "@/app/actions/broadcasts";
import { saveOverlayDelay, rotateOverlaySource } from "@/app/actions/overlay-source";
import { setPlayerStreamSharing } from "@/app/actions/streaming";
import { getSessionUser } from "@/lib/auth";
import { formatTimestamp, MAX_GAMES, MAX_MOMENTS, readChapters } from "@/lib/broadcast-tools";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { liveBoardMode, onLiveBoard } from "@/lib/live-stream-board";
import { streamIsFresh, streamKindLabel } from "@/lib/match-stream";
import { getMatchStreams } from "@/lib/match-stream-service";
import { getOverlaySource } from "@/lib/overlay-source";
import { prisma } from "@/lib/prisma";
import { streamListingCursor } from "@/lib/result-sync-status";
import { signInHref } from "@/lib/sign-in";
import { TV_PLANS_PATH } from "@/lib/tv-selection";
import { TWITCH_DOTA_GAME_ID } from "@/lib/twitch";
import { TvNav, tvField } from "../tv-nav";

export const metadata = { title: "My streaming studio", robots: { index: false } };
const heading = "font-display text-xl font-semibold";

export default async function Studio() {
  const viewer = await getSessionUser();
  if (!viewer) redirect(signInHref("/watch/studio"));
  const userId = viewer.id;
  const [coverage, channel] = await Promise.all([
    getMatchStreams(userId),
    prisma.streamChannel.findUnique({
      where: { userId }, select: {
        id: true, login: true, availableUntil: true, casterNote: true, favoriteTeamId: true, archiveVods: true,
        shareDota: true, announce: true, streams: {
          orderBy: [{ startedAt: "desc" }, { id: "desc" }], take: 1,
          select: { twitchStreamId: true, gameId: true, gameName: true, endedAt: true, verifiedAt: true, messageId: true },
        },
      },
    }),
  ]);
  const header = <>
    <LandscapeHeader scene="match" compact title="My streaming studio"
      subtitle="Start your broadcast on Twitch. Choose the series here to put it on league TV."
      action={<Link href={TV_PLANS_PATH} className={buttonClasses("secondary")}>My casts and reminders</Link>} />
    <TvNav current="/watch/studio" />
  </>;
  if (!channel || !coverage?.mine) return <div className="space-y-4">{header}
    <Card><CardBody className="space-y-3">
      <h2 className={heading}>{coverage ? "First, connect your Twitch channel" : "Twitch is unavailable"}</h2>
      {coverage && <>
        <p className="text-sm text-muted">You control the video and sound in your streaming app. Connecting from your account enables Discord announcements. You can switch them off there. A series needs its own selection.</p>
        <a href="/api/auth/twitch" className={buttonClasses("primary")}>Connect Twitch</a>
        <p className="text-sm"><Link href="/watch#tv-schedule" className={textLink()}>Only sharing league games? Connect from a series instead →</Link></p>
      </>}
    </CardBody></Card>
  </div>;

  const mine = coverage.mine;
  const current = coverage.choices.find(m => m.id === mine.matchId);
  const latest = channel.streams[0];
  const [teams, fixtures, overlay, board, broadcast] = await Promise.all([
    prisma.team.findMany({ where: { season: { isActive: true }, withdrawn: false },
      select: { id: true, name: true, captainId: true, members: { where: { userId }, select: { userId: true } } },
      orderBy: { name: "asc" } }),
    prisma.match.findMany({ where: { id: { in: coverage.choices.map(m => m.id) } },
      select: { id: true, homeTeamId: true, awayTeamId: true, _count: { select: { castInterests: true } } } }),
    getOverlaySource(userId), liveBoardMode(),
    current && latest && mine.state === "live" && channel.archiveVods ? prisma.broadcast.findUnique({
      where: { channelId_matchId_twitchStreamId: {
        channelId: channel.id, matchId: current.id, twitchStreamId: latest.twitchStreamId,
      } },
      select: { id: true, chapters: true },
    }) : null,
  ]);
  const groupedPost = board.grouped && current && await onLiveBoard(current.id);
  const { games, moments } = readChapters(broadcast?.chapters ?? null);
  const now = new Date();
  const fresh = latest && !latest.endedAt && streamIsFresh(latest.verifiedAt, +now);
  const listed = coverage.players.some(p => p.userId === userId) || coverage.streams.some(s => s.userId === userId);
  const statuses = [
    ["Twitch channel", "@" + channel.login],
    ["Category", !fresh ? "Go live in Dota 2" : latest.gameId === TWITCH_DOTA_GAME_ID ? "Live in Dota 2" : "Change " + (latest.gameName || "category") + " to Dota 2"],
    ["Perspective", <a key="series" className={textLink()} href="#studio-series">{current ? streamKindLabel(mine.kind) : "Choose a series"}</a>],
    ["League TV", listed ? current ? "Showing your series" : "Player streams" : "Off TV"],
    ["Discord", !coverage.discord ? "Unavailable" : !fresh ? "Waiting for stream" :
      current && board.grouped ? groupedPost ? "Series on live board" : "Awaiting board update" :
      latest.messageId ? "Channel post sent" : current || channel.announce ? "No post confirmed" : "Alerts off"],
  ] as const;
  const activeTeams = new Map(fixtures.map(row => [row.id, row]));
  const liveIds = new Set(coverage.streams.map(s => s.match.id));
  const owned = new Set(teams.filter(t => t.captainId === userId || t.members.length).map(t => t.id));
  const choices = coverage.choices.filter(m => m.id !== current?.id).map(m => {
    const row = activeTeams.get(m.id);
    const sides = row ? [row.homeTeamId, row.awayTeamId] : [];
    const interest = row?._count.castInterests ?? 0;
    const live = liveIds.has(m.id);
    const rank = m.plannedKind ? 4 : sides.some(id => owned.has(id)) ? 3 :
      channel.favoriteTeamId && sides.includes(channel.favoriteTeamId) ? 2 : live ? 0 : 1;
    return { m, rank, interest };
  }).sort((a, b) => b.rank - a.rank || b.interest - a.interest);
  const hidden = { viewerId: userId, channelId: channel.id };
  const available = channel.availableUntil && channel.availableUntil > now;
  return <div className="space-y-4" data-tv-cursor={streamListingCursor(coverage)}>{header}
    <Card><CardBody className="space-y-4">
      <h2 className={heading}>Broadcast preflight</h2>
      <dl className="grid grid-cols-2 gap-4 md:grid-cols-5">{statuses.map(([title, value]) =>
        <div key={title}><dt className="text-xs font-semibold uppercase tracking-wide text-muted">{title}</dt>
          <dd className="break-words font-semibold">{value}</dd></div>)}</dl>
      {overlay ? <fieldset key={current?.id + "-" + overlay.delaySeconds} className="flex flex-wrap items-center gap-x-5 rounded-lg bg-surface-2 px-3 text-sm">
        <legend className="sr-only">Confirm in OBS before going live</legend>
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" /> Overlay visible in OBS</label>
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" /> {overlay.delaySeconds}s delay matches the game feed</label>
        <a href="#studio-obs" className={textLink("inline-flex min-h-11 items-center")}>Preview overlay and adjust delay</a>
      </fieldset> : <p className="text-sm text-muted">Overlay and delay controls are unavailable.</p>}
      <div className="flex flex-wrap items-center gap-3">
        <ActionForm action={setPlayerStreamSharing} hidden={{ channelId: channel.id, intent: "check" }}>
          <SubmitButton size="sm" variant="secondary">Check Twitch</SubmitButton>
        </ActionForm>
        {listed && <Link className={buttonClasses("primary", "sm")} href={"/watch?" + new URLSearchParams({
          ...(current && { match: current.id }), channel: channel.login,
        })}>Watch my stream</Link>}
        <Link className={textLink("inline-flex min-h-11 items-center text-sm")} href="/me#profile-streaming">Discord and account settings</Link>
      </div>
      {current && <div id="studio-series" className="scroll-mt-36 space-y-3 border-t border-line pt-4">
        <h2 className={heading}>Selected series</h2>
        <MyMatchStream coverage={coverage} />
        <p className="text-xs text-muted">Copy this title into Twitch. Switching series updates your league listing and overlay. Change what you’re showing in Dota too.</p>
        <CopyChip label="stream title" value={[LEAGUE_CONFIG.name, current.home + " vs " + current.away, "Bo" + current.bestOf, streamKindLabel(mine.kind)].join(" · ")} />
      </div>}
      {current && <div className="space-y-2 border-t border-line pt-3">
        <h3 className="font-semibold">Replay markers</h3>
        {!channel.archiveVods
          ? <p className="text-sm text-muted"><a href="#studio-replays" className={textLink()}>Turn on replay sharing</a> to mark game starts and moments while live.</p>
          : mine.state !== "live" || !latest
            ? <p className="text-sm text-muted">Markers appear when Twitch confirms your Dota 2 broadcast. Use Check Twitch if you’re already live.</p>
            : <>
              <p className="text-sm text-muted">Mark what’s on your Twitch feed now. You can adjust these times in the archive after the replay is available.</p>
              <ActionForm action={saveBroadcastSettings} className="flex flex-wrap items-center gap-2"
                key={latest.twitchStreamId + (broadcast?.chapters ?? "")}
                hidden={{ ...hidden, intent: "mark", matchId: current.id,
                  twitchStreamId: latest.twitchStreamId, previous: broadcast?.chapters ?? "" }}>
                {Array.from({ length: Math.min(current.bestOf, MAX_GAMES) }, (_, i) => games[i] != null
                  ? <span key={i} className="text-sm tabular-nums">Game {i + 1} · {formatTimestamp(games[i])}</span>
                  : <SubmitButton key={i} name="marker" value={String(i + 1)} size="sm" disabled={games.slice(i).some(t => t !== null)}>
                    Mark game {i + 1} start
                  </SubmitButton>)}
                <SubmitButton name="marker" value="moment" variant="secondary" size="sm" disabled={moments.length >= MAX_MOMENTS}>
                  Mark moment · {moments.length}/{MAX_MOMENTS}
                </SubmitButton>
              </ActionForm>
              {moments.length > 0 && <p className="text-xs tabular-nums text-muted">Moments · {moments.map(formatTimestamp).join(" · ")}</p>}
            </>}
      </div>}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
        <p className="max-w-prose text-sm text-muted">{channel.shareDota
          ? "After match sharing ends, your live Dota 2 stream stays on TV under Player streams."
          : "Outside a series your channel stays off TV. Discord alerts have a separate setting."}</p>
        <ActionForm action={setPlayerStreamSharing} hidden={{ channelId: channel.id, intent: channel.shareDota ? "hide" : "show" }}>
          <SubmitButton variant="secondary" size="sm">{channel.shareDota ? "Hide personal streams" : "Show personal streams"}</SubmitButton>
        </ActionForm>
      </div>
    </CardBody></Card>
    <Card><CardBody className="space-y-3">
      <h2 id={current ? undefined : "studio-series"} className={heading + " scroll-mt-36"}>{current ? "Switch series" : "Choose a series"}</h2>
      <p className="text-sm text-muted">Sharing opens an hour before kickoff. When Twitch confirms you’re live in Dota 2, the series appears on TV and in your public broadcast history.</p>
      {choices.map(({ m, rank, interest }) => <div key={m.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-line-soft pt-3">
        <div><Link href={"/matches/" + m.id + "#streams"} className={textLink()}>{m.home} vs {m.away}</Link>
          <p id={"plan-" + m.id} className="text-xs text-muted">{["Already live", "Needs a stream", "Preferred team", "Your team", "Your plan"][rank]}
            {interest > 0 && " · " + interest + " requested"}{m.plannedKind && " · " + streamKindLabel(m.plannedKind)}</p></div>
        <StreamButton mine={mine} matchId={m.id} plannedKind={m.plannedKind} describedBy={"plan-" + m.id} />
      </div>)}
      {!choices.length && <p className="text-sm">No other series open yet.</p>}
      <Link className={textLink("inline-flex min-h-11 items-center text-sm")} href="/watch#tv-schedule">Plan a future cast →</Link>
    </CardBody></Card>
    {overlay && <Card><CardBody className="space-y-3">
      <h2 id="studio-obs" className={heading + " scroll-mt-36"}>Set up OBS</h2>
      <ol className="list-decimal space-y-1 pl-5 text-sm text-muted">
        <li>Pick a layout below and open the preview to check the colors and size.</li>
        <li>Add a Browser source in OBS. Paste your private URL and enter the width and height shown.</li>
        <li>Match the overlay delay to your game feed. Reuse the same source when you switch series.</li>
      </ol>
      <OverlaySourceControls source={overlay} save={saveOverlayDelay} rotate={rotateOverlaySource} />
    </CardBody></Card>}
    <div className="grid items-start gap-4 md:grid-cols-2">
      <Card><CardBody className="space-y-3 text-sm">
        <h2 className={heading}>Caster availability</h2>
        <p className="text-muted">Let teams find you in the caster directory. Your note and preferred team are public on your caster profile. Leave out private contact details.</p>
        <ActionForm action={saveBroadcastSettings} hidden={{ ...hidden, intent: "profile" }} className="space-y-3"
          key={String(channel.availableUntil) + channel.casterNote + channel.favoriteTeamId}>
          <label className="block">Available to cast
            <select name="days" className={tvField + " mt-1 w-full"} defaultValue={available ? "keep" : "0"}>
              {available && <option value="keep">Until {channel.availableUntil!.toLocaleDateString("en-US", { timeZone: LEAGUE_CONFIG.timeZone })}</option>}
              <option value="0">Off</option><option value="1">Next 24 hours</option>
              <option value="7">Next 7 days</option><option value="30">Next 30 days</option>
            </select>
          </label>
          <label className="block">Preferred team
            <select name="team" defaultValue={channel.favoriteTeamId ?? ""} className={tvField + " mt-1 w-full"}>
              <option value="">Any team</option>{teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          <label className="block">Public note
            <input name="note" maxLength={140} defaultValue={channel.casterNote ?? ""} placeholder="Sundays 5 PM PT · Cast or POV" className={tvField + " mt-1 w-full"} />
          </label>
          <SubmitButton size="sm">Save preferences</SubmitButton>
        </ActionForm>
        <div className="flex flex-wrap gap-x-4">
          {available && <Link className={textLink("inline-flex min-h-11 items-center")} href={"/watch/casters/" + userId}>View my profile</Link>}
          <Link className={textLink("inline-flex min-h-11 items-center")} href="/watch/casters">Browse casters →</Link>
        </div>
      </CardBody></Card>
      <Card><CardBody className="space-y-3 text-sm">
        <h2 id="studio-replays" className={heading + " scroll-mt-36"}>Twitch replays · {channel.archiveVods ? "On" : "Off"}</h2>
        <p className="text-muted">Share matching public Twitch replays from the past 90 days and future series. A link opens the entire video, including anything before and after the match. Enable saved broadcasts on Twitch first.</p>
        <ActionForm action={saveBroadcastSettings} hidden={{ ...hidden, intent: channel.archiveVods ? "disable" : "enable" }}>
          <SubmitButton size="sm" variant="secondary">{channel.archiveVods ? "Hide all replay links" : "Share my replays"}</SubmitButton>
        </ActionForm>
        {channel.archiveVods && <ActionForm action={saveBroadcastSettings} hidden={{ ...hidden, intent: "refresh" }}>
          <SubmitButton size="sm">Find my replays</SubmitButton>
        </ActionForm>}
        <Link className={textLink("inline-flex min-h-11 items-center")} href={"/watch/archive?caster=" + userId}>My broadcasts and timestamps →</Link>
      </CardBody></Card>
    </div>
  </div>;
}
