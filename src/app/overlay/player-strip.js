// @ts-check

/**
 * A compact lower third for the game feed. The overlay owns the rotation.
 * @param {import("../../lib/stream-overlay").StreamOverlayPayload} data
 * @param {import("../../lib/stream-overlay").OverlayPlayer} player
 * @param {{
 *   el: (tag: string, className: string, text?: string) => HTMLElement,
 *   crest: (team: import("../../lib/stream-overlay").OverlayTeam, className: string) => HTMLElement,
 *   image: (src: string, className: string, onLoad: () => void) => HTMLImageElement,
 *   safeImageUrl: (url: string) => boolean,
 *   oneDecimal: (value: number) => string,
 *   initialsOf: (name: string) => string,
 * }} helpers
 */
export function playerStrip(data, player, { el, crest, image, safeImageUrl, oneDecimal, initialsOf }) {
  const team = data[player.side];
  const strip = el("article", "ov-strip");
  strip.dataset.side = player.side;
  strip.setAttribute("aria-label", `${player.name} · ${team.name}`);
  strip.style.setProperty("--hue", String(team.hue));

  const portrait = el("div", "ov-strip-portrait");
  const initials = el("span", "ov-strip-initials", initialsOf(player.name));
  portrait.append(initials);
  if (player.avatar && safeImageUrl(player.avatar)) {
    portrait.append(image(player.avatar, "ov-strip-avatar", () => initials.remove()));
  }

  const identity = el("div", "ov-strip-identity");
  const name = el("div", "ov-strip-name", player.name);
  if (Array.from(player.name).length > 14) name.classList.add("ov-strip-long");
  // Signup roles are preferences, never a claim about the current game.
  const title = player.standin ? "Standin" : player.captain ? "Captain" : "";
  const roles = player.roles.length === 5 ? "All positions" : player.roles.join(" / ");
  const detail = [title, roles].filter(Boolean).join(" · ");
  identity.append(
    el("div", "ov-strip-team", team.name),
    name,
    el("div", "ov-strip-role", detail || data.match.round),
  );

  // A season figure needs a complete box score. Until then, show the format.
  const stat = el("div", "ov-strip-stat");
  stat.append(
    el("div", "ov-strip-value", player.season ? oneDecimal(player.season.kda) : `Bo${data.match.bestOf}`),
    el("div", "ov-strip-label", player.season ? "Season KDA" : data.league),
  );
  strip.append(portrait, crest(team, "ov-strip-crest"), identity, stat);
  return strip;
}
