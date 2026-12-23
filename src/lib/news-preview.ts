import { splitLinks } from "./linkify";

/** Same text for the preview and the Discord webhook. */
export function newsCopy(title: string, body: string, link: string): string {
  // Pull the first GIF/image/video out of the body so it's never lost to the
  // 200-char snippet truncation, and append the *normalized* direct URL on its
  // own trailing line where Discord reliably auto-embeds it (a pasted Giphy/
  // Tenor page link is rewritten to its direct media URL — see normalizeMediaUrl).
  const tokens = splitLinks(body);
  const media = tokens.find((t) => t.type === "image" || t.type === "video");
  const prose = tokens
    .filter((t) => t !== media)
    .map((t) => t.value)
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  const snippet =
    prose.length > 200 ? `${prose.slice(0, 199).trimEnd()}…` : prose;
  const lines = [`📣 **${title}**`];
  if (snippet) lines.push(snippet);
  lines.push(`More: <${link}>`);
  if (media) lines.push(media.value);
  return lines.join("\n");
}
