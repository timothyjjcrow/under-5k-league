import { getOverlayFixtures } from "@/lib/overlay-fixtures";
import { shareMetadata } from "@/lib/share-metadata";
import { LandscapeHeader } from "@/components/landscape/landscape-header";
import { StreamNav } from "@/app/watch/tv-nav";
import { GraphicsHub } from "./graphics-hub";

export const metadata = {
  ...shareMetadata("OBS graphics", "League artwork and OBS Browser sources for your stream.", "/overlay"),
  robots: { index: false, follow: false },
};

export default async function StreamGraphics({ searchParams }: {
  searchParams: Promise<{ general?: string; match?: string }>;
}) {
  const [fixtures, params] = await Promise.all([getOverlayFixtures(), searchParams]);
  return <div className="space-y-4">
    <LandscapeHeader scene="match" compact detail title="Stream a match"
      subtitle="League artwork and scoreboards for your stream. No Twitch link needed." />
    <StreamNav current="graphics" />
    <GraphicsHub fixtures={fixtures} general={params.general === "1"} initial={params.match} />
  </div>;
}
