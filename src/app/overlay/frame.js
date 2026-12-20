// @ts-check
// Draw around the entire capture. Three independently clipped rectangles
// keep the game pixels clear even when a card is sliding in or out.
/** @typedef {import("../../lib/stream-overlay").StreamOverlayPayload} FrameData */
/** @typedef {typeof import("./corner.js").createCorner} CornerView */

/**
 * @param {HTMLElement} root
 * @param {Parameters<CornerView>[1] & { host: string, league: string }} config
 * @param {ReturnType<typeof import("./overlay-client.js").overlayOptions>} options
 * @param {Pick<typeof import("./overlay-client.js"), "el" | "image" | "safeImageUrl" | "crest" | "initialsOf" | "matchStatus" | "oneDecimal">} draw
 * @param {CornerView} createCornerView
 * @param {typeof import("./scorebug.js").hudFittingControls} fittingControls
 */
export function createFrame(root, config, options, draw, createCornerView, fittingControls) {
  const { el, image, safeImageUrl, crest } = draw;
  const frame = el("section", "fr-frame");
  frame.hidden = true;
  frame.setAttribute("aria-label", "GGD2L game frame");
  for (const faction of ["Radiant", "Dire"]) {
    const rail = el("div", "fr-rail fr-" + faction.toLowerCase());
    rail.append(el("i", "fr-needle"), el("span", "fr-faction", faction), el("i", "fr-needle"));
    frame.appendChild(rail);
  }

  const desk = el("footer", "fr-desk");
  const badge = el("div", "fr-badge");
  if (safeImageUrl(config.emblem)) {
    const mark = image(config.emblem, "fr-seal");
    if (config.blend === "lighten") mark.classList.add("ov-emblem-lighten");
    badge.appendChild(mark);
  }
  const identity = el("div");
  identity.append(el("strong", "", config.league), el("span", "", config.host));
  badge.appendChild(identity);
  const board = el("div", "fr-board");
  const slot = el("div", "fr-cycle");
  desk.append(badge, board, slot);
  frame.appendChild(desk);
  root.appendChild(frame);
  const corner = createCornerView(slot, config, options, draw);
  /** @type {FrameData | null} */
  let data = null;
  let last = "";

  function paint() {
    if (!data) return;
    const { match } = data;
    const key = JSON.stringify([options.radiant, data.home, data.away, match]);
    if (key === last) return;
    last = key;
    board.replaceChildren();
    for (const faction of ["radiant", "dire"]) {
      const side = faction === "radiant" ? options.radiant : options.radiant === "away" ? "home" : "away";
      const team = data[side];
      const wins = side === "home" ? match.homeScore : match.awayScore;
      const flag = el("button", "fr-flag fr-" + faction);
      flag.setAttribute("type", "button");
      flag.dataset.side = side;
      flag.setAttribute("aria-label", `${faction}, ${team.name}, series score ${wins}. Swap sides`);
      flag.append(el("span", "fr-name", team.name), crest(team, "fr-crest"), el("b", "fr-wins", String(wins)));
      board.appendChild(flag);
      if (faction === "radiant") {
        const mid = el("div", "fr-mid");
        const games = match.homeScore + match.awayScore;
        const status = match.status === "COMPLETED" ? "Final" :
          match.status === "LIVE" || games > 0 ? `Game ${Math.min(games + 1, match.bestOf)}` : "Series";
        mid.append(el("span", "", match.round), el("strong", "", `${status} · Bo${match.bestOf}`));
        board.appendChild(mid);
      }
    }
  }

  const swap = () => {
    options.radiant = options.radiant === "home" ? "away" : "home";
    paint();
    if (data) corner.update(data);
  };
  board.addEventListener("click", (event) => {
    if (event.target instanceof Element && event.target.closest(".fr-flag")) swap();
  });
  window.addEventListener("keydown", (event) => {
    if (!event.repeat && !event.metaKey && !event.ctrlKey && !event.altKey && event.key.toLowerCase() === "s") swap();
  });
  // Never put a placeholder inside the capture on air, even when a caster
  // accidentally pastes the preview URL into an OBS Browser source.
  if (document.documentElement.classList.contains("ov-preview")) {
    const guide = el("aside", "fr-guide");
    const fit = fittingControls(el);
    guide.append(
      el("span", "", "OBS  /  1920 × 1080 canvas"),
      el("strong", "", "Game capture"),
      el("p", "", "1776 × 999   ·   X 72   ·   Y 0"),
      el("small", "", "Top-left alignment  /  No crop"),
      fit.select, fit.input, fit.feedback, fit.sample,
    );
    frame.appendChild(guide);
  }

  return {
    /** @param {FrameData} next */
    update(next) {
      data = next;
      frame.hidden = false;
      paint();
      corner.update(next);
    },
    visibility: corner.visibility,
  };
}
