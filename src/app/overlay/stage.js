// @ts-check
// One backdrop and one clock survive each cut. Only the changing graphics
// are rebuilt, so a scene change never flashes a blank frame on the air.

/** @typedef {import("../../lib/stream-overlay").StreamOverlayPayload} StageData */
/** @typedef {import("../../lib/stream-overlay").OverlayPlayer} StagePlayer */
/** @typedef {"home" | "away"} StageSide */
/** @typedef {"kda" | "kills" | "assists" | "impact"} LeaderMetric */

/** Keep the operator's usual first four stops in order. Older responses can
 * have no facts or box score. A comparison needs stats on both sides.
 * @param {Pick<StageData, "players" | "facts" | "latestGame">} data @param {boolean} recapFirst */
export function stageScenes(data, recapFirst) {
  const names = ["Matchup"];
  if (data.players.length) names.push("Lineups", "Spotlight");
  if (data.facts) names.push("League stats");
  if (data.players.some((player) => player.heroes.length)) names.push("Heroes");
  if (["home", "away"].every((side) => data.players.some((p) => p.side === side && p.season?.games))) {
    names.push("Leaders");
  }
  if (data.latestGame) {
    if (recapFirst) names.unshift("Game recap");
    else names.push("Game recap");
  }
  return names;
}

/** Compare this lineup's players using the season rates already on the
 * public cards. Keep ties visible and show the player with the larger sample.
 * @param {StagePlayer[]} players @param {StageSide} side @param {LeaderMetric} metric */
export function lineupLeader(players, side, metric) {
  const entries = players.flatMap((player) =>
    player.side === side && player.season?.games
      ? [{ player, value: player.season[metric], games: player.season.games }]
      : []);
  entries.sort((a, b) => b.value - a.value || b.games - a.games);
  const first = entries[0];
  if (!first) return null;
  return { ...first, tied: entries.filter((entry) => entry.value === first.value).length };
}

/** A pair per visit, alternating teams even if only one roster is full.
 * @param {StageData} data @param {StageSide} first @param {number} index */
export function spotlightPair(data, first, index) {
  /** @type {StageSide[]} */
  const sides = [first, first === "home" ? "away" : "home"];
  return sides.flatMap((side) => {
    const players = data.players.filter((p) => p.side === side);
    return players.length ? [players[index % players.length]] : [];
  });
}

/** @param {StageData} data */
export function leagueNotes(data) {
  const lines = [...data.notes];
  const facts = data.facts;
  if (facts?.games) {
    const { topHero, kills, mostKills, games, uniqueHeroes, radiantWins } = facts;
    if (topHero) {
      lines.push(`${topHero.name} leads the league with ${topHero.games} ${topHero.games === 1 ? "pick" : "picks"} this season`);
    }
    if (mostKills) lines.push(`The bloodiest game this season reached ${mostKills} kills`);
    if (uniqueHeroes) lines.push(`${uniqueHeroes} different heroes have been picked this season`);
    lines.push(`Radiant has won ${radiantWins} of ${games} recorded games this season`);
    lines.push(`Teams average ${(kills / games).toFixed(1)} combined kills per game`);
  }
  return lines;
}

/**
 * @param {HTMLElement} root
 * @param {{ matchId: string, emblem: string, blend: string, host: string, league: string }} brand
 * @param {ReturnType<typeof import("./overlay-client.js").overlayOptions>} options
 * @param {Pick<typeof import("./overlay-client.js"), "el" | "image" | "safeImageUrl" | "crest" | "initialsOf" | "countdownText" | "matchStatus" | "oneDecimal">} draw
 */
export function createStage(root, brand, options, draw) {
  const { el, image, safeImageUrl, crest, initialsOf, countdownText, matchStatus, oneDecimal } = draw;
  const isBreak = options.widget === "break";
  const beginning = options.widget === "starting";
  const recapFirst = options.widget === "recap";
  const standalone = brand.matchId === "league";
  let headline = beginning ? "Starting soon" : isBreak ? "Be right back"
    : recapFirst ? "Between games" : "Thanks for watching";
  const stage = el("section", "st-stage");
  stage.hidden = !standalone;
  stage.setAttribute("aria-label", headline);
  const sparks = el("div", "st-sparks");
  for (let i = 0; i < 32; i++) {
    const fleck = el("i");
    fleck.style.left = `${(i * 37) % 100}%`;
    fleck.style.animationDelay = `-${(i * 13) % 17}s`;
    fleck.style.animationDuration = `${8 + (i * 7) % 12}s`;
    sparks.appendChild(fleck);
  }
  const mast = el("header", "st-mast");
  const brandLine = el("div", "st-brand");
  if (safeImageUrl(brand.emblem)) {
    const seal = image(brand.emblem, "st-seal");
    if (brand.blend === "lighten") seal.classList.add("ov-emblem-lighten");
    brandLine.appendChild(seal);
  }
  const identity = el("div");
  const season = el("div", "st-label");
  identity.append(el("strong", "", brand.league), season);
  brandLine.appendChild(identity);
  const reminder = el("div", "st-reminder");
  const compactTime = el("span", "st-small-clock");
  const reminderText = el("span", "", headline);
  reminder.append(reminderText, compactTime);
  const fixture = el("div", "st-fixture");
  mast.append(brandLine, reminder, fixture);
  const surface = el("div", "st-surface");
  const nav = el("nav", "st-nav");
  nav.setAttribute("aria-label", "Broadcast scenes");
  const crawl = el("div", "st-crawl");
  const foot = el("footer", "st-foot");
  foot.append(crawl, el("div", "st-domain", brand.host));
  stage.append(el("div", "st-valley"), sparks, mast, surface, nav, foot);
  root.appendChild(stage);

  /** @type {StageData | null} */
  let payload = null;
  let radiant = options.radiant;
  let scene = 0;
  let pair = 0;
  let note = 0;
  let held = false;
  let visible = true;
  let cutAt = 0;
  let returnAt = Date.now() + options.minutes * 60000;
  /** @type {string[]} */
  let lines = [];
  /** @type {string[]} */
  let scenes = [];
  /** @type {HTMLElement | null} */
  let clock = null;

  // General Twitch scenes work between seasons as well as on match nights.
  // They carry no invented match or kickoff and make no API requests.
  if (standalone) {
    stage.classList.add("st-station");
    stage.dataset.scene = "Matchup";
    season.textContent = "Good Game Dota 2 League";
    const title = el("div", "st-title");
    clock = el("div", "st-clock");
    clock.setAttribute("role", "timer");
    title.append(el("h1", "st-foil", headline), clock);
    surface.appendChild(title);
    lines = [
      "Players sign up solo. Captains build their teams in a live auction.",
      "Standins fill open seats when a team is short on match night.",
      "Join an inhouse for a pick-up game with the league community.",
      "Follow the standings, player stats and playoff race on the league site.",
    ];
    ticker();
    paintTime();
  }

  /** @param {StagePlayer} player */
  function avatar(player) {
    const face = el("div", "st-avatar", initialsOf(player.name));
    if (player.avatar && safeImageUrl(player.avatar)) {
      face.appendChild(image(player.avatar, "ov-avatar-img"));
    }
    return face;
  }

  /** @param {StagePlayer} player */
  function positions(player) {
    const role = player.roles.length === 5 ? "All positions" : player.roles.join(" / ");
    const badge = player.standin ? "Standin" : player.captain ? "Captain" : "";
    return [badge, role].filter(Boolean).join(" · ");
  }

  /** @param {StageData} data @param {StageSide} side */
  function banner(data, side) {
    const team = data[side];
    const pennant = el("div", "st-standard");
    pennant.dataset.side = side;
    const cloth = el("div", "st-cloth");
    const mark = crest(team, "st-crest");
    cloth.append(el("div", "st-weave"), mark);
    pennant.append(cloth, el("div", "st-faction", side === radiant ? "Radiant" : "Dire"));
    return pennant;
  }

  /** @param {StageData} data @param {StageSide} side */
  function teamName(data, side) {
    const team = data[side];
    const name = el("div", "st-team-name", team.name);
    if (Array.from(team.name).length > 21) name.classList.add("st-long");
    if (Array.from(team.name).length > 36) name.classList.add("st-longer");
    return name;
  }

  /** @param {StageData} data @param {StageSide} side */
  function record(data, side) {
    const team = data[side];
    const info = el("div", "st-record");
    const meta = [team.record, team.standing].filter(Boolean).join("  ·  ");
    if (meta) info.appendChild(el("span", "", meta));
    for (const result of team.form) {
      info.appendChild(el("b", `st-form st-form-${result.toLowerCase()}`, result));
    }
    const teamInfo = el("div", "st-team");
    teamInfo.append(teamName(data, side), info);
    return teamInfo;
  }

  /** @param {StageData} data @param {StageSide} dire */
  function matchup(data, dire) {
    const { match } = data;
    const panel = el("div", "st-matchup");
    const title = el("div", "st-title");
    title.appendChild(el("h1", "st-foil", headline));
    clock = el("div", "st-clock");
    clock.setAttribute("role", "timer");
    title.appendChild(clock);
    const duel = el("div", "st-duel");
    const score = el("div", "st-score");
    const now = matchStatus(match, Date.now());
    if (now.started) {
      for (const side of [radiant, dire]) {
        const wins = side === "home" ? match.homeScore : match.awayScore;
        const figure = el("strong", "", String(wins));
        if (side === match.winner) figure.classList.add("st-winner");
        if (side === dire) score.appendChild(el("i", "st-score-divider"));
        score.appendChild(figure);
      }
    } else {
      score.appendChild(el("strong", "st-versus", "VS"));
    }
    const result = el("div", "st-result");
    result.append(score, el("div", "st-label", now.started ? now.text : "Matchup"));
    duel.append(record(data, radiant), result, record(data, dire));
    panel.append(banner(data, radiant), title, banner(data, dire), duel);
    return panel;
  }

  /** @param {StageData} data @param {StageSide} side */
  function teamHeading(data, side) {
    const heading = el("div", "st-roster-head");
    heading.append(crest(data[side], "st-mini-crest"), teamName(data, side));
    return heading;
  }

  /** @param {StageData} data @param {StagePlayer} player @param {string} className */
  function spotlightButton(data, player, className) {
    const button = el("button", className);
    button.setAttribute("type", "button");
    button.setAttribute("aria-label", `Spotlight ${player.name}`);
    button.addEventListener("click", () => {
      pair = data.players.filter((p) => p.side === player.side).indexOf(player);
      select(scenes.indexOf("Spotlight"));
    });
    return button;
  }

  /** @param {StageData} data @param {StageSide} side */
  function roster(data, side) {
    const column = el("section", "st-roster");
    column.appendChild(teamHeading(data, side));
    const players = data.players.filter((p) => p.side === side);
    if (!players.length) column.appendChild(el("div", "st-row", "Lineup to be announced"));
    for (const player of players) {
      const row = spotlightButton(data, player, "st-row");
      const person = el("div", "st-person", player.name);
      const tag = el("span", "st-role", positions(player));
      row.append(avatar(player), person, tag);
      if (player.medal && safeImageUrl(player.medal.icon)) {
        row.appendChild(image(player.medal.icon, "st-rank"));
      }
      column.appendChild(row);
    }
    return column;
  }

  /** @param {string | number} value @param {string} caption */
  function number(value, caption) {
    const cell = el("div", "st-number");
    cell.append(el("strong", "", value.toLocaleString("en-US")), el("div", "st-label", caption));
    return cell;
  }

  /** @param {StageData} data @param {StagePlayer} player */
  function spotlight(data, player) {
    const team = data[player.side];
    const profile = el("article", "st-profile");
    const heading = el("div", "st-profile-head");
    const id = el("div", "st-player");
    id.append(el("div", "st-label", team.name), el("div", "st-alias", player.name),
      el("div", "st-role", positions(player)));
    heading.append(avatar(player), id, crest(team, "st-mini-crest"));
    const line = el("div", "st-line");
    const stats = player.season;
    if (stats) {
      line.append(
        number(`${stats.wins}–${stats.losses}`, "Games W–L"),
        number(oneDecimal(stats.kda), "KDA"),
        number(stats.impact, "Impact / game"),
        number(stats.mvps, "MVPs"),
      );
    } else {
      line.appendChild(el("div", "st-label", "Season debut"));
    }
    profile.append(heading, line);
    if (player.heroes.length) {
      const pubs = player.heroesFrom === "pubs";
      const pool = el("div", "st-pool");
      for (const hero of player.heroes) {
        const tile = el("div", "st-hero");
        if (safeImageUrl(hero.portrait)) tile.appendChild(image(hero.portrait, "st-art"));
        tile.append(el("span", "", hero.name), el("small", "", `${hero.games} ${hero.games === 1 ? "game" : "games"}`));
        pool.appendChild(tile);
      }
      profile.append(el("div", "st-label", pubs ? "Most played in pubs" : "Most played this season"), pool);
    } else if (player.medal) {
      profile.appendChild(el("div", "st-label", player.medal.name));
      if (safeImageUrl(player.medal.icon)) profile.appendChild(image(player.medal.icon, "st-medal"));
    }
    return profile;
  }

  /** @param {NonNullable<StageData["facts"]>} facts */
  function seasonStats(facts) {
    const sheet = el("div", "st-season");
    const line = el("div", "st-line");
    line.append(number(facts.teams, "Active teams"), number(facts.completedSeries, "Series complete"));
    if (facts.games) {
      line.append(number(facts.games, "Games recorded"), number(facts.kills, "Total kills"));
      if (facts.uniqueHeroes) line.appendChild(number(facts.uniqueHeroes, "Heroes picked"));
    }
    sheet.appendChild(line);
    const hero = facts.topHero;
    if (hero) {
      const feature = el("div", "st-feature");
      const detail = el("div");
      detail.append(el("div", "st-label", "Most picked hero"), el("strong", "", hero.name));
      if (safeImageUrl(hero.portrait)) feature.appendChild(image(hero.portrait, "st-art"));
      feature.append(detail, number(hero.games, "Picks"), number(hero.wins, "Wins"),
        number(`${Math.round(hero.wins / hero.games * 100)}%`, "Win rate"));
      sheet.appendChild(feature);
    }
    return sheet;
  }

  /** Each tile is one player's top hero, not a predicted team draft.
   * @param {StageData} data @param {StageSide} side */
  function heroRow(data, side) {
    const row = el("section", "st-picks");
    row.appendChild(teamHeading(data, side));
    for (const player of data.players.filter((p) => p.side === side)) {
      const tile = spotlightButton(data, player, "st-pick");
      const hero = player.heroes[0];
      const art = el("div", "st-pick-art");
      if (hero) {
        if (safeImageUrl(hero.portrait)) art.appendChild(image(hero.portrait, "st-art"));
        art.appendChild(el("strong", "", hero.name));
      } else {
        art.append(avatar(player), el("strong", "", "No picks yet"));
      }
      tile.append(art, el("span", "st-person", player.name));
      const from = player.heroesFrom === "pubs" ? "Pubs" : "League";
      const record = hero && hero.games >= hero.wins ? `${hero.wins}W  ${hero.games - hero.wins}L · ${from}` : "";
      tile.appendChild(el("span", "st-label", record));
      row.appendChild(tile);
    }
    return row;
  }

  /** @param {StageData} data @param {StageSide} dire */
  function leaders(data, dire) {
    const board = el("section", "st-leaders");
    const head = el("div", "st-leader-line");
    head.append(teamHeading(data, radiant), el("div", "st-label", "This season"), teamHeading(data, dire));
    board.appendChild(head);
    /** @type {[LeaderMetric, string][]} */
    const metrics = [
      ["kda", "KDA"],
      ["kills", "Kills / game"],
      ["assists", "Assists / game"],
      ["impact", "Impact / game"],
    ];
    for (const [metric, label] of metrics) {
      const left = lineupLeader(data.players, radiant, metric);
      const right = lineupLeader(data.players, dire, metric);
      if (!left || !right) continue;
      const max = Math.max(left.value, right.value, 1);
      const line = el("div", "st-leader-line");
      for (const leader of [left, right]) {
        const { player, games, value, tied } = leader;
        const card = spotlightButton(data, player, "st-leader");
        const text = el("div", "st-leader-text");
        const sample = `${games} ${games === 1 ? "game" : "games"}${tied > 1 ? ` · ${tied} tied` : ""}`;
        text.append(el("span", "st-person", player.name), el("small", "", sample));
        const score = el("strong", "", metric === "impact" ? String(value) : oneDecimal(value));
        const meter = el("div", "st-meter");
        meter.style.width = `${100 * Math.max(0, value) / max}%`;
        card.append(avatar(player), text, score, meter);
        line.appendChild(card);
        if (leader === left) line.appendChild(el("div", "st-label", label));
      }
      board.appendChild(line);
    }
    return board;
  }

  /** Use the historical faction from the box score, independent of the
   * operator's side settings for the next game.
   * @param {StageData} data @param {NonNullable<StageData["latestGame"]>} game
   * @param {StageSide} side */
  function boxScore(data, game, side) {
    const panel = el("section", "st-recap");
    panel.dataset.side = side;
    const head = el("div", "st-recap-head");
    const team = el("div", "st-recap-team");
    const faction = el("div", "st-label", side === game.radiant ? "Radiant" : "Dire");
    if (side === game.winner) faction.appendChild(el("span", "st-victory", "Victory"));
    team.append(faction, teamName(data, side));
    head.append(crest(data[side], "st-mini-crest"), team, number(side === "home" ? game.homeKills : game.awayKills, "Kills"));
    const fields = el("div", "st-recap-fields st-label");
    for (const label of ["Hero", "Player", "K", "D", "A", "Net worth"]) {
      fields.appendChild(el("span", "", label));
    }
    panel.append(head, fields);
    for (const line of game.players.filter((p) => p.side === side)) {
      const row = el("div", "st-recap-row");
      const art = el("div", "st-recap-art", line.hero ? initialsOf(line.hero.name) : "—");
      if (line.hero && safeImageUrl(line.hero.portrait)) {
        art.appendChild(image(line.hero.portrait, "st-art"));
      }
      const person = el("div", "st-recap-person");
      const name = el("div", "st-recap-name");
      name.appendChild(el("strong", "st-person", line.name));
      if (line.mvp) name.appendChild(el("span", "st-mvp", "MVP"));
      person.appendChild(name);
      if (line.hero && line.hero.name !== line.name) person.appendChild(el("small", "st-person", line.hero.name));
      row.append(art, person);
      for (const value of [line.kills, line.deaths, line.assists, line.netWorth]) {
        row.appendChild(el("span", "", value == null ? "—" : value.toLocaleString("en-US")));
      }
      panel.appendChild(row);
    }
    return panel;
  }

  function ticker() {
    if (!lines.length || !options.notes) {
      crawl.replaceChildren();
      return;
    }
    const text = lines[note % lines.length];
    crawl.replaceChildren(el("span", "", text));
  }

  function paintTime() {
    if (!payload && !standalone) return;
    const now = Date.now();
    const match = payload?.match;
    let text = "";
    if (isBreak && options.minutes > 0) {
      text = returnAt > now ? countdownText(returnAt - now) : "Back shortly";
    } else if (beginning && match?.kickoffMs && !matchStatus(match, now).started) {
      const remaining = match.kickoffMs - now;
      text = remaining <= 3600000 ? countdownText(remaining) : match.kickoffText || "";
    }
    if (compactTime.textContent !== text) {
      compactTime.classList.toggle("st-clock-copy", !/^\d+:/.test(text));
      compactTime.textContent = text;
    }
    if (!beginning && !isBreak && payload && match?.status === "COMPLETED") {
      text = match.winner ? `${payload[match.winner].name} win the series` : "Series drawn";
    }
    if (clock && clock.textContent !== text) {
      clock.classList.toggle("st-clock-copy", !/^\d+:/.test(text));
      clock.textContent = text;
    }
  }

  function cut() {
    const data = payload;
    if (!data) return;
    const dire = radiant === "home" ? "away" : "home";
    const label = scenes[scene];
    stage.dataset.scene = label;
    clock = null;
    const view = el("div", "st-view");
    if (label === "Matchup") {
      view.appendChild(matchup(data, dire));
    } else {
      let title = label;
      if (label === "Heroes") title = "Most played heroes";
      if (label === "Leaders") title = "Lineup leaders";
      const game = data.latestGame;
      if (label === "Game recap" && game) {
        title = `Game ${game.game} recap`;
        if (game.duration) title += `  ·  ${countdownText(game.duration * 1000)}`;
      }
      view.appendChild(el("h2", "st-foil", title));
      const columns = el("div", "st-columns");
      if (label === "Lineups") columns.append(roster(data, radiant), roster(data, dire));
      if (label === "Spotlight") {
        for (const player of spotlightPair(data, radiant, pair)) {
          columns.appendChild(spotlight(data, player));
        }
      }
      if (label === "League stats" && data.facts) columns.appendChild(seasonStats(data.facts));
      if (label === "Heroes") columns.append(heroRow(data, radiant), heroRow(data, dire));
      if (label === "Leaders") columns.appendChild(leaders(data, dire));
      if (label === "Game recap" && game) {
        const gameDire = game.radiant === "home" ? "away" : "home";
        columns.append(boxScore(data, game, game.radiant), boxScore(data, game, gameDire));
      }
      view.appendChild(columns);
    }
    surface.replaceChildren(view);
    nav.replaceChildren();
    scenes.forEach((name, i) => {
      const key = el("button", "st-key", name);
      key.setAttribute("type", "button");
      key.setAttribute("aria-pressed", String(i === scene));
      if (i === scene && scenes.length > 1) {
        key.style.setProperty("--duration", `${options.seconds}s`);
        if (!held) key.classList.add("st-running");
      }
      key.addEventListener("click", () => select(i));
      nav.appendChild(key);
    });
    stage.classList.toggle("st-held", held);
    cutAt = Date.now() + options.seconds * 1000;
    paintTime();
  }

  /** @param {number} index */
  function select(index) {
    if (scenes.length === 0) return;
    const next = (index + scenes.length) % scenes.length;
    if (next === 0 && scene === scenes.length - 1) pair += 1;
    if (scene === 0 && index < 0) pair = Math.max(0, pair - 1);
    if (next === scene && scenes[scene] === "Spotlight") pair += 1;
    scene = next;
    cut();
  }

  function restart() {
    returnAt = Date.now() + options.minutes * 60000;
    scene = pair = note = 0;
    held = false;
    ticker();
    cut();
    paintTime();
  }
  window.addEventListener("keydown", (event) => {
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key === "arrowright") select(scene + 1);
    if (key === "arrowleft") select(scene - 1);
    if (scenes[scene] === "Spotlight" && (key === "arrowup" || key === "arrowdown")) {
      const length = Math.max(...["home", "away"].map((side) =>
        payload?.players.filter((player) => player.side === side).length || 1));
      pair = (pair + (key === "arrowdown" ? 1 : -1) + length) % length;
      cut();
    }
    if (key === " ") {
      event.preventDefault();
      held = !held;
      stage.classList.toggle("st-held", held);
      nav.children[scene]?.classList.toggle("st-running", !held && scenes.length > 1);
      cutAt = Date.now() + options.seconds * 1000;
    }
    if (key === "s") {
      radiant = radiant === "home" ? "away" : "home";
      if (scenes[scene] !== "Game recap") cut();
    }
    if (key === "r") restart();
    if (isBreak && options.minutes && ["+", "=", "-"].includes(key)) {
      const now = Date.now();
      returnAt = Math.max(now, returnAt) + (key === "-" ? -60000 : 60000);
      paintTime();
    }
  });
  // A source can stay visible in Studio Mode's preview long before it
  // goes on air. Start the break clock on the actual take, too.
  window.addEventListener("obsSourceActiveChanged", (event) => {
    if (isBreak && /** @type {CustomEvent} */ (event).detail?.active === true) {
      returnAt = Date.now() + options.minutes * 60000;
      paintTime();
    }
  });
  window.setInterval(() => {
    if (!visible) return;
    paintTime();
    if (!held && scenes.length > 1 && Date.now() >= cutAt) select(scene + 1);
  }, 500);
  window.setInterval(() => {
    if (!visible || held || lines.length < 2) return;
    note++;
    ticker();
  }, 8500);

  /** @param {boolean} shown */
  function visibility(shown) {
    if (shown && !visible) restart();
    visible = shown;
    stage.classList.toggle("st-hidden", !shown);
  }
  if (standalone) {
    window.addEventListener("obsSourceVisibleChanged", (event) => {
      visibility(/** @type {CustomEvent} */ (event).detail?.visible !== false);
    });
  }

  return {
    /** @param {StageData} data */
    update(data) {
      if (payload && JSON.stringify(payload) === JSON.stringify(data)) return;
      const current = scenes[scene];
      const newGame = data.latestGame && data.latestGame.game !== payload?.latestGame?.game;
      payload = data;
      if (recapFirst) {
        headline = data.match.status === "COMPLETED" ? "Series recap" : "Between games";
        reminderText.textContent = headline;
        stage.setAttribute("aria-label", headline);
      }
      stage.hidden = false;
      season.textContent = data.seasonName;
      fixture.replaceChildren(el("strong", "", data.match.round),
        el("div", "st-label", `Best of ${data.match.bestOf}`));
      scenes = stageScenes(data, recapFirst);
      scene = recapFirst && newGame && !held ? 0 : Math.max(0, scenes.indexOf(current));
      lines = leagueNotes(data);
      ticker();
      cut();
    },
    visibility,
  };
}
