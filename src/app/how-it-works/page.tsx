import { LandscapeHeader } from "@/components/landscape/landscape-header";
import Link from "@/components/app-link";
import { prisma } from "@/lib/prisma";
import { getActiveSeason } from "@/lib/season";
import { getSessionUser } from "@/lib/auth";
import { shareMetadata } from "@/lib/share-metadata";
import { SteamJoin } from "@/components/steam-sign-in";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import {
  LEAGUE_NAME_MEANING,
  eligibilityText,
  howItWorksAction,
  resultsCopy,
  standinSignupOpen,
} from "@/lib/how-it-works";
import {
  pollCanDecideMatchNight,
  pollDecidesMatchNight,
  seasonMatchNightLabel,
} from "@/lib/match-night";
import { matchNightPollOpen } from "@/lib/match-night-poll-service";
import { DRAFT_PASSED_LABEL, MATCH_NIGHT_POLL_LABEL, leaguePitch } from "@/lib/season-copy";
import { Countdown } from "@/components/countdown";
import { MatchNightPollNote } from "@/components/match-night-poll/poll-note";
import { signupDiscordPolicy } from "@/lib/discord-roles";
import { signupStepDetail } from "@/lib/signup-discord";
import { SEASON_STATUS } from "@/lib/constants";
import { LocalTime } from "@/components/local-time";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { cn } from "@/lib/utils";
import { GuideTabs } from "./guide-tabs";
import { RankGuide } from "./rank-guide";
import {
  Card,
  CardBody,
  CardHeader,
  DiscordButton,
  LinkArrow,
  buttonClasses,
  textLink,
} from "@/components/ui";

// The same sentence Home and the site-wide link preview open with.
const PITCH = leaguePitch();

export const metadata = shareMetadata("How it works", PITCH, "/how-it-works");

// Whether results can come in by themselves depends on the season's league
// ticket, so the last step and the recording answer are built per request
// (resultsCopy). The first step names the Discord a signup needs here
// (signupStepDetail).
type Step = {
  title: string;
  guide: { href: string; label: string };
  also?: { href: string; label: string };
  active: boolean;
  detail: string;
};

function steps(results: string, signup: string, phase?: string): Step[] {
  return [
    {
      title: "Sign up",
      guide: { href: "/rules#signups", label: "Signup rules" },
      active: phase === SEASON_STATUS.SIGNUPS,
      detail: signup,
    },
    {
      title: "Draft night",
      guide: { href: "/rules#draft", label: "Auction rules" },
      also: { href: "/draft/practice", label: "Practice auction" },
      active: phase === SEASON_STATUS.DRAFT,
      detail:
        "Captains take turns nominating players and bid for them in a live auction. When it ends, you have a team.",
    },
    {
      title: "Weekly matches and playoffs",
      guide: { href: "/rules#match-night", label: "Match night rules" },
      active: phase === SEASON_STATUS.REGULAR_SEASON || phase === SEASON_STATUS.PLAYOFFS,
      detail: `Your team plays one series every match night. ${results}`,
    },
  ];
}

function faq(recording: string) {
  return [
    {
      question: "Do I need to bring a team?",
      answer:
        "No. Everyone signs up on their own and captains build the teams in the draft. Your roles and heroes help them see where you fit.",
    },
    {
      question: "How much time does it take?",
      answer:
        "Draft night, then one match night a week for the season. If you'll miss one, press \"Can't make it\" on your match early so your captain can find a standin.",
    },
    {
      question: "How do our games get recorded?",
      answer: recording,
    },
    {
      question: "Can I follow along without playing?",
      answer:
        <>Yes. Open <Link href="/watch" className={textLink()}>{LEAGUE_CONFIG.name} TV</Link> to see who’s live,
          watch a match or put two streams side by side. Choose <Link href="/watch?tab=upcoming" className={textLink()}>Upcoming</Link> to
          ask for a stream or set a reminder. Find full games and clips in <Link href="/watch/archive" className={textLink()}>Replays</Link>.
          Sign in with Steam to play fantasy and pick’em while they’re open.</>,
    },
    {
      question: "Can I cast or stream league matches?",
      answer:
        <>Yes. Open <Link href="/watch/studio" className={textLink()}>Stream a match</Link> to connect Twitch and
          volunteer for a game. Start your Dota 2 broadcast on Twitch, then share the match from your studio.
          You can also list your own Dota 2 games on TV.{" "}
          <Link href="/overlay" className={textLink()}>Get OBS stream graphics</Link> without linking Twitch.
          Pick a match to include team logos, scores and player cards.</>,
    },
  ];
}

export default async function HowItWorksPage() {
  const [season, user] = await Promise.all([
    getActiveSeason(),
    getSessionUser(),
  ]);
  const [registration, membership, fixtures, pollOpen] = await Promise.all([
    season && user
      ? prisma.registration.findUnique({
          where: {
            seasonId_userId: { seasonId: season.id, userId: user.id },
          },
          select: { status: true },
        })
      : null,
    season && user
      ? prisma.teamMember.findFirst({
          where: { seasonId: season.id, userId: user.id },
          select: { teamId: true },
        })
      : null,
    // The night /me and Schedule print comes from the fixtures once they
    // have kickoffs (lib/match-night), so this page reads them too.
    season
      ? prisma.match.findMany({
          where: { seasonId: season.id, scheduledAt: { not: null } },
          select: { scheduledAt: true, status: true },
        })
      : [],
    pollCanDecideMatchNight(season) ? matchNightPollOpen() : false,
  ]);
  // While a match-night poll is choosing the night, the page says so, as
  // Home does, instead of printing a time the vote may change.
  const pollDecidesNight = pollDecidesMatchNight(season, fixtures, pollOpen);

  const results = resultsCopy(season ? !!season.dotaLeagueId : null);
  const action = howItWorksAction({
    phase: season?.status ?? null,
    seasonName: season?.name ?? null,
    signedIn: user !== null,
    registrationStatus: registration?.status ?? null,
    onRoster: membership !== null,
    hasDiscord: Boolean(LEAGUE_CONFIG.discordInviteUrl),
  });
  const button =
    action.kind === "sign-in" ? (
      <SteamJoin next={action.next} size="lg">
        {action.label} <LinkArrow />
      </SteamJoin>
    ) : action.kind === "link" ? (
      <Link href={action.href} className={buttonClasses("primary", "lg")}>
        {action.label} <LinkArrow />
      </Link>
    ) : action.kind === "discord" ? (
      <DiscordButton size="lg" />
    ) : (
      <Link href="/news" className={buttonClasses("secondary", "lg")}>
        League news <LinkArrow />
      </Link>
    );
  const seasonStage = season?.status;
  const windowLabel = seasonStage === SEASON_STATUS.SIGNUPS
    ? "Player and standin signups open"
    : standinSignupOpen({ phase: seasonStage ?? null, registrationStatus: null })
      ? "Standin signups open"
      : "Between seasons";

  return (
    <div className="mx-auto max-w-5xl">
      <LandscapeHeader
        scene="trail"
        guide
        eyebrow={
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-medium">
            {season && <span className="text-muted [overflow-wrap:anywhere]">{season.name}</span>}
            <span className="inline-flex items-center gap-1.5 text-accent">
              <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-current" />
              {windowLabel}
            </span>
          </div>
        }
        title="How it works"
        subtitle={`${PITCH} ${LEAGUE_NAME_MEANING}`}
        action={button}
      />
      <GuideTabs active="how" />

      <Card>
        <CardHeader
          title="Before you sign up"
          headingLevel={2}
          className="items-center gap-x-2 py-0 [&>div]:basis-32"
          action={<a className={textLink("inline-flex min-h-11 items-center text-sm")} href="#faq">Questions ↓</a>}
        />
        <CardBody>
          <dl className="grid grid-cols-1 gap-4 text-sm md:grid-cols-3 md:gap-6">
            <div className="min-w-0">
              <dt className="font-semibold">Who can join</dt>
              <dd className="mt-1 leading-relaxed text-muted">
                {/* Between seasons there is no review threshold to quote:
                    each season sets its own, so only the hard ceiling,
                    which never changes, is stated. */}
                {eligibilityText(season?.maxMmr ?? 0)}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="font-semibold">When and where</dt>
              <dd className="mt-1 leading-relaxed text-muted">
                <strong className="font-semibold text-fg">
                  {pollDecidesNight
                    ? `Match night: ${MATCH_NIGHT_POLL_LABEL}`
                    : seasonMatchNightLabel(season, fixtures)}
                </strong>
                .{" "}
                {pollDecidesNight ? (
                  <>
                    <MatchNightPollNote />{" "}
                  </>
                ) : null}
                Games are on {LEAGUE_CONFIG.gameServerRegion} servers. The{" "}
                <Link href="/schedule" className={textLink("underline underline-offset-2")}>schedule</Link>{" "}
                shows every kickoff in your local time.
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="font-semibold">Can&apos;t play every week?</dt>
              <dd className="mt-1 leading-relaxed text-muted">
                <Link href="/standins" className={textLink("underline underline-offset-2")}>Standins</Link>{" "}
                cover a match when a team is short. You can register until
                the playoffs end. Or play{" "}
                <Link href="/inhouse" className={textLink("underline underline-offset-2")}>
                  inhouses
                </Link>
                , pick-up games with no season to commit to.
              </dd>
            </div>
          </dl>
        </CardBody>
        <RankGuide maxMmr={season?.maxMmr ?? 0} />
      </Card>

      <section id="join" aria-labelledby="steps-title" className="mt-5 scroll-mt-24">
        <h2 id="steps-title" className="mb-3 font-display text-xl font-semibold">
          A season in three steps
        </h2>
        <ol className="grid overflow-hidden rounded-xl border border-line bg-surface md:grid-cols-3">
          {steps(results.step, signupStepDetail(signupDiscordPolicy()), seasonStage).map((step, index) => {
            const active = step.active;
            return (
              <li key={step.title} aria-current={active ? "step" : undefined}
                className={cn(
                  "flex min-w-0 flex-col border-line-soft px-4 pb-1 pt-4 max-md:not-first:border-t md:not-first:border-l",
                  active && "bg-linear-to-br from-accent/10 to-transparent",
                )}>
                <div className="flex items-center gap-2.5">
                  <span aria-hidden className={cn(
                    "grid size-7 shrink-0 place-items-center rounded-full font-display text-sm font-semibold",
                    active ? "bg-accent text-bg" : "border border-line bg-surface-2 text-muted",
                  )}>
                    {index + 1}
                  </span>
                  <h3 className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 font-semibold leading-snug">
                    {step.title}
                    {active && <span aria-hidden className="text-xs font-medium text-accent">Now</span>}
                  </h3>
                </div>
                {index === 1 && season?.draftAt && seasonStage === SEASON_STATUS.SIGNUPS ? (
                  <p className="mt-2 text-sm font-medium text-info">
                    <LocalTime ts={season.draftAt.getTime()} variant="full" initial={formatLeagueMatchTime(season.draftAt, "full")} />
                    <Countdown targetMs={season.draftAt.getTime()} eventLabel="Draft" passedLabel={DRAFT_PASSED_LABEL} />
                  </p>
                ) : null}
                <p className="mt-2 flex-1 text-sm leading-relaxed text-muted">
                  {step.detail}
                </p>
                <Link href={step.guide.href} className={textLink("inline-flex min-h-11 items-center gap-1 self-start text-sm")}>
                  {step.guide.label} <LinkArrow />
                </Link>
                {step.also ? (
                  <Link href={step.also.href} data-practice-entry className={textLink("inline-flex min-h-11 items-center gap-1 self-start text-sm")}>
                    {step.also.label} <LinkArrow />
                  </Link>
                ) : null}
              </li>
            );
          })}
        </ol>
      </section>

      <Card id="faq" className="mt-6 scroll-mt-24">
        <CardHeader
          title="Questions"
          headingLevel={2}
        />
        <ul className="divide-y divide-line-soft">
          {faq(results.faq).map((item) => (
            <li key={item.question}>
              <details className="group">
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-5 py-3 text-sm font-medium hover:bg-surface-2/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60 [&::-webkit-details-marker]:hidden">
                  {item.question}
                  <span
                    aria-hidden="true"
                    className="shrink-0 text-muted transition-transform group-open:rotate-45 motion-reduce:transition-none"
                  >
                    +
                  </span>
                </summary>
                <p className="px-5 pb-4 text-sm leading-relaxed text-muted">
                  {item.answer}
                </p>
              </details>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
