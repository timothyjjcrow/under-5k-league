import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { SEASON_STATUS, TEAM_STAFF_ROLE } from "./constants";
import { fetchGamesForPlayers } from "./game-participants";
import { formatLeagueMatchTime } from "./match-time";
import { decodeGamePlayers, trustedGamePlayers } from "./player-stats";
import { prisma } from "./prisma";
import { isUniqueViolation } from "./prisma-errors";
import { emptyDraft, emptyPool, parseRoomDraft, parseRoomPool } from "./room-draft";
import { emptyMap, parseRoomMap } from "./room-map";
import { emptyNotes, parseRoomNotes } from "./room-notes";
import { singleActiveSeason } from "./season";
import { retrySerializable } from "./serializable-retry";
import {
  roomCursor, roomId, roomScope, roomSections, type RoomContent, type RoomContext, type RoomEdit, type RoomEdits,
  type RoomPerson, type RoomResult, type RoomSection, type RoomSnapshot,
} from "./team-room";

type Db = Prisma.TransactionClient;
const denied = { ok: false, reason: "denied", error: "This team room is unavailable. Check your roster or coach access." } as const;
const conflict = { ok: false, reason: "conflict", error: "A teammate saved another version of this section." } as const;
const invalid = { ok: false, reason: "invalid", error: "Check the section’s fields and size before saving." } as const;
const identity = { id: true, name: true, avatar: true } as const;
const access = (userId: string, seasonId: string): Prisma.TeamWhereInput => ({
  OR: [
    { captainId: userId },
    { members: { some: { userId, seasonId } } },
    { staff: { some: { userId, role: TEAM_STAFF_ROLE.COACH } } },
  ],
});

// No special administrator, stand-in or spectator access. Never use a
// client-supplied user or season to authorize access to a workspace.
async function authorized(tx: Db, teamId: string, userId: string) {
  if (!userId || !roomId.test(teamId)) return null;
  const active = singleActiveSeason(await tx.season.findMany({
    where: { isActive: true }, select: { id: true, status: true }, take: 2,
  }));
  // Coach management closes at season end. Close all private room access
  // at the same point, including saved links and already open editors.
  if (!active || active.status === SEASON_STATUS.COMPLETE) return null;
  return tx.team.findFirst({
    where: {
      id: teamId, seasonId: active.id, withdrawn: false,
      ...access(userId, active.id),
    },
    select: { id: true, seasonId: true, name: true },
  });
}

export async function roomLinks(userId: string, seasonId: string) {
  if (!userId || !seasonId) return [];
  return prisma.team.findMany({
    where: { seasonId, withdrawn: false, season: { isActive: true, status: { not: SEASON_STATUS.COMPLETE } }, ...access(userId, seasonId) },
    select: { id: true, name: true }, orderBy: { name: "asc" },
  });
}

function matchScope(teamId: string, seasonId: string) {
  return { seasonId, OR: [{ homeTeamId: teamId }, { awayTeamId: teamId }] };
}
function scrimScope(teamId: string, seasonId: string) {
  return { seasonId, OR: [{ hostTeamId: teamId }, { opponentTeamId: teamId }] };
}

const general: RoomContext = { key: "general", label: "General plan", kind: "general", href: null, games: [], opponent: null };
const gameSelect = { select: { id: true }, orderBy: [{ startTime: "asc" as const }, { id: "asc" as const }] };
const brief = { select: { name: true, id: true } } as const;

async function contexts(tx: Db, teamId: string, seasonId: string, scope?: string): Promise<RoomContext[]> {
  const [matches, scrims] = await Promise.all([
    scope && !scope.startsWith("match-") ? [] : tx.match.findMany({
      where: { ...matchScope(teamId, seasonId), id: scope?.slice(6) },
      select: { id: true, homeTeam: brief, awayTeam: brief, phase: true, week: true, games: gameSelect },
      orderBy: [{ week: "desc" }, { scheduledAt: "desc" }, { id: "asc" }],
    }),
    scope && !scope.startsWith("scrim-") ? [] : tx.scrim.findMany({
      where: { ...scrimScope(teamId, seasonId), id: scope?.slice(6) },
      select: { id: true, scheduledAt: true, hostTeam: brief, opponentTeam: brief, games: gameSelect },
      orderBy: [{ scheduledAt: "desc" }, { id: "asc" }],
    }),
  ]);
  const all: RoomContext[] = [general];
  for (const m of matches) {
    const opponent = m.homeTeam.id === teamId ? m.awayTeam.name : m.homeTeam.name;
    const stage = m.phase === "REGULAR" ? "Week " + m.week : m.phase === "FINAL" ? "Final"
      : m.phase === "PLAYOFF" ? "Playoffs · " + m.week : "Tiebreaker · " + m.week;
    const href = "/matches/" + m.id;
    all.push({
      key: "match-" + m.id, label: stage + " vs " + opponent, kind: "match", href, opponent,
      games: m.games.map((g, i) => ({ id: g.id, label: "Game " + (i + 1), href: href + "#game-" + g.id })),
    });
  }
  for (const s of scrims) {
    const opponent = s.hostTeam.id === teamId ? s.opponentTeam?.name ?? null : s.hostTeam.name;
    const href = "/scrims/" + s.id;
    all.push({
      key: "scrim-" + s.id, kind: "scrim", opponent, href,
      label: "Scrim · " + (opponent ?? "Open") + " · " + formatLeagueMatchTime(s.scheduledAt, "full"),
      games: s.games.map((g, i) => ({ id: g.id, label: "Game " + (i + 1), href })),
    });
  }
  return all;
}

/** Only send roster basics and aggregate league hero IDs to the editor.
 * The strategy documents themselves are fetched separately, after hydration. */
export async function roomShell(teamId: string, userId: string) {
  const team = await authorized(prisma, teamId, userId);
  if (!team) return null;
  const [roster, plans] = await Promise.all([
    prisma.team.findFirst({
      where: { id: teamId, seasonId: team.seasonId, ...access(userId, team.seasonId) },
      select: {
        captain: { select: identity },
        members: { where: { seasonId: team.seasonId }, select: { user: { select: identity } } },
      },
    }),
    contexts(prisma, teamId, team.seasonId),
  ]);
  if (!roster) return null;
  const peopleById = new Map([roster.captain, ...roster.members.map(m => m.user)].map(p => [p.id, p]));
  const heroes = new Map<string, Map<number, number>>();
  const games = await fetchGamesForPlayers([...peopleById.keys()]);
  for (const g of games) {
    for (const p of trustedGamePlayers(decodeGamePlayers(g.players))) {
      if (!p.userId || !peopleById.has(p.userId)) continue;
      const tally = heroes.get(p.userId) ?? new Map<number, number>();
      tally.set(p.heroId, (tally.get(p.heroId) ?? 0) + 1);
      heroes.set(p.userId, tally);
    }
  }
  const people: RoomPerson[] = [...peopleById.values()].map(user => ({
    ...user, captain: user.id === roster.captain.id,
    heroes: [...(heroes.get(user.id) ?? [])].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 8).map(([id]) => id),
  }));
  return { team, people, plans };
}

const parse = { pool: parseRoomPool, draft: parseRoomDraft, map: parseRoomMap, notes: parseRoomNotes };
const maxSize = { pool: 48, draft: 48, map: 128, notes: 80 };
function decode(section: RoomSection, raw: string) {
  if (typeof raw !== "string" || Buffer.byteLength(raw) > maxSize[section] * 1024) return null;
  try { return parse[section](JSON.parse(raw)); } catch { return null; }
}

const none: RoomEdit = { revision: "", at: null, editor: null };
function edit(row: { revision: string; updatedAt: Date; editor: { name: string } | null }): RoomEdit {
  return { revision: row.revision, at: row.updatedAt.toISOString(), editor: row.editor?.name ?? null };
}

function transaction<T>(fn: (tx: Db) => Promise<T>) {
  return retrySerializable(() => prisma.$transaction(fn, { isolationLevel: "Serializable" }));
}

export async function readRoom(teamId: string, userId: string, scope: string, cursor?: string):
  Promise<RoomResult<RoomSnapshot | null>> {
  if (typeof teamId !== "string" || typeof scope !== "string" || !roomScope.test(scope)) return denied;
  return transaction<RoomResult<RoomSnapshot | null>>(async tx => {
    const team = await authorized(tx, teamId, userId);
    if (!team) return denied;
    const context = (await contexts(tx, teamId, team.seasonId, scope)).find(c => c.key === scope);
    if (!context) return denied;
    const where = { teamId, OR: [
      { scope: "general", section: "pool" },
      { scope, section: { in: ["draft", "map", "notes"] } },
    ] };
    const rows = await tx.teamRoomSection.findMany({
      where, select: { section: true, revision: true, updatedAt: true, editor: { select: { name: true } } },
    });
    const edits: RoomEdits = { pool: none, draft: none, map: none, notes: none };
    for (const row of rows) edits[row.section as RoomSection] = edit(row);
    if (cursor && roomCursor(edits, context) === cursor) return { ok: true, data: null };
    const documents = await tx.teamRoomSection.findMany({ where, select: { section: true, content: true } });
    const byKey = new Map(documents.map(d => [d.section, d.content]));
    const get = <K extends RoomSection>(section: K, blank: () => RoomSnapshot["content"][K]) => {
      const raw = byKey.get(section);
      return raw === undefined ? blank() : decode(section, raw) as RoomSnapshot["content"][K] | null;
    };
    const pool = get("pool", emptyPool);
    const draft = get("draft", emptyDraft);
    const map = get("map", emptyMap);
    const notes = get("notes", emptyNotes);
    if (!pool || !draft || !map || !notes) return invalid;
    return { ok: true, data: { context, content: { pool, draft, map, notes }, edits } };
  });
}

function references(data: RoomContent[RoomSection] | null) {
  const players = new Set<string>(), games = new Set<string>();
  if (data && "members" in data) for (const p of data.members) players.add(p.userId);
  if (data && "players" in data) for (const id of data.players) if (id) players.add(id);
  if (data && "tasks" in data) {
    for (const task of data.tasks) if (task.owner) players.add(task.owner);
    for (const review of data.reviews) if (review.gameId) games.add(review.gameId);
  }
  return { players, games };
}

const editor = { select: { name: true } } as const;
export async function saveRoom(teamId: string, userId: string, scope: string, section: RoomSection,
  revision: string, raw: string): Promise<RoomResult<RoomEdit>> {
  if (typeof teamId !== "string" || typeof scope !== "string" || !roomScope.test(scope) ||
      !roomSections.includes(section) || typeof revision !== "string" || !/^(?:[a-f0-9-]{36})?$/.test(revision)) return invalid;
  const data = decode(section, raw);
  if (!data) return invalid;
  const content = JSON.stringify(data);
  if (Buffer.byteLength(content) > maxSize[section] * 1024) return invalid;
  try {
    return await transaction<RoomResult<RoomEdit>>(async tx => {
      const team = await authorized(tx, teamId, userId);
      if (!team) return denied;
      const context = scope === "general" ? general :
        (await contexts(tx, teamId, team.seasonId, scope)).find(c => c.key === scope);
      if (!context) return denied;
      const key = { teamId, scope: section === "pool" ? "general" : scope, section };
      // A deleted game or former roster slot can still be discussed, but
      // new links and assignments must refer to this plan and this roster.
      const refs = references(data);
      if (refs.players.size || refs.games.size) {
        const old = revision ? await tx.teamRoomSection.findUnique({
          where: { teamId_scope_section: key }, select: { content: true, revision: true },
        }) : null;
        if (revision && old?.revision !== revision) return conflict;
        const prior = references(old ? decode(section, old.content) : null);
        for (const id of refs.games) {
          if (!prior.games.has(id) && !context.games.some(game => game.id === id)) return invalid;
        }
        if (refs.players.size) {
          const roster = await tx.team.findUniqueOrThrow({ where: { id: teamId },
            select: { captainId: true, members: { where: { seasonId: team.seasonId }, select: { userId: true } } } });
          for (const id of refs.players) {
            if (!prior.players.has(id) && id !== roster.captainId && !roster.members.some(p => p.userId === id)) return invalid;
          }
        }
      }
      const change = { revision: randomUUID(), editorId: userId, content };
      if (revision) {
        const result = await tx.teamRoomSection.updateMany({ where: { ...key, revision }, data: change });
        if (!result.count) return conflict;
      } else {
        await tx.teamRoomSection.create({ data: { ...key, ...change } });
      }
      const row = await tx.teamRoomSection.findUniqueOrThrow({
        where: { teamId_scope_section: key }, select: { revision: true, updatedAt: true, editor },
      });
      return { ok: true, data: edit(row) };
    });
  } catch (e) {
    if (isUniqueViolation(e)) return conflict;
    throw e;
  }
}
