import { careerPath, type CareerRow, type CareerView } from "./career-data";
import { careerProfilePath } from "./career-links";
import { fantasyPoints } from "./fantasy";
import { heroById, heroPagePath } from "./heroes";
import { formatPlayTime } from "./play-time";
import { pubSnapshotDate } from "./player-activity";
import { pickStandout } from "./profile-history";
import { formatGameDuration, recordGameMetricsValid } from "./records";
import { rivalPath, rivalPeers, type RivalIdentity } from "./rivalries";
import { matchRoundLabel } from "./schedule";
import type { WrappedSlide, WrappedStory } from "./wrapped";

const fact = (label: string, value: number | string) => ({ label, value: String(value) });
const number = (n: number) => n.toLocaleString("en-US");
const count = (n: number, word: string) => n + " " + word + (n === 1 ? "" : "s");
const record = (wins: number, games: number) => wins + "W " + (games - wins) + "L";
const kda = ({ stat }: CareerRow) => [stat.kills, stat.deaths, stat.assists].join("/");
const box = (row: CareerRow) => ({
  label: "Open box score",
  href: "/matches/" + encodeURIComponent(row.game.matchId) + "#game-" + encodeURIComponent(row.game.id),
});

// Public display names only. Keep control characters and line breaks out of
// compact slide captions. The share button also escapes Discord markdown.
function name(raw: string, fallback: string) {
  const clean = raw.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, " ").replace(/\s+/gu, " ").trim();
  const letters = Array.from(clean);
  return letters.length > 40 ? letters.slice(0, 39).join("") + "…" : clean || fallback;
}

function intro(view: CareerView, finished: boolean, best: CareerRow): WrappedSlide {
  const { games, stats } = view;
  const player = name(view.player.name, "League player");
  const pick = heroById(best.stat.heroId);
  const teams = view.teams.filter(t => t.games > 0).sort((a, b) => b.games - a.games);
  const primary = teams[0];
  const headline = teams.length > 1 ? "More than one jersey"
    : primary?.role?.kind === "drafted" ? "It started with a $" + primary.role.price + " bid"
    : primary?.role?.kind === "captain" ? "From the captain’s seat"
    : player + "’s season";
  const body = !primary
    ? count(stats.kills, "kill") + " and " + count(stats.assists, "assist") + " across " + count(stats.games, "game") + "."
    : teams.length > 1
      ? "Played for " + count(teams.length, "team") + " this season, including " + count(primary.games, "game") + " for " + name(primary.teamName, "the team") + "."
      : player + " played " + count(primary.games, "game") + " for " + name(primary.teamName, "the team") + ".";
  return {
    slug: "intro", kind: "intro", eyebrow: finished ? "Season Wrapped" : "Season so far",
    headline, stat: stats.durationSecs ? formatPlayTime(stats.durationSecs) : String(stats.games),
    unit: stats.durationSecs ? "of league Dota" : stats.games === 1 ? "league game" : "league games",
    heroId: pick?.id, body: body + (pick ? " Standout game on " + pick.name + " with " + kda(best) + "." : ""),
    facts: [fact("Series", new Set(games.map(r => r.game.matchId)).size),
      fact("Games", stats.games), fact("Heroes", stats.heroes)],
    ...(games.length === 1 && { link: box(games[0]) }),
  };
}

function matchup({ game: { match: { homeTeam, awayTeam } }, stat }: CareerRow) {
  const opponent = stat.teamId === homeTeam.id ? awayTeam : stat.teamId === awayTeam.id ? homeTeam : null;
  return opponent ? "against " + name(opponent.name, "the opposition")
    : "· " + name(homeTeam.name, "Home") + " vs " + name(awayTeam.name, "Away");
}

function standout(row: CareerRow): WrappedSlide {
  const { game, stat, won, mvp } = row;
  const hero = heroById(stat.heroId);
  const stage = matchRoundLabel(game.match, 0);
  const headline = stat.deaths === 0 && stat.kills >= 5 ? "A deathless game"
    : stat.assists >= 20 && stat.assists > stat.kills ? "The setup paid off"
    : stat.kills >= 15 ? "The kill feed kept scrolling" : "One for the highlight reel";
  const part = stat.kills + stat.assists;
  const total = row.parsed.reduce((sum, line) => sum + (line.isRadiant === stat.isRadiant ? line.kills : 0), 0);
  const pick = hero?.name ?? (stat.isRadiant ? "Radiant" : "Dire");
  const opponent = matchup(row);
  return {
    slug: "moment", kind: "moment", eyebrow: stage + (mvp ? " · Match MVP" : " · Standout game"),
    headline, heroId: hero?.id, stat: kda(row), unit: "K / D / A",
    body: hero && part > 0 && total >= part
      ? pick + " took part in " + part + " of the team’s " + count(total, "kill") + " " + opponent + "."
      : pick + " " + opponent + ".",
    facts: [fact("Impact points", fantasyPoints(stat, won).toFixed(1)), fact("Result", won ? "Win" : "Loss"),
      ...(game.durationSecs > 0 && recordGameMetricsValid(game) ? [fact("Game time", formatGameDuration(game.durationSecs))] : [])],
    link: box(row),
  };
}

/** Pick a season total that relates to an achievement, and give it a
 * specific game. The career record book owns ties and missing stats. */
function impact(view: CareerView): WrappedSlide | null {
  const { stats, badges, games } = view;
  const metrics = [
    ["heroHealing", "healer", "Keeping the team alive", "hero healing"],
    ["towerDamage", "siege", "Straight down the lane", "tower damage"],
    ["heroDamage", "damage", "Turning up the damage", "hero damage"],
    ["lastHits", null, "Every creep counts", "last hits"],
  ] as const;
  if (!metrics.some(([key]) => stats[key])) return null;
  const { bests } = view;
  const available = metrics.filter(([key]) => stats[key] && bests.some(b => b.key === key));
  const lead = available.find(([, badge]) => badges.some(b => b.key === badge))
    ?? available.find(([key]) => key === "heroDamage") ?? available[0];
  if (!lead) return null;
  const [key, , headline, unit] = lead;
  const best = bests.find(b => b.key === key);
  const row = games.find(r => r.game.id === best?.gameId);
  const total = stats[key];
  if (!best || !row || !total) return null;
  const hero = heroById(row.stat.heroId);
  const pick = hero?.name ?? (row.stat.isRadiant ? "Radiant" : "Dire");
  const facts = available.filter(([other]) => other !== key)
    .map(([other, , , label]) => fact(label[0].toUpperCase() + label.slice(1), number(stats[other]!)));
  if (stats.killParticipation != null) facts.unshift(fact("Kill participation", stats.killParticipation + "%"));
  if (!facts.length) facts.push(fact("Kills", stats.kills), fact("Assists", stats.assists));
  return {
    slug: "impact", kind: "impact", eyebrow: "League season totals",
    headline, stat: number(total), unit,
    body: (games.length > 1 ? "Season high of " + number(best.value) + " on " : "") +
      pick + " " + matchup(row) + ".",
    facts: facts.slice(0, 3), link: box(row),
  };
}

/** These two chapters supply context, never league totals. Label the
 * separate time windows on the slide and its standalone poster. */
function outsideLeague({ activity, player }: CareerView): WrappedSlide[] {
  if (!activity) return [];
  const { pubs, favoriteHeroId, inhouse, duels } = activity;
  const profile = "/players/" + encodeURIComponent(player.id);
  const slides: WrappedSlide[] = [];
  if (pubs) {
    const favorite = favoriteHeroId && heroById(favoriteHeroId);
    const top = pubs.signature;
    const hero = top && heroById(top.heroId);
    const rate = pubs.winRate;
    const facts = rate != null ? [fact("Pub record", record(pubs.wins, pubs.games))] : [];
    if (pubs.scoutGames && pubs.ranked != null && pubs.turbo != null) {
      facts.push(fact("Ranked in last " + pubs.scoutGames, pubs.ranked), fact("Turbo in last " + pubs.scoutGames, pubs.turbo));
    }
    const mostPlayed = hero && top
      ? hero.name + " leads the all-time pub list with " + count(top.games, "game") +
        " and a " + Math.round(100 * top.wins / top.games) + "% win rate."
      : "";
    const listed = favorite ? "The current signup lists " + favorite.name + " as a favorite." : "";
    slides.push({
      slug: "pubs", kind: "pubs", eyebrow: "Pubs · Checked " + pubSnapshotDate(pubs.checkedAt),
      headline: rate != null ? "Last " + count(pubs.games, "pub") : "Across all modes",
      stat: rate != null ? rate + "%" : String(pubs.scoutGames), unit: rate != null ? "pub win rate" : "recent pubs",
      body: [mostPlayed, listed].filter(Boolean).join(" ") || "A snapshot of public games tracked by OpenDota.",
      facts, heroId: hero?.id || favoriteHeroId || undefined,
      link: { href: profile, label: "Player profile" },
    });
  }
  const ladder = inhouse ?? duels;
  if (ladder) {
    const top = ladder.signature;
    const hero = top && heroById(top.heroId);
    const mode = inhouse ? "5v5" : "1v1";
    const history = inhouse ? "/inhouse/history" : "/inhouse/history/duels";
    slides.push({
      slug: "inhouse", kind: "inhouse", eyebrow: "Inhouse " + mode + " · All time",
      headline: inhouse ? "Between league nights" : "1v1 mid duels",
      stat: record(ladder.wins, ladder.games), unit: mode + " record", heroId: hero?.id,
      body: count(ladder.games, mode + " game") + " on the ladder." +
        (hero && top ? " The most frequent recorded pick was " + hero.name + " (" + record(top.wins, top.games) + ")." : "") +
        (inhouse?.mvps ? " Earned " + count(inhouse.mvps, "inhouse MVP") + "." : ""),
      facts: [fact(mode + " win rate", ladder.winRate + "%"),
        ...(ladder.durationSecs ? [fact(mode + " time", formatPlayTime(ladder.durationSecs))] : []),
        ...(inhouse && duels ? [fact("1v1 record", record(duels.wins, duels.games))] : [])],
      link: { href: history + "?" + new URLSearchParams({ player: player.id }), label: mode + " history" },
    });
  }
  return slides;
}

/** One public season, with the same game, MVP, hero and teammate rules as
 * the player profile. Only the finished strings and local links go to the UI. */
export function wrappedStory(
  view: CareerView,
  people: ReadonlyMap<string, RivalIdentity>,
  finished: boolean,
): WrappedStory | null {
  const { games, stats: s, seasonId, player: { id } } = view;
  const best = pickStandout(games);
  if (!seasonId || !best || s.kda === null || s.winRate === null || games.some(r => r.game.match.seasonId !== seasonId)) return null;
  const player = name(view.player.name, "League player");
  const season = name(view.label, "League season");
  const slides: WrappedSlide[] = [intro(view, finished, best)];
  // An undated import cannot establish when a win streak started or ended.
  const dated = games.every(row => row.game.startTime > 0);
  const run = s.longestWinStreak ?? 0;
  const radiant = games.filter(r => r.stat.isRadiant);
  const dire = games.filter(r => !r.stat.isRadiant);
  const sideRecord = (side: CareerRow[]) => record(side.filter(r => r.won).length, side.length);
  slides.push({
    slug: "record", kind: "record", eyebrow: "The scoreboard",
    headline: run >= 3 ? "Run it back" : s.games === 1 ? "First game on the books" : "Radiant or Dire?",
    stat: run >= 3 ? String(run) : record(s.wins, s.games),
    unit: run >= 3 ? "wins in a row" : "game record",
    body: run >= 3 ? "The longest winning streak of the season for " + player + ". " +
      (run === s.games ? "Every game ended in a win." : "The full record was " + record(s.wins, s.games) + ".")
      : !radiant.length || !dire.length ? "Played " + (s.games === 1 ? "this game" : "every game") + " on " + (radiant.length ? "Radiant." : "Dire.")
      : "Of " + count(s.games, "game") + ", " + radiant.length + " started in the Radiant fountain and " + dire.length + " on Dire.",
    facts: [...(radiant.length ? [fact("Radiant", sideRecord(radiant))] : []),
      ...(dire.length ? [fact("Dire", sideRecord(dire))] : []), fact("Win rate", s.winRate + "%")],
    results: dated ? games.slice(0, 6).reverse().map(row => ({
      heroId: row.stat.heroId, won: row.won, kda: kda(row), href: box(row).href,
    })) : undefined,
    link: { href: careerProfilePath(id, seasonId) + "#player-matches", label: "Game history" },
  });

  const top = s.signature;
  const hero = top && heroById(top.heroId);
  if (top && hero && games.length > 1) {
    const fresh = top.games === 1;
    const pool = new Set(games.filter(g => g.won).map(g => g.stat.heroId));
    const picks = games.slice(0, 4).map(g => heroById(g.stat.heroId)?.name).filter(p => p !== undefined);
    const drafted = picks.length === games.length
      ? "Picked " + new Intl.ListFormat("en").format(picks) + "." : "The picks included " + hero.name + ".";
    slides.push({
      slug: "heroes", kind: "heroes", heroId: hero.id, eyebrow: "The draft",
      headline: fresh ? "A new pick every game" : hero.name,
      stat: String(fresh ? s.heroes : top.games),
      unit: fresh ? "different heroes" : "picks",
      body: fresh ? drafted +
        (pool.size ? " Won on " + pool.size + (pool.size === 1 ? " hero" : " heroes") + "." : "")
        : top.games === s.games ? "One hero all season. Every draft ended with " + hero.name + " for " + player + "."
        : "Picked " + hero.name + " in " + top.games + " of " + count(s.games, "game") + ".",
      facts: fresh ? [fact("Games", s.games), fact("Heroes with wins", pool.size)]
        : [fact("On this hero", record(top.wins, top.games)), fact("Hero pool", s.heroes), fact("Heroes with wins", pool.size)],
      link: { href: heroPagePath(hero, seasonId), label: hero.name + " in the league" },
    });
  }
  slides.push(standout(best));
  const highlight = impact(view);
  if (highlight) slides.push(highlight);

  const peers = rivalPeers(games, people);
  // Respect ties. A complete lineup may share the same record all season.
  for (const side of ["with", "against"] as const) {
    const ally = side === "with";
    const peer = peers.filter(p => p[side].games >= 2).sort((a, b) =>
      b[side].games - a[side].games || b[side].series - a[side].series || a.id.localeCompare(b.id))[0];
    if (!peer) continue;
    const tally = peer[side];
    const other = name(peer.name, "League player");
    const kind = ally ? "partners" : "rivals";
    const swap = !ally && peer.with.games > 0;
    const team = ally ? "on the same side" : "on opposite sides";
    const sweep = tally.wins === tally.games && tally.games >= 3;
    const pairing = player + " and " + other;
    const body = swap ? "Also teammates for " + count(peer.with.games, "game") + ". Here’s how they did on opposite sides."
      : tally.playoffSeries > 1 && !ally ? "They ran into each other in " + tally.playoffSeries + " different playoff series."
      : sweep && ally ? pairing + " won every game they played together."
      : pairing + " played " + team + " in " + tally.series + " series.";
    slides.push({
      slug: kind, kind, eyebrow: ally ? "Teammates" : "Rivals", headline: other,
      stat: String(tally.games), unit: ally ? "games together" : "games against",
      body,
      facts: [fact(ally ? "Wins together" : "Wins against", tally.wins), fact("Losses", tally.games - tally.wins),
        ...(tally.playoffs ? [fact("Playoff games", tally.playoffs)] : [])],
      link: { href: rivalPath(id, seasonId, peer.id, peer.with.games && peer.against.games ? side : undefined) + "#meetings",
        label: ally ? "Games together" : "Head-to-head" },
    });
  }

  slides.push(...outsideLeague(view));

  const badges = view.badges.filter(b => b.count > 0).sort((a, b) => b.count - a.count);
  // The one-game MVP already has its own chapter. Lead with another
  // achievement when there is one, and keep the MVP in the supporting facts.
  const badge = games.length === 1 ? badges.find(b => b.key !== "mvp") : badges[0];
  if (badge) {
    const [amount, unit]: [number, string] = badge.key === "centurion" ? [s.kills, "kills"]
      : badge.key === "veteran" ? [s.games, "league games"]
      : [badge.count, badge.count === 1 ? "game" : "games"];
    const earned = games.find(row => row.game.id === badge.source?.gameId);
    const otherBadges = badges.filter(b => b !== badge).slice(0, 3).map(b => fact(b.label, "×" + b.count));
    slides.push({
      slug: "honors", kind: "honors", eyebrow: "Trophy case", headline: badge.label,
      stat: String(amount), unit,
      body: badge.key === "centurion" ? "Hit the 100-kill mark in a single season."
        : badge.key === "mvp" ? "Picked up Match MVP in " + badge.count + " of " + count(s.games, "game") + "."
        : badge.desc + ".",
      facts: otherBadges.length || !earned ? otherBadges
        : [fact("K / D / A", kda(earned)), fact("Result", earned.won ? "Win" : "Loss")],
      link: earned ? { ...box(earned), label: "See the game" }
        : { href: careerPath(id, seasonId) + "#career-achievements", label: "All achievements" },
    });
  }

  const champion = finished && view.teams.find(t => t.champion && t.games > 0);
  slides.push({
    slug: "final", kind: "final", eyebrow: finished ? "GG" : "Still playing",
    headline: champion ? "Championship season" : finished ? "That’s a wrap" : "The story so far",
    stat: champion ? "1" : s.kda.toFixed(1), unit: champion ? "league title" : "season KDA",
    body: champion ? "Played for " + name(champion.teamName, "the team") + " on the way to the league title."
      : player + " recorded " + count(s.kills, "kill") + " and " + count(s.assists, "assist") + " in " + count(s.games, "game") + ".",
    facts: [fact("Game record", record(s.wins, s.games)), fact("Match MVPs", s.mvps),
      s.killParticipation != null && !highlight ? fact("Kill participation", s.killParticipation + "%") : fact("Heroes", s.heroes)],
    link: { href: careerPath(id, seasonId) + "#career-card", label: "Get the player card" },
  });

  return { player, season, finished, slides };
}
