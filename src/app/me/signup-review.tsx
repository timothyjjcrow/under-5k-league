"use client";

import { FoldChevron } from "@/components/ui";
import { useEffect, useRef, useState } from "react";
import { roleLabels } from "@/lib/roles";
import { cn } from "@/lib/utils";

type Row = { label: string; value: string; target?: string; error?: boolean };

// Read just the public signup fields from this form. Keep the same native
// validation messages the browser presents when the player presses Join.
function answers(form: HTMLFormElement): Row[] {
  const input = (selector: string) => form.querySelector<HTMLInputElement>(selector);
  const type = input('[name="type"]:checked, [name="type"][type="hidden"]');
  const mmr = input('[name="mmr"]');
  const captain = type?.value === "PLAYER" && input('[name="wantsCaptain"]')?.checked;
  const roles = Array.from(form.querySelectorAll<HTMLInputElement>('[name="roles"]:checked'), el => el.value);
  const about = form.querySelector<HTMLTextAreaElement>('[name="about"]')?.value.trim();
  return [
    {
      label: "Participation",
      value: !type ? "Choose full player or standin" : type.value === "STANDIN"
        ? "Standin" : captain ? "Full player · Captain volunteer" : "Full player",
      target: type?.type === "hidden" ? undefined : type ? '[name="type"]:checked' : '[name="type"]',
      error: !type,
    },
    {
      label: "MMR entered",
      value: mmr?.validationMessage || mmr?.value || "Left blank",
      target: mmr?.disabled ? undefined : "#mmr",
      error: !!mmr?.validationMessage,
    },
    { label: "Roles", value: roleLabels(roles.join(",")).join(", ") || "No preference", target: '[name="roles"]' },
    { label: "Heroes", value: input('[name="favoriteHeroes"]')?.value || "None added", target: "#signup-heroes" },
    { label: "About you", value: about || "Left blank", target: "#about" },
  ];
}

/** An optional review in the existing form, with no extra submit step. */
export function SignupReview() {
  const review = useRef<HTMLDivElement>(null);
  const [rows, setRows] = useState<Row[]>([]);
  useEffect(() => {
    const form = review.current?.closest("form");
    if (!form) return;
    const update = () => setRows(answers(form));
    // Form reset fires before the browser has restored the default values.
    const refresh = () => queueMicrotask(update);
    refresh();
    form.addEventListener("input", update);
    form.addEventListener("reset", refresh);
    const heroes = form.querySelector('[name="favoriteHeroes"]');
    const observer = new MutationObserver(update);
    if (heroes) observer.observe(heroes, { attributes: true, attributeFilter: ["value"] });
    return () => {
      form.removeEventListener("input", update);
      form.removeEventListener("reset", refresh);
      observer.disconnect();
    };
  }, []);

  function edit(selector: string) {
    const form = review.current?.closest("form");
    const target = form?.querySelector<HTMLElement>(selector);
    if (!target) return;
    const parent = target.closest("details");
    if (parent) parent.open = true;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "center" });
  }

  const issue = rows.find(row => row.error);
  return (
    <div ref={review} className="min-w-0">
      {issue?.target && (
        <button type="button" onClick={() => edit(issue.target!)}
          className="mb-2 block min-h-11 w-full rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-left text-sm text-danger-soft">
          <span role="status">{issue.value}</span> <span className="font-semibold underline">Fix {issue.label === "Participation" ? "participation" : "MMR"} ↑</span>
        </button>
      )}
      <details className="group/review text-sm">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 font-medium text-info hover:underline [&::-webkit-details-marker]:hidden">
          Review answers
          <FoldChevron className="group-open/review:rotate-180" />
        </summary>
        <p className="mb-2 text-xs text-muted">Select an answer to edit it. Your medal can affect the MMR listed in the pool.</p>
        <ul aria-label="Signup answers" className="divide-y divide-line-soft overflow-hidden rounded-lg border border-line">
          {rows.map(row => {
            const line = (
              <>
                <span className="text-xs text-muted">{row.label}</span>
                <span className={cn("flex-1 [overflow-wrap:anywhere]", row.error && "text-danger-soft")}>{row.value}</span>
              </>
            );
            const layout = "flex min-h-11 w-full items-baseline gap-2 px-3 py-2 text-left [&>span:first-child]:w-22 [&>span:first-child]:shrink-0";
            return (
              <li key={row.label}>
                {row.target ? (
                  <button type="button" onClick={() => edit(row.target!)} className={cn(layout, "hover:bg-surface-2 focus-visible:-outline-offset-2")}>
                    {line}<span aria-hidden className="text-info">↗</span>
                  </button>
                ) : <div className={layout}>{line}</div>}
              </li>
            );
          })}
        </ul>
      </details>
    </div>
  );
}
