"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { adminHref } from "@/lib/admin-tabs";
import { buttonClasses } from "@/components/ui";
import { revealSection } from "@/components/section-nav";

// Use the same phase-aware names and destinations as the admin to-do list.
// This keeps the menu stable while individual tools stream into the page.
export function AdminJump({
  groups,
}: {
  groups: {
    label: string;
    current: boolean;
    options: { id: string; title: string }[];
  }[];
}) {
  const [selected, setSelected] = useState("");
  const router = useRouter();
  const group = groups.find((g) =>
    g.options.some((item) => item.id === selected),
  );
  const target = group ? selected : "";
  return (
    <form
      className="flex min-w-0 items-center gap-1.5 max-lg:flex-1 lg:ml-auto"
      onSubmit={(e) => {
        e.preventDefault();
        if (!target) return;
        if (!group?.current) {
          router.push(adminHref(target));
          return;
        }
        window.location.hash = target;
        revealSection(target, true, "marked");
      }}
    >
      <select
        value={target}
        aria-label="Jump to admin tool"
        className="min-h-11 min-w-0 flex-1 rounded-lg border border-line bg-surface-2 px-2 text-base font-medium lg:min-h-10 lg:w-40 lg:flex-none lg:text-sm xl:w-56"
        onChange={(event) => setSelected(event.target.value)}
      >
        <option value="">Jump to tool…</option>
        {groups.map((g) => (
          <optgroup key={g.label} label={g.label}>
            {g.options.map(({ id, title }) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <button
        className={buttonClasses(
          target ? "accent" : "secondary",
          "sm",
          "min-h-11 min-w-11 lg:min-h-10",
        )}
        disabled={!target}
      >
        Go
      </button>
    </form>
  );
}
