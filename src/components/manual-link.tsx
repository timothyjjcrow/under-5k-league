"use client";

import { useEffect, useRef } from "react";
import { buttonClasses } from "@/components/ui";

// Keep a refused clipboard write recoverable for as long as the reader
// needs. Each caller passes the exact URL, including referral or game IDs.
export function offerLinkCopy(url: string) {
  window.dispatchEvent(new CustomEvent("ld2l-copy-link", { detail: url }));
}

export function ManualLinkDialog() {
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    function offer(event: Event) {
      const input = field.current;
      const modal = dialog.current;
      if (!input || !modal) return;
      input.value = (event as CustomEvent<string>).detail;
      modal.showModal();
      input.focus();
      input.select();
    }
    window.addEventListener("ld2l-copy-link", offer);
    return () => window.removeEventListener("ld2l-copy-link", offer);
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-label="Copy link manually"
      className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-xl border border-line bg-surface p-5 text-fg shadow-2xl backdrop:bg-black/70"
    >
      <p className="mb-3 text-sm text-muted">Your browser couldn’t copy this link automatically.</p>
      <label className="block text-sm font-medium">
        Select and copy this link
        <input
          ref={field}
          readOnly
          onClick={(event) => event.currentTarget.select()}
          className="mt-2 block h-11 w-full rounded-lg border border-line bg-bg px-3 text-base"
        />
      </label>
      <div className="mt-4 flex justify-end">
        <button
          type="button"
          className={buttonClasses("secondary", "md", "min-h-11")}
          onClick={() => dialog.current?.close()}
        >
          Done
        </button>
      </div>
    </dialog>
  );
}
