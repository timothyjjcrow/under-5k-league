"use client";

import { useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { refreshBell } from "@/components/notification-bell";
import { setFollow } from "@/app/actions/follows";
import Link from "@/components/app-link";
import { pushToast } from "@/components/toaster";
import { Button, buttonClasses, textLink } from "@/components/ui";
import { allowedCategories, followLabels, type FollowCategory, type FollowKind, type FollowView } from "@/lib/follow-types";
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

export function FollowControl(props: Props) {
  // Keep the toggle in sync with edits elsewhere on the page after refresh.
  return <Editor key={JSON.stringify([props.viewerId, props.kind, props.subjectId, props.initial?.revision, props.allowDiscord])} {...props} />;
}

function Editor({ viewerId, kind, subjectId, label, initial, allowDiscord }: Props) {
  const router = useRouter();
  const id = useId();
  const toggle = useRef<HTMLButtonElement>(null);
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

  function display(next: FollowView | null, expanded: boolean) {
    choose(next?.categories ?? options);
    hide(next?.hideScores ?? true);
    enable(allowDiscord && !!next?.discord);
    setError("");
    setOpen(expanded);
    if (!expanded) toggle.current?.focus();
  }

  function save(remove = false) {
    if (busy || (remove ? !saved : !selected.length || unchanged)) return;
    setError("");
    start(async () => {
      try {
        const result = await setFollow({
          viewerId, kind, subjectId, categories: remove ? saved!.categories : selected,
          discord: !remove && allowDiscord && discord, hideScores,
          revision: saved?.revision ?? "", ...(remove && { remove: true }),
        });
        if (!result.ok) {
          setError(result.message);
          return;
        }
        setSaved(result.rule);
        display(result.rule, false);
        pushToast("success", !result.rule ? "Unfollowed " + label : saved ? "Follow settings saved" : "Following " + label);
        refreshBell();
        router.refresh();
      } catch {
        setError("Couldn’t confirm your changes. Refresh to check your settings.");
      }
    });
  }

  return (
    <div data-follow-control={kind} className={cn("min-w-0 max-w-full text-left text-sm text-fg [overflow-wrap:anywhere]",
      open && "w-full sm:w-80")}>
      <button type="button" ref={toggle} data-follow-toggle aria-expanded={open} aria-controls={id}
        aria-disabled={busy} className={buttonClasses("secondary", "sm", "min-h-11 max-w-full")}
        onClick={() => { if (!busy) display(saved, !open); }}>
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor"
          strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className={saved ? "text-accent" : undefined}>
          <path d={saved ? "m2.5 8 3.5 3.5L13.5 4" : "M8 2.5v11M2.5 8h11"} />
        </svg>
        {saved ? "Following" : "Follow"}<span className="sr-only"> {label}</span>
      </button>
      <form hidden={!open} id={id} aria-label={"Follow settings for " + label} autoComplete="off" aria-busy={busy}
        onSubmit={e => { e.preventDefault(); save(); }}
        onKeyDown={e => {
          if (!busy && e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            display(saved, false);
          }
        }}
        className="mt-2 min-w-0 space-y-2 rounded-xl border border-line bg-surface p-3 font-normal">
        <fieldset disabled={busy} className="min-w-0">
          <legend className="w-full font-semibold">Updates for {label}</legend>
          <p className="text-xs leading-relaxed text-muted">
            {kind === "streamer" ? "Only when this channel streams a league series." : "Choose what appears in your feed."}
          </p>
          {options.map(key => (
            <label key={key} className={cn(row, options.length === 1 && "cursor-default")}>
              <input className={checkbox} type="checkbox" data-follow-category={key} disabled={options.length === 1}
                checked={selected.includes(key)}
                onChange={e => choose(e.target.checked ? [...selected, key] : selected.filter(k => k !== key))} />
              {followLabels[key]}
            </label>
          ))}
          {!selected.length && <p role="alert" className="pb-2 text-xs text-accent">Choose at least one update.</p>}
          <div className="border-t border-line-soft">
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
            {discord ? "New alerts go to your feed and linked Discord account." : "New alerts go to your private feed only."}
            {saved && " Saving changes starts a fresh feed for this follow."}
          </p>
        </fieldset>
        {error && <div role="alert" className="text-sm text-accent">
          {error}{" "}
          <button type="button" className={textLink("min-h-11")} disabled={busy} onClick={() => router.refresh()}>Refresh</button>
        </div>}
        <div className="flex flex-wrap gap-2 border-t border-line-soft pt-3">
          <Button type="submit" size="sm" className="min-h-11" data-follow-submit
            disabled={busy || !selected.length || !!unchanged}>
            {busy ? "Saving…" : saved ? "Save changes" : "Follow"}
          </Button>
          <Button type="button" size="sm" variant="ghost" className="min-h-11" disabled={busy}
            onClick={() => display(saved, false)}>Cancel</Button>
          {saved && <Button type="button" size="sm" variant="ghost" className="min-h-11 text-accent" data-follow-remove
            disabled={busy} onClick={() => save(true)}>Unfollow</Button>}
        </div>
        <Link href="/me/following" className={textLink("inline-flex min-h-11 items-center text-xs")}>My feed and follows →</Link>
      </form>
    </div>
  );
}
