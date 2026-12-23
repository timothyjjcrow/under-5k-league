import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { MATCH_STATUS, SEASON_STATUS } from "./constants";
import { newsPostError, weeklyNewsId } from "./news";
import { decodeGamePlayers, trustedGamePlayers } from "./player-stats";
import { prisma } from "./prisma";
import { isSerializationConflict, isUniqueViolation } from "./prisma-errors";
import { MATCH_LIST_ORDER } from "./schedule";
import { getActiveSeason } from "./season";
import { weeklyNewsKey } from "./settings";
import { splitLinks } from "./linkify";
import { weeklyNewsMatchReport } from "./weekly-news-match-report";
import { readWeeklyNewsReporting } from "./weekly-news-reporting";
import { resolveSiteUrl } from "./site-url";
import { NEWS_WEEK_MS, weeklyNewsWindows } from "./weekly-news-schedule";

const timing = {
  phase: true, week: true, bracketSlot: true, status: true, completedAt: true, forfeit: true, winnerTeamId: true,
} as const;

// Check receipts before touching box scores or Discord. This cheap path also
// covers the days between games while the worker is busy with other things.
export async function nextEdition(nowMs = Date.now()) {
  const season = await getActiveSeason();
  if (!season || season.status === SEASON_STATUS.SIGNUPS ||
      season.status === SEASON_STATUS.DRAFT) return null;
  const recent = await prisma.match.findMany({
    where: {
      seasonId: season.id, status: MATCH_STATUS.COMPLETED,
      completedAt: { gt: new Date(nowMs - NEWS_WEEK_MS), lte: new Date(nowMs) },
    },
    select: { week: true },
    distinct: ["week"],
  });
  if (!recent.length) return null;
  const receipts = await prisma.setting.findMany({
    where: { key: { in: recent.map(({ week }) => weeklyNewsKey(season.id, week)) } },
    select: { key: true },
  });
  const posted = new Set(receipts.map((row) => row.key));
  const weeks = recent.map(({ week }) => week)
    .filter((week) => !posted.has(weeklyNewsKey(season.id, week)));
  if (!weeks.length) return null;
  // Include every fixture of each candidate week, even an untimed fixture
  // or a make-up match scheduled long after the original match night.
  const matches = await prisma.match.findMany({
    where: { seasonId: season.id, week: { in: weeks } },
    select: timing,
  });
  const [edition] = weeklyNewsWindows({ ...season, matches }, nowMs);
  return edition && edition.publishAt <= nowMs ? { ...edition, seasonId: season.id } : null;
}

type Edition = NonNullable<Awaited<ReturnType<typeof nextEdition>>>;
const editionId = (e: Edition) => weeklyNewsId(e.seasonId, e.phase, e.week);
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

// A reporter can take a while. Rebuild the same official record when the
// finished copy comes back, so corrections between reading and writing win.
async function officialRecord(tx: Prisma.TransactionClient, edition: Edition, nowMs: number) {
  const { seasonId, phase, week, publishAt } = edition;
  const season = await tx.season.findUnique({
    where: { id: seasonId },
    select: {
      name: true, isActive: true, championTeamId: true, status: true, formatConfig: true,
      teams: { orderBy: { id: "asc" }, select: { id: true, name: true, withdrawn: true, groupKey: true } },
      matches: {
        orderBy: MATCH_LIST_ORDER,
        select: {
          ...timing, id: true, homeTeamId: true, awayTeamId: true, homeScore: true,
          awayScore: true, scheduledAt: true, bestOf: true,
          standins: { select: { teamId: true } },
          reschedules: { where: { status: "ACCEPTED" }, select: { id: true } },
        },
      },
    },
  });
  if (!season?.isActive || !weeklyNewsWindows(season, nowMs).some((ready) =>
    ready.week === week && ready.phase === phase && ready.publishAt === publishAt
  )) return null;
  const games = await tx.game.findMany({
    where: { match: { seasonId, phase, week } },
    select: {
      id: true, matchId: true, startTime: true, durationSecs: true, players: true,
      radiantScore: true, direScore: true,
      radiantTeamId: true, direTeamId: true, radiantWin: true, winnerTeamId: true,
    },
  });
  const users = new Set<string>();
  for (const game of games) {
    for (const line of trustedGamePlayers(decodeGamePlayers(game.players))) {
      if (line.userId) users.add(line.userId);
    }
  }
  const players = users.size ? await tx.user.findMany({
    where: { id: { in: [...users] } }, select: { id: true, name: true },
  }) : [];
  const gamesReport = weeklyNewsMatchReport({
    seasonName: season.name, teams: season.teams, matches: season.matches, games,
    status: season.status, championTeamId: season.championTeamId, formatConfig: season.formatConfig,
    playerNames: new Map(players.map((row) => [row.id, row.name])),
    phase, week, seasonId, now: new Date(nowMs),
  });
  const updates = await tx.newsPost.findMany({
    where: {
      authorId: { not: null },
      createdAt: { gte: new Date(publishAt - NEWS_WEEK_MS), lt: new Date(publishAt) },
    },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: 6,
    select: { title: true, body: true, createdAt: true },
  });
  // The league news feed is public. Keep outside links and mentions out of
  // this input. Only verified community or match links may run in the issue.
  const clean = (s: string) => s.replace(/https?:\/\/\S+|\S*@\S+/gi, "").slice(0, 1000);
  const announcements = updates.map((u) => ({
    date: u.createdAt.toISOString(), title: clean(u.title), text: clean(u.body),
  }));
  const revision = digest({ edition, gamesReport, announcements });
  return { edition: editionId(edition), revision, gamesReport, announcements };
}

async function discussion(edition: Edition, signal: AbortSignal) {
  const packet = await readWeeklyNewsReporting({
    from: new Date(edition.publishAt - NEWS_WEEK_MS),
    until: new Date(edition.publishAt), signal,
  });
  // A source reference binds the excerpt and its links, so an edited or
  // removed post can't silently support the original draft. No raw ID in copy.
  return {
    ...packet,
    conversations: packet.conversations.map(({ channel, messages }) => ({
      channel, messages: messages.map(({ id, replyTo, ...post }) => ({
        ...post,
        ref: digest([channel, id, post.text, post.links, post.replyContext]).slice(0, 20),
        reply: !!replyTo,
      })),
    })),
  };
}

export async function weeklyNewsReport(signal: AbortSignal, nowMs = Date.now()) {
  const edition = await nextEdition(nowMs);
  if (signal.aborted || !edition) return null;
  const discord = await discussion(edition, signal);
  if (signal.aborted) return null;
  const facts = await prisma.$transaction((tx) => officialRecord(tx, edition, nowMs), {
    isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
  });
  if (!facts || signal.aborted) return null;
  return {
    ...facts, origin: resolveSiteUrl(), cutoff: new Date(edition.publishAt).toISOString(), discord,
  };
}

type Article = { edition: string; revision: string; title: string; body: string; sources: string[] };
export function validArticle(value: unknown): value is Article {
  if (!value || typeof value !== "object") return false;
  const a = value as Partial<Article>;
  return typeof a.edition === "string" && typeof a.revision === "string" &&
    typeof a.title === "string" && typeof a.body === "string" &&
    Array.isArray(a.sources) && a.sources.length <= 35 &&
    a.sources.every((ref) => typeof ref === "string" && /^[a-f0-9]{20}$/.test(ref)) &&
    !newsPostError(a.title, a.body) && !/[\r\n]|https?:/i.test(a.title) &&
    !/[@<>\u202a-\u202e\u2066-\u2069]|\b\d{17,20}\b|\bspeaker \d+\b/i.test(a.title + " " + a.body) &&
    !a.sources.some((ref) => a.body!.includes(ref) || a.title!.includes(ref));
}

/** Only the current, fully settled edition can be written. The writer never
 * edits, pins or deletes anything, even if a signed request is replayed. */
export async function publishWeeklyNews(article: Article, signal: AbortSignal, nowMs = Date.now()) {
  if (signal.aborted || !validArticle(article)) return "invalid";
  const edition = await nextEdition(nowMs);
  if (!edition || article.edition !== editionId(edition)) return "stale";
  const references = article.sources.length ? (await discussion(edition, signal))
    .conversations.flatMap((c) => c.messages).filter((m) => article.sources.includes(m.ref)) : [];
  if (article.sources.some((ref) => !references.some((m) => m.ref === ref))) return "sources";
  const key = weeklyNewsKey(edition.seasonId, edition.week);
  if (signal.aborted) return "stale";
  try {
    return await prisma.$transaction(async (tx) => {
      const facts = await officialRecord(tx, edition, nowMs);
      if (!facts || facts.revision !== article.revision || signal.aborted) return "stale";
      const allowed = new Set([
        ...references.flatMap((m) => m.links),
        ...[...Object.values(facts.gamesReport.links),
          ...facts.gamesReport.results.map((m) => m.path),
          ...facts.gamesReport.upcoming.map((m) => m.path),
        ].map((path) => resolveSiteUrl() + path),
      ]);
      if (splitLinks(article.body).some((part) => part.type !== "text" && !allowed.has(part.value))) {
        return "links";
      }
      // Neither the source text nor the private references are persisted.
      await tx.setting.create({ data: { key, value: facts.edition } });
      await tx.newsPost.create({ data: {
        id: facts.edition, title: article.title.trim(), body: article.body.trim(),
      } });
      return "published";
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (isSerializationConflict(error)) return "stale";
    if (isUniqueViolation(error) && await prisma.setting.findUnique({ where: { key } })) return "stale";
    throw error;
  }
}
