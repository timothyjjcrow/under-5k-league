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

export function readChapters(raw: string | null, duration: number): (number | null)[] {
  try {
    const times = JSON.parse(raw ?? "[]");
    if (Array.isArray(times) && times.length <= 7 &&
      times.every(t => t === null || (Number.isInteger(t) && t >= 0 && t < duration))) return times;
  } catch { /* Ignore invalid or obsolete chapters. */ }
  return [];
}

export function replayHref(videoId: string | null, offset: number) {
  if (!isTwitchId(videoId) || !Number.isInteger(offset) || offset < 0) return null;
  const [h, m, s] = formatTimestamp(offset).split(":");
  return "https://www.twitch.tv/videos/" + videoId + "?t=" + h + "h" + m + "m" + s + "s";
}
