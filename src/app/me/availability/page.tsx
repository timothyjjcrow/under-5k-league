import { cache } from "react";
import { redirect } from "next/navigation";
import Link from "@/components/app-link";
import { Badge, Card, textLink } from "@/components/ui";
import { getSessionUser } from "@/lib/auth";
import { listAwayFixtures } from "@/lib/availability-service";
import { personalHours } from "@/lib/play-time-service";
import { signInHref } from "@/lib/sign-in";
import { ScheduleEditor } from "./schedule-editor";

// Keep the initial local date stable across server retries and hydration.
const requestClock = cache(() => Date.now());

export const metadata = { title: "My availability", robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer" };

export default async function AvailabilityPage() {
  const user = await getSessionUser();
  if (!user) redirect(signInHref("/me/availability"));
  // The Away dates card is on /me only while there is a match to miss.
  const [saved, away] = await Promise.all([personalHours(user.id), listAwayFixtures(user.id, requestClock())]);
  return (
    <div className="space-y-5 [overflow-wrap:anywhere]">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <Badge tone="accent">Private schedule</Badge>
          <h1 className="mt-2 font-display text-3xl font-semibold">When can you play?</h1>
        </div>
        <Link href="/me" className={textLink("inline-flex min-h-11 items-center text-sm")}>My account →</Link>
      </header>
      <Card className="space-y-2 p-4 text-sm leading-relaxed text-muted">
        <p>Save your usual hours to help captains find times for both teams. Only you see your calendar.
          Captains see combined counts for a few suggested times once four or more players across both sides opt in.</p>
        <details>
          <summary className="min-h-11 cursor-pointer py-3 font-medium text-info">How your hours are used</summary>
          <p>Your hours apply to league matches you play, including as a stand-in. They carry across seasons until you change or delete them.
          You still answer each ready check and match check-in yourself.</p>
        </details>
        {away ? <p>For an existing match you need to miss, use <Link className={textLink("underline underline-offset-2")} href="/me#profile-away">Away dates</Link>.</p> : null}
      </Card>
      <ScheduleEditor key={user.id} viewerId={user.id} saved={saved} now={requestClock()} />
    </div>
  );
}
