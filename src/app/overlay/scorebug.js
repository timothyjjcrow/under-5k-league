// @ts-check

/** Decode a local bitmap for either fitting view. The object URL never
 * leaves the page and is revoked as soon as the image is decoded.
 * @param {File} file
 */
export async function readGameCapture(file) {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 16 * 1024 * 1024) {
    return "Choose a PNG, JPEG or WebP file up to 16 MB.";
  }
  // Local bitmap only. Check the signature as well as the browser's file
  // type before decoding, so a renamed SVG cannot enter the guide.
  const img = new Image();
  img.alt = "";
  try {
    const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    const header = String.fromCharCode(...bytes);
    const valid = file.type === "image/png" ? header.startsWith("\x89PNG\r\n\x1a\n")
      : file.type === "image/jpeg" ? header.startsWith("\xff\xd8\xff")
      : header.startsWith("RIFF") && header.endsWith("WEBP");
    if (!valid) throw new Error("Unexpected image format");
    img.src = URL.createObjectURL(file);
    await img.decode();
  } catch {
    return "Couldn’t read the image. Try a different PNG, JPEG or WebP.";
  } finally {
    if (img.src) URL.revokeObjectURL(img.src);
  }
  if (Math.abs(img.naturalWidth / img.naturalHeight - 16 / 9) > 0.002) {
    return "Choose a 16:9 screenshot of the full game capture, such as 1920 × 1080.";
  }
  return img;
}

// There is one Browser source per document. Keep the fitting controls across
// a side swap or a new result, which replaces both pennants and the guide.
/** @type {ReturnType<typeof hudFittingControls> | undefined} */
let hudFit;

/** @param {typeof import("./overlay-client.js").el} el */
export function hudFittingControls(el) {
  const sample = el("button", "ov-hud-sample");
  sample.setAttribute("type", "button");
  sample.setAttribute("aria-label", "Return to the fitting guide");
  sample.hidden = true;
  const select = el("button", "ov-hud-select", "Try your screenshot");
  select.setAttribute("type", "button");
  const input = document.createElement("input");
  input.className = "ov-hud-file";
  input.type = "file";
  input.accept = "image/png,image/jpeg,image/webp";
  input.hidden = true;
  const hint = "16:9 PNG, JPEG or WebP up to 16 MB. Stays on this device. Click the screenshot or press Esc to return.";
  const feedback = el("div", "ov-hud-feedback", hint);
  feedback.setAttribute("role", "status");

  function clear() {
    if (sample.hidden) return;
    sample.hidden = true;
    sample.replaceChildren();
    select.focus();
  }
  sample.addEventListener("click", clear);
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") clear();
  });
  select.addEventListener("click", () => input.click());
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    const img = await readGameCapture(file);
    if (typeof img === "string") {
      feedback.textContent = img;
      return;
    }
    feedback.textContent = hint;
    sample.replaceChildren(img);
    sample.hidden = false;
    sample.focus();
  });
  return { sample, select, input, feedback };
}

/**
 * A pair of pennants beside or beneath the native scoreboard. The clock,
 * portraits, net worth and kills are all supplied by the game capture.
 * Coordinates are pixels on the caster's 1920 × 1080 canvas.
 *
 * @param {import("../../lib/stream-overlay").StreamOverlayPayload} data
 * @param {{radiant: "home" | "away", gap: number, top: number, preview?: boolean}} placement
 * @param {{
 *   el: typeof import("./overlay-client.js").el,
 *   crest: (team: import("../../lib/stream-overlay").OverlayTeam, className: string) => HTMLElement
 * }} draw
 */
export function scorebug(data, { radiant, gap, top, preview }, { el, crest }) {
  const strip = el("section", "ov-hud");
  strip.setAttribute("aria-label", `Series score, best of ${data.match.bestOf}`);
  strip.style.top = `${top / 10}rem`;
  strip.style.gap = `${gap / 10}rem`;

  // One diamond per game needed to take the series. A Bo2 needs both.
  const needed = Math.floor(data.match.bestOf / 2) + 1;
  const dire = radiant === "home" ? "away" : "home";
  // Resolve both logo and score from the same side, even on a correction
  // after the caster swapped Radiant and Dire for a new game.
  for (const faction of ["Radiant", "Dire"]) {
    const side = faction === "Radiant" ? radiant : dire;
    const team = data[side];
    const wins = side === "home" ? data.match.homeScore : data.match.awayScore;
    const flag = el("button", `ov-hud-team ov-hud-${faction.toLowerCase()}`);
    flag.setAttribute("type", "button");
    flag.setAttribute("aria-label", `${faction}, ${team.name}, series score ${wins}. Swap sides`);
    flag.dataset.side = side;
    flag.dataset.action = "swap";
    flag.appendChild(crest(team, "ov-hud-crest"));
    const score = el("span", "ov-hud-score", String(wins));
    const pips = el("span", "ov-hud-pips");
    for (let i = 0; i < needed; i++) {
      pips.appendChild(el("span", i < wins ? "ov-hud-win" : ""));
    }
    score.appendChild(pips);
    flag.appendChild(score);
    strip.appendChild(flag);
  }
  if (!preview) return strip;

  // An alignment guide for the browser preview only. Keep a clear gap for
  // the real pennants so the caster can inspect either dock at actual size.
  const canvas = el("div", "ov-hud-preview");
  const ruler = el("div", "ov-hud-ruler");
  ruler.setAttribute("aria-hidden", "true");
  // Reserve both team slots, the taller buyback/respawn timer, the gold
  // lead underneath a kill count and the observer's fight recap control.
  function portraits() {
    for (let i = 0; i < 5; i++) {
      const slot = el("i", "ov-hud-slot");
      if (i === 2) slot.appendChild(el("span", "ov-hud-respawn", "17"));
      ruler.appendChild(slot);
    }
  }
  ruler.appendChild(el("i", "ov-hud-reserve", "◇"));
  portraits();
  const kills = el("span", "", "35");
  kills.appendChild(el("span", "ov-hud-lead", "▴ 4k"));
  ruler.append(kills, el("span", "ov-hud-clock", "36:29"), el("span", "", "37"));
  portraits();
  ruler.append(el("i", "ov-hud-reserve", "◇"), el("span", "ov-hud-recap", "Show fight recap"));

  const guide = el("div", "ov-hud-guide");
  const sides = el("div", "ov-hud-sides");
  sides.setAttribute("aria-live", "polite");
  const swap = el("button", "ov-hud-swap");
  swap.setAttribute("type", "button");
  swap.dataset.action = "swap";
  swap.append(el("span", "", "Swap sides"), el("kbd", "", "S"));
  /** @param {string} faction @param {string} name */
  function label(faction, name) {
    const item = el("div", "ov-hud-label", name);
    if (Array.from(name).length > 30) item.classList.add("ov-hud-long");
    item.prepend(el("strong", "", faction));
    return item;
  }
  sides.append(label("Radiant", data[radiant].name), swap, label("Dire", data[dire].name));
  hudFit ??= hudFittingControls(el);
  guide.append(
    el("h1", "", `${data.league} · Game HUD preview`),
    sides,
    el("p", "", "The HUD above is a guide. Only your team crests and series scores go on air."),
    el("p", "", "In OBS, open Interact and press S or click a crest to swap sides."),
    hudFit.select, hudFit.input, hudFit.feedback,
  );
  canvas.append(hudFit.sample, ruler, guide, strip);
  return canvas;
}
