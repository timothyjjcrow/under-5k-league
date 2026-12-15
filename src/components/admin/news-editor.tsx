"use client";

import { useEffect, useRef, useState } from "react";
import { NEWS_LIMITS, parseWeeklyNewsId } from "@/lib/news";
import { newsCopy } from "@/lib/news-preview";
import { SubmitButton } from "@/components/action-form";
import { cn } from "@/lib/utils";
import { Field, inputCls } from "./admin-fields";

const modes = [
  ["site", "Site only", "Home + News"],
  ["quiet", "Site + Discord", "No mentions"],
  ["everyone", "Ping @everyone", "Whole server"],
] as const;
type Mode = (typeof modes)[number][0];
type CopyState = "posted" | "posting" | "interrupted" | "none";

// Recaps use a bot link in the community channel, independent of the
// announcement webhook. Edits never need a new copy or a ping.
function WeeklyLinkControls({ copy }: { copy: CopyState }) {
  if (copy === "posted") {
    return <p className="text-sm text-muted">The link in #community-content opens your latest edit.</p>;
  }
  if (copy === "posting") {
    return <p className="text-sm text-muted">Sending the link to #community-content…</p>;
  }
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
      <input type="checkbox" name="postToDiscord" className="size-4 shrink-0 accent-accent" />
      {copy === "interrupted" ? "Check the channel first. " : ""}
      Retry the link in #community-content without pings
    </label>
  );
}

export function NewsEditor({
  connected,
  newsUrl,
  original,
  copy = "none",
}: {
  connected: boolean;
  newsUrl: string;
  original?: { id: string; title: string; body: string };
  copy?: CopyState;
}) {
  const defaultMode = connected && !original ? "quiet" : "site";
  const [mode, setMode] = useState<Mode>(defaultMode);
  const [title, setTitle] = useState(original?.title ?? "");
  const [body, setBody] = useState(original?.body ?? "");
  const ref = useRef<HTMLDivElement>(null);
  const suffix = original ? `-${original.id}` : "";
  const weekly = original && parseWeeklyNewsId(original.id);
  const choose = !weekly && connected && (copy === "none" || copy === "interrupted");
  const post = choose && mode !== "site";
  const loud = post && mode === "everyone";
  const preview = !weekly && connected && (post || copy === "posted");
  const link = original ? `${newsUrl}#${original.id}` : newsUrl;

  // ActionForm only resets after success. Keep text through validation errors,
  // and never carry permission for a mass mention into the next announcement.
  useEffect(() => {
    const form = ref.current?.closest("form");
    function reset() {
      setTitle(original?.title ?? "");
      setBody(original?.body ?? "");
      setMode(defaultMode);
    }
    form?.addEventListener("reset", reset);
    return () => form?.removeEventListener("reset", reset);
  }, [defaultMode, original]);

  return (
    <div ref={ref} className="space-y-3">
      <Field label="Title" htmlFor={`newsTitle${suffix}`}>
        <input
          id={`newsTitle${suffix}`}
          name="title"
          required
          maxLength={NEWS_LIMITS.TITLE_MAX}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Week 3 moved to Thursday"
          className={cn(inputCls, "max-sm:h-11 max-sm:text-base")}
        />
      </Field>
      <Field label="Post" htmlFor={`newsBody${suffix}`}>
        <textarea
          id={`newsBody${suffix}`}
          name="body"
          required
          rows={4}
          maxLength={NEWS_LIMITS.BODY_MAX}
          className="w-full rounded-lg border border-line bg-surface-2/50 px-3 py-2 outline-none focus:border-accent/60 sm:text-sm"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="What changed, who is affected and what to do next"
        />
      </Field>
      <div className="flex items-start justify-between gap-2 text-xs text-muted">
        <details>
          <summary className="cursor-pointer font-medium hover:text-fg">
            Adding images or GIFs
          </summary>
          <p className="mt-1">
            Paste a direct image, GIF or MP4 link on its own line. Giphy and
            Tenor pages work too. For Klipy, use “Copy image address”.
          </p>
        </details>
        <span className="shrink-0 tabular-nums">
          {body.length} / {NEWS_LIMITS.BODY_MAX}
        </span>
      </div>
      {weekly ? (
        <WeeklyLinkControls copy={copy} />
      ) : !connected ? (
        <p className="text-sm text-muted">
          Site only · Discord posting is off. Check the league webhook and
          environment before sharing.
        </p>
      ) : copy === "posted" ? (
        <p className="text-sm text-muted">
          Saving updates the existing Discord message without a new ping.
        </p>
      ) : copy === "posting" ? (
        <p className="text-sm text-muted">
          Discord post in progress. Check its status before editing.
        </p>
      ) : (
        <fieldset>
          <legend className="mb-2 text-sm font-semibold">Publish to</legend>
          {original && (
            <p className="mb-2 text-xs text-muted">
              {copy === "interrupted"
                ? "The last delivery was interrupted."
                : "There is no linked Discord message."}{" "}
              Check the channel before posting a new copy.
            </p>
          )}
          <div className="grid gap-1.5 sm:grid-cols-3">
            {modes.map(([value, label, hint]) => (
              <label
                key={value}
                className={cn(
                  "flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-2 py-2 text-sm",
                  mode !== value
                    ? "border-line hover:bg-surface-2"
                    : value === "everyone"
                      ? "border-danger bg-danger/10"
                      : "border-accent bg-accent/10",
                )}
              >
                <input
                  type="radio"
                  name="audience"
                  checked={mode === value}
                  value={value}
                  onChange={() => setMode(value)}
                  className="accent-accent"
                />
                <span className="flex flex-1 flex-wrap items-center justify-between gap-x-1 sm:block">
                  <strong className="font-medium">{label}</strong>
                  <span className="block text-xs text-muted">{hint}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {post && <input type="hidden" name="postToDiscord" value="on" />}
      {preview && (
        <div
          className={cn(
            "rounded-lg border-l-2 bg-surface-2 px-3 py-2",
            loud ? "border-danger" : "border-accent",
          )}
        >
          <p className="mb-1 text-xs font-semibold text-muted">
            Discord preview · {loud ? "Server-wide mention" : "No mentions"}
          </p>
          <p className="whitespace-pre-line text-sm [overflow-wrap:anywhere]">
            {loud && <strong className="text-danger">@everyone{"\n"}</strong>}
            {newsCopy(title.trim() || "Announcement title", body.trim(), link)}
          </p>
          {!original && (
            <p className="mt-1 text-xs text-muted">
              The link will go directly to this post.
            </p>
          )}
        </div>
      )}
      {loud && (
        <>
          <input type="hidden" name="pingEveryone" value="on" />
          <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-danger/50 bg-danger/10 p-3 text-sm font-semibold">
            <input
              type="checkbox"
              required
              name="confirmEveryone"
              className="size-4 shrink-0 accent-danger"
            />
            I want to notify everyone who can see this channel.
          </label>
        </>
      )}
      <SubmitButton
        variant={original ? "secondary" : "accent"}
        disabled={!title.trim() || !body.trim()}
      >
        {loud
          ? "Post and ping @everyone"
          : original
            ? post
              ? "Save and share on Discord"
              : "Save changes"
            : post
              ? "Post announcement"
              : "Publish on site"}
      </SubmitButton>
    </div>
  );
}
