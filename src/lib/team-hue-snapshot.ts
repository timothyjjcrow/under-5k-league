import { prisma } from "./prisma";
import { createPublicSnapshot } from "./public-cache";
import { seasonTeamHues, teamHueStyleSheet } from "./team-hues";

// Cache the finished CSS so each layout skips sorting every season and
// calculating contrast for every crest. A newly created team uses its
// fallback hue until the shared public snapshot refreshes.
const getTeamHueCss = createPublicSnapshot("team-hue-css-v1", async () => {
  const rows = await prisma.team.findMany({
    select: { id: true, seasonId: true, createdAt: true },
  });
  const teams = rows.map(({ createdAt, ...row }) => ({
    ...row,
    createdAtMs: createdAt.getTime(),
  }));
  return teamHueStyleSheet(seasonTeamHues(teams));
});

/** The crest-hue stylesheet the root layout publishes for every page. */
export function getTeamHueStyleSheet(): Promise<string> {
  return getTeamHueCss(null);
}
