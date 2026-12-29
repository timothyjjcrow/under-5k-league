"use client";

import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";

const FIELD =
  "h-11 min-w-0 flex-1 rounded-lg border border-line bg-surface px-2 text-base text-fg outline-none focus:border-accent/60 max-sm:text-sm sm:h-10 sm:max-w-56 sm:flex-none sm:px-3 sm:text-sm";

/**
 * The one line of choices over a statistics list: what it lists, what ranks
 * it, and the season. Leaders, Heroes and Records share it, so moving between
 * them never moves the controls (2026-12-28).
 */
export function StatsBar({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div data-stats-bar className={cn("flex min-w-0 items-center gap-2", className)}>
      {children}
    </div>
  );
}

/** Two or three short choices of what the list holds: Players or Teams. */
export function StatsToggle<K extends string>({ label, options, value, onChange }: {
  label: string;
  options: readonly { key: K; label: string }[];
  value: K;
  onChange: (key: K) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex shrink-0 rounded-lg border border-line bg-surface-2/50 p-0.5">
      {options.map((option) => (
        <button
          key={option.key}
          type="button"
          aria-pressed={option.key === value}
          onClick={() => { if (option.key !== value) onChange(option.key); }}
          className="min-h-10 rounded-md px-2.5 text-sm font-medium text-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 aria-pressed:bg-accent/15 aria-pressed:text-accent sm:min-h-9 sm:px-3"
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function StatsSelect({ label, options, value, onChange }: {
  label: string;
  options: readonly { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} className={FIELD}>
      {options.map((option) => (
        <option key={option.value} value={option.value}>{option.label}</option>
      ))}
    </select>
  );
}

/** The season, as the bar's last choice. Picking one opens that season. */
export function SeasonSelect({ label, options }: {
  label: string;
  options: readonly { key: string; href: string; name: string; current: boolean }[];
}) {
  const router = useRouter();
  return (
    <StatsSelect
      label={label}
      value={options.find((option) => option.current)?.href ?? ""}
      onChange={(href) => router.push(href)}
      options={options.map((option) => ({ value: option.href, label: option.name }))}
    />
  );
}
