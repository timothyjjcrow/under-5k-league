import { createHash } from "node:crypto";
import { verifiedCastStreams } from "./cast-live";
import { canPlanCast } from "./cast-planning";
import { getLivePingRoleId, getLiveWebhookUrl, patchWebhookMessage, postLiveStreamMessage, webhookIdOf } from "./discord";
import { discordMutationsAllowed } from "./discord-mutation-policy";
import {
  boardPeriod, LIVE_BOARD_MODE, LIVE_BOARD_STATE, liveBoardCopy, OPEN_CASTS_STATE,
  openCastsCopy, parseLiveBoardMode, readBroadcastBoard, type BoardCopy, type BroadcastBoard,
} from "./live-stream-board-layout";
import { streamWindowSelect } from "./match-stream";
import { prisma } from "./prisma";
import { claimThrottle, getSetting, setSetting } from "./settings";
import { resolveSiteUrl } from "./site-url";
import { twitchConfigured } from "./twitch";

export async function liveBoardMode() {
  return parseLiveBoardMode(await getSetting(LIVE_BOARD_MODE));
}

export async function onLiveBoard(matchId: string) {
  const state = readBroadcastBoard(await getSetting(LIVE_BOARD_STATE));
  return !!state?.messageId && state.matches.includes(matchId) &&
    state.webhookId === webhookIdOf(await getLiveWebhookUrl());
}

async function volunteerList(now: number, site: string) {
  const matches = await prisma.match.findMany({
    where: {
      season: { isActive: true }, status: "SCHEDULED", forfeit: false,
      scheduledAt: { gt: new Date(now), lte: new Date(now + 7 * 86_400_000) },
      castPlans: { none: { backup: false } },
    },
    orderBy: [{ scheduledAt: "asc" }, { id: "asc" }], take: 32,
    select: {
      ...streamWindowSelect, homeTeam: { select: { name: true } }, awayTeam: { select: { name: true } },
      _count: { select: { castInterests: true, castPlans: true } },
    },
  });
  const active = new Set((await verifiedCastStreams(now)).map(s => s.match.id));
  return openCastsCopy(matches.flatMap(m => m.scheduledAt && !active.has(m.id) && canPlanCast(m, now) ? [{
    id: m.id, home: m.homeTeam.name, away: m.awayTeam.name, kickoff: m.scheduledAt.getTime(),
    interested: m._count.castInterests, backup: !!m._count.castPlans,
  }] : []), site);
}

/** Store just two board records per league. Claim only changes, including
 * closes, before writing to Discord. A lost POST response is ambiguous.
 * Reserve the period first so the next worker cannot ping a second time. */
async function publish(
  key: string, url: string, webhookId: string, now: number, previous: BroadcastBoard | null,
  period: string, copy: BoardCopy, weekly: boolean,
) {
  const digest = createHash("sha256").update(copy.content).digest("hex");
  const active = copy.matches.length > 0;
  if (!active && !previous?.matches.length) return;
  // A week rolling over retires the old volunteer list first. It is
  // explicitly dated so old eligibility can never masquerade as current.
  const keep = previous && (previous.period === period || !active || (!weekly && !!previous.matches.length));
  if (keep && (!previous.messageId || previous.digest === digest)) return;
  if (!await claimThrottle(key + "WriteAt", 30, now)) return;
  const latest = readBroadcastBoard(await getSetting(key));
  if (latest && latest.webhookId === webhookId && JSON.stringify(latest) !== JSON.stringify(previous)) return;
  const mode = await liveBoardMode();
  if ((active && !(weekly ? mode.weekly : mode.grouped)) || url !== await getLiveWebhookUrl()) return;

  const state: BroadcastBoard = { webhookId, messageId: null, period, digest, matches: copy.matches, updatedAt: now };
  if (keep && previous.messageId) {
    const result = await patchWebhookMessage(url, previous.messageId, { content: copy.content });
    if (result === "failed") return;
    state.period = previous.period;
    state.messageId = result === "gone" ? null : previous.messageId;
    if (!state.messageId) state.matches = [];
  } else {
    if (weekly && previous?.messageId && previous.matches.length) {
      const done = await patchWebhookMessage(url, previous.messageId, {
        content: "This volunteer list has moved. [Find open casts](<" + resolveSiteUrl() + "/watch#tv-schedule>)",
      });
      if (done === "failed") return;
    }
    await setSetting(key, JSON.stringify({ ...state, matches: [] }));
    const role = weekly ? null : await getLivePingRoleId();
    const ping = role && /^\d{5,25}$/.test(role) && await claimThrottle("liveBoardPingAt", 6 * 3600, now) ? role : null;
    const sent = await postLiveStreamMessage(url, copy.content + (ping ? "\n<@&" + ping + ">" : ""), ping);
    if (!sent) return;
    state.messageId = sent.id;
  }
  await setSetting(key, JSON.stringify(state));
}

/** One small settings read when disabled. Match updates ride the existing
 * minute pass. Open casts refresh at most twice an hour, without a new cron. */
export async function syncLiveBoards(now = Date.now(), deadline?: number) {
  const room = () => deadline === undefined || deadline - Date.now() >= 6_000;
  if (!room() || !discordMutationsAllowed()) return;
  const rows = await prisma.setting.findMany({
    where: { key: { in: [LIVE_BOARD_MODE, LIVE_BOARD_STATE, OPEN_CASTS_STATE] } }, select: { key: true, value: true },
  });
  const settings = new Map(rows.map(row => [row.key, row.value]));
  const { grouped, weekly } = parseLiveBoardMode(settings.get(LIVE_BOARD_MODE));
  const board = readBroadcastBoard(settings.get(LIVE_BOARD_STATE));
  const open = readBroadcastBoard(settings.get(OPEN_CASTS_STATE));
  if (!grouped && !weekly && !board?.matches.length && !open?.matches.length) return;
  const site = resolveSiteUrl();
  if (!site.startsWith("https://")) return;
  const url = await getLiveWebhookUrl();
  const webhookId = webhookIdOf(url);
  if (!url || !webhookId) return;
  const current = board?.webhookId === webhookId ? board : null;
  const list = open?.webhookId === webhookId ? open : null;
  if (grouped || current?.matches.length) {
    const copy = liveBoardCopy(grouped ? await verifiedCastStreams(now) : [], site);
    if (room()) await publish(LIVE_BOARD_STATE, url, webhookId, now, current, boardPeriod(now, false), copy, false);
  }
  if (!room() || (!weekly && !list?.matches.length)) return;
  if (weekly && !await claimThrottle("liveOpenCastsCheckAt", 1800, now)) return;
  const copy = weekly && twitchConfigured() ? await volunteerList(now, site) : openCastsCopy([], site);
  if (room()) await publish(OPEN_CASTS_STATE, url, webhookId, now, list, boardPeriod(now, true), copy, true);
}
