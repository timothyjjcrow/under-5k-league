"use client";

import { useState } from "react";
import { buttonClasses } from "@/components/ui";

/** Always expose exactly what will go on the clipboard, including when the
 * browser denies clipboard access. No automatic send or external request. */
export function SignupCopyPreview({ messages, label, id, disabled = false }: {
  messages: string[];
  label: string;
  id?: string;
  disabled?: boolean;
}) {
  const [result, setResult] = useState<{ index: number; message: string } | null>(null);
  return (
    <>
      {messages.map((text, index) => {
        const part = messages.length === 1 ? label : `part ${index + 1} of ${messages.length}`;
        const count = text.match(/<@\d{17,20}>/g)?.length ?? 0;
        return (
          <div key={index} className="min-w-0 space-y-2">
            <textarea
              id={index === 0 ? id : undefined}
              readOnly value={text} aria-label={`Discord ${part}`} rows={5}
              className="block w-full min-w-0 rounded-lg border border-line bg-bg p-2 text-base sm:text-sm"
              onFocus={event => event.currentTarget.select()}
            />
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" disabled={disabled || text.length > 2000}
                className={buttonClasses("secondary", "sm", "min-h-11")}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(text);
                    setResult({ index, message: `Copied ${part}. Nothing sent.` });
                  } catch {
                    setResult({ index, message: "Clipboard unavailable. Select and copy the message above." });
                  }
                }}>
                Copy {part}
              </button>
              <span className="text-xs text-muted" aria-live="polite">
                {count === 0 ? "No mentions" : `${count} mention${count === 1 ? "" : "s"}`}
                {" · "}{text.length}/2,000
              </span>
            </div>
            <p role="status" className="text-xs text-muted empty:hidden">
              {result?.index === index ? result.message : null}
            </p>
            {text.length > 2000 && <p className="text-xs text-accent">Shorten this message before pasting.</p>}
          </div>
        );
      })}
    </>
  );
}
