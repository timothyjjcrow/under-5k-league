"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { markFollowRead, muteFollowMessages } from "@/app/actions/follows";
import { Button } from "@/components/ui";
import { pushToast } from "@/components/toaster";

export function InboxAction({ keys, all = false }: { keys?: string[]; all?: boolean }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  const [error, setError] = useState("");
  return (
    <div className="min-w-0">
      <Button type="button" data-inbox-action={keys ? all ? "all" : "read" : "mute"}
        className="min-h-11" size="sm" variant="secondary" disabled={pending}
        onClick={() => {
          if (!keys && !window.confirm("Turn off all follow DMs? Website updates and individual match reminders will stay on.")) return;
          setError("");
          start(async () => {
            try {
              const result = keys ? await markFollowRead(keys) : await muteFollowMessages();
              if (!result.ok) { setError(result.message); return; }
              pushToast("success", result.message);
              router.refresh();
            } catch { setError("Couldn’t confirm the change. Please refresh."); }
          });
        }}>
        {pending ? "Updating…" : keys ? all ? "Mark all read" : "Mark read" : "Turn off follow DMs"}
      </Button>
      {error && <p className="mt-1 text-xs text-accent" role="alert">{error}</p>}
    </div>
  );
}

export function RefreshInbox() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return <Button className="min-h-11" type="button" variant="secondary" size="sm" disabled={pending}
    onClick={() => start(() => router.refresh())}>{pending ? "Refreshing…" : "Refresh"}</Button>;
}
