import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { loadSidePlayerIds } from "./availability-service";
import { MATCH_PHASE, MATCH_STATUS, SEASON_STATUS } from "./constants";
import type { FollowCategory, FollowEvent, FollowRow, FollowTarget, LiveFollow } from "./follow-types";
import { tvPath } from "./tv-discovery";
import { matchResultsOpen } from "./league-lifecycle";
import { selectedStreamFixture, streamIsFresh, streamWindowSelect } from "./match-stream";
import { decodeGamePlayers, trustedGamePlayers } from "./player-stats";
import { prisma } from "./prisma";
import { brokenPlayerRecords, compareRecordChronology, formatRecordMark, toRecordGames } from "./records";
import { SETTING_KEYS } from "./settings";
import { isTwitchId, isTwitchLogin, TWITCH_DOTA_GAME_ID, twitchConfigured } from "./twitch";

const fixture = {
  ...streamWindowSelect, seasonId: true, homeTeamId: true, awayTeamId: true,
  homeTeam: { select: { name: true } }, awayTeam: { select: { name: true } },
} satisfies Prisma.MatchSelect;
type Fixture = Prisma.MatchGetPayload<{ select: typeof fixture }>;
type Window = { since: number; now: number; matchId?: string; liveChannels?: Map<string, LiveFollow> };

function inRange(at: number, w: Window) {
  return at >= w.since && at <= w.now;
}

function eligible(m: Fixture) {
  return m.season.isActive && matchResultsOpen(m.season.status, m.phase);
}

// A final can end the season immediately, and recent earlier rounds can still
// be in the inbox after playoff seeding. Upcoming and live alerts must be for
// the current phase, but completed matches can belong to an earlier phase.
function completed(m: Fixture) {
  return m.season.isActive && m.status === MATCH_STATUS.COMPLETED &&
    (eligible(m) || m.season.status === SEASON_STATUS.COMPLETE ||
      (m.season.status === SEASON_STATUS.PLAYOFFS && matchResultsOpen(SEASON_STATUS.REGULAR_SEASON, m.phase)));
}

function eventKey(kind: FollowCategory, ...ids: (string | number)[]) {
  return kind + ":" + createHash("sha256").update(JSON.stringify(ids)).digest("hex");
}

function text(s: string) {
  return s.replace(/\s+/g, " ").trim().slice(0, 120);
}

const matchPath = (m: Fixture) => "/matches/" + encodeURIComponent(m.id);
const pairing = (m: Fixture) => text(m.homeTeam.name) + " vs " + text(m.awayTeam.name);
const sides = (m: Fixture): FollowTarget[] => [m.homeTeamId, m.awayTeamId].map(subjectId => ({ kind: "team", subjectId }));
const players = (ids: Iterable<string>): FollowTarget[] => [...new Set(ids)].map(subjectId => ({ kind: "player", subjectId }));

// Share one roster resolution between kickoff and any number of verified
// perspectives on that series. Use the same cover rules as the ready check.
async function playing(m: Fixture) {
  const [home, away] = await Promise.all([
    loadSidePlayerIds(prisma, m, m.homeTeamId),
    loadSidePlayerIds(prisma, m, m.awayTeamId),
  ]);
  return players([...home, ...away]);
}

type Mark = { userId: string; teamId: string | null; gameId: string | null; values: string[] };
async function readMarks() {
  // Exactly the all-time book and chronology of seriesRecordLine, read only
  // once for all recently decided series and all followers in the pass.
  const rows = await prisma.game.findMany({
    select: {
      id: true, matchId: true, startTime: true, radiantWin: true, durationSecs: true,
      radiantScore: true, direScore: true, players: true, radiantTeamId: true, direTeamId: true,
      match: { select: { seasonId: true } },
    },
  });
  const games = toRecordGames(rows.sort(compareRecordChronology));
  const marks = new Map<string, Mark[]>();
  for (const { record } of brokenPlayerRecords(games)) {
    if (!record.gameId) continue;
    const game = rows.find(g => g.id === record.gameId);
    if (!game) continue;
    const line = trustedGamePlayers(decodeGamePlayers(game.players)).find(p => p.userId === record.userId);
    if (!line) continue;
    // One alert per holder per series. If the marks span several games,
    // link to the series rather than singling out one of the games.
    const series = marks.get(record.matchId) ?? [];
    const holder = series.find(mark => mark.userId === record.userId);
    const value = formatRecordMark(record.key, record.value);
    if (holder) {
      holder.values.push(value);
      if (holder.gameId !== game.id) holder.gameId = null;
    } else {
      series.push({
        userId: record.userId, gameId: game.id, values: [value],
        teamId: line.teamId ?? (line.isRadiant ? game.radiantTeamId : game.direTeamId),
      });
      marks.set(record.matchId, series);
    }
  }
  return marks;
}

// Retain only a handful of public marks, never underlying player lines or
// follow rules. Corrections and new games stamp a new UUID before commit.
let book: { revision: string; expires: number; marks: ReturnType<typeof readMarks> } | null = null;
async function currentMarks() {
  const row = await prisma.setting.findUnique({
    where: { key: SETTING_KEYS.PUBLIC_GAME_REVISION }, select: { value: true },
  });
  if (!row?.value) return readMarks();
  if (book && book.revision === row.value && book.expires > Date.now()) return book.marks;
  const marks = readMarks();
  book = { revision: row.value, expires: Date.now() + 60_000, marks };
  try { return await marks; }
  catch (error) {
    if (book?.marks === marks) book = null;
    throw error;
  }
}

type Audience = Pick<FollowRow, "kind" | "subjectId" | "categories">[];

// A personal inbox only needs the players involved when it can match a
// player rule. Unscoped discovery (dispatch and its pre-send recheck) must
// still produce the complete target set, including stand-ins.
function audienceFor(rules: Audience | undefined, ...categories: FollowCategory[]) {
  const interested = rules?.filter(r => categories.some(c => r.categories.split(",").includes(c)));
  const players = !interested || interested.some(r => r.kind === "player");
  const teams = interested?.filter(r => r.kind === "team").map(r => r.subjectId);
  const filter: Prisma.MatchWhereInput = !players && teams
    ? { OR: [{ homeTeamId: { in: teams } }, { awayTeamId: { in: teams } }] } : {};
  const includes = (m: Fixture) => players || teams?.includes(m.homeTeamId) || teams?.includes(m.awayTeamId);
  return { players, filter, includes };
}

async function discover(w: Window, requested: Set<FollowCategory>, audience?: Audience): Promise<FollowEvent[]> {
  if (!requested.size || !(w.since <= w.now) || !Number.isSafeInteger(w.now) || !Number.isSafeInteger(w.since)) return [];
  const range = { gte: new Date(w.since), lte: new Date(w.now) };
  const active = { id: w.matchId, season: { isActive: true }, phase: { in: Object.values(MATCH_PHASE) } };
  const start = audienceFor(audience, "start");
  const live = audienceFor(audience, "live");
  const finished = audienceFor(audience, "result", "record");
  const needLines = requested.has("result") && audienceFor(audience, "result").players;
  const [starts, channels, finals, clips] = await Promise.all([
    requested.has("start") ? prisma.match.findMany({
      where: { ...active, ...start.filter, status: { in: [MATCH_STATUS.SCHEDULED, MATCH_STATUS.LIVE] }, scheduledAt: range, forfeit: false },
      select: fixture,
    }) : [],
    requested.has("live") && twitchConfigured() ? prisma.streamChannel.findMany({
      where: { match: active, matchSelectedAt: { not: null } },
      select: {
        twitchUserId: true, login: true, matchSelectedAt: true, match: { select: fixture },
        streams: {
          orderBy: [{ startedAt: "desc" }, { id: "desc" }], take: 1,
          select: { startedAt: true, endedAt: true, gameId: true, verifiedAt: true },
        },
      },
    }) : [],
    requested.has("result") || requested.has("record") ? prisma.match.findMany({
      where: { ...active, ...finished.filter, status: MATCH_STATUS.COMPLETED, completedAt: range },
      select: {
        ...fixture, completedAt: true, homeScore: true, awayScore: true,
        // One small identifier suffices to know whether a record is possible.
        games: needLines || requested.has("record") ? {
          select: { id: true, players: needLines }, take: needLines ? undefined : 1,
        } : false,
      },
    }) : [],
    requested.has("highlight") ? prisma.highlight.findMany({
      where: { match: { ...active, ...audienceFor(audience, "highlight").filter }, status: "APPROVED", updatedAt: range },
      select: { id: true, title: true, playerId: true, updatedAt: true, match: { select: fixture } },
    }) : [],
  ]);
  const events: FollowEvent[] = [];
  const activeFixtures = new Map<string, { match: Fixture; recipients: FollowTarget[][] }>();
  function activeTargets(m: Fixture, includePlayers: boolean): FollowTarget[] {
    const targets = sides(m);
    if (includePlayers) {
      const entry = activeFixtures.get(m.id) ?? { match: m, recipients: [] };
      entry.recipients.push(targets);
      activeFixtures.set(m.id, entry);
    }
    return targets;
  }
  for (const m of starts) {
    const at = m.scheduledAt?.getTime();
    if (at == null || !inRange(at, w) || m.forfeit || !eligible(m) || m.status === MATCH_STATUS.COMPLETED) continue;
    const title = "Scheduled kickoff · " + pairing(m);
    events.push({
      category: "start", key: eventKey("start", m.id, at), at, matchId: m.id, href: matchPath(m),
      title, safeTitle: title, targets: activeTargets(m, start.players),
    });
  }
  for (const row of channels) {
    const m = selectedStreamFixture(row, w.now);
    const stream = row.streams[0];
    if (!m || !row.matchSelectedAt || !isTwitchId(row.twitchUserId) || !isTwitchLogin(row.login) ||
      !stream || stream.endedAt || stream.gameId !== TWITCH_DOTA_GAME_ID || !streamIsFresh(stream.verifiedAt, w.now)) continue;
    // Verification heartbeats must never turn yesterday's stream into a new
    // event. An explicitly switched series does qualify, a restart does not.
    const at = Math.max(stream.startedAt.getTime(), row.matchSelectedAt.getTime());
    // Following a channel mid-stream gives the viewer a way back to it,
    // but must never replay an earlier go-live alert. A Twitch login can
    // change owners, so match the rule by immutable Twitch ID.
    if (w.liveChannels && at <= w.now && audience?.some(r =>
      r.kind === "streamer" && r.subjectId === row.twitchUserId)) {
      w.liveChannels.set(row.twitchUserId, { login: row.login, matchId: m.id });
    }
    if (!inRange(at, w)) continue;
    const title = row.login + " is live · " + pairing(m);
    const targets = activeTargets(m, live.players);
    targets.unshift({ kind: "streamer", subjectId: row.twitchUserId });
    events.push({
      category: "live", key: eventKey("live", m.id, row.twitchUserId), at, matchId: m.id,
      href: tvPath(m.id, row.login), title, safeTitle: title,
      targets,
    });
  }
  for (const clip of clips) {
    const m = clip.match;
    const at = clip.updatedAt.getTime();
    if (m.forfeit || !inRange(at, w) || !(completed(m) || (eligible(m) &&
      (m.status === MATCH_STATUS.LIVE || (m.status === MATCH_STATUS.SCHEDULED &&
        m.scheduledAt && m.scheduledAt.getTime() <= w.now))))) continue;
    events.push({
      category: "highlight", key: eventKey("highlight", clip.id), at, matchId: m.id,
      title: text(clip.title) + " · " + pairing(m), safeTitle: "New highlight · " + pairing(m),
      href: "/highlights?clip=" + encodeURIComponent(clip.id),
      targets: [...sides(m), ...players(clip.playerId ? [clip.playerId] : [])],
    });
  }

  const decided = finals.filter(m => completed(m) && m.completedAt && inRange(m.completedAt.getTime(), w));
  // A player-result follow can widen the shared finals query to all games.
  // Only open the record book for a relevant series with imported games.
  const records = audienceFor(audience, "record");
  const relevant = requested.has("record") ? decided.filter(m => records.includes(m) && m.games.length) : [];
  const marks = relevant.length ? await currentMarks() : null;
  const holders = marks ? relevant.flatMap(m => marks.get(m.id)?.map(mark => mark.userId) ?? []) : [];
  const names = holders.length ? new Map((await prisma.user.findMany({
    where: { id: { in: holders } }, select: { id: true, name: true },
  })).map(row => [row.id, text(row.name)])) : new Map<string, string>();
  for (const m of decided) {
    const at = m.completedAt!.getTime();
    if (requested.has("result")) {
      const ids = needLines ? m.games.flatMap(g => trustedGamePlayers(decodeGamePlayers(g.players)).flatMap(p => p.userId ? [p.userId] : [])) : [];
      events.push({
        category: "result", key: eventKey("result", m.id, at), at, matchId: m.id, href: matchPath(m),
        title: (m.forfeit ? "Ruled result" : "Final") + " · " + text(m.homeTeam.name) + " " +
          m.homeScore + "–" + m.awayScore + " " + text(m.awayTeam.name),
        safeTitle: "Final score available · " + pairing(m), targets: [...sides(m), ...players(ids)],
      });
    }
    if (!marks || !records.includes(m)) continue;
    for (const mark of marks.get(m.id) ?? []) {
      const name = names.get(mark.userId);
      if (!name) continue;
      const action = mark.values.length === 1 ? " set a league record" : " set league records";
      events.push({
        category: "record", key: eventKey("record", m.id, at, mark.userId), at, matchId: m.id,
        href: matchPath(m) + (mark.gameId ? "#game-" + encodeURIComponent(mark.gameId) : ""),
        title: name + action + " · " + mark.values.join(", "), safeTitle: "League record · " + pairing(m),
        targets: [...players([mark.userId]), ...sides(m).filter(t => t.subjectId === mark.teamId)],
      });
    }
  }
  for (const { match, recipients } of activeFixtures.values()) {
    const lineup = await playing(match);
    for (const targets of recipients) targets.push(...lineup);
  }
  return events.sort((a, b) => b.at - a.at || a.key.localeCompare(b.key));
}

export function loadFollowEvents(nowMs: number, sinceMs: number, categories: FollowCategory[], audience?: Audience) {
  return discover({ now: nowMs, since: sinceMs }, new Set(categories), audience);
}

export async function inboxEvents(now: number, since: number, categories: FollowCategory[], rules: Audience) {
  const liveChannels = new Map<string, LiveFollow>();
  const events = await discover({ now, since, liveChannels }, new Set(categories), rules);
  return { events, liveChannels };
}

/** Recheck eligibility immediately before a DM. A stale result, changed
 * kickoff, removed highlight or switched channel must suppress the POST. */
export async function stillValidFollowEvent(event: FollowEvent, nowMs: number) {
  const latest = await discover({ now: nowMs, since: event.at, matchId: event.matchId }, new Set([event.category]));
  return latest.some(other => other.key === event.key && other.at === event.at && other.href === event.href &&
    other.title === event.title && other.safeTitle === event.safeTitle &&
    event.targets.every(a => other.targets.some(b => a.kind === b.kind && a.subjectId === b.subjectId)));
}
