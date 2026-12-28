"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { refreshBell } from "@/components/notification-bell";
import { setFollow } from "@/app/actions/follows";
import Link from "@/components/app-link";
import { Star } from "@/components/follow-star";
import { useFollows } from "@/components/follows";
import { pushToast } from "@/components/toaster";
import { Button, buttonClasses, textLink } from "@/components/ui";
import { allowedCategories, followLabels, type FollowCategory, type FollowKind, type FollowView } from "@/lib/follow-types";
import type { FollowedKind } from "@/lib/followed-ids";
import { cn } from "@/lib/utils";

type Props = {
  viewerId: string;
  kind: FollowKind;
  subjectId: string;
  label: string;
  initial: FollowView | null;
  allowDiscord: boolean;
};

const row = "flex min-h-11 cursor-pointer items-center gap-2 py-1";
const checkbox = "size-5 shrink-0 accent-brand";

const button = (on: boolean) => buttonClasses("secondary", "sm", cn("min-h-11 max-w-full gap-1.5", on && "text-accent"));

/** Signed out, one tap remembers the follow on this device. */
export function DeviceFollow({ kind, id, label }: { kind: FollowedKind; id: string; label: string }) {
  const { followed, toggle } = useFollows(kind);
  const on = followed.includes(id);
  return (
    <button type="button" data-follow-device aria-pressed={on} aria-label={"Follow " + label} className={button(on)}
      onClick={() => {
        if (toggle(id, label) === on) return;
        pushToast("info", on ? `Unfollowed ${label}.`
          : `Following ${label} on this device. Sign in to get alerts.`);
      }}>
      <Star filled={on} />
      {on ? "Following" : "Follow"}
    </button>
  );
}

export function FollowControl(props: Props) {
  // Keep the toggle in sync with edits elsewhere on the page after refresh.
  return <Editor key={JSON.stringify([props.viewerId, props.kind, props.subjectId, props.initial?.revision, props.allowDiscord])} {...props} />;
}

function Editor({ viewerId, kind, subjectId, label, initial, allowDiscord }: Props) {
  const router = useRouter();
  const id = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const options = allowedCategories(kind);
  const [saved, setSaved] = useState(initial);
  const [open, setOpen] = useState(false);
  const [categories, choose] = useState<FollowCategory[]>(initial?.categories ?? options);
  const [hideScores, hide] = useState(initial?.hideScores ?? true);
  const [discord, enable] = useState(allowDiscord && !!initial?.discord);
  const [busy, start] = useTransition();
  const [error, setError] = useState("");
  const selected = options.filter(key => categories.includes(key));
  const unchanged = saved && saved.discord === discord && saved.hideScores === hideScores &&
    selected.length === saved.categories.length && selected.every(key => saved.categories.includes(key));

  // A dialog, not a panel in the page: inside a page banner or a list row it
  // would push everything under it down.
  useEffect(() => {
    const modal = dialog.current;
    if (!open || !modal) return;
    modal.showModal();
    return () => modal.close();
  }, [open]);

  function display(next: FollowView | null, expanded: boolean) {
    choose(next?.categories ?? options);
    hide(next?.hideScores ?? true);
    enable(allowDiscord && !!next?.discord);
    setError("");
    setOpen(expanded);
    if (!expanded) toggle.current?.focus();
  }

  // One tap follows with the usual alerts, on the site only. The button then
  // opens these settings.
  function save(remove = false) {
    if (busy || (remove ? !saved : unchanged)) return;
    setError("");
    start(async () => {
      try {
        const result = await setFollow({
          viewerId, kind, subjectId, categories: remove ? saved!.categories : selected,
          discord: !remove && allowDiscord && discord && selected.length > 0, hideScores,
          revision: saved?.revision ?? "", ...(remove && { remove: true }),
        });
        if (!result.ok) {
          setError(result.message);
          setOpen(true);
          return;
        }
        setSaved(result.rule);
        display(result.rule, false);
        pushToast("success", !result.rule ? "Unfollowed " + label : saved ? "Follow settings saved"
          : `Following ${label}. Alerts go to the bell: tap Following to change them.`);
        refreshBell();
        router.refresh();
      } catch {
        setError("Couldn’t confirm your changes. Refresh to check your settings.");
      }
    });
  }

  return (
    <div data-follow-control={kind} className="min-w-0 max-w-full text-left text-sm text-fg [overflow-wrap:anywhere]">
      <button type="button" ref={toggle} data-follow-toggle aria-haspopup={saved ? "dialog" : undefined} aria-expanded={saved ? open : undefined} aria-controls={saved ? id : undefined}
        aria-disabled={busy} className={button(!!saved)}
        onClick={() => { if (busy) return; if (saved) display(saved, !open); else save(); }}>
        <Star filled={!!saved} />
        {saved ? "Following" : busy ? "Following…" : "Follow"}<span className="sr-only"> {label}</span>
        {saved && <svg aria-hidden width="14" height="14" viewBox="0 0 16 16" className="text-muted">
          <path d="m3 6 5 5 5-5" fill="none" stroke="currentColor" strokeWidth="1.7" />
        </svg>}
      </button>
      <dialog ref={dialog} id={id} aria-label={"Follow settings for " + label}
        className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-sm overflow-auto overscroll-contain rounded-2xl border border-line bg-surface p-0 text-fg shadow-2xl backdrop:bg-black/65 backdrop:backdrop-blur-sm"
        onCancel={e => { e.preventDefault(); if (!busy) display(saved, false); }}
        onClick={e => { if (!busy && e.target === e.currentTarget) display(saved, false); }}>
      <form autoComplete="off" aria-busy={busy}
        onSubmit={e => { e.preventDefault(); save(); }}
        className="min-w-0 space-y-2 p-4 font-normal">
        <fieldset disabled={busy} className="min-w-0">
          <legend className="w-full font-semibold">Alerts for {label}</legend>
          <p className="text-xs leading-relaxed text-muted">
            {kind === "streamer" ? "Only when this channel streams a league series." : "Untick everything to follow without alerts."}
          </p>
          {options.map(key => (
            <label key={key} className={row}>
              <input className={checkbox} type="checkbox" data-follow-category={key}
                checked={selected.includes(key)}
                onChange={e => choose(e.target.checked ? [...selected, key] : selected.filter(k => k !== key))} />
              {followLabels[key]}
            </label>
          ))}
          <div className="border-t border-line-soft" hidden={!selected.length}>
            <label className={row}>
              <input className={checkbox} type="checkbox" data-follow-hide checked={hideScores}
                onChange={e => hide(e.target.checked)} />
              Hide scores in alerts
            </label>
            {allowDiscord ? (
              <label className={row}>
                <input className={checkbox} type="checkbox" data-follow-discord checked={discord}
                  onChange={e => enable(e.target.checked)} />
                Also send me Discord DMs
              </label>
            ) : (
              <p className="py-1 text-xs leading-relaxed text-muted">
                Discord DMs are unavailable. <Link href="/me#profile-discord" className={textLink()}>Check Discord settings</Link>
              </p>
            )}
          </div>
          <p className="text-xs leading-relaxed text-muted">
            {!selected.length ? "Alerts are off." : discord ? "New alerts go to the bell and your linked Discord account." : "New alerts go to the bell on this site only."}
            {" Only you see who you follow."}
          </p>
        </fieldset>
        {error && <div role="alert" className="text-sm text-accent">
          {error}{" "}
          <button type="button" className={textLink("min-h-11")} disabled={busy} onClick={() => router.refresh()}>Refresh</button>
        </div>}
        <div className="flex flex-wrap gap-2 border-t border-line-soft pt-3">
          <Button type="submit" size="sm" className="min-h-11" data-follow-submit
            disabled={busy || !!unchanged}>
            {busy ? "Saving…" : "Save changes"}
          </Button>
          <Button type="button" size="sm" variant="ghost" className="min-h-11" disabled={busy}
            onClick={() => display(saved, false)}>Cancel</Button>
          {saved && <Button type="button" size="sm" variant="ghost" className="min-h-11 text-accent" data-follow-remove
            disabled={busy} onClick={() => save(true)}>Unfollow</Button>}
        </div>
        <Link href="/me/following" className={textLink("inline-flex min-h-11 items-center text-xs")}>Everyone you follow →</Link>
      </form>
      </dialog>
    </div>
  );
}
