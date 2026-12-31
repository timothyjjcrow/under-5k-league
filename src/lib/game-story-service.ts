import { INHOUSE_STATUS } from "./constants";
import {
  canStartOpenDotaFetch,
  fetchOpenDotaMatch,
  type OpenDotaFetchOptions,
  type OpenDotaMatch,
} from "./dota";
import { buildGameStory, nextStoryCheck, parseGameStory, type GameStory } from "./game-story";
import { prisma } from "./prisma";
import { stampResultChange } from "./settings";

/**
 * Keep what this payload tells of a game. A parsed story is the final word and
 * replaces anything; an unparsed one only starts the row (its draft is already
 * final), or books the next look. So whichever of two passes lands last, a
 * parsed story is never lost.
 */
async function keepStory(dotaMatchId: string, od: OpenDotaMatch, nowMs: number): Promise<boolean> {
  const built = buildGameStory(od);
  const data = built ? JSON.stringify(built.story) : "{}";
  if (built?.parsed) {
    const row = { data, parsed: true, nextCheckAt: null };
    await prisma.gameStory.upsert({ where: { dotaMatchId }, create: { dotaMatchId, ...row }, update: row });
    return true;
  }
  const seen = await prisma.gameStory.findUnique({ where: { dotaMatchId }, select: { checks: true } });
  const checks = (seen?.checks ?? 0) + 1;
  const nextCheckAt = nextStoryCheck(checks, od.start_time, nowMs);
  await prisma.gameStory.upsert({
    where: { dotaMatchId },
    create: { dotaMatchId, data, checks, nextCheckAt },
    update: { checks, nextCheckAt },
  });
  return !seen && built !== null;
}

/**
 * Keep the story of a payload some other step already fetched (a league
 * import, an inhouse re-grade). Best-effort: a failure here never touches the
 * result, and the hourly pass picks the game up instead. Saved evidence that
 * dropped the fields has no story and is left to that pass too.
 */
export async function saveFetchedGameStory(od: OpenDotaMatch, nowMs = Date.now()): Promise<void> {
  try {
    if (buildGameStory(od)) await keepStory(String(od.match_id), od, nowMs);
  } catch {
    console.error("[game-story] saving a fetched game's story failed");
  }
}

/**
 * Fetch the stories recorded games still lack: league games first, newest
 * first, then any whose replay wasn't in at the last look. Worker only, a few
 * a pass. Stops at the first call OpenDota refuses.
 */
export async function fillGameStories(
  limit: number,
  options: OpenDotaFetchOptions & { minStartMs?: number } = {},
): Promise<{ saved: number; stoppedOnFailure: boolean }> {
  const nowMs = Date.now();
  const [games, lobbies, stories] = await Promise.all([
    prisma.game.findMany({ select: { dotaMatchId: true }, orderBy: [{ startTime: "desc" }, { id: "asc" }] }),
    prisma.inhouseLobby.findMany({
      where: { status: INHOUSE_STATUS.COMPLETED, dotaMatchId: { not: null } },
      select: { dotaMatchId: true },
      orderBy: [{ completedAt: "desc" }, { id: "asc" }],
    }),
    prisma.gameStory.findMany({ select: { dotaMatchId: true, nextCheckAt: true } }),
  ]);
  const seen = new Map(stories.map((s) => [s.dotaMatchId, s.nextCheckAt]));
  const recorded = [...games, ...lobbies].map((g) => g.dotaMatchId!);
  const due = [
    ...recorded.filter((id) => !seen.has(id)),
    ...recorded.filter((id) => (seen.get(id)?.getTime() ?? Infinity) <= nowMs),
  ].slice(0, limit);

  let saved = 0;
  let stoppedOnFailure = false;
  for (const id of due) {
    if (!canStartOpenDotaFetch(options, options.minStartMs)) break;
    const report = { missing: false };
    const od = await fetchOpenDotaMatch(id, options, report);
    if (!od && !report.missing) {
      stoppedOnFailure = true;
      break;
    }
    if (!od) {
      // OpenDota has no such match, so asking again can't help.
      await prisma.gameStory.upsert({
        where: { dotaMatchId: id },
        create: { dotaMatchId: id, data: "{}" },
        update: { nextCheckAt: null },
      });
    } else if (String(od.match_id) === id && (await keepStory(id, od, nowMs))) {
      saved++;
    }
  }
  // The Records page reads stories through the public cache.
  if (saved) await stampResultChange(prisma);
  return { saved, stoppedOnFailure };
}

/** The stories of these games, by Dota match id. */
export async function loadGameStories(dotaMatchIds: (string | null)[]): Promise<Map<string, GameStory>> {
  const ids = dotaMatchIds.filter((id): id is string => !!id);
  if (!ids.length) return new Map();
  const rows = await prisma.gameStory.findMany({
    where: { dotaMatchId: { in: ids } },
    select: { dotaMatchId: true, data: true },
  });
  return new Map(rows.flatMap((row) => {
    const story = parseGameStory(row.data);
    return story ? [[row.dotaMatchId, story] as const] : [];
  }));
}
