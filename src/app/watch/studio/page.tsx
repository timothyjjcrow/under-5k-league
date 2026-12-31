import { redirect } from "next/navigation";
import Link from "@/components/app-link";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { StreamingToggle } from "@/components/account-streaming-card";
import { CopyPostLink } from "@/components/copy-post-link";
import { SectionHashReveal, SectionLink } from "@/components/section-nav";
import { WatchLink } from "@/components/watch-link";
import { CopyChip } from "@/components/copy-chip";
import { LandscapeHeader } from "@/components/landscape/landscape-header";
import { MyMatchStream } from "@/components/match-streams";
import { OverlaySourceControls } from "@/components/overlay-source-controls";
import { buttonClasses, Card, CardBody, textLink } from "@/components/ui";
import { saveBroadcastSettings } from "@/app/actions/broadcasts";
import { saveOverlayDelay, rotateOverlaySource } from "@/app/actions/overlay-source";
import { setPlayerStreamSharing, setStreamAnnounceOptIn } from "@/app/actions/streaming";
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
import { getCastPlans } from "@/lib/cast-planning";
import { LIVE_GAMES, parseLiveGames } from "@/lib/live-stream";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { getSetting, SETTING_KEYS } from "@/lib/settings";
import { OVERLAY_MATCH_ID } from "@/lib/stream-overlay-page";
import { tvPath } from "@/lib/tv-discovery";
import { hasPrimary } from "@/lib/tv-plans";
import { Planning, StudioFixtureRow, StudioFixtures, type StudioFixture } from "./fixtures";
import { TWITCH_DOTA_GAME_ID } from "@/lib/twitch";
import { StreamNav, tvField } from "../tv-nav";

export const metadata = { title: "Stream a match", robots: { index: false } };
const heading = "font-display text-xl font-semibold";

export default async function Studio({ searchParams }: {
  searchParams: Promise<{ match?: string | string[] }>;
}) {
  const [viewer, { match }] = await Promise.all([getSessionUser(), searchParams]);
  const requested = typeof match === "string" && OVERLAY_MATCH_ID.test(match) ? match : null;
  if (!viewer) redirect(signInHref("/watch/studio" + (requested ? "?match=" + requested : "")));
  const userId = viewer.id;
  const [coverage, channel] = await Promise.all([
    getMatchStreams(userId),
    prisma.streamChannel.findUnique({
      where: { userId }, select: {
        id: true, login: true, availableUntil: true, casterNote: true, favoriteTeamId: true, archiveVods: true,
        shareDota: true, announce: true, watchedAt: true, streams: {
          orderBy: [{ startedAt: "desc" }, { id: "desc" }], take: 1,
          select: { twitchStreamId: true, gameId: true, gameName: true, endedAt: true, verifiedAt: true, messageId: true },
        },
      },
    }),
  ]);
  const header = (match?: string) => <>
    <LandscapeHeader scene="match" title="Stream a match"
      subtitle="Start your video on Twitch. Choose what to share on league TV here." />
    <StreamNav current="live" match={match} />
  </>;
  if (!channel || !coverage?.mine) return <div className="space-y-4">{header(requested ?? undefined)}
    <Card><CardBody className="space-y-3">
      <h2 className={heading}>{coverage ? "First, connect your Twitch channel" : "Twitch is unavailable"}</h2>
      {coverage && <>
        <p className="text-sm text-muted">
          Connect once to volunteer for a cast, share your Dota 2 stream or set up a permanent OBS overlay.
          You choose when to appear on TV and whether to announce personal streams on Discord.
        </p>
        <a href={"/api/auth/twitch?studio=1" + (requested ? "&match=" + requested : "")}
          className={buttonClasses("primary")}>Connect Twitch</a>
      </>}
    </CardBody></Card>
  </div>;

  const mine = coverage.mine;
  const current = coverage.choices.find(m => m.id === mine.matchId);
  const latest = channel.streams[0];
  const now = new Date();
  // Restrict the planner to active fixtures. Reuse the team lookup for names
  // and preferences, and load all plans in one batch, never per card.
  const [teams, fixtures, overlay, board, gamesRaw, broadcast] = await Promise.all([
    prisma.team.findMany({ where: { season: { isActive: true }, withdrawn: false },
      select: { id: true, name: true, captainId: true, members: { where: { userId }, select: { userId: true } } },
      orderBy: { name: "asc" } }),
    prisma.match.findMany({
      where: { season: { isActive: true }, forfeit: false, OR: [
        { id: { in: coverage.choices.map(m => m.id) } },
        { status: "SCHEDULED", scheduledAt: { gt: now } },
      ] },
      select: { id: true, homeTeamId: true, awayTeamId: true, scheduledAt: true },
      orderBy: [{ scheduledAt: "asc" }, { id: "asc" }],
    }),
    getOverlaySource(userId), liveBoardMode(), getSetting(SETTING_KEYS.LIVE_GAMES),
    current && latest && mine.state === "live" && channel.archiveVods ? prisma.broadcast.findUnique({
      where: { channelId_matchId_twitchStreamId: {
        channelId: channel.id, matchId: current.id, twitchStreamId: latest.twitchStreamId,
      } },
      select: { id: true, chapters: true },
    }) : null,
  ]);
  const [groupedPost, plans] = await Promise.all([
    board.grouped && current && onLiveBoard(current.id),
    getCastPlans(fixtures.filter(m => m.scheduledAt && m.scheduledAt > now).map(m => m.id), userId),
  ]);
  const { games, moments } = readChapters(broadcast?.chapters ?? null);
  const fresh = latest && !latest.endedAt && streamIsFresh(latest.verifiedAt, +now);
  const listed = coverage.players.some(p => p.userId === userId) || coverage.streams.some(s => s.userId === userId);
  const statuses = [
    ["Twitch channel", "@" + channel.login],
    ["Category", !fresh ? "Go live in Dota 2" : latest.gameId === TWITCH_DOTA_GAME_ID ? "Live in Dota 2" : "Change " + (latest.gameName || "category") + " to Dota 2"],
    ["Perspective", <a key="series" className={textLink()} href={current ? "#studio-series" : "#studio-matches"}>
      {current ? streamKindLabel(mine.kind) : "Choose a match"}</a>],
    ["League TV", listed ? current ? "Showing your series" : "Player streams" : "Off TV"],
    ["Discord", !coverage.discord ? "Unavailable" : !current && !channel.announce ? "Alerts off" : !fresh ? "Waiting for stream" :
      current && board.grouped ? groupedPost ? "Series on live board" : "Awaiting board update" :
      latest.messageId ? "Channel post sent" : "No post confirmed"],
  ] as const;
  const teamNames = new Map(teams.map(team => [team.id, team.name]));
  const choices = new Map(coverage.choices.map(m => [m.id, m]));
  const liveIds = new Set(coverage.streams.map(s => s.match.id));
  const owned = new Set(teams.filter(t => t.captainId === userId || t.members.length).map(t => t.id));
  const rows = fixtures.flatMap<StudioFixture>(({ id, scheduledAt, homeTeamId, awayTeamId }) => {
    const choice = choices.get(id);
    const listing = plans[id];
    if ((!listing && !choice) || !scheduledAt || id === current?.id) return [];
    const home = choice?.home ?? teamNames.get(homeTeamId);
    const away = choice?.away ?? teamNames.get(awayTeamId);
    if (!home || !away) return [];
    const sides = [homeTeamId, awayTeamId];
    return [{
      id, title: home + " vs " + away, scheduledAt: +scheduledAt, initial: formatLeagueMatchTime(scheduledAt, "full"),
      open: !!choice, live: liveIds.has(id), listing, kind: listing?.ownKind ?? choice?.plannedKind,
      team: sides.some(teamId => owned.has(teamId)) ? "Your team" :
        channel.favoriteTeamId && sides.includes(channel.favoriteTeamId) ? "Preferred team" : null,
    }];
  });
  const requestedRow = rows.find(r => r.id === requested);
  const next = rows.find(r => r.kind);
  const rank = (r: StudioFixture) => r.kind ? 5 : r.team === "Your team" ? 4 : r.team ? 3 :
    r.live ? 0 : hasPrimary(r.listing) ? 1 : 2;
  rows.sort((a, b) => Number(b.open) - Number(a.open) || rank(b) - rank(a) ||
    (b.listing?.interested ?? 0) - (a.listing?.interested ?? 0));
  const pinned = requestedRow ?? next ?? (!current && rows[0]?.open ? rows[0] : null);
  const matchGraphics = (matchId: string) => <>
    <Link href={`/matches/${matchId}/cast`} className={textLink("inline-flex min-h-11 items-center text-sm")}>
      Caster sheet for this match
    </Link>
    <Link href={"/overlay?match=" + encodeURIComponent(matchId)} className={textLink("inline-flex min-h-11 items-center text-sm")}>
      OBS graphics for this match
    </Link>
  </>;
  const spectatorPath = tvPath(current?.id ?? null, channel.login);
  const showLink = listed && <>
    <WatchLink className={buttonClasses("primary", "sm")} href={spectatorPath}>Watch my stream</WatchLink>
    <CopyPostLink key={spectatorPath} path={spectatorPath} title={current ? current.home + " vs " + current.away : "@" + channel.login} label="Copy watch link" />
  </>;
  const hidden = { viewerId: userId, channelId: channel.id };
  const available = channel.availableUntil && channel.availableUntil > now;
  return <div className="space-y-4" data-tv-cursor={streamListingCursor(coverage)}>{header(current?.id ?? pinned?.id)}
    <SectionHashReveal ids={["studio-obs", "studio-availability", "studio-replays", "studio-series", "studio-matches"]} openNested="marked" />
    {match !== undefined && !requestedRow && requested !== current?.id &&
      <p role="status" className="text-sm text-muted">That match is no longer available for casting. Choose another match below.</p>}
    {current && <Card id="studio-series" className="scroll-mt-32 border-accent/40" data-stream-choice={current.id}>
      <CardBody className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className={heading}>{listed ? "On TV now" : "Selected match"}</h2>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">{matchGraphics(current.id)}{showLink}</div>
        </div>
        <MyMatchStream coverage={coverage} />
        <CopyChip label="stream title" value={[LEAGUE_CONFIG.name, current.home + " vs " + current.away, "Bo" + current.bestOf, streamKindLabel(mine.kind)].join(" · ")} />
        {plans[current.id] && <Planning key={current.id} listing={plans[current.id]} viewerId={userId}
          shareOpen sharing expanded={current.id === requested} />}
        <div className="space-y-2 border-t border-line pt-3">
          <h3 className="font-semibold">Replay markers</h3>
          {!channel.archiveVods
            ? <p className="text-sm text-muted"><SectionLink id="studio-replays" className={textLink()}>Turn on replay sharing</SectionLink> to mark game starts and moments while live.</p>
            : mine.state !== "live" || !latest
              ? <p className="text-sm text-muted">Markers appear when Twitch confirms your Dota 2 broadcast. Use Check Twitch if you’re already live.</p>
              : <>
                <p className="text-sm text-muted">Mark what’s on your Twitch feed now. You can adjust these times in Replays after the replay is available.</p>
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
        </div>
      </CardBody>
    </Card>}
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
      <Card id={current ? undefined : "studio-series"} className="scroll-mt-32 border-accent/35 bg-linear-to-br from-accent/5 to-surface">
        <CardBody className="space-y-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-accent">
            {pinned && pinned === next ? "My next cast" : requestedRow ? "Your chosen match" : pinned ? "Open for sharing" : "Cast a match"}
          </h2>
          {pinned ? <div id="studio-pinned" className="scroll-mt-36">
            <StudioFixtureRow key={pinned.id} game={pinned} viewerId={userId} mine={mine} focused={pinned === requestedRow} pinned />
          </div>
            : <p className="text-sm text-muted">Choose an upcoming match to volunteer, offer backup or add another perspective.</p>}
          <div className="flex flex-wrap items-center gap-x-4">
            {!current && pinned && matchGraphics(pinned.id)}
            <a href="#studio-matches" className={textLink("inline-flex min-h-11 items-center text-sm")}>
              {current ? "Switch matches or plan ahead" : "Find a match to cast"} →
            </a>
          </div>
        </CardBody>
      </Card>
      <Card data-player-stream-sharing>
        <CardBody className="space-y-2">
          <h2 className={heading}>Share my Dota 2 stream</h2>
          <p className="text-sm text-muted">
            {channel.shareDota ? current ? "Your match takes priority. Personal streams resume after match sharing ends."
              : listed ? "Your player stream is live on TV." : "On · Waiting for Twitch to confirm a live Dota 2 stream."
              : "Show my name and channel on Home and TV whenever I’m live in Dota 2. No match required."}
          </p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <ActionForm action={setPlayerStreamSharing} hidden={{ channelId: channel.id, intent: channel.shareDota ? "hide" : "show" }}>
              <SubmitButton variant={channel.shareDota ? "secondary" : "primary"} size="sm">
                {channel.shareDota ? current ? "Hide personal streams" : "Hide from TV" : "Show on TV"}
              </SubmitButton>
            </ActionForm>
            {!current && showLink}
          </div>
          <p className="text-xs text-muted">Personal streams and Discord posts are separate.</p>
        </CardBody>
      </Card>
    </div>
    <Card><CardBody className="space-y-4">
      <h2 className={heading}>Before you go live</h2>
      <dl className="grid grid-cols-2 gap-4 md:grid-cols-5">{statuses.map(([title, value]) =>
        <div key={title}><dt className="text-xs font-semibold uppercase tracking-wide text-muted">{title}</dt>
          <dd className="break-words font-semibold">{value}</dd></div>)}</dl>
      {overlay ? <fieldset key={current?.id + "-" + overlay.delaySeconds} className="flex flex-wrap items-center gap-x-5 rounded-lg bg-surface-2 px-3 text-sm">
        <legend className="sr-only">Confirm in OBS before going live</legend>
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" /> Overlay visible in OBS</label>
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" /> {overlay.delaySeconds}s delay matches the game feed</label>
        <SectionLink id="studio-obs" className={textLink("inline-flex min-h-11 items-center")}>Preview overlay and adjust delay</SectionLink>
      </fieldset> : <p className="text-sm text-muted">Permanent overlay and delay controls are unavailable.</p>}
      <div className="flex flex-wrap items-center gap-3">
        <ActionForm action={setPlayerStreamSharing} hidden={{ channelId: channel.id, intent: "check" }}>
          <SubmitButton size="sm" variant="secondary">Check Twitch</SubmitButton>
        </ActionForm>
        <Link className={textLink("inline-flex min-h-11 items-center text-sm")} href="/me#profile-streaming">Manage Twitch connection</Link>
        <SectionLink id="studio-availability" className={textLink("inline-flex min-h-11 items-center text-sm")}>Caster availability</SectionLink>
        <SectionLink id="studio-replays" className={textLink("inline-flex min-h-11 items-center text-sm")}>Replay settings</SectionLink>
      </div>
      {!channel.watchedAt && <p className="text-xs text-muted">Twitch alerts are still connecting. If you’re already live, use Check Twitch.</p>}
      <StreamingToggle title="Post my streams in Discord’s #live"
        detail={coverage.discord
          ? (parseLiveGames(gamesRaw) === LIVE_GAMES.DOTA ? "Post automatically when you stream Dota 2." : "Post automatically whenever you go live.") +
            " Matches you choose to share can still appear in #live when this is off."
          : "This league hasn’t set up #live yet. No announcements will go out until it’s available."}
        on={channel.announce} channelId={channel.id} unknownNote="" action={setStreamAnnounceOptIn} />
    </CardBody></Card>
    <StudioFixtures games={rows} pinnedId={pinned?.id} mine={mine} viewerId={userId} />
    {overlay && <OverlaySourceControls source={overlay} save={saveOverlayDelay} rotate={rotateOverlaySource} />}
    <div className="grid items-start gap-4 md:grid-cols-2">
      <details id="studio-availability" className="scroll-mt-32 rounded-xl border border-line bg-surface px-4">
        <summary className="cursor-pointer py-4 font-semibold">Caster availability · {available ? "Available" : "Off"}</summary>
        <div className="space-y-3 pb-4 text-sm">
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
        </div>
      </details>
      <details id="studio-replays" className="scroll-mt-32 rounded-xl border border-line bg-surface px-4">
        <summary className="cursor-pointer py-4 font-semibold">Twitch replays · {channel.archiveVods ? "On" : "Off"}</summary>
        <div className="space-y-3 pb-4 text-sm">
          <p className="text-muted">Share matching public Twitch replays from the past 90 days and future series. A link opens the entire video, including anything before and after the match. Enable saved broadcasts on Twitch first.</p>
          <ActionForm action={saveBroadcastSettings} hidden={{ ...hidden, intent: channel.archiveVods ? "disable" : "enable" }}>
            <SubmitButton size="sm" variant="secondary">{channel.archiveVods ? "Hide all replay links" : "Share my replays"}</SubmitButton>
          </ActionForm>
          {channel.archiveVods && <ActionForm action={saveBroadcastSettings} hidden={{ ...hidden, intent: "refresh" }}>
            <SubmitButton size="sm">Find my replays</SubmitButton>
          </ActionForm>}
          <Link className={textLink("inline-flex min-h-11 items-center")} href={"/watch/archive?caster=" + userId}>My broadcasts and timestamps →</Link>
        </div>
      </details>
    </div>
  </div>;
}
