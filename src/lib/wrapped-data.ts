import { cache } from "react";
import { careerSeasons, careerView, loadCareer } from "./career-data";
import type { SignupActivity } from "./player-activity";
import { prisma } from "./prisma";
import { wrappedStory } from "./wrapped-story";

/** Resolve one season before folding its games. The URL for a shared story
 * pins this season, even if a newer one starts before someone opens it. */
export const loadWrapped = cache(async (id: string, chosen?: string, signup?: SignupActivity) => {
  const data = await loadCareer(id, signup ?? "current");
  if (!data) return null;
  const played = new Set(data.games.map(({ game }) => game.match.seasonId));
  const seasons = careerSeasons(data).filter(s => played.has(s.id));
  const seasonId = chosen ?? seasons[0]?.id;
  if (!seasonId || !played.has(seasonId)) return null;
  const view = careerView(data, seasonId);
  if (!view) return null;
  const peers = [...new Set([...view.stats.teammates, ...view.stats.opponents].map(p => p.userId))];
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
