"use client";

import { useEffect, useRef, useState } from "react";
import { HARD_MMR_CEILING } from "@/lib/constants";
import { mmrPreviewLine } from "@/lib/account-page";
import { MMR_SELF_EDIT_LOCKED_HINT } from "@/lib/registration";
import { cn } from "@/lib/utils";

// A number input accepts e.g. 3e3 and 3000.0 as valid whole numbers, but
// clampInt reads only decimal digits. Preserve native errors and the blank
// value for unknown MMR. The existing min=1 still handles a typed zero.
export function validateMmrFormat(input: Pick<HTMLInputElement, "value" | "validity" | "setCustomValidity">) {
  input.setCustomValidity("");
  if (input.validity.valid && input.value && !/^\d+$/.test(input.value)) {
    input.setCustomValidity("Enter MMR using digits only, for example 3000.");
  }
}

/**
 * The signup form's MMR box plus a "You'll be listed at …" line that follows
 * what the player types. The line is DISPLAY ONLY: saveRegistration still
 * judges the raw claim, clamps it to the medal and reports what it stored.
 * The input stays uncontrolled so the form's own reset and FormData work as
 * before; the line re-reads the box after a reset.
 */
export function MmrField({
  defaultValue,
  rankTier,
  storedMmr,
  frozen,
  locked = false,
  lockedHint,
  describedBy,
}: {
  defaultValue: string;
  rankTier: number | null;
  storedMmr: number | null;
  frozen: boolean;
  /**
   * An existing signup after the draft (mmrSelfEditLocked): the box renders
   * disabled with the stored number and says who can change it. A disabled
   * box submits nothing, which saveRegistration reads as "unchanged".
   */
  locked?: boolean;
  /**
   * What a locked box says in place of MMR_SELF_EDIT_LOCKED_HINT: a medal
   * approval's line (approvedMedalLine). Omitted: the post-draft hint.
   */
  lockedHint?: string;
  /** Id of the lead line above the box. */
  describedBy?: string;
}) {
  const [typed, setTyped] = useState(defaultValue);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const input = inputRef.current;
    const form = input?.form;
    if (!input || !form) return;
    // Validate before the event bubbles to the answer review.
    const validate = () => validateMmrFormat(input);
    validate();
    input.addEventListener("input", validate);
    // "reset" fires before the fields are reset, so read the box a tick later.
    const onReset = () => {
      input.setCustomValidity("");
      setTimeout(() => {
        if (inputRef.current === input) {
          validate();
          setTyped(input.value);
        }
      }, 0);
    };
    form.addEventListener("reset", onReset);
    return () => {
      input.removeEventListener("input", validate);
      form.removeEventListener("reset", onReset);
    };
  }, []);

  const preview = locked
    ? { tone: "muted" as const, text: lockedHint ?? MMR_SELF_EDIT_LOCKED_HINT }
    : mmrPreviewLine({ typed, rankTier, storedMmr, frozen });
  return (
    <>
      <input
        ref={inputRef}
        id="mmr"
        name="mmr"
        type="number"
        inputMode="numeric"
        // min=1: a typed 0 fails native validation, while BLANK stays
        // allowed — 0 is the stored "unknown" sentinel, never typed.
        min={1}
        max={HARD_MMR_CEILING}
        defaultValue={defaultValue}
        disabled={locked}
        placeholder={locked ? undefined : "e.g. 3200"}
        aria-describedby={
          [describedBy, preview ? "mmr-preview" : null]
            .filter(Boolean)
            .join(" ") || undefined
        }
        onChange={(event) => setTyped(event.currentTarget.value)}
        className="h-11 w-full rounded-lg border border-line bg-surface-2/50 px-3 text-base outline-none invalid:border-danger/60 focus:border-accent/60 disabled:cursor-not-allowed disabled:opacity-70 sm:text-sm"
      />
      {preview ? (
        <p
          id="mmr-preview"
          className={cn(
            "mt-1 text-xs",
            preview.tone === "danger" ? "text-danger" : "font-medium text-fg",
          )}
        >
          {preview.text}
        </p>
      ) : null}
    </>
  );
}
