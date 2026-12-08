import { HARD_MMR_CEILING } from "./constants";
import { createShortLivedMemo } from "./short-lived-memo";
import { prisma } from "./prisma";
import { inhouseBanRefusalFor } from "./inhouse-ban-service";
import { inhouseFixedMmr, inhouseJoinRefusalBeforeTyping } from "./inhouse-mmr-cap";
import { loadInhouseJoinFacts } from "./inhouse-service";
import { formatMmrRange, mmrRangeForRankTier, rankMedalName } from "./rank";

/** The same current eligibility shown on first render and on room refreshes. */
export async function loadInhouseJoinEligibility(userId: string) {
  const checkedAt = Date.now();
  const [joinFacts, banRefusal] = await Promise.all([
    loadInhouseJoinFacts(userId),
    inhouseBanRefusalFor(prisma, userId),
  ]);
  const fixedMmr = inhouseFixedMmr(joinFacts);
  const rankTier = joinFacts.rankTier;
  // A banned player, or one over the MMR cap, gets the reason in place of
  // Join (the room offers no join the server refuses), and no note on typing
  // an MMR. The ban comes first, as in joinQueue.
  const joinRefusal =
    banRefusal ?? inhouseJoinRefusalBeforeTyping(joinFacts);
  const mmrWindow =
    fixedMmr || joinRefusal ? null : mmrRangeForRankTier(rankTier);
  // The window as far as the cap, which refuses anything typed over it.
  const shownWindow = mmrWindow && {
    min: mmrWindow.min,
    max: Math.min(mmrWindow.max ?? HARD_MMR_CEILING, HARD_MMR_CEILING),
  };
  const mmrHint = shownWindow
    ? `Your ${rankMedalName(rankTier)} medal puts you around ${formatMmrRange(shownWindow)} MMR — ${
        shownWindow.min > 0
          ? `a typed value outside that range is set to ${shownWindow.min}`
          : "a typed value outside that range is treated as unknown"
      }, and inhouses take nobody over ${HARD_MMR_CEILING}. If you sign up for a league season, your signup MMR is used instead.`
    : null;

  return { userId, checkedAt, fixedMmr, mmrHint, joinRefusal };
}
export type InhouseJoinEligibility = Awaited<ReturnType<typeof loadInhouseJoinEligibility>>;

// Multiple tabs can poll for the same signed-in player. Keep only the display
// calculation here; the actual queue action always reads current eligibility.
const recentEligibility = createShortLivedMemo<InhouseJoinEligibility>({
  ttlMs: 5_000,
  maxEntries: 256,
});

export function pollInhouseJoinEligibility(userId: string) {
  return recentEligibility.get(userId, Date.now(), () => loadInhouseJoinEligibility(userId));
}
