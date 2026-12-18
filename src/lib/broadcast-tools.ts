import { isTwitchId } from "./twitch";

export function twitchDuration(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const m = /^(?:(\d{1,3})h)?(?:(\d{1,2})m)?(?:(\d{1,2})s)?$/.exec(value);
  if (!m || Number(m[2]) > 59 || Number(m[3]) > 59) return null;
  const seconds = +(m[1] || 0) * 3600 + +(m[2] || 0) * 60 + +(m[3] || 0);
  return seconds || null;
}

export function formatTimestamp(seconds: number) {
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(v => String(v).padStart(2, "0")).join(":");
}

export function parseChapters(values: string[], duration: number) {
  const times: (number | null)[] = [];
  let last = -1;
  for (const raw of values) {
    if (!raw.trim()) { times.push(null); continue; }
    const m = /^(?:(\d{1,3}):)?(\d{1,2}):([0-5]\d)$/.exec(raw.trim());
    if (!m || (m[1] && +m[2] > 59)) return null;
    const seconds = +(m[1] || 0) * 3600 + +m[2] * 60 + +m[3];
    if (seconds <= last || seconds >= duration) return null;
    times.push(seconds);
    last = seconds;
  }
  return times;
}

export const MAX_GAMES = 7;
export const MAX_MOMENTS = 8;
type Chapters = { games: (number | null)[]; moments: number[] };

function ordered(times: unknown, max: number, gaps: boolean): boolean {
  let last = -1;
  return Array.isArray(times) && times.length <= max && times.every(t => {
    if (t === null) return gaps;
    if (!Number.isSafeInteger(t) || t <= last) return false;
    last = t;
    return true;
  });
}

// Existing recordings store only the optional game starts as an array.
// Keep that format for game-only edits. No free text enters public titles.
export function readChapters(raw: string | null): Chapters {
  try {
    const data = JSON.parse(raw ?? "[]");
    const { games, moments } = Array.isArray(data) ? { games: data, moments: [] } : data;
    if (ordered(games, MAX_GAMES, true) && ordered(moments, MAX_MOMENTS, false)) {
      return { games, moments };
    }
  } catch { /* Ignore malformed chapters. */ }
  return { games: [], moments: [] };
}

export function writeChapters({ games, moments }: Chapters) {
  if (moments.length) return JSON.stringify({ games, moments });
  return games.some(t => t !== null) ? JSON.stringify(games) : null;
}

// A live video may have no known duration, or a shorter duration from a
// previous archive sync. Only the server's clock sets the current offset.
export function markChapter(raw: string | null, marker: string, bestOf: number, seconds: number) {
  if (!Number.isSafeInteger(seconds) || seconds < 0) return null;
  const chapters = readChapters(raw);
  const { games, moments } = chapters;
  if (marker === "moment") {
    if (moments.length >= MAX_MOMENTS || seconds - (moments.at(-1) ?? -10) < 10) return null;
    moments.push(seconds);
  } else {
    if (!/^[1-7]$/.test(marker) || +marker > bestOf) return null;
    const index = +marker - 1;
    if (games.slice(index).some(t => t !== null) || games.some(t => t !== null && t >= seconds)) return null;
    while (games.length <= index) games.push(null);
    games[index] = seconds;
  }
  return writeChapters(chapters);
}

export function chapterLinks({ games, moments }: Chapters, videoId: string, duration: number) {
  return [...games.map((time, i) => ({ time, title: "Game " + (i + 1) })),
    ...moments.map((time, i) => ({ time, title: "Moment " + (i + 1) }))]
    .flatMap(({ time, title }) => {
      if (time === null || time >= duration) return [];
      const href = replayHref(videoId, time);
      return href ? [{ time, title, href }] : [];
    })
    .sort((a, b) => a.time - b.time);
}

export function replayHref(videoId: string | null, offset: number) {
  if (!isTwitchId(videoId) || !Number.isInteger(offset) || offset < 0) return null;
  const [h, m, s] = formatTimestamp(offset).split(":");
  return "https://www.twitch.tv/videos/" + videoId + "?t=" + h + "h" + m + "m" + s + "s";
}
