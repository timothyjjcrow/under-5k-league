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
import { requestedSeries } from "@/lib/tv-selection";
import { followSettings } from "@/lib/follow-service";
import { seriesContext } from "./series-context";
import { getSubmissionOptions } from "@/lib/highlight-eligibility";
import { HighlightForm } from "../matches/[id]/highlight-form";
import { WatchBoard } from "./watch-board";

const title = `${LEAGUE_CONFIG.name} TV`;
export const metadata: Metadata = {
  title,
  description: "Watch league matches and Dota 2 player streams, switch perspectives and catch up on the standings.",
  alternates: { canonical: "/watch" },
};

export default async function WatchPage({
  searchParams,
}: {
  searchParams: Promise<{ clip?: string | string[]; match?: string | string[]; channel?: string | string[]; view?: string | string[] }>;
}) {
  const [{ coverage, creators }, guide, params, viewer] = await Promise.all([loadTvCoverage(), getTvGuide(), searchParams, getSessionUser()]);
  const live = new Set(coverage?.streams.map(s => s.match.id));
  const match = requestedSeries(params.match);
  const clip = match && singleSearchParam(params.clip) === "1" && live.has(match) ? match : null;
  const [plans, context, settings, options] = await Promise.all([
    getCastPlans(guide.fixtures.map((fixture) => fixture.id), viewer?.id),
    seriesContext(guide.fixtures.filter(f => live.has(f.id))),
    viewer && creators.length ? followSettings(viewer.id) : null,
    viewer && clip ? getSubmissionOptions(clip) : [],
  ]);
  const following = creators.filter(c => settings?.rules.some(r =>
    r.kind === "streamer" && r.subjectId === c.subjectId)).map(c => c.label);
  const requested = singleSearchParam(params.channel)?.toLowerCase();
  const matches = (coverage?.streams ?? []).map((s) => ({
    ...s, url: twitchChannelUrl(s.login), label: streamKindLabel(s.kind),
  }));
  const players = (coverage?.players ?? []).map((s) => ({
    ...s, url: twitchChannelUrl(s.login), label: "Dota 2", match: null,
  }));
  const sharePage = (href: string) => viewer ? href : signInHref(href);
  return (
    <div className="space-y-5" data-tv-cursor={coverage ? streamListingCursor(coverage) : undefined}>
      <LandscapeHeader scene="match" compact title={title} subtitle={guide.seasonName ?? undefined}
        action={<Link href="/watch/studio" className={buttonClasses("accent", "sm", "min-h-11")}>Stream studio</Link>} />
      <WatchBoard
        streams={[...matches, ...players]}
        follows={Object.fromEntries(creators.map(c => [c.label,
          <FollowLink key={c.subjectId} userId={viewer?.id} {...c} />,
        ]))}
        plans={plans}
        signedIn={!!viewer}
        guide={guide}
        requested={requested}
        view={params.view}
        enabled={!!coverage}
        match={match}
        clip={clip}
        form={clip && options.length > 0 ? <HighlightForm key={clip} matchId={clip} options={options} angle={null} /> : null}
        context={context}
        following={following}
        shareHref={coverage ? sharePage("/me#profile-streaming") : undefined}
        matchHref={coverage?.choices.length ? sharePage("/schedule#streams") : undefined}
      />
    </div>
  );
}
