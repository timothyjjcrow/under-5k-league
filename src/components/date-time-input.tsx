"use client";

import { useRef, useState, useSyncExternalStore, type ComponentProps } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import { DateTimeDialog } from "./date-time-dialog";
import { initialPicker, type PickerKind } from "./date-time-picker";

const subscribe = () => () => {};
const titles = { date: "Choose date", time: "Choose time", "datetime-local": "Choose date and time" };

type Props = ComponentProps<"input"> & { type: PickerKind; timeZone?: string };

/** Keep the native form control for typing, constraints, autofill, reset and
 * pre-hydration. Read the live value on open, including external shortcuts.
 * Only Apply or Clear can change the form, and neither submits it. */
export function DateTimeInput({ type, timeZone, className, onKeyDown, ...props }: Props) {
  const field = useRef<HTMLSpanElement>(null);
  const ready = useSyncExternalStore(subscribe, () => true, () => false);
  const [draft, setDraft] = useState<ReturnType<typeof initialPicker> | null>(null);

  function open() {
    const input = field.current?.querySelector("input");
    if (!input || input.disabled || input.readOnly) return;
    setDraft(initialPicker(type, input.value, input.min, input.max, Date.now(), timeZone));
  }

  function finish(value?: string) {
    setDraft(null);
    const input = field.current?.querySelector("input");
    if (!input || value === undefined) return;
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  return (
    <span ref={field} className="relative inline-flex min-w-0 max-w-full has-[input.w-full]:w-full">
      <input {...props} type={type}
        className={cn(className, ready && "picker-field")}
        aria-keyshortcuts="Alt+ArrowDown"
        onKeyDown={event => {
          onKeyDown?.(event);
          if (event.altKey && event.key === "ArrowDown") {
            event.preventDefault();
            open();
          }
        }}
      />
      {ready && (
        <button type="button" aria-haspopup="dialog" aria-expanded={!!draft}
          aria-label={titles[type]} title={titles[type]} disabled={props.disabled || props.readOnly}
          aria-describedby={props["aria-describedby"]}
          onClick={open}
          className="absolute inset-y-px right-px flex w-11 items-center justify-center rounded-r-md text-accent hover:bg-accent/10 pointer-coarse:w-[calc(100%-2px)] pointer-coarse:justify-end pointer-coarse:pr-3">
          <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            {type === "time" ? <>
              <circle cx="12" cy="12" r="9" /><path d="M12 7v5l3.5 2" />
            </> : <>
              <rect x="3" y="5" width="18" height="16" rx="3" />
              <path d="M7 3v4m10-4v4M3 10h18m-13 4h2m4 0h2m-8 3h2" />
            </>}
          </svg>
        </button>
      )}
      {draft && createPortal(
        <DateTimeDialog title={titles[type]} kind={type} initial={draft} timeZone={timeZone}
          quarterOnly={Number(props.step) === 900} finish={finish} />,
        document.body,
      )}
    </span>
  );
}
