// @ts-check

/** @typedef {import("../../lib/stream-overlay").StreamOverlayPayload} CornerData */
/** @typedef {import("../../lib/stream-overlay").OverlayPlayer} CornerPlayer */
/** @typedef {import("../../lib/stream-overlay").OverlayGame} CornerGame */
/** @typedef {import("../../lib/stream-overlay").OverlaySide} CornerSide */
/** @typedef {ReturnType<typeof import("./overlay-client.js").overlayOptions>} CornerOptions */
/**
 * @typedef {{key: string} & (
 *   {kind: "score"} |
 *   {kind: "team", side: CornerSide} |
 *   {kind: "player", player: CornerPlayer} |
 *   {kind: "mvp", game: number, player: CornerGame["players"][number]} |
 *   {kind: "winner", game: CornerGame} |
 *   {kind: "hero", hero: import("../../lib/stream-overlay").OverlayHero} |
 *   {kind: "fact", label: string, title: string, detail: string, radiantShare?: number}
 * )} CornerCard
 */

/**
 * Keep the two lineups in balance, even with a standin or a short roster.
 * In the mixed feed, alternate a player with a different piece of context.
 * @param {CornerData} data
 * @param {Pick<CornerOptions, "widget" | "feed" | "side" | "radiant" | "notes">} options
 * @returns {CornerCard[]}
 */
export function cornerQueue(data, options) {
  /** @type {CornerSide[]} */
  const sides = options.side !== "both" ? [options.side]
    : options.radiant === "home" ? ["home", "away"] : ["away", "home"];
  const lineups = sides.map((side) => data.players.filter((p) => p.side === side));
  /** @type {CornerCard[]} */
  const players = [];
  const longest = Math.max(...lineups.map((lineup) => lineup.length));
  for (let i = 0; i < longest; i++) {
    for (const lineup of lineups) {
      const player = lineup[i];
      if (player) players.push({ key: `player-${player.id}`, kind: "player", player });
    }
  }
  /** @type {CornerCard[]} */
  const teams = [];
  for (const side of sides) teams.push({ key: side, kind: "team", side });
  // The frame already has a permanent scoreboard.
  /** @type {CornerCard[]} */
  const score = options.widget === "frame" ? [] : [{ kind: "score", key: "score" }];
  if (options.feed === "players") return players.length ? players : teams;
  const game = data.latestGame;
  if (game) teams.push({ key: "winner", kind: "winner", game });
  if (options.notes) {
    for (const note of data.notes) {
      // Long meeting summaries belong in the full-width ticker.
      if (Array.from(note).length > 52) continue;
      teams.push({ key: `note-${note}`, kind: "fact", label: data.match.round, title: note, detail: "" });
    }
  }
  if (options.feed === "teams") return score.concat(teams);

  const facts = data.facts;
  /** @type {CornerCard[]} */
  const league = [];
  if (facts?.topHero?.games) {
    league.push({ kind: "hero", key: "hero", hero: facts.topHero });
  }
  if (facts?.games) {
    const { games, radiantWins, kills, mostKills, uniqueHeroes } = facts;
    league.push({
      key: "sides", kind: "fact", label: "Season wins by side",
      title: `Radiant ${radiantWins}  •  Dire ${games - radiantWins}`,
      detail: `${Math.round(100 * radiantWins / games)}% Radiant win rate`,
      radiantShare: 100 * radiantWins / games,
    });
    league.push({
      key: "kills", kind: "fact", label: "Season average",
      title: `${(kills / games).toFixed(1)} kills per game`,
      detail: `Most in one game  ·  ${mostKills}`,
    });
    if (uniqueHeroes) {
      league.push({
        key: "heroes", kind: "fact", label: "Season draft",
        title: `${uniqueHeroes} heroes picked`,
        detail: `${games} recorded ${games === 1 ? "game" : "games"}`,
      });
    }
  }
  league.push({
    key: "season", kind: "fact", label: data.league, title: data.seasonName,
    detail: facts ? `${facts.teams} active ${facts.teams === 1 ? "team" : "teams"}  ·  ${facts.completedSeries} series complete` : data.match.round,
  });
  if (options.feed === "league") return league;
  const context = [teams[0], ...league.slice(0, 1), ...teams.slice(1), ...league.slice(1)];
  const mvp = game?.players.find((line) => line.mvp && sides.includes(line.side));
  if (game && mvp) context.unshift({ key: "mvp", kind: "mvp", game: game.game, player: mvp });
  const cards = [...score];
  for (let i = 0; i < Math.max(context.length, players.length); i++) {
    if (players[i]) cards.push(players[i]);
    if (context[i]) cards.push(context[i]);
  }
  return cards;
}

/**
 * @param {HTMLElement} root
 * @param {{ emblem: string, blend: string }} brand
 * @param {CornerOptions} options
 * @param {Pick<typeof import("./overlay-client.js"), "el" | "image" | "crest" | "safeImageUrl" | "initialsOf" | "oneDecimal" | "matchStatus">} draw
 */
export function createCorner(root, brand, options, draw) {
  const { el, image, crest, safeImageUrl, initialsOf, oneDecimal, matchStatus } = draw;
  const frame = el("article", "ov-corner");
  frame.setAttribute("aria-label", "Broadcast highlights");
  root.appendChild(frame);

  /** @type {CornerCard[]} */
  let queue = [];
  /** @type {CornerData | null} */
  let payload = null;
  let index = 0;
  let radiant = options.radiant;
  let held = false;
  let visible = true;
  const rest = options.widget === "corner" ? options.rest : 0;
  let resting = false;
  /** @type {number | undefined} */
  let rotation;
  /** @type {number | undefined} */
  let countdown;

  /** @param {CornerData} data */
  function scoreboard(data) {
    const area = el("div", "co-score");
    const { match } = data;
    const dire = radiant === "home" ? "away" : "home";
    /** @param {CornerSide} side */
    function team(side) {
      const squad = data[side];
      const cap = el("div", "co-squad");
      cap.dataset.side = side;
      cap.append(crest(squad, "co-crest"), el("span", "co-name", squad.name));
      return cap;
    }
    const center = el("div", "co-center");
    const score = el("strong", "co-tally");
    const status = el("span", "co-status");
    center.append(score, status);
    const tick = () => {
      const now = matchStatus(match, Date.now());
      const left = radiant === "home" ? match.homeScore : match.awayScore;
      const right = radiant === "home" ? match.awayScore : match.homeScore;
      score.textContent = now.started ? `${left} – ${right}` : "VS";
      status.textContent = now.text;
      // A scheduled time with a zone needs the full width of the clock.
      area.classList.toggle("co-scheduled", !now.started && now.text === match.kickoffText);
      if (now.started) window.clearInterval(countdown);
    };
    if (match.kickoffMs !== null) countdown = window.setInterval(tick, 1000);
    tick();
    area.append(team(radiant), center, team(dire));
    return area;
  }

  /** @param {string | null} src @param {string} fallback @param {string} className */
  function painting(src, fallback, className) {
    const box = el("div", "co-art", fallback);
    if (src && safeImageUrl(src)) {
      box.append(image(src, className, () => box.classList.add("co-loaded")));
    }
    return box;
  }

  /** @param {CornerData} data @param {Exclude<CornerCard, {kind: "score"}>} card */
  function feature(data, card) {
    const area = el("div", "co-feature");
    const copy = el("div", "co-copy");
    /** @param {string} label @param {string} text @param {string} detail */
    function lines(label, text, detail) {
      const title = el("strong", "co-title", text);
      const length = Array.from(text).length;
      if (length > 18) title.classList.add("co-long");
      if (length > 27) title.classList.add("co-extra-long");
      copy.append(el("div", "co-label", label), title);
      if (detail) {
        const caption = el("div", "co-detail", detail);
        if (detail.length > 35) caption.classList.add("co-compact");
        copy.appendChild(caption);
      }
    }

    if (card.kind === "mvp") {
      const p = card.player;
      const art = painting(p.hero?.portrait ?? null, initialsOf(p.name), "co-picture");
      art.appendChild(crest(data[p.side], "co-badge"));
      area.append(art);
      const line = `${p.kills} / ${p.deaths} / ${p.assists}`;
      lines(`Game ${card.game} MVP`, p.name, `${p.hero?.name || "K / D / A"}  ·  ${line}`);
    } else if (card.kind === "player") {
      const p = card.player;
      const team = data[p.side];
      const pick = p.heroes.find((hero) => hero.games > 0 && hero.wins <= hero.games);
      const portrait = painting(pick ? pick.portrait : p.avatar, initialsOf(p.name), "co-picture");
      portrait.appendChild(crest(team, "co-badge"));
      area.style.setProperty("--hue", String(team.hue));
      area.append(portrait);
      let detail;
      if (pick) {
        const source = p.heroesFrom === "pubs" ? "Pubs" : "Season";
        detail = `${source}  ·  ${pick.name}  ·  ${pick.wins}W ${pick.games - pick.wins}L`;
      } else if (p.season) {
        detail = `${oneDecimal(p.season.kda)} season KDA  ·  ${p.season.wins}W ${p.season.losses}L`;
      } else {
        const role = p.standin ? "Standin" : p.captain ? "Captain" : "";
        detail = [role, p.roles.length === 5 ? "All positions" : p.roles.join(" / ")]
          .filter(Boolean).join("  ·  ") || data.match.round;
      }
      lines(team.name, p.name, detail);
    } else if (card.kind === "team" || card.kind === "winner") {
      const team = data[card.kind === "team" ? card.side : card.game.winner];
      const art = el("div", "co-art");
      art.append(crest(team, "co-crest"));
      area.style.setProperty("--hue", String(team.hue));
      area.append(art);
      if (card.kind === "winner") {
        const { game, homeKills, awayKills, winner, duration } = card.game;
        const kills = winner === "home" ? `${homeKills} – ${awayKills}` : `${awayKills} – ${homeKills}`;
        const time = duration ? `  ·  ${Math.floor(duration / 60)}:${String(duration % 60).padStart(2, "0")}` : "";
        lines(`Game ${game} winner`, team.name, `Kills  ${kills}${time}`);
      } else {
        lines(team.standing || data.match.round, team.name, team.record || `Best of ${data.match.bestOf}`);
        const form = el("div", "co-form");
        for (const result of team.form) {
          form.append(el("span", `co-result co-${result}`, result));
        }
        copy.append(form);
      }
    } else if (card.kind === "hero") {
      const hero = card.hero;
      area.append(painting(hero.portrait, initialsOf(hero.name), "co-picture"));
      lines("Most picked this season", hero.name,
        `${hero.games} ${hero.games === 1 ? "pick" : "picks"}  ·  ${hero.wins}W ${hero.games - hero.wins}L  ·  ${Math.round(hero.wins * 100 / hero.games)}% win rate`);
    } else {
      if (card.radiantShare !== undefined) {
        const chart = el("div", "co-art co-share");
        const dial = el("span", "co-dial", `${Math.round(card.radiantShare)}%`);
        dial.style.setProperty("--radiant-share", `${card.radiantShare}%`);
        chart.append(dial);
        area.append(chart);
      } else {
        const mark = brand.blend === "lighten" ? "co-emblem ov-emblem-lighten" : "co-emblem";
        area.append(painting(brand.emblem, initialsOf(data.league), mark));
      }
      if (!card.detail) copy.classList.add("co-note");
      lines(card.label, card.title, card.detail);
    }
    area.append(copy);
    return area;
  }

  function schedule() {
    window.clearTimeout(rotation);
    if (!visible || held || !queue.length || (!rest && queue.length === 1)) return;
    rotation = window.setTimeout(() => {
      if (!rest) return step(1);
      resting = true;
      frame.classList.add("ov-rest");
      window.clearInterval(countdown);
      rotation = window.setTimeout(() => step(1), rest * 1000);
    }, options.seconds * 1000);
  }

  function paint() {
    window.clearInterval(countdown);
    if (!visible || !payload) return;
    resting = false;
    frame.classList.remove("ov-rest");
    const card = queue[index];
    frame.dataset.kind = card.kind;
    const panel = card.kind === "score" ? scoreboard(payload) : feature(payload, card);
    frame.replaceChildren(panel);
    schedule();
  }

  /** @param {number} direction */
  function step(direction) {
    if (!visible || !queue.length) return;
    index = (index + direction + queue.length) % queue.length;
    paint();
  }

  /** @param {CornerData} data */
  function update(data) {
    const changedSides = radiant !== options.radiant;
    if (!changedSides && payload && JSON.stringify(payload) === JSON.stringify(data)) return;
    radiant = options.radiant;
    payload = data;
    const previous = queue[index]?.key;
    queue = cornerQueue(data, options);
    // Keep the same card on a refresh, but the same slot on a swap so
    // a player on the left changes to their counterpart immediately.
    const same = changedSides ? -1 : queue.findIndex((card) => card.key === previous);
    index = same >= 0 ? same : Math.min(index, queue.length - 1);
    if (!resting) paint();
  }

  frame.addEventListener("click", () => step(1));
  window.addEventListener("keydown", (event) => {
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || !visible) return;
    if (event.key === "ArrowRight") step(1);
    if (event.key === "ArrowLeft") step(-1);
    if (event.key === " ") {
      event.preventDefault();
      held = !held;
      frame.classList.toggle("ov-held", held);
      if (resting) paint();
      else schedule();
    }
    if (event.key.toLowerCase() === "s" && options.widget === "corner") {
      options.radiant = options.radiant === "home" ? "away" : "home";
      if (payload) update(payload);
    }
  });

  return {
    update,
    /** @param {boolean} shown */
    visibility(shown) {
      if (visible === shown) return;
      visible = shown;
      if (visible) paint();
      else {
        window.clearTimeout(rotation);
        window.clearInterval(countdown);
      }
    },
  };
}
