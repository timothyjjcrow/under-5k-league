"use client";

import { useState, type ReactNode } from "react";
import { textLink } from "@/components/ui";
import styles from "./draw.module.css";

/** On a phone the rounds stack, and a bracket's later ones are cards that all
 * say "Awaiting matchup". They stay folded until a pick or a result sends a
 * team there. draw.module.css shows them, and hides this button, as soon as
 * the rounds sit side by side. */
export function EmptyRounds({ count, children }: { count: number; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div data-empty-rounds={open ? "shown" : "folded"}>
      {children}
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
        className={textLink(styles.fold + " mt-2 min-h-11 items-center text-sm")}>
        {open ? "Hide" : "Show"} {count} {count === 1 ? "round" : "rounds"} waiting for teams
      </button>
    </div>
  );
}
