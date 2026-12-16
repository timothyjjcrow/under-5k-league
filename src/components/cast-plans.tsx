import { setCastInterest, setCastPlan } from "@/app/actions/cast-planning";
import { ActionForm, SubmitButton } from "@/components/action-form";
import Link from "@/components/app-link";
import { LocalTime } from "@/components/local-time";
import { Badge, Card, CardBody, CardHeader, buttonClasses, textLink } from "@/components/ui";
import type { CastListing } from "@/lib/cast-planning";
import { discordLinkingConfigured } from "@/lib/discord-oauth";
import { STREAM_EARLY_MS, STREAM_KINDS, streamKindLabel } from "@/lib/match-stream";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { signInHref } from "@/lib/sign-in";

export function CastPlans({
  listing, viewerId, shareOpen, sharing,
}: {
  listing: CastListing;
  viewerId?: string;
  shareOpen: boolean;
  sharing: boolean;
}) {
  const { matchId, scheduledAt, ownKind, casters, watching, reminder } = listing;
  const fields = { matchId, scheduledAt, viewerId: viewerId ?? "" };
  const opens = new Date(Date.parse(scheduledAt) - STREAM_EARLY_MS);
  const back = "/matches/" + encodeURIComponent(matchId) + "#cast-plans";
  return (
    <Card id="cast-plans" className="scroll-mt-24">
      <CardHeader headingLevel={2} title="Broadcast plans"
        action={<Badge tone={listing.interested ? "accent" : "neutral"} aria-live="polite">{listing.interested} interested</Badge>}
        subtitle={<LocalTime ts={Date.parse(scheduledAt)} variant="full" initial={formatLeagueMatchTime(new Date(scheduledAt), "full")} />} />
      <CardBody className="space-y-4 text-sm">
        {casters.length ? (
          <ul className="flex flex-wrap gap-2">
            {casters.map(({ name, kind }, index) => (
              <li key={index} className="min-w-0 rounded-lg border border-info/30 bg-info/5 px-3 py-2 [overflow-wrap:anywhere]">
                <span className="font-semibold">{name}</span> · {streamKindLabel(kind)}
              </li>
            ))}
          </ul>
        ) : <p className="text-muted">Nobody has signed up to cover this series yet.</p>}
        {!viewerId ? (
          <Link href={signInHref(back)} className={buttonClasses("secondary", "sm")}>Sign in to cast or follow</Link>
        ) : (
          <div className="grid gap-4 border-t border-line-soft pt-4 lg:grid-cols-2">
            <section className="min-w-0 space-y-2" aria-label="Watch this series">
              <h3 className="font-semibold">Want to watch?</h3>
              <div className="flex flex-wrap items-center gap-2">
                <ActionForm action={setCastInterest} hidden={{ ...fields, intent: watching ? "remove" : "interested" }}>
                  <SubmitButton size="sm" variant={watching ? "secondary" : "primary"} aria-pressed={watching}
                    confirm={reminder ? "Remove your interest and cancel the Discord kickoff reminder?" : undefined}>
                    {watching ? "Remove interest" : "I’m interested"}
                  </SubmitButton>
                </ActionForm>
                {reminder || (listing.remindersEnabled && listing.discordLinked && !listing.attempted) ? (
                  <ActionForm action={setCastInterest} hidden={{ ...fields, intent: reminder ? "mute" : "remind" }}>
                    <SubmitButton size="sm" variant="secondary" aria-pressed={reminder}>
                      {reminder ? "Cancel reminder" : "Remind me on Discord"}
                    </SubmitButton>
                  </ActionForm>
                ) : listing.remindersEnabled && !listing.attempted && !listing.discordLinked && discordLinkingConfigured() ? (
                  <a href={"/api/auth/discord?" + new URLSearchParams({ next: back })}
                    className={textLink("inline-flex min-h-11 items-center")}>Link Discord for reminders</a>
                ) : null}
              </div>
              <p className="text-xs leading-relaxed text-muted">
                {reminder && !listing.remindersEnabled ? "Discord reminders are currently unavailable. You can still cancel your saved reminder."
                  : reminder ? "You’ll get one Discord DM at the scheduled start, even if nobody streams. Removing interest also cancels it."
                  : listing.attempted ? "The reminder for this series has already been attempted."
                  : "Only the count is public. Marking interest alone sends no messages."}
                {!reminder && !listing.attempted && listing.remindersEnabled && listing.discordLinked &&
                  " A reminder also marks interest and sends one DM at the scheduled start, even without a stream."}
              </p>
            </section>
            <section className="min-w-0 space-y-2" aria-label="Plan coverage">
              <h3 className="font-semibold">{ownKind ? "Your planned broadcast" : "Want to stream?"}</h3>
              {!listing.twitchLinked ? (
                <a href={"/api/auth/twitch?" + new URLSearchParams({ match: matchId, plan: "1" })}
                  className={buttonClasses("secondary", "sm")}>Connect Twitch to plan a cast</a>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <ActionForm key={ownKind ?? "new"} action={setCastPlan} hidden={{ ...fields, previousKind: ownKind ?? "" }}
                    className="flex min-w-0 flex-wrap items-center gap-2">
                    <select name="kind" aria-label="Planned stream type" defaultValue={ownKind ?? "commentary"}
                      className="h-11 min-w-0 rounded-lg border border-line bg-surface-2 px-2 text-base sm:h-10 sm:text-sm">
                      {STREAM_KINDS.map((kind) => <option key={kind} value={kind}>{streamKindLabel(kind)}</option>)}
                    </select>
                    <SubmitButton size="sm" variant={ownKind ? "secondary" : "primary"}>
                      {ownKind ? "Update plan" : "Plan to stream"}
                    </SubmitButton>
                  </ActionForm>
                  {ownKind && (
                    <ActionForm action={setCastPlan} hidden={{ ...fields, kind: "cancel", previousKind: ownKind }}>
                      <SubmitButton size="sm" variant="ghost">Cancel plan</SubmitButton>
                    </ActionForm>
                  )}
                </div>
              )}
              <p className="text-xs leading-relaxed text-muted">
                Plans show your league name and perspective.{" "}
                {sharing ? "Your live sharing controls are separate. Canceling a plan leaves sharing on."
                  : shareOpen ? "You can share this match now and start your Dota 2 broadcast on Twitch."
                  : <>Sharing opens one hour before kickoff, at{" "}
                    <LocalTime ts={opens.getTime()} variant="full" initial={formatLeagueMatchTime(opens, "full")} />.</>}
              </p>
              {listing.twitchLinked && (ownKind || shareOpen) && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  {shareOpen && <Link className={buttonClasses("secondary", "sm")} href="#streams">
                    {sharing ? "Manage live sharing" : "Go to stream controls"}
                  </Link>}
                  {ownKind && <Link className={textLink("inline-flex min-h-11 items-center")} href="/me#profile-obs">Set up OBS</Link>}
                </div>
              )}
            </section>
          </div>
        )}
      </CardBody>
    </Card>
  );
}
