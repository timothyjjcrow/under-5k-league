import { redirect } from "next/navigation";
import Link from "@/components/app-link";
import { textLink } from "@/components/ui";
import { getSessionUser } from "@/lib/auth";
import { readPreferences } from "@/lib/notification-service";
import { signInHref } from "@/lib/sign-in";
import { PreferenceEditor } from "./preference-editor";

export const metadata = { title: "Notification settings", robots: { index: false, follow: false, nocache: true } };

export default async function NotificationSettings() {
  const user = await getSessionUser();
  if (!user) redirect(signInHref("/me/notifications/settings"));
  const initial = await readPreferences(user.id);
  return (
    <div className="mx-auto max-w-2xl">
      <Link className={textLink("my-0 inline-flex min-h-11 items-center text-sm")} href="/me/notifications">← Notifications</Link>
      <h1 className="font-display text-3xl font-semibold">Notification settings</h1>
      <p className="mt-2 text-sm text-muted">
        Choose what appears in your bell and inbox on every device. These settings only affect the website.
      </p>
      <PreferenceEditor key={user.id} userId={user.id} initial={initial} />
    </div>
  );
}
