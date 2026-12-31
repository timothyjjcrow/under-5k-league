"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { choosePhoneAlert, turnOffPhoneAlerts, turnOnPhoneAlerts } from "@/app/actions/phone-alerts";
import { pushToast } from "@/components/toaster";
import { Button, Card } from "@/components/ui";
import {
  FIRST_CHOICES, PHONE_ALERT_OPTIONS, phoneKind, type PhoneAlertChoices, type PhoneKind,
} from "@/lib/phone-alerts";

const LOST = "Couldn't confirm that. Check your connection and try again.";

function thisBrowser(): PhoneKind {
  return phoneKind({
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints,
    standalone: window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as { standalone?: boolean }).standalone === true,
    hasPush: "serviceWorker" in navigator && "PushManager" in window && "Notification" in window,
  });
}

/** The browser's sign-up with its push service, made for this league's key. */
async function subscribe(publicKey: string) {
  await navigator.serviceWorker.register("/sw.js");
  const registration = await navigator.serviceWorker.ready;
  // An old sign-up may be for another key, which can't be reused.
  await (await registration.pushManager.getSubscription())?.unsubscribe();
  const { endpoint, keys } = (await registration.pushManager.subscribe({
    userVisibleOnly: true, applicationServerKey: publicKey,
  })).toJSON();
  return { endpoint, p256dh: keys?.p256dh, auth: keys?.auth };
}

async function currentSubscription() {
  const registration = await navigator.serviceWorker.getRegistration("/");
  return registration?.pushManager.getSubscription() ?? null;
}

export type PhoneRow = { id: string; label: string; added: string };

/**
 * The "Phone alerts" box: turn this phone on or off, choose what reaches it,
 * and drop a phone you no longer have. Off until asked, one phone at a time.
 */
export function PhoneAlerts({ appName, publicKey, thisPhone, others }: {
  appName: string;
  publicKey: string;
  thisPhone: PhoneAlertChoices | null;
  others: PhoneRow[];
}) {
  const router = useRouter();
  const [kind, setKind] = useState<PhoneKind | null>(null);
  const [blocked, setBlocked] = useState(false);
  // The browser can drop its sign-up on its own (site data cleared, the
  // permission taken back). The server only learns that at the next send.
  const [dropped, setDropped] = useState(false);
  const [choices, setChoices] = useState(thisPhone);
  const [pending, start] = useTransition();
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    const found = thisBrowser();
    const look = async () => {
      const lost = found === "ready" && (Notification.permission !== "granted" ||
        !await currentSubscription().catch(() => null));
      if (!live) return;
      setKind(found);
      setBlocked(found === "ready" && Notification.permission === "denied");
      setDropped(lost);
    };
    void look();
    return () => { live = false; };
  }, []);

  const on = !!choices && !dropped;
  const act = (work: () => Promise<{ ok: boolean; error?: string }>, done: () => void) => {
    setError("");
    start(async () => {
      try {
        const result = await work();
        if (!result.ok) return setError(result.error ?? LOST);
        done();
        router.refresh();
      } catch {
        setError(LOST);
      }
    });
  };

  const turnOn = () => act(async () => {
    // First, and straight from the tap: Safari refuses to ask any later.
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      setBlocked(permission === "denied");
      return { ok: false, error: "Your phone didn't allow notifications, so nothing was turned on." };
    }
    return turnOnPhoneAlerts(await subscribe(publicKey));
  }, () => {
    setChoices(FIRST_CHOICES);
    setDropped(false);
    pushToast("success", "Alerts are on for this phone.");
  });

  const turnOff = () => act(async () => {
    const result = await turnOffPhoneAlerts();
    if (result.ok) await (await currentSubscription().catch(() => null))?.unsubscribe();
    return result;
  }, () => {
    setChoices(null);
    pushToast("success", "Alerts are off for this phone.");
  });

  return (
    <Card className="mt-4 divide-y divide-line-soft" aria-busy={pending} data-phone-alerts={on ? "on" : "off"}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-3">
        <h3 className="font-medium">Phone alerts</h3>
        {kind === "ready" && (
          <span className={on ? "text-sm text-success" : "text-sm text-muted"}>
            {on ? "On for this phone" : "Off"}
          </span>
        )}
      </div>
      {kind === "ready" && on ? (
        <fieldset disabled={pending} className="min-w-0 px-4 py-1">
          <legend className="sr-only">What reaches this phone</legend>
          {PHONE_ALERT_OPTIONS.map(([option, label, detail]) => (
            <label key={option} className="flex min-h-11 cursor-pointer items-center justify-between gap-4 py-2 text-sm">
              <span className="min-w-0">
                <span id={`phone-${option}`}>{label}</span>
                {detail && <span id={`phone-${option}-detail`} className="block text-xs text-muted">{detail}</span>}
              </span>
              <input type="checkbox" checked={choices[option]} aria-labelledby={`phone-${option}`}
                aria-describedby={detail ? `phone-${option}-detail` : undefined} className="size-5 shrink-0 accent-brand"
                onChange={(e) => {
                  const next = e.target.checked;
                  act(() => choosePhoneAlert(option, next), () => setChoices({ ...choices, [option]: next }));
                }} />
            </label>
          ))}
        </fieldset>
      ) : (
        <div className="space-y-2 px-4 py-3 text-sm text-muted">
          <p>
            A notification on your phone when your inhouse match is found, before your series, when its time
            changes and when you&rsquo;re booked as a standin. Results and people you follow too, if you like.
            No Discord needed.
          </p>
          {kind === "computer" && <p>Open this page on your phone to turn them on.</p>}
          {kind === "iphone-browser" && (
            <div>
              <p className="font-medium text-fg">On an iPhone or iPad, add {appName} to your Home Screen first:</p>
              <ol className="mt-1 list-decimal space-y-1 pl-5">
                <li>Tap Share, then Add to Home Screen.</li>
                <li>Open {appName} from its new icon and sign in there.</li>
                <li>Come back to Alerts and turn them on.</li>
              </ol>
            </div>
          )}
          {kind === "unsupported" && (
            <p>This browser can&rsquo;t show them. Use Chrome on Android, or iOS 16.4 or later on an iPhone.</p>
          )}
          {blocked && (
            <p>Notifications from {appName} are blocked. Allow them in your phone&rsquo;s settings, then come back.</p>
          )}
        </div>
      )}
      {kind === "ready" && !blocked && (
        <div className="flex flex-wrap items-center gap-3 px-4 py-3">
          <Button type="button" variant={on ? "ghost" : "primary"} disabled={pending} onClick={on ? turnOff : turnOn}>
            {pending ? "Working…" : on ? "Turn off for this phone" : "Turn on for this phone"}
          </Button>
        </div>
      )}
      {others.length > 0 && (
        <ul className="px-4 py-2 text-sm" aria-label="Your other phones">
          {others.map(({ id, label, added }) => (
            <li key={id} className="flex min-h-11 items-center justify-between gap-3">
              <span className="min-w-0">{label} <span className="text-muted">· on since {added}</span></span>
              <Button type="button" size="sm" variant="ghost" disabled={pending}
                onClick={() => act(() => turnOffPhoneAlerts(id), () => pushToast("success", `${label} removed.`))}>
                Remove<span className="sr-only"> {label}, on since {added}</span>
              </Button>
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" className="px-4 py-3 text-sm text-accent">{error}</p>}
    </Card>
  );
}
