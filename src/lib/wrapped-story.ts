import { careerPath, type CareerRow, type CareerView } from "./career-data";
import { MATCH_PHASE } from "./constants";
import { fantasyPoints } from "./fantasy";
import { heroById, heroPagePath } from "./heroes";
import { pickStandout } from "./profile-history";
import { formatGameDuration, recordGameMetricsValid } from "./records";
import { rivalPath, rivalPeers, type RivalIdentity } from "./rivalries";
import type { WrappedSlide, WrappedStory } from "./wrapped";

const fact = (label: string, value: number | string) => ({ label, value: String(value) });
const count = (n: number, word: string) => n + " " + word + (n === 1 ? "" : "s");
const record = (wins: number, games: number) => wins + "W " + (games - wins) + "L";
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

function intro(view: CareerView, finished: boolean): WrappedSlide {
  const { games, stats } = view;
  // With even one missing duration, show a count instead of a partial total.
  const timed = games.every(({ game }) => game.durationSecs > 0 && recordGameMetricsValid(game));
  const seconds = games.reduce((n, { game }) => n + game.durationSecs, 0);
  const duration = seconds >= 3600
    ? Math.floor(seconds / 3600) + "h " + Math.floor(seconds / 60) % 60 + "m"
    : formatGameDuration(seconds);
  const teams = view.teams.filter(t => t.games > 0).sort((a, b) => b.games - a.games);
  const primary = teams[0];
  const headline = teams.length > 1 ? "More than one jersey"
    : primary?.role?.kind === "drafted" ? "It started with a $" + primary.role.price + " bid"
    : primary?.role?.kind === "captain" ? "From the captain’s seat"
    : "From the horn to the GG";
  const body = !primary
    ? count(stats.kills, "kill") + " and " + count(stats.assists, "assist") + " across " + count(stats.games, "game") + "."
    : teams.length > 1
      ? "Played for " + count(teams.length, "team") + " this season, including " + count(primary.games, "game") + " for " + name(primary.teamName, "the team") + "."
      : count(primary.games, "game") + " for " + name(primary.teamName, "the team") + ". " +
        (stats.games === 1 ? "Here’s the box score." : "Here’s how the season unfolded.");
  return {
    slug: "intro", kind: "intro", eyebrow: finished ? "Season Wrapped" : "Season so far",
    headline, stat: timed ? duration : String(stats.games),
    unit: timed ? "of league Dota" : stats.games === 1 ? "league game" : "league games",
    body, facts: [fact("Series", new Set(games.map(r => r.game.matchId)).size),
      fact("Games", stats.games), fact("Heroes", stats.heroes)],
  };
}

function standout(row: CareerRow): WrappedSlide {
  const { game, stat, won, mvp } = row;
  const { homeTeam, awayTeam, phase, week } = game.match;
  const hero = heroById(stat.heroId);
  const opponent = stat.teamId === homeTeam.id ? awayTeam : stat.teamId === awayTeam.id ? homeTeam : null;
  const stage = phase === MATCH_PHASE.FINAL ? "Final" : phase === MATCH_PHASE.PLAYOFF ? "Playoffs"
    : phase === MATCH_PHASE.TIEBREAKER ? "Tiebreaker" : "Week " + week;
  const headline = stat.deaths === 0 && stat.kills >= 5 ? "A deathless game"
    : stat.assists >= 20 && stat.assists > stat.kills ? "The setup paid off"
    : stat.kills >= 15 ? "The kill feed kept scrolling" : "One for the highlight reel";
  const part = stat.kills + stat.assists;
  const total = row.parsed.reduce((sum, line) => sum + (line.isRadiant === stat.isRadiant ? line.kills : 0), 0);
  const pick = hero?.name ?? (stat.isRadiant ? "Radiant" : "Dire");
  const matchup = opponent ? "against " + name(opponent.name, "the opposition")
    : name(homeTeam.name, "Home") + " vs " + name(awayTeam.name, "Away");
  return {
    slug: "moment", kind: "moment", eyebrow: stage + (mvp ? " · Match MVP" : " · Standout game"),
    headline, stat: [stat.kills, stat.deaths, stat.assists].join("/"), unit: "K / D / A",
    body: hero && opponent && part > 0 && total >= part
      ? pick + " took part in " + part + " of the team’s " + count(total, "kill") + " " + matchup + "."
      : pick + (opponent ? " " : " · ") + matchup + ".",
    facts: [fact("Impact points", fantasyPoints(stat, won).toFixed(1)), fact("Result", won ? "Win" : "Loss"),
      ...(game.durationSecs > 0 && recordGameMetricsValid(game) ? [fact("Game time", formatGameDuration(game.durationSecs))] : [])],
    link: box(row),
  };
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
  const slides: WrappedSlide[] = [intro(view, finished)];
  // An undated import cannot establish when a win streak started or ended.
  const run = games.every(row => row.game.startTime > 0) ? s.longestWinStreak : 0;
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
    link: { href: "/players/" + encodeURIComponent(id) + "?" + new URLSearchParams({ season: seasonId }) + "#player-matches", label: "Game history" },
  });

  const top = s.signature;
  const hero = top && heroById(top.heroId);
  if (top && hero && games.length > 1) {
    const fresh = top.games === 1;
    const pool = new Set(games.filter(g => g.won).map(g => g.stat.heroId));
    slides.push({
      slug: "heroes", kind: "heroes", eyebrow: "The draft",
      headline: fresh ? "A new pick every game" : hero.name,
      stat: String(fresh ? s.heroes : top.games),
      unit: fresh ? "different heroes" : "picks",
      body: fresh ? "Never picked the same hero twice. " + (pool.size ? "Won on " + pool.size + (pool.size === 1 ? " hero" : " heroes") + "." : "One of those picks was " + hero.name + ".")
        : top.games === s.games ? "One hero all season. Every draft ended with " + hero.name + " for " + player + "."
        : "Picked " + hero.name + " in " + top.games + " of " + count(s.games, "game") + ".",
      facts: fresh ? [fact("Games", s.games), fact("Heroes with wins", pool.size)]
        : [fact("On this hero", record(top.wins, top.games)), fact("Hero pool", s.heroes), fact("Heroes with wins", pool.size)],
      link: { href: heroPagePath(hero, seasonId), label: hero.name + " in the league" },
    });
  }
  slides.push(standout(best));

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
      link: { href: rivalPath(id, seasonId, peer.id) + "#meetings", label: ally ? "Games together" : "Head-to-head" },
    });
  }

  const badges = view.badges.filter(b => b.count > 0).sort((a, b) => b.count - a.count);
  const badge = badges[0];
  if (badge && games.length > 1) {
    const [amount, unit]: [number, string] = badge.key === "centurion" ? [s.kills, "kills"]
      : badge.key === "veteran" ? [s.games, "league games"]
      : [badge.count, badge.count === 1 ? "game" : "games"];
    slides.push({
      slug: "honors", kind: "honors", eyebrow: "Trophy case", headline: badge.label,
      stat: String(amount), unit,
      body: badge.key === "centurion" ? "Hit the 100-kill mark in a single season."
        : badge.key === "mvp" ? "Picked up Match MVP in " + badge.count + " of " + count(s.games, "game") + "."
        : badge.desc + ".",
      facts: badges.slice(1, 4).map(b => fact(b.label, "×" + b.count)),
      link: { href: careerPath(id, seasonId), label: "All achievements" },
    });
  }

  const champion = finished && view.teams.find(t => t.champion && t.games > 0);
  slides.push({
    slug: "final", kind: "final", eyebrow: finished ? "GG" : "Still playing",
    headline: champion ? "Championship season" : finished ? "That’s a wrap" : "The story so far",
    stat: champion ? "1" : s.kda.toFixed(1), unit: champion ? "league title" : "season KDA",
    body: champion ? "Played for " + name(champion.teamName, "the team") + " on the way to the league title."
      : player + " recorded " + count(s.kills, "kill") + " and " + count(s.assists, "assist") + " in " + count(s.games, "game") + ".",
    facts: [fact("Game record", record(s.wins, s.games)), fact("Match MVPs", s.mvps), fact("Heroes", s.heroes)],
    link: { href: careerPath(id, seasonId), label: "Get the player card" },
  });

  return { player, season, finished, slides };
}
