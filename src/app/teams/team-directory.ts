import { parseHeroList, type Hero } from "@/lib/heroes";
import { profileMatch, profileMatchState } from "@/lib/profile-match";
import { resultFor, type TeamMatchLike } from "@/lib/team-matches";
import { matchRoundLabel, type SlateMatch } from "@/lib/schedule";

// Use the same decorative hero on a team's card and profile. In a tie,
// prefer the captain's first choice, then the rest of the roster in order.
// Unrecognised text never becomes part of an image URL.
export function rosterHero(
  memberIds: readonly string[],
  registrations: readonly { userId: string; favoriteHeroes: string | null }[],
) {
  const byMember = new Map(registrations.map((r) => [r.userId, r.favoriteHeroes]));
  const counts = new Map<Hero, number>();
  for (const id of memberIds) {
    for (const hero of parseHeroList(byMember.get(id)).matched) {
      counts.set(hero, (counts.get(hero) ?? 0) + 1);
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

type Fixture = SlateMatch & TeamMatchLike & {
  bracketSlot: string | null;
  forfeit: boolean;
};

export function rosterMatch(
  teamId: string,
  matches: Fixture[],
  nowMs: number,
  active: boolean,
  playoffRounds: number,
) {
  const mine = matches.filter((m) => m.homeTeamId === teamId || m.awayTeamId === teamId);
  const match = profileMatch(mine, nowMs, active);
  if (!match) return null;
  const home = match.homeTeamId === teamId;
  const state = profileMatchState(match, nowMs);
  const done = match.status === "COMPLETED";
  const score = home
    ? `${match.homeScore}–${match.awayScore}`
    : `${match.awayScore}–${match.homeScore}`;
  const result = { W: "Won", D: "Drew", L: "Lost" }[resultFor(teamId, match)];
  return {
    id: match.id,
    opponentId: home ? match.awayTeamId : match.homeTeamId,
    round: matchRoundLabel(match, playoffRounds),
    state,
    kickoff: state === "Next series" ? match.scheduledAt : null,
    score: done
      ? `${result} ${score}${match.forfeit ? " · Forfeit" : ""}`
      : match.status === "LIVE" ? score : null,
  };
}
