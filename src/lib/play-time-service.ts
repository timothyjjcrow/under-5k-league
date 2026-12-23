import { randomUUID } from "node:crypto";
import { expectedSideSize } from "./availability";
import { loadSidePlayerIds } from "./availability-service";
import { LEAGUE_CONFIG } from "./league-config";
import { matchLogisticsOpen } from "./league-lifecycle";
import { hasCurrentPlayTimes, hasPlayTimes, parsePlayTimes, rankPlayTimes } from "./play-times";
import type { PlayTimes } from "./play-time-types";
import { prisma } from "./prisma";
import { isUniqueViolation } from "./prisma-errors";

export type MyHours = { revision: string; times: PlayTimes | null };
export type SavedHours = { ok: true; data: MyHours } | { ok: false; message: string; stale?: boolean; latest?: MyHours; switched?: boolean };

function decode(raw: string) {
  if (typeof raw !== "string" || raw.length > 24000) return null;
  try { return parsePlayTimes(JSON.parse(raw)); } catch { return null; }
}

export async function personalHours(userId: string): Promise<MyHours> {
  const row = await prisma.playerPlayTimes.findUnique({ where: { userId }, select: { revision: true, content: true } });
  return row ? { revision: row.revision, times: decode(row.content) } : { revision: "", times: null };
}

const stale = { ok: false, stale: true, message: "Your availability changed in another tab. Review both versions before saving." } as const;
const invalid = { ok: false, message: "Check your time zone, dates and ranges. Use separate half-hour blocks without overlaps." } as const;
export async function writeHours(userId: string, base: string, raw: string | null): Promise<SavedHours> {
  if (!userId || typeof base !== "string" || !/^(?:[0-9a-f-]{36})?$/.test(base)) return invalid;
  const where = { userId, revision: base };
  if (raw === null) {
    if (!base || !(await prisma.playerPlayTimes.deleteMany({ where })).count) return stale;
    return { ok: true, data: { times: null, revision: "" } };
  }
  const times = decode(raw);
  if (!times) return invalid;
  if (!hasCurrentPlayTimes(times, Date.now())) return { ok: false, message: "Add an upcoming time or delete your saved schedule to stop sharing." };
  const data = { revision: randomUUID(), content: JSON.stringify(times) };
  if (base) {
    if (!(await prisma.playerPlayTimes.updateMany({ where, data })).count) return stale;
  } else {
    try { await prisma.playerPlayTimes.create({ data: { ...data, userId } }); }
    catch (error) { if (isUniqueViolation(error)) return stale; throw error; }
  }
  return { ok: true, data: { revision: data.revision, times } };
}

type FixtureRef = { id: string; seasonId: string; scheduleRevision: number; homeTeamId: string; awayTeamId: string };

/** Only return combined counts for a few suggested windows. Never expose
 * individual slots, names, side totals, exception dates or time zones. */
export async function sharedTimes(fixture: FixtureRef, userId: string, nowMs: number, allowed: (ts: number) => boolean) {
  if (!userId) return null;
  const aggregate = await prisma.$transaction(async tx => {
    const match = await tx.match.findFirst({
      where: {
        id: fixture.id, seasonId: fixture.seasonId, scheduleRevision: fixture.scheduleRevision,
        homeTeamId: fixture.homeTeamId, awayTeamId: fixture.awayTeamId,
        season: { isActive: true }, homeTeam: { withdrawn: false }, awayTeam: { withdrawn: false },
        OR: [{ homeTeam: { captainId: userId } }, { awayTeam: { captainId: userId } }],
      },
      select: { id: true, seasonId: true, status: true, bestOf: true, scheduledAt: true,
        season: { select: { teamSize: true, status: true, draft: { select: { status: true } } } } },
    });
    if (!match || !matchLogisticsOpen(match.season.status, match.season.draft?.status, match.status)) return null;
    const home = await loadSidePlayerIds(tx, match, fixture.homeTeamId);
    const away = await loadSidePlayerIds(tx, match, fixture.awayTeamId);
    if (!home.size || !away.size || [...home].some(id => away.has(id))) return null;
    const rows = await tx.playerPlayTimes.findMany({
      where: { userId: { in: [...home, ...away] } }, select: { userId: true, content: true },
    });
    const side = (ids: Set<string>) => rows.flatMap(row => {
      const schedule = ids.has(row.userId) ? decode(row.content) : null;
      return schedule && hasPlayTimes(schedule) ? [schedule] : [];
    });
    const size = match.season.teamSize;
    return {
      minutes: Math.max(1, match.bestOf) * 60 + 30,
      kickoffMs: match.scheduledAt?.getTime() ?? null,
      home: side(home), away: side(away), seats: expectedSideSize(size, home.size) + expectedSideSize(size, away.size),
    };
  }, { isolationLevel: "Serializable" });
  if (!aggregate || !aggregate.home.length || !aggregate.away.length || aggregate.home.length + aggregate.away.length < 4) return null;
  const options = rankPlayTimes({ ...aggregate, zone: LEAGUE_CONFIG.timeZone, nowMs, allowed });
  return options.length ? { minutes: aggregate.minutes, options } : null;
}
