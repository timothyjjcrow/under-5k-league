import { cache } from "react";
import { wrappedCareer } from "./career-data";
import type { SignupActivity } from "./player-activity";
import { prisma } from "./prisma";
import { wrappedStory } from "./wrapped-story";

/** Resolve one season before folding its games. The URL for a shared story
 * pins this season, even if a newer one starts before someone opens it. */
export const loadWrapped = cache(async (id: string, chosen?: string, signup?: SignupActivity) => {
  const scope = await wrappedCareer(id, chosen, signup ?? "current");
  if (!scope || !scope.view.games.length) return null;
  const { view, seasons } = scope;
  const { seasonId } = view;
  if (!seasonId) return null;
  // Only repeat teammates and opponents can earn a slide. Keep every
  // qualifying candidate in case an account has since been removed.
  const peers = [...new Set([...view.stats.teammates, ...view.stats.opponents]
    .filter(p => p.games >= 2).map(p => p.userId))];
  const [season, users] = await Promise.all([
    prisma.season.findUnique({ where: { id: seasonId }, select: { status: true, isActive: true } }),
    peers.length ? prisma.user.findMany({
      where: { id: { in: peers } }, select: { id: true, name: true },
    }) : [],
  ]);
  if (!season) return null;
  const story = wrappedStory(view, new Map(users.map(u => [u.id, { ...u, avatar: null }])),
    !season.isActive || season.status === "COMPLETE");
  return story ? { story, seasons, seasonId } : null;
});
