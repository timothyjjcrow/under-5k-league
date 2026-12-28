import { turnOnSignupAlert } from "@/app/actions/notifications";
import { ActionForm, SubmitButton } from "@/components/action-form";
import Link from "@/components/app-link";
import { SteamSignInLink } from "@/components/steam-sign-in";
import { textLink } from "@/components/ui";
import { readPreferences } from "@/lib/notification-service";
import { cn } from "@/lib/utils";

/** The signed-out way to it: the alert is on for every new account. */
export function SignupAlertSignIn({ next }: { next: string }) {
  return (
    <SteamSignInLink next={next}>Sign in to hear when signups open</SteamSignInLink>
  );
}

/**
 * Between signups, how someone without a team hears about the next ones: the
 * bell's "registration" alert (notification-league.ts). It is on unless the
 * player muted it, so most people read that it's set; whoever muted it gets
 * the button that turns it back on. The bell only, never a Discord ping.
 */
export async function SignupAlert({
  userId,
  className,
}: {
  userId: string;
  className?: string;
}) {
  const { enabled } = await readPreferences(userId);
  if (!enabled.includes("registration")) {
    return (
      <ActionForm action={turnOnSignupAlert} className={cn("text-sm", className)}>
        <SubmitButton variant="secondary" size="sm">Tell me when signups open</SubmitButton>
      </ActionForm>
    );
  }
  return (
    <p className={cn("text-sm text-muted", className)}>
      <span aria-hidden>🔔 </span>We&apos;ll tell you in the bell at the top of
      this site when signups open.{" "}
      <Link href="/me/notifications/settings" className={textLink("underline underline-offset-2")}>
        Change alerts
      </Link>
    </p>
  );
}
