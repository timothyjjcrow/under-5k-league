/** Canonical Twitch clip ids are the only user-supplied part of the API path.
 * A pasted link is never fetched, stored or rendered. Drop tracking parameters. */
const slug = /^[A-Za-z0-9_-]{1,160}$/;
export function twitchClipId(raw: string): string | null {
  if (!raw || raw.length > 2048) return null;
  const input = raw.trim();
  if (!/^https:\/\//i.test(input) || /[\\\s]/.test(input)) return null;
  try {
    const url = new URL(input);
    if (url.username || url.password || url.port || url.protocol !== "https:") return null;
    const match = url.hostname === "clips.twitch.tv"
      ? /^\/([^/]+)\/?$/.exec(url.pathname)
      : ["www.twitch.tv", "m.twitch.tv", "twitch.tv"].includes(url.hostname)
        ? /^\/[A-Za-z0-9_]{1,25}\/clip\/([^/]+)\/?$/.exec(url.pathname)
        : null;
    const id = match?.[1];
    return id && id !== "embed" && slug.test(id) ? id : null;
  } catch { return null; }
}

export function clipLink(clipId: string): string {
  return "https://clips.twitch.tv/" + encodeURIComponent(clipId);
}

export function clipEmbed(clipId: string, host: string): string {
  return "https://clips.twitch.tv/embed?" + new URLSearchParams({
    clip: clipId, parent: host, autoplay: "true",
  });
}

export function formatGameClock(seconds: number): string {
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}
