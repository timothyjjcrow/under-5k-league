import { FollowLink } from "@/components/follow-links";
import Link from "@/components/app-link";
import { buttonClasses } from "@/components/ui";
import type { Metadata } from "next";
import { LandscapeHeader } from "@/components/landscape/landscape-header";
import { getCastPlans } from "@/lib/cast-planning";
import { getSessionUser } from "@/lib/auth";
import { signInHref } from "@/lib/sign-in";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { streamKindLabel } from "@/lib/match-stream";
import { loadTvCoverage } from "@/lib/match-stream-service";
import { streamListingCursor } from "@/lib/result-sync-status";
import { singleSearchParam } from "@/lib/search-params";
import { getTvGuide } from "@/lib/tv-guide";
import { twitchChannelUrl } from "@/lib/twitch";
import { WatchBoard } from "./watch-board";

const title = `${LEAGUE_CONFIG.name} TV`;
export const metadata: Metadata = {
  title,
  description: "Watch live Dota 2 series, switch perspectives and catch up on the league standings.",
  alternates: { canonical: "/watch" },
};

export default async function WatchPage({
  searchParams,
}: {
  searchParams: Promise<{ channel?: string | string[]; view?: string | string[] }>;
}) {
  const [{ coverage, creators }, guide, params, viewer] = await Promise.all([loadTvCoverage(), getTvGuide(), searchParams, getSessionUser()]);
  const plans = await getCastPlans(guide.fixtures.map((fixture) => fixture.id), viewer?.id);
  const requested = singleSearchParam(params.channel)?.toLowerCase();
  const streams = (coverage?.streams ?? []).map((s) => ({
    ...s, url: twitchChannelUrl(s.login), label: streamKindLabel(s.kind),
  }));
  return (
    <div className="space-y-5" data-tv-cursor={coverage ? streamListingCursor(coverage) : undefined}>
      <LandscapeHeader scene="match" compact title={title} subtitle={guide.seasonName ?? undefined}
        action={<Link href="/highlights" className={buttonClasses("secondary")}>Highlights</Link>} />
      <WatchBoard
        streams={streams}
        follows={Object.fromEntries(creators.map(c => [c.label,
          <FollowLink key={c.subjectId} userId={viewer?.id} {...c} />,
        ]))}
        plans={plans}
        signedIn={!!viewer}
        guide={guide}
        requested={requested}
        view={params.view}
        enabled={!!coverage}
        shareHref={coverage?.choices.length
          ? viewer ? "/schedule#streams" : signInHref("/schedule#streams")
          : undefined}
      />
    </div>
  );
}
