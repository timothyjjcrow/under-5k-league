import { setCastInterest } from "@/app/actions/cast-planning";
import { ActionForm, SubmitButton } from "@/components/action-form";
import Link from "@/components/app-link";
import { buttonClasses, textLink } from "@/components/ui";
import type { CastListing } from "@/lib/cast-planning";
import { signInHref } from "@/lib/sign-in";
import { hasPrimary } from "@/lib/tv-plans";

const button = buttonClasses("secondary", "sm", "min-h-11 sm:min-h-9");
const link = textLink("inline-flex min-h-11 items-center text-sm");

/** One server-projected listing drives the controls everywhere. Interest
 * doesn't opt anyone into a DM. Either DM counts as interest, and removing
 * interest also cancels any pending alerts. */
export function ViewerActions({ listing, viewerId, live = false, expanded = false, returnTo, signInHere = true }: {
  listing: CastListing;
  viewerId?: string;
  live?: boolean;
  expanded?: boolean;
  returnTo?: string;
  /** False in a list that asks a guest to sign in once, above its rows. */
  signInHere?: boolean;
}) {
  const { matchId, scheduledAt, watching, reminder, liveReminder } = listing;
  const back = returnTo ?? "/matches/" + encodeURIComponent(matchId) + "#cast-plans";
  const open = !live && !hasPrimary(listing);
  const canRemind = listing.remindersEnabled && listing.discordLinked;
  const canAlert = liveReminder || (!live && canRemind && !listing.liveAttempted);
  const canKickoff = reminder || (canRemind && !listing.attempted);
  const linkDiscord = listing.canLinkDiscord && !live;
  const studio = "/watch/studio?match=" + encodeURIComponent(matchId);
  const creator = <Link href={studio} className={link}>
    {listing.ownKind ? "Manage my cast" : open ? "Volunteer to cast" : "Stream this match"} →
  </Link>;
  if (!viewerId) return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      {!live && signInHere && <Link href={signInHref(back)} className={button}>
        {open ? "Sign in to ask for a stream" : listing.remindersEnabled ? "Sign in for reminders" : "Sign in to follow"}
      </Link>}
      {creator}
    </div>
  );
  const fields = { viewerId, matchId, scheduledAt };
  const interest = (!live || watching) && (
    <ActionForm action={setCastInterest} hidden={{ ...fields, intent: watching ? "remove" : "interested" }}>
      <SubmitButton size="sm" className="min-h-11 sm:min-h-9" variant={watching ? "secondary" : expanded ? "primary" : "accent"}
        aria-pressed={watching} confirm={reminder || liveReminder
          ? "Remove your interest and cancel your viewing alerts for this series?" : undefined}>
        {watching ? "Remove interest" : open ? "Ask for a stream" : "I’m interested"}
      </SubmitButton>
    </ActionForm>
  );
  const alert = canAlert && (
    <ActionForm action={setCastInterest} hidden={{ ...fields, intent: liveReminder ? "mute-live" : "live" }}>
      <SubmitButton size="sm" className="min-h-11 sm:min-h-9" variant={liveReminder || open ? "secondary" : "primary"}
        aria-pressed={liveReminder}>
        {liveReminder ? "Cancel live alert" : "Notify me when live"}
      </SubmitButton>
    </ActionForm>
  );
  const kickoff = canKickoff && (
    <ActionForm action={setCastInterest} hidden={{ ...fields, intent: reminder ? "mute" : "remind" }}>
      <SubmitButton size="sm" className="min-h-11 sm:min-h-9" variant="secondary" aria-pressed={reminder}>
        {reminder ? "Cancel kickoff reminder" : "Remind me at kickoff"}
      </SubmitButton>
    </ActionForm>
  );
  const connect = linkDiscord && (
    <a href={"/api/auth/discord?" + new URLSearchParams({ next: back })} className={button}>
      Link Discord for reminders
    </a>
  );
  // Give the verified broadcast priority once a caster is confirmed. Keep
  // the less common choices together without cluttering a list of fixtures.
  const lead = !open && (alert || connect);
  const extras = <>
    {lead ? interest : alert || connect}
    {kickoff}
  </>;
  const description = (
    <p className="text-xs leading-relaxed text-muted">
      {open ? "Streamers see how many people asked. " : ""}
      Only the interest count is public.
      {(canAlert || canKickoff) && (listing.remindersEnabled
        ? " Discord alerts count as interest. A live alert waits for a verified stream. A kickoff reminder arrives at the scheduled start, even without a stream."
        : " Discord reminders are unavailable. You can still cancel your saved alerts.")}
      {listing.attempted && " Your kickoff reminder has already been processed."}
      {listing.liveAttempted && " Your live alert has already been processed."}
    </p>
  );
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
      {lead || interest}
      {expanded && extras}
      {creator}
      {expanded ? <div className="basis-full">{description}</div> : (canAlert || canKickoff || linkDiscord || listing.attempted || listing.liveAttempted) && (
        <details className="min-w-0 open:basis-full">
          <summary className="w-fit cursor-pointer py-3 text-xs font-semibold text-muted hover:text-fg">
            {reminder ? "Kickoff reminder on" : "More options"}
          </summary>
          <div className="flex flex-wrap items-center gap-2 pb-2">{extras}{description}</div>
        </details>
      )}
    </div>
  );
}
