// Keep the picture to glyphs in bundled Oswald. next/og can otherwise make
// outbound requests for each unsupported emoji or script in a display name.
// The original name stays intact on the profile and in Discord copy.
export function playerImageText(raw: string, fallback: string) {
  const plain = raw.slice(0, 256).normalize("NFKC")
    .replace(/[^ -~\u00b0-\u017f\u0400-\u045f\u2013-\u2014\u2018-\u201a\u201c-\u201e\u2026]/gu, " ")
    .replace(/\s+/g, " ").trim();
  return plain || fallback;
}
