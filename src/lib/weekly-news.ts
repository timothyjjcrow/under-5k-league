// A match-night column written only from the official slate and stored games.
// The caller supplies a single league's schedule plus the games for this issue.
import type { Game, Match, Season, Team } from "@prisma/client";
import { resolveChampionPresentation } from "./champion-presentation";
import { MATCH_PHASE, MATCH_STATUS } from "./constants";
import { doubleSlotCode, doubleSlotLabel } from "./double-elimination";
import { heroMeta, metaLines, toMetaGame } from "./hero-meta";
import { HEROES, heroById } from "./heroes";
import { evaluateHonorWeeks } from "./honors-readiness";
import { LEAGUE_CONFIG } from "./league-config";
import { formatLeagueMatchTime } from "./match-time";
import { NEWS_LIMITS } from "./news";
import { projectPlayoffField } from "./playoff-field";
import { loserNextRound, requiresPlayoffReset } from "./playoff-match-context";
import { decodeGamePlayers } from "./player-stats";
import { formatGameDuration } from "./records";
import { matchRoundLabel, playoffTotalRounds, roundGroupLabel } from "./schedule";
import { standingsSections } from "./season-groups";
import { biggestUpset, upsetContext, type UpsetMatch } from "./upsets";
import { bestGameOfWeek } from "./week-wrap";

type Fixture = UpsetMatch & Pick<Match, "bracketSlot" | "bestOf" | "forfeit"> & {
  standins?: readonly { teamId: string }[];
  /** Accepted changes only. Proposals and reasons stay out of the story. */
  reschedules?: readonly { id: string }[];
};
type Box = Pick<Game, "id" | "matchId" | "radiantWin" | "radiantTeamId" |
  "direTeamId" | "winnerTeamId" | "players" | "startTime" | "durationSecs"> &
  Partial<Pick<Game, "radiantScore" | "direScore">>;
export type Issue = Pick<Season, "status" | "championTeamId" | "formatConfig"> & {
  seasonName: string;
  teams: readonly Pick<Team, "id" | "name" | "withdrawn" | "groupKey">[];
  matches: readonly Fixture[];
  games: readonly Box[];
  week: number;
  phase: string;
  now: Date;
  playerNames?: ReadonlyMap<string, string>;
};
type Series = Fixture & { games: Box[] };
type TeamName = (id: string) => string;

// The very same prose can be linkified on the site and copied as Discord
// markdown. Keep user-supplied names on one line and out of both syntaxes.
export function plainName(raw: string, fallback: string): string {
  const name = raw.normalize("NFKC")
    .replace(/(?:https?:\/\/|www\.)\S+/gi, " ")
    .replace(/[^\p{L}\p{M}\p{N}\p{So} &,'’!+-]+/gu, " ")
    .replace(/\s+/g, " ").trim();
  return name.slice(0, 40).replace(/[\ud800-\udbff]$/, "").trimEnd() || fallback;
}

const knownHeroes = new Set(HEROES.map((hero) => hero.id));

// Count actual maps only. A manual score can be perfectly valid without
// proving who won the opener, and a ruling can award maps nobody played.
export function playedMaps(match: Series): Box[] {
  const { games, homeTeamId, awayTeamId } = match;
  if (match.forfeit || games.length !== match.homeScore + match.awayScore ||
      games.filter((g) => g.winnerTeamId === homeTeamId).length !== match.homeScore ||
      games.filter((g) => g.winnerTeamId === awayTeamId).length !== match.awayScore ||
      games.some((g) =>
        ![homeTeamId, awayTeamId].includes(g.radiantTeamId ?? "") ||
        ![homeTeamId, awayTeamId].includes(g.direTeamId ?? "") ||
        g.radiantTeamId === g.direTeamId ||
        g.winnerTeamId !== (g.radiantWin ? g.radiantTeamId : g.direTeamId)
      )) return [];
  return games;
}

export function hasPlayOrder(maps: readonly Box[]): boolean {
  return maps.every((g, i) => g.startTime > 0 && (!i || g.startTime > maps[i - 1].startTime));
}

/** A complete 5v5 with known heroes and no contradictory team assignments. */
export function weeklyNewsPlayers(game: Box) {
  const lines = metaLines(decodeGamePlayers(game.players), knownHeroes);
  return lines.every((p) => !p.teamId || p.teamId === (p.isRadiant ? game.radiantTeamId : game.direTeamId))
    ? lines : [];
}

function lead(issue: Issue, slate: Series[], name: TeamName) {
  // A lower-bracket win can force a second final. The original grand
  // final then moves to PLAYOFF, with its frozen slot and reset rule intact.
  const reset = slate.find(requiresPlayoffReset);
  if (reset) {
    const winner = name(reset.awayTeamId);
    return {
      headline: `${winner} force a reset`,
      text: `${winner} beat ${name(reset.homeTeamId)} ${reset.awayScore}–${reset.homeScore} to force a deciding series for the title.`,
    };
  }
  if (issue.phase === MATCH_PHASE.FINAL) {
    const title = resolveChampionPresentation(issue, [...issue.matches]);
    const final = slate.find((m) => m.id === title.authoritativeFinalId);
    if (final && title.championTeamId) {
      const winner = name(title.championTeamId);
      const homeWon = final.homeTeamId === title.championTeamId;
      const loser = name(homeWon ? final.awayTeamId : final.homeTeamId);
      const score = homeWon ? `${final.homeScore}–${final.awayScore}` : `${final.awayScore}–${final.homeScore}`;
      return {
        headline: `${winner} win the title`,
        text: `${winner} are the ${plainName(issue.seasonName, LEAGUE_CONFIG.name)} champions after a ${score} win over ${loser}${final.forfeit ? " by ruling" : ""}.`,
      };
    }
  }
  // On a compact playday the same team can win both lower series.
  const lower = slate.find((m) => doubleSlotCode(m.bracketSlot) === "LBF");
  if (lower?.winnerTeamId && !lower.forfeit) {
    const winner = name(lower.winnerTeamId);
    const twice = slate.some((m) => doubleSlotCode(m.bracketSlot) === "LR5" &&
      !m.forfeit && m.winnerTeamId === lower.winnerTeamId);
    return {
      headline: `${winner} reach the grand final`,
      text: `${winner} won ${twice ? "the lower semifinal and " : ""}the lower final to earn a shot at the title.`,
    };
  }
  const upset = biggestUpset(slate, upsetContext(
    issue.teams.map((team) => team.id), issue.matches, issue.teams,
  ));
  if (upset) {
    const { upset: result, match } = upset;
    const winner = name(result.winnerId);
    const loser = name(result.loserId);
    const lowerRound = loserNextRound(match);
    return {
      headline: `${winner} upset ${loser}`,
      text: result.kind === "points"
        ? `${winner} went into the week ${result.gap} points behind ${loser}. The head-to-head win ${result.gap === 3 ? "erased that gap" : "cut the gap by three"}.`
        : `${winner}, seeded ${result.winnerSeed ?? result.winner}, beat ${loser}, seeded ${result.loserSeed ?? result.loser}.` +
          (lowerRound ? ` ${loser} moved to the lower bracket.` : ""),
    };
  }

  // A rally needs a real play order. Import order is not play order.
  for (const match of slate) {
    const maps = playedMaps(match);
    if (maps.length < 2 || !hasPlayOrder(maps)) continue;
    const last = maps[maps.length - 1];
    if (!last.winnerTeamId || maps[0].winnerTeamId === last.winnerTeamId) continue;
    const team = name(last.winnerTeamId);
    const rival = name(maps[0].winnerTeamId!);
    const duration = last.durationSecs > 0 ? ` in ${formatGameDuration(last.durationSecs)}` : "";
    if (match.winnerTeamId === last.winnerTeamId) {
      return {
        headline: `${team} rally past ${rival}`,
        text: `${rival} took the opener. ${team} came back to win the series, closing out Game ${maps.length}${duration}.`,
      };
    }
    if (match.homeScore === match.awayScore) {
      return {
        headline: `${team} hit back for a split`,
        text: `${rival} won Game 1, but ${team} took Game ${maps.length}${duration} to level the series.`,
      };
    }
  }

  const played = slate.filter((m) => !m.forfeit);
  const wins = played.filter((m) => m.winnerTeamId);
  if (!played.length) {
    return { headline: "Official results", text: "Every result this round included an administrative ruling." };
  }
  if (!wins.length) {
    return { headline: "Honors even", text: played.length === 1
      ? `${name(played[0].homeTeamId)} and ${name(played[0].awayTeamId)} split their series.`
      : `All ${played.length} played series ended in draws.` };
  }
  const sweeps = wins.filter((m) => m.bestOf > 1 && Math.min(m.homeScore, m.awayScore) === 0);
  if (sweeps.length >= 2) {
    const winners = sweeps.map((m) => name(m.winnerTeamId!));
    const who = winners.length === 2 ? winners.join(" and ") : `${winners[0]} and ${winners[1]} both`;
    return {
      headline: `${sweeps.length} sweeps in ${played.length} series`,
      text: `${who} won without dropping a game.`,
    };
  }
  const match = wins[0];
  const winner = name(match.winnerTeamId!);
  const homeWon = match.winnerTeamId === match.homeTeamId;
  const loser = name(homeWon ? match.awayTeamId : match.homeTeamId);
  const margin = homeWon ? `${match.homeScore}–${match.awayScore}` : `${match.awayScore}–${match.homeScore}`;
  return {
    headline: `${winner} take the series ${margin}`,
    text: `${winner} beat ${loser} ${margin}.` +
      (wins.length === 1 && played.length > 1 ? " Every other played series ended in a draw." : ""),
  };
}

function scoreline(m: Fixture, name: TeamName): string {
  return `${name(m.homeTeamId)} ${m.homeScore}–${m.awayScore} ${name(m.awayTeamId)}`;
}

// Count affected series once, even with multiple accepted moves or bookings.
// A booking alone doesn't prove who played or why someone needed cover.
function matchNightNotes(slate: Series[], name: TeamName): string {
  const played = slate.filter((m) => !m.forfeit);
  const moved = played.filter((m) => m.reschedules?.length);
  const booked = played.filter((m) => m.standins?.some(({ teamId }) =>
    teamId === m.homeTeamId || teamId === m.awayTeamId));
  const notes: string[] = [];
  if (moved.length === 1) {
    notes.push(`The rescheduled series finished ${scoreline(moved[0], name)}.`);
  } else if (moved.length > 1) {
    notes.push(`${moved.length} series changed kickoff times.`);
  }
  if (booked.length === 1) {
    const [m] = booked;
    const same = moved.length === 1 && moved[0] === m;
    const [side, other] = [m.homeTeamId, m.awayTeamId].filter((id) =>
      m.standins?.some((s) => s.teamId === id));
    if (other) {
      notes.push(same ? "Both teams booked stand-ins." : `${name(side)} and ${name(other)} both booked stand-ins for their series.`);
    } else {
      const opponent = side === m.homeTeamId ? m.awayTeamId : m.homeTeamId;
      const result = side === m.winnerTeamId ? "win over" : "series against";
      const cover = m.standins?.filter((s) => s.teamId === side).length === 1 ? "a stand-in" : "stand-ins";
      notes.push(`${name(side)} had ${cover} booked for ${same ? "that match" : `their ${result} ${name(opponent)}`}.`);
    }
  } else if (booked.length > 1) {
    notes.push(`Teams booked stand-ins for ${booked.length} series.`);
  }
  return notes.join(" ");
}

function gameNotes(issue: Issue, slate: Series[], name: TeamName): string {
  const notes: string[] = [];
  // Only the same fully attributed regular week as the official week wrap
  // gets a player highlight. Never fall back to an imported Steam persona.
  const [ready] = evaluateHonorWeeks(slate);
  // "The best of the week" needs every line's player: a fill-in with no league
  // account doesn't hold the awards, but might have had the better game.
  const everyoneKnown = ready?.games.every((game) => game.players.every((player) => player.userId));
  const best = everyoneKnown ? bestGameOfWeek(ready.games) : null;
  if (best) {
    const player = issue.playerNames?.get(best.userId);
    const hero = best.heroId && heroById(best.heroId);
    if (player && hero) {
      notes.push(`${plainName(player, "A league player")} went ${best.kills}/${best.deaths}/${best.assists} on ${hero.name} in a ${best.won ? "win" : "loss"}. That earned ${best.impact} impact points, the best single-game mark of the week.`);
    }
  }
  // /meta accepts complete drafts even if one player has no linked account.
  const drafts = slate.flatMap((match) => {
    const maps = playedMaps(match);
    const ordered = hasPlayOrder(maps);
    return maps.flatMap((game, index) => {
      const lines = weeklyNewsPlayers(game);
      const label = maps.length === 1 ? "the game" : ordered ? `Game ${index + 1}` : "a game";
      return lines.length ? [{ ...toMetaGame(game.radiantWin, lines), game, label }] : [];
    });
  });
  // Give short and postseason slates a story from an actual box score,
  // even when the league doesn't award weekly honors. The hero line doesn't
  // require a linked account or expose an imported persona.
  const last = drafts.sort((a, b) => a.game.startTime - b.game.startTime).at(-1);
  if (last && !notes.length) {
    const side = last.lines.filter((p) => p.isRadiant === last.radiantWin);
    const won = side.reduce((sum, p) => sum + p.kills, 0);
    const lost = last.lines.reduce((sum, p) => sum + p.kills, 0) - won;
    const winner = name(last.game.winnerTeamId!);
    const opponent = name((last.radiantWin ? last.game.direTeamId : last.game.radiantTeamId)!);
    const score = `${won}–${lost} in player kills`;
    notes.push(`${winner} won ${last.label} against ${opponent} ${won < lost ? "despite trailing" : "and finished"} ${score}.`);
    const involved = (p: typeof side[number]) => p.kills + p.assists;
    const [star] = side.sort((a, b) => involved(b) - involved(a) || a.heroId - b.heroId);
    if (won && involved(star) <= won && involved(star) > won / 2) {
      notes.push(`${heroById(star.heroId)!.name} had a hand in ${involved(star)} of those ${won} kills (${star.kills}/${star.deaths}/${star.assists}).`);
    }
  }
  const meta = heroMeta(drafts);
  const pick = meta.rows[0];
  if (pick?.picks >= 2) {
    const coverage = pick.picks === meta.games
      ? meta.games === 2 ? "both" : `all ${meta.games}`
      : `${pick.picks} of ${meta.games}`;
    notes.push(`${heroById(pick.heroId)!.name} featured in ${coverage} verified drafts and went ${pick.wins}–${pick.losses}.`);
  } else if (drafts.length > 1) {
    const radiant = drafts.filter((g) => g.radiantWin).length;
    notes.push(`Teams on Radiant went ${radiant}–${drafts.length - radiant} across ${drafts.length} complete box scores.`);
  }
  return [notes.join(" "), matchNightNotes(slate, name)].filter(Boolean).join("\n");
}

function standings({ phase, week, teams, matches, formatConfig }: Issue, name: TeamName): string {
  if (phase !== MATCH_PHASE.REGULAR) return "";
  const regular = matches.filter((m) => m.phase === MATCH_PHASE.REGULAR && m.week <= week);
  if (regular.some((m) => m.status !== MATCH_STATUS.COMPLETED)) return "";
  const sections = (through: number) => standingsSections(
    projectPlayoffField(teams, regular.filter((m) => m.week <= through), { formatConfig }),
  );
  const before = sections(week - 1);
  return sections(week).flatMap(({ title, standings: rows }, index) => {
    const [first, second] = rows;
    if (!second || !first.played) return [];
    const top = name(first.teamId);
    const table = plainName(title ?? "the table", "the table");
    const level = rows.filter((row) => row.points === first.points);
    const points = `${first.points} point${first.points === 1 ? "" : "s"}`;
    if (level.length > 1) {
      const who = level.length === 2 ? `${top} and ${name(second.teamId)}` : `${level.length} teams`;
      return [`${who} finished the week level on ${points} at the top of ${table}.`];
    }
    const previous = before[index]?.standings ?? [];
    const was = previous.find((row) => row.teamId === first.teamId);
    const tookLead = was && was.points < previous[0].points;
    const gap = first.points - second.points;
    return [`${top} ${tookLead ? "moved to the top of" : "lead"} ${table} on ${points}, ${gap} ahead of ${name(second.teamId)}.`];
  }).join(" ");
}

export function weeklyNewsSlate({ matches, teams, games, week, phase }: Issue) {
  const names = new Map(teams.map((t) => [t.id, plainName(t.name, "Unnamed team")]));
  const name = (id: string) => names.get(id) ?? "Unnamed team";
  const slate = matches.filter((m) => m.week === week && m.phase === phase)
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((m) => ({
      ...m,
      games: games.filter((g) => g.matchId === m.id).sort((a, b) => a.startTime - b.startTime || a.id.localeCompare(b.id)),
    }));
  if (!slate.length || slate.some((m) => m.status !== MATCH_STATUS.COMPLETED)) {
    throw new Error("Weekly news requires a completed round.");
  }
  const rounds = playoffTotalRounds(matches);
  const round = roundGroupLabel(slate, rounds);
  return { slate, name, rounds, round };
}

export function weeklyNews(issue: Issue, sources = weeklyNewsSlate(issue)): { title: string; body: string } {
  const { seasonName, matches, week, now } = issue;
  const { slate, name, rounds, round } = sources;
  const { headline, text } = lead(issue, slate, name);
  const shortTitle = `${round} · ${headline}`;
  const title = [
    `${shortTitle} · ${plainName(seasonName, LEAGUE_CONFIG.name)}`,
    shortTitle,
    `Week ${week} · ${headline}`,
  ].find((candidate) => candidate.length <= NEWS_LIMITS.TITLE_MAX) ?? `${round} recap`;
  const next = matches.filter((m) => m.status === MATCH_STATUS.SCHEDULED && m.scheduledAt && m.scheduledAt > now)
    .sort((a, b) => +a.scheduledAt! - +b.scheduledAt! || a.id.localeCompare(b.id))[0];
  const sections = [
    ["Inside the games", gameNotes(issue, slate, name)],
    ["Standings", standings(issue, name)],
    ["Up next", next?.scheduledAt && `${matchRoundLabel(next, rounds)} · ${name(next.homeTeamId)} vs ${name(next.awayTeamId)} · ${formatLeagueMatchTime(next.scheduledAt, "full")}`],
  ];
  // Reserve room for scores. Drop an outsize section whole instead of
  // truncating a name, sentence or score when the slate is unusually large.
  let rest = "";
  for (const [heading, content] of sections) {
    const block = `\n\n${heading}\n${content}`;
    if (content && rest.length + block.length < NEWS_LIMITS.BODY_MAX / 2) rest += block;
  }
  let body = `${text}\n\nResults`;
  for (const [i, m] of slate.entries()) {
    const slot = doubleSlotLabel(m.bracketSlot);
    const line = `\n${slot ? slot + " · " : ""}${scoreline(m, name)}${m.forfeit ? " (ruling)" : ""}`;
    if (body.length + line.length + rest.length + 40 > NEWS_LIMITS.BODY_MAX) {
      body += `\n… plus ${slate.length - i} more series.`;
      break;
    }
    body += line;
  }
  return {
    title,
    body: body + rest,
  };
}
