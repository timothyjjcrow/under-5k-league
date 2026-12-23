import { escapeDiscordText } from "./discord-escape";
import { LEAGUE_CONFIG } from "./league-config";
import { streamKindLabel, type MatchStream } from "./match-stream";

export const LIVE_BOARD_MODE = "liveBoardMode";
export const LIVE_BOARD_STATE = "liveBoardState";
export const OPEN_CASTS_STATE = "liveOpenCastsState";
export const LIVE_BOARD_MODES = ["individual", "grouped", "weekly", "both"] as const;

export function parseLiveBoardMode(mode: string | undefined | null) {
  return { grouped: mode === "grouped" || mode === "both", weekly: mode === "weekly" || mode === "both" };
}

export type BroadcastBoard = {
  webhookId: string;
  messageId: string | null;
  period: string;
  digest: string;
  // The board's bounded public contents, never Discord recipients or tokens.
  matches: string[];
  updatedAt: number;
};

export function readBroadcastBoard(raw: string | undefined | null): BroadcastBoard | null {
  if (!raw || raw.length > 4096) return null;
  try {
    const record = JSON.parse(raw);
    return record && /^\d+$/.test(record.webhookId) && typeof record.webhookId === "string" &&
      (record.messageId === null || (typeof record.messageId === "string" && /^\d+$/.test(record.messageId))) &&
      typeof record.period === "string" && typeof record.digest === "string" &&
      Array.isArray(record.matches) && record.matches.every((id: unknown) => typeof id === "string") &&
      Number.isSafeInteger(record.updatedAt) ? record : null;
  } catch { return null; }
}

/** Monday in the league's calendar. Keep an uninterrupted live board open
 * across midnight, even when the server runs in another time zone. */
export function boardPeriod(now: number, weekly: boolean) {
  const localDate = new Intl.DateTimeFormat("sv-SE", {
    timeZone: LEAGUE_CONFIG.timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(now);
  if (!weekly) return localDate;
  const date = new Date(localDate + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return date.toISOString().slice(0, 10);
}

export type BoardCopy = { content: string; matches: string[] };
function fit(title: string, rows: { id: string; line: string }[], footer: string): BoardCopy {
  const lines = [title];
  const matches = [];
  for (const { id, line } of rows) {
    if (lines.join("\n").length + line.length + footer.length > 1850) break;
    matches.push(id);
    lines.push(line);
  }
  if (rows.length > matches.length) lines.push("More series on TV ↓");
  lines.push(footer);
  return { content: lines.join("\n"), matches };
}

export function liveBoardCopy(streams: MatchStream[], site: string) {
  const groups = new Map<string, MatchStream[]>();
  for (const stream of streams) {
    const current = groups.get(stream.match.id);
    if (current) current.push(stream);
    else groups.set(stream.match.id, [stream]);
  }
  const league = escapeDiscordText(LEAGUE_CONFIG.name, 50);
  const rows = Array.from(groups, ([id, feeds]) => {
    const { match: m } = feeds[0];
    const pairing = escapeDiscordText(m.home, 32) + " vs " + escapeDiscordText(m.away, 32);
    const links = feeds.slice(0, 3).map(f =>
      "[" + escapeDiscordText(f.name || f.login, 28) + " · " + streamKindLabel(f.kind) + "](<" +
      site + "/watch?match=" + encodeURIComponent(id) + "&channel=" + encodeURIComponent(f.login) + ">)");
    if (feeds.length > links.length) links.push("+" + (feeds.length - links.length) + " more");
    const line = "**[" + pairing + "](<" + site + "/watch?match=" + encodeURIComponent(id) + ">)**" +
      " · Bo" + m.bestOf + " · ||" + m.homeScore + "–" + m.awayScore + "||\n" + links.join(" • ");
    return { id, line };
  });
  return fit(rows.length ? "🔴 **" + league + " TV · Live series**" : "**" + league + " TV · Coverage ended**",
    rows, "[League TV](<" + site + "/watch>) · [Replays and clips](<" + site + "/watch/archive>)");
}

export type OpenCast = {
  id: string; home: string; away: string; kickoff: number; interested: number; backup: boolean;
};

export function openCastsCopy(fixtures: OpenCast[], site: string) {
  const league = escapeDiscordText(LEAGUE_CONFIG.name, 50);
  const rows = fixtures.map(({ id, home, away, kickoff, interested, backup }) => ({
    id, line: "<t:" + Math.floor(kickoff / 1000) + ":f> · [" + escapeDiscordText(home, 28) +
      " vs " + escapeDiscordText(away, 28) + "](<" + site + "/watch/studio?match=" + encodeURIComponent(id) + ">)" +
      (interested ? " · " + interested + " interested" : "") + (backup ? " · Backup available" : ""),
  }));
  return fit(rows.length ? "**" + league + " · Volunteer to stream this week**\nPick a series to sign up as a caster, spectator or player."
    : "**" + league + " · No open casts in the next seven days**", rows, "[See the schedule](<" + site + "/watch#tv-schedule>)");
}
