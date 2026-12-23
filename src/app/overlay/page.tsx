import { getOverlayFixtures } from "@/lib/overlay-fixtures";
import { shareMetadata } from "@/lib/share-metadata";
import { GraphicsHub } from "./graphics-hub";

export const metadata = {
  ...shareMetadata("Stream graphics", "League artwork and OBS Browser sources for your stream.", "/overlay"),
  robots: { index: false, follow: false },
};

export default async function StreamGraphics({ searchParams }: {
  searchParams: Promise<{ general?: string; match?: string }>;
}) {
  const [fixtures, params] = await Promise.all([getOverlayFixtures(), searchParams]);
  return <GraphicsHub fixtures={fixtures} general={params.general === "1"} initial={params.match} />;
}
