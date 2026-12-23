import { maxBid, teamNeed } from "./draft";
import { averageMmr } from "./pool-stats";
import type { PracticeRoster } from "./practice-types";
import { DOTA_ROLES, parseRoles } from "./roles";

export type PracticeFit = ReturnType<typeof practiceFit>;

/** Find a simultaneous lineup, rather than counting a flex player twice.
 * Signup roles are an unordered set. Keep a single assignment per occupied
 * mask, since future players can only use the remaining positions. */
export function practiceFit(team: PracticeRoster, teamSize: number) {
  const entries = team.members.map(({ player, price }) => ({
    player, price, roles: parseRoles(player.roles),
  }));
  type Entry = typeof entries[number];
  const options = new Map<number, (Entry | null)[]>([[0, DOTA_ROLES.map(() => null)]]);
  // Give specialists priority over a flex player when either could fill
  // the same slot. Stable ties keep the earlier purchase.
  for (const member of [...entries].sort((a, b) => a.roles.length - b.roles.length)) {
    for (const [mask, picks] of [...options]) {
      for (const role of member.roles) {
        const index = Number(role) - 1;
        const next = mask | (1 << index);
        if (options.has(next)) continue;
        const lineup = [...picks];
        lineup[index] = member;
        options.set(next, lineup);
      }
    }
  }
  const lineups = [...options.values()];
  const covered = Math.max(...lineups.map(lineup => lineup.filter(Boolean).length));
  const best = lineups.filter(lineup => lineup.filter(Boolean).length === covered);
  const assignments = DOTA_ROLES.map((role, i) => ({ role, member: best[0][i] }));
  const unmatched = entries.filter(entry => !best[0].includes(entry));
  const vacancies = teamNeed(teamSize, entries.length);
  const target = Math.min(teamSize, DOTA_ROLES.length);
  // Every position left open in ANY optimal lineup is a useful next buy.
  // Signing a support may let the current support switch to offlane.
  const nextRoles = vacancies && covered < target
    ? DOTA_ROLES.filter((_, i) => best.some(lineup => !lineup[i])).map(role => role.key)
    : [];
  const missing = DOTA_ROLES.filter(role => !entries.some(e => e.roles.includes(role.key)));
  const known = entries.filter(e => e.player.mmr != null && e.player.mmr > 0);
  const purchases = entries.filter(e => e.player.id !== team.captain.id);
  const spent = team.budget - team.remaining;
  const ceiling = maxBid({ id: team.id, budget: team.remaining, rosterCount: entries.length }, teamSize);
  return {
    team, assignments, unmatched, nextRoles, covered, missing, target, vacancies, spent, ceiling,
    size: entries.length,
    known: known.length,
    average: averageMmr(known.map(e => ({ mmr: e.player.mmr! }))) || null,
    perPurchase: purchases.length ? spent / purchases.length : null,
    perSeat: vacancies ? team.remaining / vacancies : null,
  };
}
